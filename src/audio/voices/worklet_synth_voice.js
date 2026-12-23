import BaseVoice from './base_voice.js'
import WorkletLoader from '../worklets/worklet_loader.js'
import SYNTH_VOICE_SOURCE from '../worklets/processors/synth_voice_source.js'
import { computeOscFrequency, computeNoteRatio, computeAccent, syncToHz } from '../math.js'
import { WAVE_TO_INT, FILTER_TO_INT } from '../fx_values.js'
import { SYNTH_DEFAULTS } from '../synth_defaults.js'
import { getHeldSteps } from '../../core/notes.js'
import { clamp, toFiniteNumber } from '../../core/numbers.js'
import { RELEASE_TIME, NOTE_VELO_BALANCE } from '../../core/constants.js'

import { logger } from '../../core/logger.js'

// Register the synth-voice processor (idempotent)
WorkletLoader.register('synth-voice', SYNTH_VOICE_SOURCE)

const LFO_TARGET_TO_INT = {
    NOT: 0,
    FLT: 1,
    VCO1: 2,
    VCO2: 3,
    VCO3: 4,
    masterVolume: 5,
    'vco1.gain': 6,
    'vco1.detune': 7,
    'vco1.octave': 8,
    'vco2.gain': 9,
    'vco2.detune': 10,
    'vco2.octave': 11,
    'vco3.gain': 12,
    'vco3.detune': 13,
    'vco3.octave': 14,
    'filter.freq': 15,
    'filter.filterEnvelopeAmount': 16,
    'filterEnv.filterEnvelopeAmount': 16,
    'filter.Q': 17,
    'noise.mix': 18,
    subGain: 19,
    pitchPunch: 20,
    'filter.drive': 21,
    'noise.filterFreq': 22,
    'noise.filterQ': 23,
    'fm.amount': 24,
    'fm.algo': 25,
    'envelope.attack': 26,
    'envelope.decay': 27,
    'envelope.sustain': 28,
    'envelope.release': 29,
    'modEnvelope.attack': 30,
    'modEnvelope.decay': 31,
    'modEnvelope.sustain': 32,
    'modEnvelope.release': 33,
}
const MOD_ENV_TARGET_TO_INT = { off: 0, filter: 1, pitch: 2, fm: 3, shape: 4 }

/** Map an enum string to its int; warn once per unknown value (import/typo boundary). */
const enumWarned = new Set()
function mapEnum(map, value, label, fallback = 0) {
    if (value == null) return fallback
    if (Object.prototype.hasOwnProperty.call(map, value)) return map[value]
    const key = `${label}:${value}`
    if (!enumWarned.has(key)) {
        enumWarned.add(key)
        logger.warn('WorkletSynthVoice', `Unknown ${label} "${value}" → ${fallback}`, value)
    }
    return fallback
}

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

function postRelease(node, releaseTime) {
    node.port.postMessage({ type: 'release', releaseTime })
}

function postUpdate(node, params) {
    node.port.postMessage({ type: 'update', ...params })
}

/**
 * Synth voice that runs entirely on an AudioWorklet processor.
 *
 * The host sends trigger/release/update messages via the worklet's port;
 * the worklet runs the ADSR + filter DSP in the audio thread. This avoids
 * the per-note OscillatorNode + GainNode + BiquadFilterNode allocation
 * pressure that a native Web Audio node graph would impose.
 *
 * Features: 3 VCOs, 2 LFOs, filter envelope, noise sub-filter.
 */
export default class WorkletSynthVoice extends BaseVoice {
    #cleanupTimer
    #autoReleaseTimer
    #synthNodePool
    #lastPan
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
        this.noteVelo = 0.8
        this.noteRatio = 1
        this.masterVolume = 0.8
        this.#lastPan = 0
        this.#cleanupTimer = null
        this.#autoReleaseTimer = null
        this.#synthNodePool = synthNodePool
        this.getBpm = getBpm ?? (() => 120)
    }

    async setup(flatNote, _time) {
        try {
            const ctx = this.audioCtx
            const gs = this.generatedSound
            this.noteRatio = computeNoteRatio(flatNote.fpitch)
            const stepsPerBeat = Math.max(1, toFiniteNumber(flatNote.track?.stepsPerBeat, 4))
            this.#heldBeats = getHeldSteps(flatNote.note) / stepsPerBeat

            // Normalize velocity by total VCO gain so output level matches SampleVoice
            const totalVcoGain =
                toFiniteNumber(gs.vco1?.gain, 0) + toFiniteNumber(gs.vco2?.gain, 0) + toFiniteNumber(gs.vco3?.gain, 0)
            const vcoNorm = totalVcoGain > 0.001 ? 1 / totalVcoGain : 1
            this.noteVelo = (flatNote.note?.velocity ?? 0.8) * vcoNorm

            if (this.#synthNodePool) {
                this.workletNode = await this.#synthNodePool.acquire()
            } else {
                this.workletNode = this.registerNode(await createSynthVoiceNode(ctx))
            }
            this.#sendUpdate(gs, flatNote.pan ?? 0)
            this.connectToStripInput(this.workletNode)
        } catch (e) {
            logger.error('WorkletSynthVoice', 'setup failed', e)
        }
    }

    start(time) {
        if (!this.workletNode || this.stopped) return

        try {
            const gs = this.generatedSound

            // Send trigger
            this.workletNode.port.postMessage({ type: 'trigger', startTime: time })

            // Re-send the full parameter state together with the trigger. The
            // trigger itself leaves #overrides intact (only construction and
            // `reset` clear them in synth_voice_source.js), so this is an
            // idempotent safety net: the node ends up playing with the state
            // setup() computed no matter when it was last cleared.
            this.#sendUpdate(gs, this.#lastPan)

            // Auto-release at the end of the note (lengthSteps, in grid steps
            // of its track). Send a
            // deferred release directly to the worklet processor instead of
            // relying on setTimeout. The processor checks `releaseTime` against
            // `currentTime` in its per-sample loop, so this works correctly in
            // both real-time and OfflineBaseAudioContext (export).
            if (this.#autoReleaseTimer) clearTimeout(this.#autoReleaseTimer)
            const autoReleaseTime = time + (60 / this.getBpm()) * this.#heldBeats
            this.#releaseAt = autoReleaseTime
            postRelease(this.workletNode, autoReleaseTime)

            // Schedule JS-side cleanup (node disconnect + onEnded callback) after
            // the release phase completes. This uses setTimeout which is fine for
            // cleanup — it only affects memory, not audio output.
            //
            // In offline mode (no synthNodePool), SKIP the setTimeout cleanup.
            // During offline export, audioCtx.currentTime stays at 0 until
            // startRendering(), so cleanupDelay is computed against wall-clock
            // time while the scheduling loop runs synchronously between awaits.
            // The setTimeout would fire mid-scheduling and disconnect the worklet
            // node before startRendering() processes it — silencing the note.
            // The processor self-terminates via `return false` when envSegment
            // reaches idle, so no JS-side cleanup is needed for offline.
            if (this.#synthNodePool) {
                const env = gs.envelope ?? SYNTH_DEFAULTS.envelope
                const release = Math.max(0.008, toFiniteNumber(env.release, SYNTH_DEFAULTS.envelope.release))
                const cleanupDelay = Math.max(0, autoReleaseTime - this.audioCtx.currentTime) + release + RELEASE_TIME
                this.#autoReleaseTimer = setTimeout(() => {
                    if (!this.stopped) {
                        this.stopped = true
                        this.cleanup()
                        if (this.onEnded) this.onEnded()
                    }
                    this.#autoReleaseTimer = null
                }, cleanupDelay * 1000)
            } else {
                // Offline: release message already sent to worklet (postRelease
                // above) — the release audio will render correctly. But nothing
                // triggers onEnded() during the synchronous scheduling loop, so
                // the polyphony slot stays occupied. Fire onEnded immediately to
                // free the slot right away, same as stop() does in offline mode.
                if (this.onEnded) this.onEnded()
            }
        } catch (e) {
            logger.error('WorkletSynthVoice', 'start failed', e)
        }
    }

    stop(time) {
        if (this.stopped) return
        try {
            super.stop(time)
            if (this.#cleanupTimer) {
                clearTimeout(this.#cleanupTimer)
                this.#cleanupTimer = null
            }
            if (this.#autoReleaseTimer) {
                clearTimeout(this.#autoReleaseTimer)
                this.#autoReleaseTimer = null
            }
            // The processor keeps the last release it is sent: a note already due to
            // end before `time` (the next note of a mono track) must not be held longer.
            const releaseTime = Math.min(time, this.#releaseAt ?? time)
            if (this.workletNode) {
                postRelease(this.workletNode, releaseTime)
            }

            const gs = this.generatedSound
            const env = gs.envelope ?? SYNTH_DEFAULTS.envelope
            const release = Math.max(0.008, toFiniteNumber(env.release, SYNTH_DEFAULTS.envelope.release))
            if (this.#synthNodePool) {
                const cleanupDelay = Math.max(0, releaseTime - this.audioCtx.currentTime) + release + RELEASE_TIME
                if (typeof setTimeout === 'function') {
                    this.#cleanupTimer = setTimeout(() => {
                        this.cleanup()
                        if (this.onEnded) this.onEnded()
                        this.#cleanupTimer = null
                    }, cleanupDelay * 1000)
                }
            } else {
                // Offline mode: don't disconnect the node — the processor needs it
                // connected to output the release phase. The processor self-terminates
                // via `return false` when envSegment reaches idle. Just fire onEnded
                // immediately so polyphony tracking doesn't accumulate stale voices.
                if (this.onEnded) this.onEnded()
            }
        } catch (e) {
            logger.warn('WorkletSynthVoice', 'stop failed', e)
        }
    }

    updateGeneratedSound(generatedSound) {
        this.generatedSound = generatedSound
        if (!this.workletNode) return
        this.#sendUpdate(generatedSound, 0)
    }

    cleanup = () => {
        if (this.#cleanupTimer) {
            clearTimeout(this.#cleanupTimer)
            this.#cleanupTimer = null
        }
        if (this.#autoReleaseTimer) {
            clearTimeout(this.#autoReleaseTimer)
            this.#autoReleaseTimer = null
        }
        try {
            if (this.workletNode && this.#synthNodePool) {
                this.#synthNodePool.release(this.workletNode)
                this.workletNode = null
                return
            }
            super.cleanup()
            this.workletNode = null
        } catch (e) {
            logger.warn('WorkletSynthVoice', 'cleanup failed', e)
            this.workletNode = null
        }
    }

    #sendUpdate(gs, pan) {
        if (!this.workletNode) return
        this.#lastPan = pan
        try {
            const env = gs.envelope ?? SYNTH_DEFAULTS.envelope
            const noiseCfg = gs.noise ?? {}
            const filterCfg = gs.filter ?? {}

            // Match native peakGain = noteVelo * masterVolume * accentMultiplier
            const { accentMultiplier } = computeAccent(this.noteVelo)
            const masterVolume = toFiniteNumber(gs.masterVolume, SYNTH_DEFAULTS.masterVolume)
            this.masterVolume = masterVolume
            const peak = this.noteVelo * masterVolume * accentMultiplier * NOTE_VELO_BALANCE //ATT compensation volume synth vs sample

            postUpdate(this.workletNode, {
                osc1Freq: gs.vco1 ? computeOscFrequency(this.noteRatio, gs.vco1.octave, 0) : 0,
                osc2Freq: gs.vco2 ? computeOscFrequency(this.noteRatio, gs.vco2.octave, 0) : 0,
                osc3Freq: gs.vco3 ? computeOscFrequency(this.noteRatio, gs.vco3.octave, 0) : 0,
                osc1Gain: toFiniteNumber(gs.vco1?.gain, SYNTH_DEFAULTS.vco1.gain),
                osc2Gain: toFiniteNumber(gs.vco2?.gain, SYNTH_DEFAULTS.vco2.gain),
                osc3Gain: toFiniteNumber(gs.vco3?.gain, SYNTH_DEFAULTS.vco3.gain),
                osc1Detune: toFiniteNumber(gs.vco1?.detune, SYNTH_DEFAULTS.vco1.detune),
                osc2Detune: toFiniteNumber(gs.vco2?.detune, SYNTH_DEFAULTS.vco2.detune),
                osc3Detune: toFiniteNumber(gs.vco3?.detune, SYNTH_DEFAULTS.vco3.detune),
                osc1Wave: mapEnum(WAVE_TO_INT, gs.vco1?.wave ?? SYNTH_DEFAULTS.vco1.wave, 'wave'),
                osc2Wave: mapEnum(WAVE_TO_INT, gs.vco2?.wave ?? SYNTH_DEFAULTS.vco2.wave, 'wave'),
                osc3Wave: mapEnum(WAVE_TO_INT, gs.vco3?.wave ?? SYNTH_DEFAULTS.vco3.wave, 'wave'),
                noiseMix: toFiniteNumber(noiseCfg.mix, SYNTH_DEFAULTS.noise.mix),
                noiseFilterType: mapEnum(
                    FILTER_TO_INT,
                    noiseCfg.filterType ?? SYNTH_DEFAULTS.noise.filterType,
                    'noiseFilterType',
                ),
                noiseFilterFreq: toFiniteNumber(noiseCfg.filterFreq, SYNTH_DEFAULTS.noise.filterFreq),
                noiseFilterQ: toFiniteNumber(noiseCfg.filterQ, SYNTH_DEFAULTS.noise.filterQ),
                filterType: mapEnum(FILTER_TO_INT, filterCfg.type ?? SYNTH_DEFAULTS.filter.type, 'filterType'),
                filterFreq: toFiniteNumber(filterCfg.freq, SYNTH_DEFAULTS.filter.freq),
                filterQ: toFiniteNumber(filterCfg.Q, SYNTH_DEFAULTS.filter.Q),
                filterSlope: toFiniteNumber(filterCfg.slope, SYNTH_DEFAULTS.filter.slope),
                drive: toFiniteNumber(filterCfg.drive, SYNTH_DEFAULTS.filter.drive),
                pitchPunch: toFiniteNumber(gs.pitchPunch, SYNTH_DEFAULTS.pitchPunch),
                subGain: toFiniteNumber(gs.subGain, SYNTH_DEFAULTS.subGain),
                attack: clamp(toFiniteNumber(env.attack, SYNTH_DEFAULTS.envelope.attack), 0.001, 0.5),
                decay: Math.min(1.0, toFiniteNumber(env.decay, SYNTH_DEFAULTS.envelope.decay)),
                sustain: toFiniteNumber(env.sustain, SYNTH_DEFAULTS.envelope.sustain),
                release: clamp(toFiniteNumber(env.release, SYNTH_DEFAULTS.envelope.release), 0.008, 0.5),
                master: 1.0,
                pan: toFiniteNumber(pan, 0),
                velocity: peak, // param slot 22 is named "velocity" but carries the peak amplitude
                lfo1Target: mapEnum(LFO_TARGET_TO_INT, gs.lfo?.target ?? SYNTH_DEFAULTS.lfo.target, 'lfoTarget'),
                lfo1Wave: mapEnum(WAVE_TO_INT, gs.lfo?.wave ?? SYNTH_DEFAULTS.lfo.wave, 'wave'),
                lfo1Freq:
                    syncToHz(gs.lfo?.sync, this.getBpm()) ?? toFiniteNumber(gs.lfo?.freq, SYNTH_DEFAULTS.lfo.freq),
                lfo1Depth: toFiniteNumber(gs.lfo?.depth, SYNTH_DEFAULTS.lfo.depth),
                lfo2Target: mapEnum(LFO_TARGET_TO_INT, gs.lfo2?.target ?? SYNTH_DEFAULTS.lfo2.target, 'lfoTarget'),
                lfo2Wave: mapEnum(WAVE_TO_INT, gs.lfo2?.wave ?? SYNTH_DEFAULTS.lfo2.wave, 'wave'),
                lfo2Freq:
                    syncToHz(gs.lfo2?.sync, this.getBpm()) ?? toFiniteNumber(gs.lfo2?.freq, SYNTH_DEFAULTS.lfo2.freq),
                lfo2Depth: toFiniteNumber(gs.lfo2?.depth, SYNTH_DEFAULTS.lfo2.depth),
                filterEnvAmt: clamp(
                    toFiniteNumber(
                        (gs.filterEnv ?? gs.filter)?.filterEnvelopeAmount,
                        SYNTH_DEFAULTS.filterEnv.filterEnvelopeAmount,
                    ),
                    0,
                    1,
                ),
                fmAmount: clamp(toFiniteNumber(gs.fm?.amount, SYNTH_DEFAULTS.fm.amount), 0, 1),
                fmAlgo: clamp(Math.round(toFiniteNumber(gs.fm?.algo, SYNTH_DEFAULTS.fm.algo)), 0, 4),
                modEnvAttack: clamp(
                    toFiniteNumber(gs.modEnvelope?.attack, SYNTH_DEFAULTS.modEnvelope.attack),
                    0.001,
                    0.5,
                ),
                modEnvDecay: Math.min(1.0, toFiniteNumber(gs.modEnvelope?.decay, SYNTH_DEFAULTS.modEnvelope.decay)),
                modEnvSustain: toFiniteNumber(gs.modEnvelope?.sustain, SYNTH_DEFAULTS.modEnvelope.sustain),
                modEnvRelease: clamp(
                    toFiniteNumber(gs.modEnvelope?.release, SYNTH_DEFAULTS.modEnvelope.release),
                    0.008,
                    0.5,
                ),
                modEnvTarget: mapEnum(
                    MOD_ENV_TARGET_TO_INT,
                    gs.modEnvelope?.target ?? SYNTH_DEFAULTS.modEnvelope.target,
                    'modEnvTarget',
                ),
                modEnvDepth: gs.modEnvelope?.target && gs.modEnvelope.target !== 'off' ? 1 : 0,
                bypassNoise: !!gs.bypassNoise,
                bypassFilter: !!gs.bypassFilter,
                bypassEnv: !!gs.bypassEnv,
                bypassLfo1: !!gs.bypassLfo1,
                bypassLfo2: !!gs.bypassLfo2,
                bypassFm: !!gs.bypassFm,
                bypassModEnv: !!gs.bypassModEnv,
                bypassFilterEnv: !!gs.bypassFilterEnv,
            })
            if (gs._resetEnv) {
                this.workletNode.port.postMessage({ type: 'resetEnv' })
            }
        } catch (e) {
            logger.warn('WorkletSynthVoice', 'sendUpdate failed', e)
        }
    }
}
