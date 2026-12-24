import { SAMPLED_SPECTRA } from './wavetable_spectra.js'
import { WAVE_TYPES } from './fx_values.js'
import { getLfoWaveformValue } from './math.js'
import { C3_FREQ } from '../core/constants.js'

/**
 * The wavetables of the synth, the same as the Rust app's: each wave is 8 frames the
 * width moves through, each frame 9 levels of ever fewer harmonics, so that a note
 * reads the richest one that stays under half the sample rate. They are worked out
 * here, on the main thread, once and on demand, and sent to the audio thread.
 */
export const CYCLE_SIZE = 2048
export const FRAME_COUNT = 8
const MAX_HARMONICS = 256
export const LEVEL_COUNT = Math.log2(MAX_HARMONICS) + 1

const SINE = Float64Array.from({ length: CYCLE_SIZE }, (_, i) => Math.sin((2 * Math.PI * i) / CYCLE_SIZE))

/** Formants of the vowels A, E, I, O, U, in Hz, and the level and width of each formant. */
const VOWELS = [
    [730, 1090, 2440],
    [530, 1840, 2480],
    [270, 2290, 3010],
    [570, 840, 2410],
    [300, 870, 2240],
]
const FORMANTS = [
    [1, 130],
    [0.5, 180],
    [0.25, 250],
]
const VOWEL_FLOOR = 0.03

function vowel(at, k) {
    const place = at * (VOWELS.length - 1)
    const first = Math.min(Math.floor(place), VOWELS.length - 2)
    const mix = place - first
    const hz = k * C3_FREQ
    const peaks = FORMANTS.reduce((sum, [level, width], i) => {
        const formant = VOWELS[first][i] + (VOWELS[first + 1][i] - VOWELS[first][i]) * mix
        return sum + level * Math.exp(-(((hz - formant) / width) ** 2))
    }, 0)
    return (VOWEL_FLOOR + peaks) / Math.sqrt(k)
}

const DRAWBAR_HARMONICS = [1, 2, 3, 4, 5, 6, 8]
/** Drawbar positions (0-8) of each frame. */
const REGISTRATIONS = [
    [8, 0, 0, 0, 0, 0, 0],
    [8, 8, 0, 0, 0, 0, 0],
    [8, 8, 8, 0, 0, 0, 0],
    [8, 8, 8, 8, 0, 0, 0],
    [8, 8, 8, 8, 6, 0, 4],
    [8, 8, 8, 8, 8, 6, 8],
    [8, 8, 8, 8, 8, 8, 8],
    [6, 8, 8, 8, 8, 8, 8],
]
const DRAWBAR_STEP_DB = 3

const frameAt = (at) => Math.round(at * (FRAME_COUNT - 1))

function organ(at, k) {
    const position = REGISTRATIONS[frameAt(at)][DRAWBAR_HARMONICS.indexOf(k)] ?? 0
    return position > 0 ? 10 ** (((position - 8) * DRAWBAR_STEP_DB) / 20) : 0
}

function resonant(at, k) {
    const ratio = k / (2 * 48 ** at)
    return 1 / Math.sqrt((1 - ratio * ratio) ** 2 + (ratio / 5) ** 2) / k
}

const METAL_PARTIALS = [1, 3, 7, 12, 18, 25, 33, 42, 52]

function metal(at, k) {
    const rank = METAL_PARTIALS.indexOf(k)
    return rank < 0 ? 0 : Math.exp(-rank * (1 - at) * 1.5)
}

function digital(at, phase) {
    const fall = 8 ** -at
    const phaseSteps = Math.round(64 * fall)
    const levelSteps = Math.max(1, Math.round(8 * fall))
    const held = Math.floor(phase * phaseSteps) / phaseSteps
    const value = Math.sin(2 * Math.PI * held) * levelSteps
    // half away from zero, where Math.round() goes up
    return (Math.sign(value) * Math.round(Math.abs(value))) / levelSteps
}

const hardSync = (at, phase) => 2 * ((phase * (1 + 6.5 * at)) % 1) - 1

/** The cosine and sine parts of each harmonic of a spectrum given by its amplitudes. */
function fromSpectrum(amplitude, at) {
    const cos = new Float64Array(MAX_HARMONICS + 1)
    const sin = cos.map((_, k) => (k === 0 ? 0 : amplitude(at, k)))
    return { cos, sin }
}

/** The harmonics of a cycle drawn as a shape. */
function fromShape(shape, at) {
    const cos = new Float64Array(MAX_HARMONICS + 1)
    const sin = new Float64Array(MAX_HARMONICS + 1)
    const values = Float64Array.from({ length: CYCLE_SIZE }, (_, i) => shape(at, i / CYCLE_SIZE))
    // plain loops: half a million products a frame
    for (let k = 1; k <= MAX_HARMONICS; k++) {
        let c = 0
        let s = 0
        for (let i = 0; i < CYCLE_SIZE; i++) {
            const angle = k * i
            c += values[i] * SINE[(angle + CYCLE_SIZE / 4) & (CYCLE_SIZE - 1)]
            s += values[i] * SINE[angle & (CYCLE_SIZE - 1)]
        }
        cos[k] = (c * 2) / CYCLE_SIZE
        sin[k] = (s * 2) / CYCLE_SIZE
    }
    return { cos, sin }
}

/** The harmonics measured on a kit sample, their phases spread so the cycle has no peak. */
function fromSample(spectra, at) {
    const levels = atob(spectra)
    const frame = frameAt(at) * MAX_HARMONICS
    const cos = new Float64Array(MAX_HARMONICS + 1)
    const sin = new Float64Array(MAX_HARMONICS + 1)
    for (let k = 1; k <= MAX_HARMONICS; k++) {
        const amplitude = 10 ** ((-levels.charCodeAt(frame + k - 1) * 0.5) / 20)
        const phase = (Math.PI * k * k) / MAX_HARMONICS
        cos[k] = amplitude * Math.sin(phase)
        sin[k] = amplitude * Math.cos(phase)
    }
    return { cos, sin }
}

const RECIPES = {
    vowel: (at) => fromSpectrum(vowel, at),
    organ: (at) => fromSpectrum(organ, at),
    resonant: (at) => fromSpectrum(resonant, at),
    metal: (at) => fromSpectrum(metal, at),
    digital: (at) => fromShape(digital, at),
    hardsync: (at) => fromShape(hardSync, at),
    ...Object.fromEntries(
        Object.entries(SAMPLED_SPECTRA).map(([wave, spectra]) => [wave, (at) => fromSample(spectra, at)]),
    ),
}

/** Writes the levels of one frame, from the poorest (one harmonic) to the richest. */
function fillLevels(levels, { cos, sin }) {
    const sum = new Float64Array(CYCLE_SIZE)
    let summed = 0
    // plain loops: half a million products a frame
    for (let level = LEVEL_COUNT - 1; level >= 0; level--) {
        const top = 1 << (LEVEL_COUNT - 1 - level)
        for (let k = summed + 1; k <= top; k++) {
            const c = cos[k]
            const s = sin[k]
            if (c === 0 && s === 0) continue
            for (let i = 0; i < CYCLE_SIZE; i++) {
                const angle = k * i
                sum[i] += c * SINE[(angle + CYCLE_SIZE / 4) & (CYCLE_SIZE - 1)] + s * SINE[angle & (CYCLE_SIZE - 1)]
            }
        }
        summed = top
        levels.set(sum, level * CYCLE_SIZE)
    }
    let peak = 0
    for (let i = 0; i < levels.length; i++) peak = Math.max(peak, Math.abs(levels[i]))
    if (peak > 0) for (let i = 0; i < levels.length; i++) levels[i] /= peak
}

/** @type {Map<string, Float32Array>} */
const tables = new Map()

/**
 * @param {string} wave - one of TABLE_WAVES (`fx_values.js`)
 * @returns {Float32Array} its cycles, by frame then by level
 */
export function getWavetable(wave) {
    const known = tables.get(wave)
    if (known) return known
    const frameSize = LEVEL_COUNT * CYCLE_SIZE
    const table = new Float32Array(FRAME_COUNT * frameSize)
    for (let frame = 0; frame < FRAME_COUNT; frame++) {
        const levels = table.subarray(frame * frameSize, (frame + 1) * frameSize)
        fillLevels(levels, RECIPES[wave](frame / (FRAME_COUNT - 1)))
    }
    tables.set(wave, table)
    return table
}

/**
 * The value of an oscillator wave at a phase, drawn rather than played: without the
 * limit that keeps a note free of aliasing.
 * @param {string} wave
 * @param {number} phase - 0 to 1
 * @param {number} [width]
 */
export function waveShape(wave, phase, width = 0.5) {
    const sine = (p) => Math.sin(2 * Math.PI * p)
    switch (wave) {
        case 'sine':
            return sine(phase)
        case 'triangle':
            return phase < 0.25 ? phase * 4 : phase < 0.75 ? 2 - phase * 4 : phase * 4 - 4
        case 'sawtooth':
            return phase * 2 - 1
        case 'square':
            return phase < width ? 1 : -1
        case 'fold':
            return sine(sine(phase) * (1 + 4 * width) * 0.25)
        case 'warp':
            return sine(phase < width ? (0.5 * phase) / width : 0.5 + (0.5 * (phase - width)) / (1 - width))
        case 'skew': {
            const fromTrough = (phase + width * 0.5) % 1
            return fromTrough < width ? (fromTrough / width) * 2 - 1 : 1 - ((fromTrough - width) / (1 - width)) * 2
        }
        default:
            break
    }
    if (!RECIPES[wave]) return getLfoWaveformValue(phase, WAVE_TYPES.indexOf('random'))
    const frame = Math.round(Math.min(1, Math.max(0, (width - 0.02) / 0.96)) * (FRAME_COUNT - 1))
    return getWavetable(wave)[(frame * LEVEL_COUNT * CYCLE_SIZE + Math.floor(phase * CYCLE_SIZE)) | 0]
}
