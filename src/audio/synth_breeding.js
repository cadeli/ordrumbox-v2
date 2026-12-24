/**
 * Breeding a synth preset: the children of a parent, each its own mix of small and large
 * changes, or of its parts and another preset's. A child follows from the parent, the
 * other one, the strangeness and the seed alone; it is about as loud as its parent, and
 * never silent. Port of `synth_model/breed.rs` of the Rust app.
 */
import { clamp, toFiniteNumber } from '../core/numbers.js'
import { ALL_FILTER_TYPES, OSC_WAVES, WAVE_TYPES } from './fx_values.js'
import { isLineUsed, isRouted, withoutLegacyModulation, withRoute } from './legacy_modulation.js'
import { SYNTH_DEFAULTS } from './synth_defaults.js'
import { SYNTH_PARAM_META } from './synth_params.js'
import { NOISE_MODES, SUB_WAVES } from './synth_patch.js'

export const CHILD_COUNT = 8

/**
 * What makes one part of a sound, which a child takes whole from one of its two parents:
 * the oscillators tuned together, a filter with its envelope, the matrix with what it reads.
 */
const PARTS = [
    ['vco1', 'vco2', 'vco3', 'subGain', 'noise', 'fm'],
    ['filter', 'filterEnv', 'filter2'],
    ['envelope'],
    ['pitchEnv'],
    ['voice', 'unison'],
    ['matrix', 'lfo', 'lfo2', 'modEnvelope'],
]
const BYPASS_FLAGS = {
    ...{ vco1: 'bypassVco1', vco2: 'bypassVco2', vco3: 'bypassVco3', noise: 'bypassNoise', fm: 'bypassFm' },
    ...{ filter: 'bypassFilter', filterEnv: 'bypassFilterEnv', filter2: 'bypassFilter2' },
    ...{ envelope: 'bypassEnv', pitchEnv: 'bypassPitchEnv', modEnvelope: 'bypassModEnv' },
    ...{ lfo: 'bypassLfo1', lfo2: 'bypassLfo2' },
}

/** How much of its range a stranger may move a control by: less for the tuning, and for
    what makes a sound late, slide or miss its note. */
const REACH = 0.45
const REACHES = [
    ['vco2.detune', 0.06],
    ['vco3.detune', 0.06],
    ['pitchEnv.amount', 0.12],
    ['envelope.attack', 0.25],
    ['voice.glide', 0.15],
    ['matrix.', 0.15],
]
/** The controls that stay the parent's: its level and its tuning. */
const KEPT = new Set(['masterVolume', 'vco1.octave', 'vco2.octave', 'vco3.octave', 'vco1.detune'])
const MOVED = Object.entries(SYNTH_PARAM_META).filter(([path]) => !KEPT.has(path) && !path.endsWith('.semitone'))
/** The controls off in a parent that a stranger may turn on, which add to its sound. */
const WAKING = ['vco2.gain', 'noise.mix', 'fm.amount', 'vco2.ring', 'filter.drive', 'subGain', 'lfo.freq']
/** The lists a child may choose anew from, and the chance a total stranger does. */
const LISTS = [
    { path: 'vco1.wave', values: OSC_WAVES, chance: 0.5 },
    { path: 'vco2.wave', values: OSC_WAVES, chance: 0.5 },
    { path: 'vco3.wave', values: OSC_WAVES, chance: 0.5 },
    { path: 'vco1.subWave', values: SUB_WAVES, chance: 0.4 },
    { path: 'filter.type', values: ALL_FILTER_TYPES, chance: 0.15 },
    { path: 'noise.mode', values: NOISE_MODES, chance: 0.4 },
    { path: 'lfo.wave', values: WAVE_TYPES, chance: 0.5 },
    { path: 'lfo2.wave', values: WAVE_TYPES, chance: 0.5 },
]

/** The chance a control moves at strangeness 0 and at 1, and that one off is turned on at 1. */
const MOVE_CHANCES = [0.35, 0.85]
const WAKE_CHANCE = 0.35
/** The most a control turned on is worth, as a part of its range. */
const WAKE_MOST = 0.5
const WOKEN_ROUTE = { target: 'filter.freq', amount: 0.3 }
/** Under this level, a preset is silent. */
const SILENCE = 1e-3
const MIN_VOLUME = 0.02

/** A seeded generator (mulberry32): the same family comes back from the same seed. */
function seededRandom(text) {
    let state = 0x811c9dc5
    for (let i = 0; i < text.length; i++) state = Math.imul(state ^ text.charCodeAt(i), 0x01000193)
    return () => {
        state = (state + 0x6d2b79f5) | 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const groupOf = (path) => path.split('.')[0]
const get = (preset, path) => path.split('.').reduce((value, key) => value?.[key], preset)

function set(preset, path, value) {
    const [group, key] = path.split('.')
    if (key === undefined) preset[group] = value
    else preset[group] = { ...preset[group], [key]: value }
}

const isBypassed = (preset, group) => preset[BYPASS_FLAGS[group]] === true

/** Everything a preset leaves unsaid, said, and all its modulation in the matrix. */
function hydrate(source) {
    const preset = withoutLegacyModulation(structuredClone(source))
    for (const [key, value] of Object.entries(SYNTH_DEFAULTS)) {
        preset[key] = typeof value === 'object' ? { ...value, ...preset[key] } : (preset[key] ?? value)
    }
    // what they aim at is now in the matrix
    for (const key of ['lfo', 'lfo2', 'modEnvelope']) {
        delete preset[key].target
        delete preset[key].depth
    }
    return preset
}

const isLog = (meta) => meta.scale === 'log' && meta.min > 0

/** Where a value stands in the range of its control, 0 to 1. */
function placeOf(meta, value) {
    const v = clamp(value, meta.min, meta.max)
    return isLog(meta) ? Math.log(v / meta.min) / Math.log(meta.max / meta.min) : (v - meta.min) / (meta.max - meta.min)
}

function roundTo(value, step) {
    const perUnit = Math.max(1, Math.round(1 / step))
    return Math.round(value * perUnit) / perUnit
}

function atPlace(meta, place) {
    const value = isLog(meta) ? meta.min * (meta.max / meta.min) ** place : meta.min + place * (meta.max - meta.min)
    return clamp(roundTo(value, meta.step), meta.min, meta.max)
}

/** `child` with about half its parts from `other`, one at least, never all. */
function cross(child, other, random) {
    const isTaken = PARTS.map(() => random() < 0.5)
    const at = Math.floor(random() * PARTS.length)
    if (isTaken.every((taken) => taken === isTaken[0])) isTaken[at] = !isTaken[at]
    const keys = PARTS.filter((_, n) => isTaken[n]).flat()
    for (const key of keys.flatMap((name) => [name, BYPASS_FLAGS[name]]).filter(Boolean)) {
        if (key in other) child[key] = structuredClone(other[key])
        else delete child[key]
    }
}

/** Whether moving a control is heard: its group plays, it is set, and it is not an amount at none. */
function isHeard(preset, path, meta) {
    const value = get(preset, path)
    if (!Number.isFinite(value)) return false
    if (path.startsWith('matrix.')) return isLineUsed(preset.matrix, path.replace('matrix.amount', ''))
    return !(value === 0 && meta.min >= 0) && !isBypassed(preset, groupOf(path))
}

/** Turns on a control that is off, at a part `amount` of WAKE_MOST. */
function wake(preset, path, amount) {
    const group = groupOf(path)
    if (get(preset, path) > 0 && !isBypassed(preset, group)) return
    if (BYPASS_FLAGS[group]) preset[BYPASS_FLAGS[group]] = false
    if (path === 'vco2.ring' && !preset.vco2.gain) set(preset, 'vco2.gain', 0.5)
    if (group === 'lfo' && !isRouted(preset, 'lfo1')) {
        preset.matrix = withRoute(preset.matrix, 'lfo1', WOKEN_ROUTE.target, WOKEN_ROUTE.amount)
    }
    set(preset, path, atPlace(SYNTH_PARAM_META[path], (WAKE_MOST * (1 + amount)) / 2))
}

function shift(preset, path, meta, way) {
    const value = get(preset, path)
    const reach = Number(REACHES.find(([start]) => path.startsWith(String(start)))?.[1] ?? REACH)
    const moved = atPlace(meta, clamp(placeOf(meta, value) + way * reach, 0, 1))
    // less than a step: left as the parent wrote it
    if (way !== 0 && Math.abs(moved - value) >= meta.step / 2) set(preset, path, moved)
}

/** One child as drawn. As many numbers are drawn at any strangeness: more of it takes
    each child further the same way. */
function drawn(parent, other, seed, strangeness) {
    const random = seededRandom(seed)
    const child = structuredClone(parent)
    if (other) cross(child, other, random)
    for (const path of WAKING) {
        const [chance, amount] = [random(), random()]
        if (chance < WAKE_CHANCE * strangeness ** 2) wake(child, path, amount)
    }
    const [least, most] = MOVE_CHANCES
    for (const [path, meta] of MOVED) {
        const [chance, way] = [random(), 2 * random() - 1]
        if (chance < least + (most - least) * strangeness && isHeard(child, path, meta)) {
            shift(child, path, meta, way * strangeness)
        }
    }
    for (const { path, values, chance } of LISTS) {
        const [draw, at] = [random(), Math.floor(random() * values.length)]
        if (draw < chance * strangeness && !isBypassed(child, groupOf(path))) set(child, path, values[at])
    }
    return child
}

/**
 * @param {object} family
 * @param {Record<string, any>} family.parent
 * @param {Record<string, any>|null} [family.other] the second parent
 * @param {number} family.strangeness how far from their parents the children are: 0 (the same) to 1
 * @param {number|string} family.seed which children of all those the parents could have
 * @param {(presets: Array<Record<string, any>>) => Promise<number[]>} measure how loud presets are
 * @returns {Promise<Array<Record<string, any>>>} the children, each as loud as its parent, as
 *   far as its volume allows. One that would be silent is less of a stranger, down to its parent.
 */
export async function breed({ parent: source, other: otherSource = null, strangeness, seed }, measure) {
    const parent = hydrate(source)
    const other = otherSource ? hydrate(otherSource) : null
    const family = JSON.stringify(parent)
    const far = clamp(toFiniteNumber(strangeness, 0), 0, 1)
    const [wanted] = await measure([parent])

    /** @type {Array<Record<string, any>>} */
    const children = Array.from({ length: CHILD_COUNT }, () => parent)
    let left = children.map((_, index) => index)
    for (const divisor of [1, 2, 4]) {
        const tried = left.map((index) => drawn(parent, other, `${seed}/${index}/${family}`, far / divisor))
        const levels = tried.length > 0 ? await measure(tried) : []
        tried.forEach((child, i) => {
            if (wanted >= SILENCE && levels[i] < SILENCE) return
            if (wanted >= SILENCE) {
                child.masterVolume = roundTo(clamp((child.masterVolume * wanted) / levels[i], MIN_VOLUME, 1), 0.01)
            }
            children[left[i]] = child
        })
        left = left.filter((index) => children[index] === parent)
    }
    return children
}
