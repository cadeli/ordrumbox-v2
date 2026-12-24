import VoiceFactory from './voices/voice_factory.js'
import NodePool from './node_pool.js'
import SynthVoicePool from './voices/synth_voice_pool.js'
import { applyTrackToStrip } from './strip_sync.js'
import { voiceModeOf } from './synth_patch.js'

import { logger } from '../core/logger.js'
import { showToast } from '../core/notify.js'
import { TICK } from '../core/constants.js'

/** Voices of each kind, samples and synths: a drum hit never steals a held synth note. */
const MAX_POLYPHONY = 16

/**
 * @typedef {import('./mixer.js').default} Mixer
 * @typedef {import('./strip.js').default} Strip
 * @typedef {import('./voices/base_voice.js').default} BaseVoice
 * @typedef {import('../model/flat_note.js').default} FlatNote
 * @typedef {import('../model/track_schema.js').Track} Track
 * @typedef {import('../state/sound_registry.js').SoundEntry} SoundEntry
 * Strip-like: real Strip instances plus duck-typed test doubles that only
 * carry the entry node.
 * @typedef {{voicesInput?: AudioNode, filter1?: AudioNode}} StripLike
 * @typedef {{syncGeneratedSounds?: boolean, registerSynth?: boolean}} PlayVoiceOpts
 */

export default class Sound {
    #sampleVoiceSet = new Set()
    #synthVoiceSet = new Set()
    #stripParamCache
    /** Track name -> its synth voice started last @type {Map<string, import('./voices/worklet_synth_voice.js').default>} */
    #lastSynthVoices = new Map()
    /** Track name -> the track its strip last played */
    #stripTracks = new Map()
    /** @type {{automation: import('../patterns/song_automation.js').default, position: number}|null} */
    #automated = null

    /** @param {BaseAudioContext} audioCtx @param {Mixer} mixer @param {Record<string, SoundEntry>} sounds @param {Record<string, object>} generatedSounds @param {boolean} [isOffline] @param {any} [transport] @param {any} [resourcesLoader] @param {(() => number)|null} [getBpm] */
    constructor(
        audioCtx,
        mixer,
        sounds,
        generatedSounds,
        isOffline = false,
        transport = null,
        resourcesLoader = null,
        getBpm = null,
    ) {
        this.audioCtx = audioCtx
        this.mixer = mixer
        this.sounds = sounds
        this.generatedSounds = generatedSounds ?? {}
        this.transport = transport
        this.resourcesLoader = resourcesLoader
        this.getBpm = getBpm ?? (() => transport?.bpm ?? 120)
        /** Mono tracks only: the voice currently held by each mono track. */
        this.monoVoiceByTrack = new WeakMap()
        this.activeSynthVoices = new Set()
        this.nodePool = new NodePool(audioCtx)
        // The synth-voice pool releases nodes on a JS `setTimeout` keyed to
        // wall-clock time (see synth_voice_pool.js / worklet_synth_voice.js).
        // That's fine for real-time playback, where wall-clock time tracks
        // audio-context time. During an offline export the whole pattern is
        // scheduled synchronously in a tight loop before `startRendering()`
        // ever runs, so wall-clock time stays near zero while audio-context
        // time spans the whole song. A `setTimeout` can then fire (or fail
        // to fire) completely out of sync with the note's real schedule,
        // causing a pooled node to be released and reassigned to an
        // unrelated later note while the original note's trigger/release
        // messages are still pending — corrupting both notes. Offline
        // rendering must not use the pool; it falls back to one fresh
        // (non-pooled) AudioWorkletNode per note, same as before pooling
        // was introduced.
        this.synthNodePool = isOffline ? null : new SynthVoicePool(audioCtx)
        this.voiceFactory = new VoiceFactory(
            audioCtx,
            mixer,
            sounds,
            this.generatedSounds,
            this.nodePool,
            this.synthNodePool,
            this.getBpm,
        )
        this.generatedSoundsLoading = false
        this.generatedSoundsLoadFailed = false

        // Track-level strip parameter cache to avoid redundant Web Audio API calls.
        // Key: track.name, Value: a fingerprint of the parameters applied to the strip
        this.#stripParamCache = new Map()
    }

    /** @param {AudioNode} sourceNode @param {StripLike} strip */
    connectToStripInput = (sourceNode, strip) => {
        if (!sourceNode || !strip) return
        const entry = strip.voicesInput ?? strip.filter1
        sourceNode.connect(entry)
    }

    /** @param {Track} track @param {BaseVoice} voice */
    registerVoice = (track, voice) => {
        if (!track?.mono || !voice) return
        this.monoVoiceByTrack.set(track, voice)
    }

    /** @param {import('./voices/worklet_synth_voice.js').default} voice */
    registerSynthVoice = (voice) => {
        if (!voice || typeof voice.updateGeneratedSound !== 'function') return
        this.activeSynthVoices.add(voice)
        const prevOnEnded = voice.onEnded
        voice.onEnded = () => {
            this.activeSynthVoices.delete(voice)
            prevOnEnded?.()
        }
    }

    /** @param {BaseVoice} voice @param {number} time */
    stopVoice = (voice, time) => {
        if (!voice || typeof voice.stop !== 'function') return
        voice.stop(time)
        // Remove from active tracking immediately so polyphony limit
        // is freed right away. In offline export, onended never fires
        // during the scheduling loop, so without this the set fills up
        // and steals voices far too aggressively.
        this.#sampleVoiceSet.delete(voice)
        this.#synthVoiceSet.delete(voice)
        if (this.activeSynthVoices.has(voice)) {
            this.activeSynthVoices.delete(voice)
        }
    }

    /** @param {Track} track @param {number} time */
    stopPreviousVoice = (track, time) => {
        if (!track?.mono) return
        const previousVoice = this.monoVoiceByTrack.get(track)
        if (previousVoice) {
            this.stopVoice(previousVoice, time)
            this.monoVoiceByTrack.delete(track)
        }
    }

    /** @param {FlatNote} flatNote @param {number} time @returns {Promise<void>} */
    play = async (flatNote, time) => {
        if (!flatNote || !this.mixer) return
        // Re-initialise bus nodes if they were torn down by mixer.stop()
        if (!this.mixer.analyser) this.mixer.start()
        try {
            if (flatNote.track?.useSoftSynth === true) {
                await this.playGenerated(flatNote, time)
            } else {
                await this.playSample(flatNote, time)
            }
        } catch (e) {
            logger.error('Sound', 'play failed', e)
        }
    }

    /** Stops the oldest voices until one more fits. @param {Set<BaseVoice>} voices @param {number} time */
    #makeRoom(voices, time) {
        while (voices.size >= MAX_POLYPHONY) {
            const [oldest] = voices
            voices.delete(oldest)
            this.stopVoice(oldest, time)
        }
    }

    /**
     * The voice a note of a "mono" or "legato" preset plays over: the last one of its
     * track, while it sounds. The processor decides how the note is taken on.
     * @param {Track} track
     */
    #voiceToPlayOver(track) {
        if (!track.useSoftSynth || voiceModeOf(this.generatedSounds[track.synthSoundKey]) === 0) return null
        const voice = this.#lastSynthVoices.get(track.name)
        return voice && !voice.stopped ? voice : null
    }

    /** @param {FlatNote} flatNote @param {number} time @param {PlayVoiceOpts} [opts] @returns {Promise<BaseVoice|null>} */
    #playVoice = async (flatNote, time, opts = {}) => {
        try {
            const strip = await this.mixer.getOrCreateStrip(flatNote.track.name)
            if (!strip) return null
            this.updateStripFromTrack(strip, flatNote.track, time)

            // Polyphony limit: steal oldest voice when at capacity
            const activeVoices = flatNote.track.useSoftSynth ? this.#synthVoiceSet : this.#sampleVoiceSet
            this.#makeRoom(activeVoices, time)

            if (opts.syncGeneratedSounds) {
                this.voiceFactory.generatedSounds = this.generatedSounds
            }
            const heldVoice = this.#voiceToPlayOver(flatNote.track)
            if (heldVoice) {
                const { synthSoundKey } = flatNote.track
                heldVoice.playOver(flatNote, time, this.generatedSounds[synthSoundKey], synthSoundKey)
                return heldVoice
            }
            const voice = await this.voiceFactory.createVoice(flatNote)
            if (voice) {
                // Re-check polyphony after await — concurrent play() calls
                // may have added voices while createVoice() was pending.
                this.#makeRoom(activeVoices, time)
                activeVoices.add(voice)
                const prevOnEnded = voice.onEnded
                voice.onEnded = () => {
                    activeVoices.delete(voice)
                    prevOnEnded?.()
                }
                let lfoContext = null
                if (flatNote.track.pitchLfo) {
                    const tick = this.transport?.tick ?? 0
                    const tickCount = TICK * (flatNote.track.beatCount ?? 4)
                    lfoContext = { tick, tickCount }
                }
                await voice.setup(flatNote, time, lfoContext)
                // For mono tracks, stop the previous voice AFTER setup()
                // completes. This eliminates the interleaving window where
                // two concurrent play() calls could orphan a voice: by the
                // time stopPreviousVoice runs, registerVoice follows
                // immediately (no await in between).
                if (flatNote.track.mono) {
                    this.stopPreviousVoice(flatNote.track, time)
                    this.registerVoice(flatNote.track, voice)
                }
                if (opts.registerSynth)
                    this.registerSynthVoice(/** @type {import('./voices/worklet_synth_voice.js').default} */ (voice))
                // Extra guard: if another play() call registered a different
                // voice for this track while we were awaiting setup(), skip.
                if (flatNote.track.mono && this.monoVoiceByTrack.get(flatNote.track) !== voice) {
                    activeVoices.delete(voice)
                    voice.cleanup()
                    return null
                }
                voice.start(time)
                if (flatNote.track.useSoftSynth) {
                    this.#lastSynthVoices.set(
                        flatNote.track.name,
                        /** @type {import('./voices/worklet_synth_voice.js').default} */ (voice),
                    )
                }
            }
            return voice
        } catch (e) {
            logger.error('Sound', 'Error in playVoice:', e)
            return null
        }
    }

    /** @param {FlatNote} flatNote @param {number} time @returns {Promise<BaseVoice|null|undefined>} */
    playSample = async (flatNote, time) => {
        if (!flatNote) return
        return await this.#playVoice(flatNote, time)
    }

    /** @param {FlatNote} flatNote @param {number} time @returns {Promise<BaseVoice|null>} */
    playGenerated = async (flatNote, time) => {
        try {
            if (Object.keys(this.generatedSounds).length === 0) {
                await this.loadGeneratedSounds()
            }
            if (!flatNote || Object.keys(this.generatedSounds).length === 0) {
                logger.warn('Sound', 'playGenerated: no flatNote or generatedSounds available')
                return null
            }
            return await this.#playVoice(flatNote, time, { syncGeneratedSounds: true, registerSynth: true })
        } catch (e) {
            logger.error('Sound', 'playGenerated failed', e)
            return null
        }
    }

    loadGeneratedSounds = async () => {
        if (this.generatedSoundsLoading || this.generatedSoundsLoadFailed) return
        this.generatedSoundsLoading = true
        try {
            await this.resourcesLoader?.loadGeneratedSounds()
            this.generatedSoundsLoading = false
            if (Object.keys(this.generatedSounds).length === 0) {
                this.generatedSoundsLoadFailed = true
                logger.info('Sound', 'loadGeneratedSounds loaded no generated sounds')
                showToast('No synth sounds available', 'warning')
            }
        } catch (error) {
            this.generatedSoundsLoading = false
            this.generatedSoundsLoadFailed = true
            logger.error('Sound', 'loadGeneratedSounds failed', error)
        }
    }

    /**
     * Invalidate strip cache for a specific track (call when track settings change via UI).
     */
    invalidateStripCache = (trackName) => {
        if (trackName) {
            this.#stripParamCache.delete(trackName)
        } else {
            this.#stripParamCache.clear()
        }
    }

    /**
     * Update the Web Audio strip only when track parameters have actually changed.
     * Compares a fingerprint of the relevant parameters.
     */
    updateStripFromTrack = (strip, track, time) => {
        if (!strip || !track) return

        const name = track.name
        this.#stripTracks.set(name, track)
        if (this.#automated) track = this.#automated.automation.stripTrack(track, this.#automated.position)
        const fp = `${track.filterType}|${track.filterFreq}|${track.filterQ}|${track.saturationType}|${track.saturationAmount}|${track.sat}|${track.reverbType}|${track.reverbAmount}|${track.reverbOn}|${track.delayType}|${track.delayTime}|${track.delayDepth}|${track.delayOn}|${track.delayFeedback}|${track.echoSend}|${track.reverbSend}|${track.saturationSend}|${track.velocity}|${track.pan}|${track.mute}|${!!track.velocityLfo}|${!!track.panLfo}|${!!track.filterFreqLfo}|${!!track.filterQLfo}`
        if (this.#stripParamCache.get(name) === fp) return
        this.#stripParamCache.set(name, fp)

        applyTrackToStrip(strip, track, time)
    }

    /**
     * Set the strips heard so far as the song's automation has them at `position`,
     * and those of the notes to come. Without automation they go back to their track.
     * @param {import('../patterns/song_automation.js').default|null} automation
     * @param {number} [position]
     * @param {number} [time]
     */
    automateStrips = (automation, position = 0, time = this.audioCtx.currentTime) => {
        if (!automation && !this.#automated) return
        this.#automated = automation ? { automation, position } : null
        for (const [name, track] of this.#stripTracks) {
            const strip = this.mixer?.strips?.[name]
            if (strip) this.updateStripFromTrack(strip, track, time)
        }
        if (!automation) this.#stripTracks.clear()
    }

    stopAllVoices = () => {
        const time = this.audioCtx?.currentTime ?? 0
        for (const voice of [...this.#sampleVoiceSet, ...this.#synthVoiceSet]) {
            try {
                if (voice && typeof voice.stop === 'function') {
                    voice.stop(time)
                }
            } catch (e) {
                logger.warn('Sound', 'stopAllVoices: voice.stop failed', e)
            }
        }
        this.#sampleVoiceSet.clear()
        this.#synthVoiceSet.clear()
        this.activeSynthVoices.clear()
        this.#lastSynthVoices.clear()
        /** Mono tracks only: the voice currently held by each mono track. */
        this.monoVoiceByTrack = new WeakMap()
    }

    /**
     * Merges new presets into the registry AND re-pushes them into the synth
     * voices currently playing (a merge, unlike Player/Engine.setGeneratedSounds
     * which replace the reference).
     * @param {Record<string, object>} generatedSounds
     */
    mergeGeneratedSounds = (generatedSounds) => {
        Object.assign(this.generatedSounds, generatedSounds)
        const time = this.audioCtx?.currentTime ?? 0
        this.activeSynthVoices.forEach((voice) => {
            try {
                const generatedSound = this.generatedSounds?.[voice.soundKey]
                if (generatedSound) voice.updateGeneratedSound(generatedSound, time)
            } catch (e) {
                logger.warn('Sound', 'mergeGeneratedSounds: voice update failed', e)
            }
        })
    }
}
