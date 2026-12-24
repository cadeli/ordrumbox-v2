/**
 * The numeric controls of a synth preset: their range, step and unit, the same as in the
 * Rust app. The editor draws its knobs from them, and breeding moves presets within them.
 */
const amount = { min: 0, max: 1, step: 0.01, unit: '' }
const frequency = { min: 20, max: 20000, step: 1, unit: 'Hz', scale: 'log' }
const resonance = { min: 0.1, max: 24, step: 0.1, unit: '' }
const lfoRate = { min: 0.01, max: 100, step: 0.01, unit: 'Hz', scale: 'log' }
const seconds = (max) => ({ min: 0.001, max, step: 0.001, unit: 's', scale: 'log' })
const width = { min: 0.02, max: 0.98, step: 0.01, unit: '' }

const vco = (name) => ({
    [`${name}.gain`]: amount,
    [`${name}.octave`]: { min: -4, max: 4, step: 1, unit: 'oct' },
    [`${name}.semitone`]: { min: -12, max: 12, step: 1, unit: 'st', label: 'semi' },
    [`${name}.detune`]: { min: -100, max: 100, step: 1, unit: 'ct' },
    [`${name}.width`]: width,
})
const adsr = (name) => ({
    [`${name}.attack`]: seconds(2),
    [`${name}.decay`]: seconds(4),
    [`${name}.sustain`]: amount,
    [`${name}.release`]: seconds(4),
})

/** Lines of the modulation matrix. */
const MATRIX_LINES = Array.from({ length: 11 }, (_, i) => i + 1)

/** @type {Record<string, {min: number, max: number, step: number, unit: string, label?: string, scale?: string}>} */
export const SYNTH_PARAM_META = Object.freeze({
    masterVolume: amount,
    subGain: amount,
    ...vco('vco1'),
    ...vco('vco2'),
    'vco2.ring': amount,
    ...vco('vco3'),
    'filter.freq': frequency,
    'filter.Q': resonance,
    'filter.drive': amount,
    'filter.slope': { min: 12, max: 24, step: 12, unit: 'dB' },
    'filterEnv.filterEnvelopeAmount': { ...amount, label: 'Env' },
    ...adsr('filterEnv'),
    'filter2.freq': frequency,
    'filter2.Q': resonance,
    'filter2.balance': amount,
    'lfo.freq': lfoRate,
    'lfo.depth': amount,
    'lfo.delay': { min: 0, max: 4, step: 0.01, unit: 's' },
    'lfo2.freq': lfoRate,
    'lfo2.depth': amount,
    'lfo2.delay': { min: 0, max: 4, step: 0.01, unit: 's' },
    'noise.mix': amount,
    'noise.filterFreq': frequency,
    'noise.filterQ': resonance,
    'noise.rate': { min: 100, max: 32000, step: 1, unit: 'Hz', scale: 'log' },
    'fm.amount': { ...amount, label: 'FM' },
    'fm.algo': { min: 0, max: 4, step: 1, unit: '', label: 'Algo' },
    'unison.count': { min: 1, max: 8, step: 1, unit: '', label: 'Layers' },
    'unison.detune': { min: 0, max: 100, step: 1, unit: 'ct' },
    'unison.spread': amount,
    ...adsr('envelope'),
    ...adsr('modEnvelope'),
    'pitchEnv.amount': { min: -48, max: 48, step: 1, unit: 'st' },
    'pitchEnv.decay': { min: 0.005, max: 1, step: 0.001, unit: 's', scale: 'log' },
    'voice.glide': { min: 0, max: 2, step: 0.001, unit: 's' },
    'voice.accent': amount,
    ...Object.fromEntries(
        MATRIX_LINES.map((n) => [`matrix.amount${n}`, { min: -1, max: 1, step: 0.01, unit: '', label: `Amount ${n}` }]),
    ),
})
