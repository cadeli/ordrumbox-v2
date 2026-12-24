import { clamp, toFiniteNumber } from '../core/numbers.js'
import { getDelayTimeInSeconds } from './fx_values.js'
import Defaults from '../patterns/defaults.js'
import { RAMP_TIME } from '../core/constants.js'
import { reportUserError } from '../core/notify.js'
import WorkletLoader from './worklets/worklet_loader.js'
import STRIP_SOURCE from './worklets/processors/strip_source.js'

WorkletLoader.register('strip', STRIP_SOURCE)

const REVERB_PRESETS = Object.freeze({
    none: { duration: 0, decay: 0, preDelay: 0, tone: 1, room: 0.0, damp: 0.5, width: 0.0, pre: 0 },
    room: { duration: 0.8, decay: 2.2, preDelay: 0.008, tone: 0.85, room: 0.5, damp: 0.5, width: 0.8, pre: 0.008 },
    hall: { duration: 2.4, decay: 3.8, preDelay: 0.02, tone: 0.75, room: 0.85, damp: 0.3, width: 1.0, pre: 0.02 },
    plate: { duration: 1.6, decay: 2.8, preDelay: 0.012, tone: 0.9, room: 0.7, damp: 0.4, width: 0.9, pre: 0.012 },
    spring: { duration: 1.2, decay: 2.4, preDelay: 0.01, tone: 0.65, room: 0.45, damp: 0.6, width: 0.5, pre: 0.01 },
    gated: {
        duration: 0.7,
        decay: 1.4,
        preDelay: 0.004,
        tone: 0.8,
        gated: true,
        room: 0.4,
        damp: 0.7,
        width: 0.4,
        pre: 0,
    },
})
export const SATURATION_TYPES_IDX = { soft: 0, hard: 1, tape: 2 }
const FILTER_MODES = { lowpass: 0, highpass: 1, bandpass: 2, notch: 3 }
// DSP modes (strip_source.js): 0 = Slap, 1 = Tape, 2 = PingPong. 'none' is NOT a
// mode — it is a type that silences the send (see updateDelay), so it must never
// appear in this table: mapping it to 0 would sound a slap where the name says
// "no delay".
const DELAY_MODES = { slap: 0, tape: 1, pingpong: 2 }

/** The `dlyFb` a track plays when it carries no `delayFeedback`. */
const DEFAULT_DELAY_FEEDBACK = 0.4

/**
 * Smoothing of a change that a note or a lane schedules, seconds. Closing a filter from
 * 20 kHz takes several times this: with RAMP_TIME, a note would start through the former one.
 */
const SCHEDULED_RAMP_TIME = 0.005

/** Silences the send. Handled before the mode table, never a DSP mode. */
const NO_DELAY_TYPE = 'none'

/** Unknown enum values already reported, so a bad pattern cannot spam toasts. */
const enumWarned = new Set()

/**
 * Resolve an enum-like value, reporting an unknown one instead of silently
 * substituting a default (an unknown reverbType used to resolve to "none",
 * i.e. the reverb was quietly switched off).
 * @param {Record<string, unknown>} map
 * @param {string|null|undefined} value
 * @param {string} label
 * @param {string} fallback
 * @returns {string}
 */
function mapStripEnum(map, value, label, fallback) {
    if (value == null) return fallback
    if (Object.prototype.hasOwnProperty.call(map, value)) return value
    const key = `${label}:${value}`
    if (!enumWarned.has(key)) {
        enumWarned.add(key)
        reportUserError('Strip.enum', `Unknown ${label} "${value}" — using "${fallback}"`, {
            cause: new Error(`strip ${label}=${value}`),
        })
    }
    return fallback
}

export default class Strip {
    static TAG = 'Strip'

    /** @param {string} name @param {BaseAudioContext} audioCtx @param {import('./mixer.js').default} mixer */
    constructor(name, audioCtx, mixer) {
        this.name = name
        this.audioCtx = audioCtx
        this.mixer = mixer
        this.bpm = Defaults.getPatternProp({}, 'bpm')

        this.stripNode = null
        this.voicesInput = audioCtx.createGain()

        this.levelAnalyser = audioCtx.createAnalyser()
        this.levelAnalyser.fftSize = 256
        this.levelData = new Uint8Array(this.levelAnalyser.frequencyBinCount)

        this.currentFilterType = 'allpass'

        /** @type {{echo: GainNode, reverb: GainNode, saturation: GainNode}|null} levels sent to the shared returns */
        this.sends = null
    }

    static async create(name, audioCtx, mixer) {
        const strip = new Strip(name, audioCtx, mixer)
        await WorkletLoader.ensureLoaded(audioCtx)
        strip.#initNode()
        return strip
    }

    #initNode() {
        const ctx = this.audioCtx
        this.stripNode = WorkletLoader.createNode(ctx, 'strip', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
        })

        this.voicesInput.connect(this.stripNode)

        if (this.mixer?.transportClock) {
            this.mixer.transportClock.connect(this.stripNode.parameters.get('transportTime'))
        }

        this.stripNode.parameters.get('bpm')?.setValueAtTime(this.bpm, ctx.currentTime)

        this.stripNode.connect(this.levelAnalyser, 0)

        this.output = {
            gain: this.stripNode.parameters.get('volume'),
            connect: (dest) => this.levelAnalyser.connect(dest),
            disconnect: () => this.levelAnalyser.disconnect(),
        }
        this.pan = {
            pan: this.stripNode.parameters.get('pan'),
            connect: (dest) => this.levelAnalyser.connect(dest),
            disconnect: () => this.levelAnalyser.disconnect(),
        }
    }

    /**
     * Opens the way to the shared returns, after the volume and the pan: a muted
     * track sends nothing.
     * @param {AudioNode} returnsNode - its inputs are the echo, the reverb and the saturation
     */
    connectReturns = (returnsNode) => {
        const connectSend = (inputIdx) => {
            const send = this.audioCtx.createGain()
            send.gain.value = 0
            this.levelAnalyser.connect(send)
            send.connect(returnsNode, 0, inputIdx)
            return send
        }
        this.sends = { echo: connectSend(0), reverb: connectSend(1), saturation: connectSend(2) }
    }

    /**
     * @param {{echoSend?: number, reverbSend?: number, saturationSend?: number}} levels
     * @param {number} [time]
     */
    updateSends = ({ echoSend, reverbSend, saturationSend }, time = this.audioCtx.currentTime) => {
        if (!this.sends) return
        this.#rampParam(this.sends.echo.gain, clamp(toFiniteNumber(echoSend, 0), 0, 1), time)
        this.#rampParam(this.sends.reverb.gain, clamp(toFiniteNumber(reverbSend, 0), 0, 1), time)
        this.#rampParam(this.sends.saturation.gain, clamp(toFiniteNumber(saturationSend, 0), 0, 1), time)
    }

    getLevel = () => {
        if (!this.levelAnalyser) return 0
        this.levelAnalyser.getByteTimeDomainData(this.levelData)
        let sum = 0
        for (let i = 0; i < this.levelData.length; i++) {
            const v = (this.levelData[i] - 128) / 128
            sum += v * v
        }
        return Math.sqrt(sum / this.levelData.length)
    }

    setBpm = (bpm) => {
        this.bpm = bpm
        if (this.stripNode) {
            this.stripNode.parameters.get('bpm')?.setTargetAtTime(bpm, this.audioCtx.currentTime, RAMP_TIME)
        }
    }

    /**
     * Moves a parameter from `time` on. What was scheduled past it is dropped, so
     * that a setting changed in the UI is not undone by a note already scheduled.
     * @param {string} name @param {number} value @param {number} time
     */
    #ramp(name, value, time) {
        this.#rampParam(this.stripNode.parameters.get(name), value, time)
    }

    /** @param {AudioParam|undefined} param @param {number} value @param {number} time */
    #rampParam(param, value, time) {
        param?.cancelScheduledValues(time)
        param?.setTargetAtTime(value, time, time > this.audioCtx.currentTime ? SCHEDULED_RAMP_TIME : RAMP_TIME)
    }

    updateFilter = (type, freq, q, time = this.audioCtx.currentTime) => {
        if (!this.stripNode) return
        this.currentFilterType = type ?? 'allpass'

        if (this.currentFilterType === 'allpass') {
            this.#ramp('cutoff', 20000, time)
            return
        }

        const resolvedType = mapStripEnum(FILTER_MODES, this.currentFilterType, 'filterType', 'lowpass')
        if (resolvedType !== this.currentFilterType) this.currentFilterType = resolvedType
        this.#ramp('filterMode', FILTER_MODES[resolvedType] ?? 0, time)

        if (freq !== undefined) {
            const fFreq = toFiniteNumber(freq, 20, 'freq')
            this.#ramp('cutoff', fFreq, time)
        }

        if (q !== undefined) {
            const fQ = toFiniteNumber(q, 0.707, 'q')
            this.#ramp('q', fQ, time)
        }
    }

    updateSaturation = (type = 'soft', amount = 0, time = this.audioCtx.currentTime) => {
        if (!this.stripNode) return

        const normalizedAmount = clamp(toFiniteNumber(amount, 0, 'amount'), 0, 1)

        const typeIdx = SATURATION_TYPES_IDX[type] ?? 0
        const drive = 1 + normalizedAmount * 6
        const out = 1 - normalizedAmount * 0.15
        const mix = normalizedAmount > 0 ? 1 : 0

        this.#ramp('satType', typeIdx, time)
        this.#ramp('satDrive', drive, time)
        this.#ramp('satOut', out, time)
        this.#ramp('satMix', mix, time)
    }

    updateReverb = (type = 'none', amount = 0, time = this.audioCtx.currentTime) => {
        if (!this.stripNode) return

        const normalizedType = mapStripEnum(REVERB_PRESETS, type, 'reverbType', 'none')
        const normalizedAmount = clamp(toFiniteNumber(amount, 0, 'amount'), 0, 1)

        const p = REVERB_PRESETS[normalizedType] ?? REVERB_PRESETS.none
        const wet = normalizedType === 'none' ? 0 : normalizedAmount

        this.#ramp('revRoom', p.room, time)
        this.#ramp('revDamp', p.damp, time)
        this.#ramp('revWidth', p.width, time)
        this.#ramp('revMix', wet, time)
    }

    /**
     * @param {string} [type]
     * @param {number} [timeBeats] delay length in BEATS (the model calls it a multiplier of one beat)
     * @param {number} [amount]
     * @param {number} [time]
     * @param {number} [feedback]
     */
    updateDelay = (
        type = 'tape',
        timeBeats = 1,
        amount = 0,
        time = this.audioCtx.currentTime,
        feedback = DEFAULT_DELAY_FEEDBACK,
    ) => {
        if (!this.stripNode) return

        const normalizedAmount = clamp(toFiniteNumber(amount, 0, 'amount'), 0, 1)

        // BEFORE the mode lookup: 'none' is not in DELAY_MODES, and running it
        // through mapStripEnum would report it as an unknown enum and fall back
        // to 'tape' — i.e. a delay where the track says there is none.
        if (type === NO_DELAY_TYPE || normalizedAmount <= 0) {
            this.#ramp('dlyMix', 0, time)
            return
        }

        const normalizedType = mapStripEnum(DELAY_MODES, type, 'delayType', 'tape')

        const delaySeconds = getDelayTimeInSeconds(timeBeats, this.bpm)
        const mode = DELAY_MODES[normalizedType] ?? 1
        const isPP = mode >= 1.5

        this.#ramp('dlyTimeL', isPP ? delaySeconds * 0.667 : delaySeconds, time)
        this.#ramp('dlyTimeR', delaySeconds, time)
        this.#ramp('dlyFb', clamp(toFiniteNumber(feedback, DEFAULT_DELAY_FEEDBACK), 0, 0.99), time)
        this.#ramp('dlyMode', mode, time)
        this.#ramp('dlyMix', normalizedAmount, time)
    }

    delete = () => {
        if (this.stripNode) {
            this.stripNode.disconnect()
            this.stripNode = null
        }
        this.voicesInput.disconnect()
        for (const send of Object.values(this.sends ?? {})) send.disconnect()
        this.sends = null
        if (this.levelAnalyser) {
            this.levelAnalyser.disconnect()
            this.levelAnalyser = null
        }
    }
}
