/**
 * Older presets route each LFO (`lfo.target`, `lfo.depth`), the modulation envelope
 * (`modEnvelope.target`) and the pitch punch on their own. The voice only knows the
 * modulation matrix, as the Rust app does: these routes become lines of it.
 */
import { toFiniteNumber } from '../core/numbers.js'

/** Lines of the matrix (`matrix.source1`, `matrix.target1`, `matrix.amount1`, ...). */
export const MATRIX_SIZE = 11
export const MATRIX_OFF = 'off'
export const TARGET_OFF = 'NOT'

const LFO_SOURCES = [
    ['lfo', 'lfo1'],
    ['lfo2', 'lfo2'],
]
/** An older name of a target: [its name now, the share of the amount it keeps]. */
const FORMER_TARGETS = {
    FLT: ['filter.freq', 1],
    pitchPunch: ['pitchEnv.amount', 1],
    VCO1: ['vco1.octave', 1000 / 1200],
    VCO2: ['vco2.octave', 1000 / 1200],
    VCO3: ['vco3.octave', 1000 / 1200],
}
const MOD_ENV_TARGETS = { filter: 'filter.open', pitch: 'pitch', fm: 'fm.boost', shape: 'shape' }
const PUNCH_SEMITONES = 24
const PUNCH_DECAY_SECONDS = 0.14

/** Whether a line of the matrix says something. */
export const isLineUsed = (matrix, n) =>
    (matrix?.[`source${n}`] ?? MATRIX_OFF) !== MATRIX_OFF || (matrix?.[`target${n}`] ?? TARGET_OFF) !== TARGET_OFF

/** Adds a route on the first free line. @returns {object} the matrix, unchanged when it is full */
export function withRoute(matrix, source, target, amount) {
    for (let n = 1; n <= MATRIX_SIZE; n++) {
        if (isLineUsed(matrix, n)) continue
        return { ...matrix, [`source${n}`]: source, [`target${n}`]: target, [`amount${n}`]: amount }
    }
    return matrix
}

function renamed(target, amount) {
    const [name, share] = FORMER_TARGETS[target] ?? [target, 1]
    return [name, toFiniteNumber(amount, 0) * share]
}

function withRenamedTargets(matrix = {}) {
    const lines = { ...matrix }
    for (let n = 1; n <= MATRIX_SIZE; n++) {
        if (!(lines[`target${n}`] in FORMER_TARGETS)) continue
        ;[lines[`target${n}`], lines[`amount${n}`]] = renamed(lines[`target${n}`], lines[`amount${n}`])
    }
    return lines
}

/**
 * The former pitch punch as a pitch envelope, unless the preset has one already.
 * @param {Record<string, any>} source
 */
export function withoutPitchPunch({ pitchPunch, ...preset }) {
    const punch = Math.min(1, toFiniteNumber(pitchPunch, 0))
    const isRouted =
        LFO_SOURCES.some(([key]) => preset[key]?.target === 'pitchPunch' && preset[key].depth) ||
        Object.values(preset.matrix ?? {}).includes('pitchPunch')
    if ((punch <= 0 && !isRouted) || preset.pitchEnv?.amount) return preset
    const amount = Math.round(punch * PUNCH_SEMITONES * 100) / 100
    return { ...preset, pitchEnv: { ...preset.pitchEnv, amount, decay: PUNCH_DECAY_SECONDS } }
}

/**
 * @param {Record<string, any>} source - a synth preset, left as it is
 * @returns {Record<string, any>} the same sound, all its modulation in the matrix
 */
export function withoutLegacyModulation(source) {
    const preset = withoutPitchPunch(source ?? {})
    let matrix = withRenamedTargets(preset.matrix)
    for (const [key, name] of LFO_SOURCES) {
        if (!preset[key] || typeof preset[key] !== 'object') continue
        const { target = TARGET_OFF, depth, ...lfo } = preset[key]
        const [to, amount] = renamed(target, depth)
        if (to !== TARGET_OFF && amount !== 0) matrix = withRoute(matrix, name, to, amount)
        preset[key] = lfo
    }
    if (preset.modEnvelope && typeof preset.modEnvelope === 'object') {
        const { target, ...envelope } = preset.modEnvelope
        if (MOD_ENV_TARGETS[target]) matrix = withRoute(matrix, 'modEnv', MOD_ENV_TARGETS[target], 1)
        preset.modEnvelope = envelope
    }
    return { ...preset, matrix }
}

/**
 * What an LFO moves in a preset, whichever way it says it.
 * @param {Record<string, any>} preset
 * @returns {Array<{lfo: 'lfo'|'lfo2', target: string, amount: number}>}
 */
export function lfoRoutes(preset) {
    const { matrix } = withoutLegacyModulation(preset)
    const routes = []
    for (let n = 1; n <= MATRIX_SIZE; n++) {
        const source = LFO_SOURCES.find(([, name]) => name === matrix[`source${n}`])
        const amount = toFiniteNumber(matrix[`amount${n}`], 0)
        const target = matrix[`target${n}`] ?? TARGET_OFF
        if (source && target !== TARGET_OFF && amount !== 0) {
            routes.push({ lfo: /** @type {'lfo'|'lfo2'} */ (source[0]), target, amount })
        }
    }
    return routes
}

/** Whether a source of the matrix moves something. @param {Record<string, any>} preset @param {string} source */
export function isRouted(preset, source) {
    const { matrix } = withoutLegacyModulation(preset)
    return Object.keys(matrix).some((key) => {
        const n = key.replace('source', '')
        return matrix[key] === source && (matrix[`target${n}`] ?? TARGET_OFF) !== TARGET_OFF && !!matrix[`amount${n}`]
    })
}
