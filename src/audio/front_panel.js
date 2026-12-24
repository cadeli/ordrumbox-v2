/**
 * The few settings of a synth preset that the Sound view shows, with the rules of the
 * Rust app's front panel (`editors/front_panel.rs`, `synth_model/octave.rs`): how each
 * reads when the preset does not say it, and what else moves when it is set.
 */
import { clamp, toFiniteNumber } from '../core/numbers.js'
import { OSC_WAVES } from './fx_values.js'
import { SYNTH_DEFAULTS } from './synth_defaults.js'
import { SYNTH_PARAM_META } from './synth_params.js'

export const FRONT_WAVE = 'vco1.wave'
/** The octave of the whole preset: the other oscillators follow the first. */
export const PRESET_OCTAVE = 'vco1.octave'

const OSCILLATORS = ['vco1', 'vco2', 'vco3']
const STAGES = ['attack', 'decay', 'sustain', 'release']
const ENV_AMOUNT = 'filterEnv.filterEnvelopeAmount'
/** What opens the filter once a stage of its envelope is set, when nothing did. */
const IMPLICIT_ENV_AMOUNT = 0.5

/** @param {any} preset @param {string} path */
const read = (preset, path) => path.split('.').reduce((value, key) => value?.[key], preset)

/** @param {any} preset @param {string} group @param {object} settings */
const withGroup = (preset, group, settings) => ({ ...preset, [group]: { ...preset[group], ...settings } })

/** The stages the filter envelope plays without its own: those of the amplitude, down to nothing. */
function followedStages(preset) {
    const { attack, decay, release } = { ...SYNTH_DEFAULTS.envelope, ...preset.envelope }
    return { attack, decay, sustain: 0, release }
}

/** Presets of the first releases keep the amount with the filter. */
const envAmountOf = (preset) => toFiniteNumber((preset.filterEnv ?? preset.filter)?.filterEnvelopeAmount, 0)

/**
 * What a setting plays, said by the preset or not.
 * @param {Record<string, any>} preset
 * @param {string} path
 * @returns {number}
 */
export function frontValue(preset, path) {
    if (path === ENV_AMOUNT) return envAmountOf(preset)
    const [group, stage] = path.split('.')
    if (group === 'filterEnv' && read(preset, path) === undefined) return followedStages(preset)[stage]
    return toFiniteNumber(read(preset, path), read(SYNTH_DEFAULTS, path))
}

/** @param {Record<string, any>} preset @returns {string} */
export function frontWave(preset) {
    const wave = read(preset, FRONT_WAVE)
    return OSC_WAVES.includes(wave) ? wave : SYNTH_DEFAULTS.vco1.wave
}

/**
 * The preset with one setting changed; the original is left as it is.
 * @param {Record<string, any>} preset
 * @param {string} path
 * @param {number|string} value a wave name for FRONT_WAVE, else a number
 * @returns {Record<string, any>}
 */
export function withFrontValue(preset, path, value) {
    const [group, key] = path.split('.')
    if (path === FRONT_WAVE) return withGroup(preset, group, { [key]: value })

    const { min, max } = SYNTH_PARAM_META[path]
    if (path === PRESET_OCTAVE) {
        const shift = clamp(Math.round(Number(value)), min, max) - frontValue(preset, path)
        return OSCILLATORS.reduce((changed, name) => {
            const octave = toFiniteNumber(preset[name]?.octave, 0) + shift
            return withGroup(changed, name, { octave: clamp(octave, min, max) })
        }, preset)
    }

    const settings = { [key]: clamp(Number(value), min, max) }
    if (group !== 'filterEnv') return withGroup(preset, group, settings)
    if (path === ENV_AMOUNT) return withGroup(preset, group, settings)
    // a stage of its own: the envelope stops following the other one, and must be heard
    const hasStages = STAGES.some((stage) => preset.filterEnv?.[stage] !== undefined)
    const { bypassFilterEnv: _off, ...enabled } = preset
    return withGroup(enabled, group, {
        ...(hasStages ? {} : followedStages(preset)),
        filterEnvelopeAmount: envAmountOf(preset) || IMPLICIT_ENV_AMOUNT,
        ...settings,
    })
}
