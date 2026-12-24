import BaseVoice from './base_voice.js'
import WorkletLoader from '../worklets/worklet_loader.js'
import SYNTH_VOICE_SOURCE from '../worklets/processors/synth_voice_source.js'
import { synthPatch } from '../synth_patch.js'
import { getWavetable } from '../wavetables.js'
import { TABLE_WAVES } from '../fx_values.js'
import { getHeldSteps } from '../../core/notes.js'
import { toFiniteNumber } from '../../core/numbers.js'
import { RELEASE_TIME } from '../../core/constants.js'

import { logger } from '../../core/logger.js'

// Register the synth-voice processor (idempotent)
WorkletLoader.register('synth-voice', SYNTH_VOICE_SOURCE)

const SYNTH_VOICE_OPTIONS = Object.freeze({
    numberOfInputs: 0,
    numberOfOutputs: 1,
    outputChannelCount: [2],
})

/** @param {BaseAudioContext} audioCtx @returns {Promise<AudioWorkletNode>} */
async function createSynthVoiceNode(audioCtx) {
    await WorkletLoader.ensureLoaded(audioCtx)
    return WorkletLoader.createNode(audioCtx, 'synth-voice', SYNTH_VOICE_OPTIONS)
}

/**
 * What a context's processors have been given: the wavetables already sent, which they
 * share, and how many notes were played, which seeds the noise and the random source of
 * each one. By context, so that an export always comes out the same.
 * @type {WeakMap<BaseAudioContext, {waves: Set<string>, noteCount: number}>}
 */
const contexts = new WeakMap()

function stateOf(audioCtx) {
    const state = contexts.get(audioCtx) ?? { waves: new Set(), noteCount: 0 }
    contexts.set(audioCtx, state)
    return state
}

/**
 * Synth voice that runs entirely on an AudioWorklet processor.
 *
 * The host resolves the preset and the note into a patch (`synthPatch()`) and sends it
 * with the times the note starts and ends; the worklet does the rest in the audio
 * thread. This avoids the per-note allocation of a native Web Audio node graph.
 */
export default class WorkletSynthVoice extends BaseVoice {
    #cleanupTimer = null
    #synthNodePool
    /** The note playing: what `synthPatch()` reads of it. */
    #note = { ratio: 1, velocity: 0.8, pan: 0, bpm: 120 }
    #patch = null
    /** How long the note is held, in beats. */
    #heldBeats = 0.25
    /** When the note is released by itself; null before start(). */
    #releaseAt = null

    /**
     * @param {BaseAudioContext} audioCtx
     * @param {import('../sound.js').StripLike} strip
     * @param {Record<string, any>} generatedSound synth preset - free-form JSON with no model yet
     * @param {string|null} [soundKey]
     * @param {import('../node_pool.js').default|null} [nodePool]
     * @param {import('./synth_voice_pool.js').default|null} [synthNodePool]
     * @param {(() => number)|null} [getBpm]
     */
    constructor(
        audioCtx,
        strip,
        generatedSound,
        soundKey = null,
        nodePool = null,
        synthNodePool = null,
        getBpm = null,
    ) {
        super(audioCtx, strip, nodePool)
        this.generatedSound = generatedSound
        this.soundKey = soundKey
        this.workletNode = null
        this.#synthNodePool = synthNodePool
        this.getBpm = getBpm ?? (() => 120)
    }

    async setup(flatNote, _time) {
        try {
            this.#setNote(flatNote)
            if (this.#synthNodePool) {
                this.workletNode = await this.#synthNodePool.acquire()
            } else {
                this.workletNode = this.registerNode(await createSynthVoiceNode(this.audioCtx))
            }
            this.connectToStripInput(this.workletNode)
        } catch (e) {
            logger.error('WorkletSynthVoice', 'setup failed', e)
        }
    }

    start(time) {
        if (!this.workletNode || this.stopped) return
        try {
            // The processor releases the note on the audio clock, in real time as in an export.
            this.#releaseAt = time + (60 / this.getBpm()) * this.#heldBeats
            this.#sendTables()
            this.#post({
                type: 'note',
                time,
                releaseTime: this.#releaseAt,
                serial: ++stateOf(this.audioCtx).noteCount,
                patch: this.#patch,
            })
            // An export schedules every note before it renders: its nodes stay connected,
            // and only the polyphony slot is freed.
            if (this.#synthNodePool) this.#cleanUpAfter(this.#releaseAt)
            else this.onEnded?.()
        } catch (e) {
            logger.error('WorkletSynthVoice', 'start failed', e)
        }
    }

    /**
     * Plays the next note of a "mono" or "legato" preset over this one: the processor
     * glides to its pitch, and a legato one goes on without a new attack.
     * @param {import('../../model/flat_note.js').default} flatNote
     * @param {number} time
     * @param {Record<string, any>} generatedSound
     * @param {string|null} soundKey
     */
    playOver(flatNote, time, generatedSound, soundKey) {
        this.generatedSound = generatedSound
        this.soundKey = soundKey
        this.#setNote(flatNote)
        this.start(time)
    }

    stop(time) {
        if (this.stopped) return
        try {
            super.stop(time)
            // A note already due to end before `time` must not be held longer.
            const releaseTime = Math.min(time, this.#releaseAt ?? time)
            if (this.workletNode) this.#post({ type: 'release', time: releaseTime })
            if (this.#synthNodePool) this.#cleanUpAfter(releaseTime)
            else this.onEnded?.()
        } catch (e) {
            logger.warn('WorkletSynthVoice', 'stop failed', e)
        }
    }

    updateGeneratedSound(generatedSound) {
        this.generatedSound = generatedSound
        this.#patch = synthPatch(generatedSound, this.#note)
        if (!this.workletNode) return
        this.#sendTables()
        this.#post({ type: 'patch', patch: this.#patch })
    }

    cleanup = () => {
        clearTimeout(this.#cleanupTimer)
        this.#cleanupTimer = null
        try {
            if (this.workletNode && this.#synthNodePool) this.#synthNodePool.release(this.workletNode)
            else super.cleanup()
        } catch (e) {
            logger.warn('WorkletSynthVoice', 'cleanup failed', e)
        }
        this.workletNode = null
    }

    #setNote(flatNote) {
        const stepsPerBeat = Math.max(1, toFiniteNumber(flatNote.track?.stepsPerBeat, 4))
        this.#heldBeats = getHeldSteps(flatNote.note) / stepsPerBeat
        this.#note = {
            ratio: flatNote.fpitch,
            velocity: flatNote.note?.velocity ?? 0.8,
            pan: flatNote.pan ?? 0,
            bpm: this.getBpm(),
        }
        this.#patch = synthPatch(this.generatedSound, this.#note)
    }

    /** Gives the processors the wavetables this patch reads, each one once. */
    #sendTables() {
        const { waves } = stateOf(this.audioCtx)
        for (const wave of this.#patch.waves) {
            if (!TABLE_WAVES.includes(wave) || waves.has(wave)) continue
            waves.add(wave)
            this.#post({ type: 'table', index: TABLE_WAVES.indexOf(wave), cycles: getWavetable(wave) })
        }
    }

    #post(message) {
        this.workletNode.port.postMessage(message)
    }

    /** Frees the node once the note released at `time` has died away. */
    #cleanUpAfter(time) {
        clearTimeout(this.#cleanupTimer)
        const release = this.#patch?.envelope[3] ?? 0
        const delay = Math.max(0, time - this.audioCtx.currentTime) + release + RELEASE_TIME
        this.#cleanupTimer = setTimeout(() => {
            this.#cleanupTimer = null
            this.stopped = true
            this.cleanup()
            this.onEnded?.()
        }, delay * 1000)
    }
}
