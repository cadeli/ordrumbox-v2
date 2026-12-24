// src/ui/synth_editor/synth_editor_constants.js
// Shared constants for the SynthEditor sub-modules.

import { SYNTH_DEFAULTS } from '../../audio/synth_defaults.js'
import { MATRIX_TARGETS, modulationScale } from '../../audio/synth_patch.js'
import { TABLE_WAVES } from '../../audio/fx_values.js'
import { waveShape } from '../../audio/wavetables.js'

export { SYNTH_PARAM_META } from '../../audio/synth_params.js'

function drawnIcon(wave) {
    const points = Array.from(
        { length: 45 },
        (_, i) => `${1 + i / 2},${(7 - 5 * waveShape(wave, i / 45, 0.3)).toFixed(1)}`,
    )
    return `<svg viewBox="0 0 24 14"><polyline points="${points.join(' ')}" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>`
}

export const WAVE_ICONS = {
    sine: '<svg viewBox="0 0 24 14"><path d="M0 7 C3 7,3 1,6 1 C9 1,9 13,12 13 C15 13,15 1,18 1 C21 1,21 7,24 7" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    triangle:
        '<svg viewBox="0 0 24 14"><polyline points="0,12 6,2 12,12 18,2 24,12" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    sawtooth:
        '<svg viewBox="0 0 24 14"><polyline points="0,12 12,2 12,12 24,2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    square: '<svg viewBox="0 0 24 14"><polyline points="0,12 0,2 6,2 6,12 12,12 12,2 18,2 18,12 24,12 24,2" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    random: '<svg viewBox="0 0 24 14"><polyline points="1,7 4,2 7,12 10,4 13,10 16,3 19,11 22,5 24,7" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>',
    fold: drawnIcon('fold'),
    warp: drawnIcon('warp'),
    skew: drawnIcon('skew'),
    // named rather than drawn: a wavetable is only worked out when a note reads it
    ...Object.fromEntries(TABLE_WAVES.map((wave) => [wave, wave.slice(0, 3)])),
}

export const FILTER_ICONS = {
    lowpass:
        '<svg viewBox="0 0 24 14"><path d="M2 2 C8 2,14 12,22 12" fill="none" stroke="currentColor" stroke-width="1.5"/><line x1="2" y1="2" x2="2" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="2,2" opacity="0.4"/><line x1="22" y1="2" x2="22" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="2,2" opacity="0.4"/></svg>',
    highpass:
        '<svg viewBox="0 0 24 14"><path d="M2 12 C8 12,14 2,22 2" fill="none" stroke="currentColor" stroke-width="1.5"/><line x1="2" y1="2" x2="2" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="2,2" opacity="0.4"/><line x1="22" y1="2" x2="22" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="2,2" opacity="0.4"/></svg>',
    bandpass:
        '<svg viewBox="0 0 24 14"><path d="M2 12 C6 12,10 2,12 2 C14 2,18 12,22 12" fill="none" stroke="currentColor" stroke-width="1.5"/><line x1="2" y1="2" x2="2" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="2,2" opacity="0.4"/><line x1="22" y1="2" x2="22" y2="12" stroke="currentColor" stroke-width="1" stroke-dasharray="2,2" opacity="0.4"/></svg>',
}

export const FM_ALGO_ICONS = {
    0: '1',
    1: '2',
    2: '3',
    3: '4',
    4: '5',
}

export const FM_ALGO_LABELS = {
    0: '2→1',
    1: '3→1',
    2: '3→2→1',
    3: '2+3→1',
    4: '2↔1',
}

/** The sound a new preset starts from: one open oscillator. */
export const NEW_SYNTH_PRESET = {
    ...SYNTH_DEFAULTS,
    vco1: { ...SYNTH_DEFAULTS.vco1, gain: 1 },
    filter: { ...SYNTH_DEFAULTS.filter, freq: 400, Q: 1 },
    noise: { ...SYNTH_DEFAULTS.noise, filterType: 'highpass', filterQ: 1 },
    envelope: { attack: 0, decay: 0.12, sustain: 1, release: 0.05 },
    modEnvelope: { ...SYNTH_DEFAULTS.modEnvelope, attack: 0, decay: 0.12 },
}

export const MOD_ENV_TARGETS = [
    { value: 'off', label: 'Off' },
    { value: 'filter', label: 'Filter' },
    { value: 'pitch', label: 'Pitch' },
    { value: 'fm', label: 'FM' },
    { value: 'shape', label: 'Shape' },
]

/** What an LFO can move: every target of the matrix. */
export const SYNTH_LFO_TARGETS = MATRIX_TARGETS
export const SYNTH_GROUP_MERGE = {
    master: ['masterVolume', 'subGain'],
}
export const SYNTH_GROUP_LABELS = {
    scope: 'Scope',
    master: 'Master',
    filter: 'Flt',
    filterEnv: 'FltEnv',
    fm: 'FM',
    lfo: 'LFO1',
    envelope: 'Env',
    modEnvelope: 'ModEnv',
    pitchEnv: 'PitchEnv',
    filter2: 'Flt2',
    unison: 'Unison',
    voice: 'Voice',
    matrix: 'Matrix',
}
export const SYNTH_GROUP_ORDER = [
    'scope',
    'vco1',
    'vco2',
    'vco3',
    'fm',
    'unison',
    'filter',
    'filterEnv',
    'filter2',
    'lfo',
    'lfo2',
    'matrix',
    'noise',
    'master',
    'envelope',
    'pitchEnv',
    'voice',
    'modEnvelope',
]
export const VCO_RE = /^vco\d+$/i
export const LFO_RE = /^lfo\d*$/i

export const LFO_SYNC_OPTIONS = [
    { value: 'off', label: 'free' },
    { value: '1/1', label: '1/1' },
    { value: '1/2', label: '1/2' },
    { value: '1/4', label: '1/4' },
    { value: '1/8', label: '1/8' },
    { value: '1/16', label: '1/16' },
    { value: '1/8T', label: '1/8T' },
    { value: '1/16T', label: '1/16T' },
]

/** Waveform drawing uses a fixed sample buffer, allocated once. */
export const WAVE_BUFFER = new Float32Array(1024)

/** LFO target -> what a full depth moves its control by, in the control's unit. */
export const LFO_TARGET_SCALE = Object.fromEntries(
    SYNTH_LFO_TARGETS.filter((target) => target !== 'NOT').map((target) => [target, modulationScale(target)]),
)

/** Group card → draft flag holding its bypassed state. */
export const CARD_BYPASS_FLAGS = {
    noise: 'bypassNoise',
    filter: 'bypassFilter',
    filterEnv: 'bypassFilterEnv',
    envelope: 'bypassEnv',
    lfo: 'bypassLfo1',
    lfo2: 'bypassLfo2',
    fm: 'bypassFm',
    modEnvelope: 'bypassModEnv',
    pitchEnv: 'bypassPitchEnv',
    filter2: 'bypassFilter2',
}
Object.freeze(WAVE_ICONS)
Object.freeze(FILTER_ICONS)
Object.freeze(FM_ALGO_ICONS)
Object.freeze(FM_ALGO_LABELS)
Object.freeze(NEW_SYNTH_PRESET)
Object.freeze(SYNTH_GROUP_MERGE)
Object.freeze(SYNTH_GROUP_LABELS)
Object.freeze(LFO_TARGET_SCALE)
Object.freeze(CARD_BYPASS_FLAGS)
