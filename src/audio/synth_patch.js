/**
 * What the synth worklet plays a note with: a preset and a note, resolved into numbers.
 * Port of the Rust app's `synth_patch` (`ordrumbox-engine/src/synth_preset/patch.rs`), so
 * a preset sounds the same in both. A preset is free-form JSON, read leniently: what is
 * missing or unknown plays as SYNTH_DEFAULTS has it.
 */
import { C3_FREQ, MIN_NOTE_RATIO } from '../core/constants.js'
import { toFiniteNumber } from '../core/numbers.js'
import { logger } from '../core/logger.js'
import { computeNoteRatio, syncToHz } from './math.js'
import { ALL_FILTER_TYPES, OSC_WAVES, WAVE_TYPES } from './fx_values.js'
import { SYNTH_DEFAULTS } from './synth_defaults.js'
import { MATRIX_SIZE, withoutLegacyModulation } from './legacy_modulation.js'

export const VOICE_MODES = ['poly', 'mono', 'legato']
export const NOISE_MODES = ['white', 'long', 'short']
export const SUB_WAVES = ['sine', 'triangle', 'square']
export const FILTER_ENV_CURVES = ['linear', 'octaves']
export const FILTER2_ROUTINGS = ['serial', 'parallel']
export const OSC2_SYNCS = ['off', 'vco1']
export const MATRIX_SOURCES = ['off', 'lfo1', 'lfo2', 'env', 'modEnv', 'velocity', 'key', 'random']

/** What the matrix can move: [the worklet's slot, what a full amount adds there]. */
const SLOTS = {
    'filter.freq': [0, 1000],
    'vco1.detune': [1, 100],
    'vco2.detune': [2, 100],
    'vco3.detune': [3, 100],
    'vco1.octave': [1, 1200],
    'vco2.octave': [2, 1200],
    'vco3.octave': [3, 1200],
    masterVolume: [4, 1],
    'vco1.gain': [5, 1],
    'vco2.gain': [6, 1],
    'vco3.gain': [7, 1],
    'filterEnv.filterEnvelopeAmount': [8, 1],
    'filter.filterEnvelopeAmount': [8, 1],
    'filter.Q': [9, 24],
    'noise.mix': [10, 1],
    subGain: [11, 1],
    'filter.drive': [12, 1],
    'noise.filterFreq': [13, 10000],
    'noise.filterQ': [14, 24],
    'fm.amount': [15, 1],
    'fm.algo': [16, 1],
    'envelope.attack': [17, 0.25],
    'envelope.decay': [18, 0.5],
    'envelope.sustain': [19, 0.5],
    'envelope.release': [20, 0.25],
    'modEnvelope.attack': [21, 0.25],
    'modEnvelope.decay': [22, 0.5],
    'modEnvelope.sustain': [23, 0.5],
    'modEnvelope.release': [24, 0.25],
    'vco1.width': [25, 0.5],
    'vco2.width': [26, 0.5],
    'vco3.width': [27, 0.5],
    'noise.rate': [28, 8000],
    'pitchEnv.amount': [29, 24],
    'pitchEnv.decay': [30, 0.25],
    'vco2.ring': [31, 1],
    'filter2.freq': [32, 1000],
    'filter2.balance': [33, 1],
}
/** Targets read where they are used, from the envelopes of that very sample. */
const LATE_SLOTS = { 'filter.open': 0, pitch: 1, 'fm.boost': 2, shape: 3 }

/** Every target of the matrix, "off" first. */
export const MATRIX_TARGETS = [
    'NOT',
    ...Object.keys(SLOTS).filter((target) => target !== 'filter.filterEnvelopeAmount'),
    ...Object.keys(LATE_SLOTS),
]

/**
 * What a full depth moves a control by, in the control's own unit.
 * @param {string} target
 */
export function modulationScale(target) {
    if (target in LATE_SLOTS) return 1
    const scale = SLOTS[target]?.[1] ?? 0
    return target.endsWith('.octave') ? scale / 1200 : scale
}

/** Warns once per unknown value: an import or a typo. */
const warned = new Set()
function indexIn(names, value, fallback, label) {
    if (value == null) return Math.max(0, names.indexOf(fallback))
    const index = names.indexOf(value)
    if (index >= 0) return index
    if (!warned.has(`${label}:${value}`)) {
        warned.add(`${label}:${value}`)
        logger.warn('SynthPatch', `Unknown ${label} "${value}", "${names[0]}" plays`)
    }
    return 0
}

/** Bounds a value without clamp()'s warning: an attack of 0 is normal in a preset. */
const within = (value, min, max) => Math.min(max, Math.max(min, value))
const level = (value, fallback = 0) => within(toFiniteNumber(value, fallback), 0, 1)

/** The synth against a kit sample: -3 dB, the peak kit samples are normalised to. */
const SYNTH_TRIM = 0.7079457843841379
const ACCENT_LEVEL = 0.5
const VELOCITY_ACCENT = 1.25
const ACCENT_VELOCITY = 0.5

/** The level a note peaks at: the sources mixed never sound louder together than one alone. */
function peakLevel(preset, gains, velocity, accent) {
    const noiseMix = preset.bypassNoise ? 0 : level(preset.noise?.mix)
    const totalGain = gains.reduce((sum, gain) => sum + gain, 0)
    const mixGain = totalGain * (1 - noiseMix) + noiseMix
    const mixed = velocity * (mixGain > 0.001 ? 1 / mixGain : 1)
    const velocityAccent = mixed > ACCENT_VELOCITY ? VELOCITY_ACCENT : 1
    const master = level(preset.masterVolume, SYNTH_DEFAULTS.masterVolume)
    return mixed * master * velocityAccent * (1 + ACCENT_LEVEL * accent * velocity) * SYNTH_TRIM
}

/** @returns {[number, number, number, number]} */
function adsr(envelope, fallback) {
    return [
        within(toFiniteNumber(envelope?.attack, fallback.attack), 0.003, 2),
        within(toFiniteNumber(envelope?.decay, fallback.decay), 0, 4),
        level(envelope?.sustain, fallback.sustain),
        within(toFiniteNumber(envelope?.release, fallback.release), 0.008, 4),
    ]
}

/** The filter's own envelope; null when it follows the attack and decay of the amplitude. */
function filterAdsr(filterEnv, [attack, decay, , release]) {
    const stages = ['attack', 'decay', 'sustain', 'release']
    if (!stages.some((stage) => filterEnv?.[stage] !== undefined)) return null
    return [
        within(toFiniteNumber(filterEnv.attack, attack), 0, 2),
        within(toFiniteNumber(filterEnv.decay, decay), 0, 4),
        level(filterEnv.sustain, 0),
        within(toFiniteNumber(filterEnv.release, release), 0, 4),
    ]
}

function synthLfo(lfo, bpm) {
    return {
        wave: indexIn(WAVE_TYPES, lfo?.wave, 'sine', 'LFO wave'),
        freq: Math.max(0, syncToHz(lfo?.sync, bpm) ?? toFiniteNumber(lfo?.freq, 0)),
        delay: within(toFiniteNumber(lfo?.delay, 0), 0, 4),
        isRetriggered: lfo?.retrigger === true,
    }
}

function filter2(preset) {
    const filter = preset.filter2
    if (preset.bypassFilter2 || !filter || typeof filter !== 'object') return null
    return {
        type: indexIn(ALL_FILTER_TYPES, filter.type, 'highpass', 'second filter type'),
        freq: toFiniteNumber(filter.freq, 100),
        q: toFiniteNumber(filter.Q, 0.7),
        isParallel: filter.routing === 'parallel',
        balance: level(filter.balance, 0.5),
    }
}

function routesOf(matrix) {
    const routes = []
    const lateRoutes = []
    for (let n = 1; n <= MATRIX_SIZE; n++) {
        const source = indexIn(MATRIX_SOURCES, matrix[`source${n}`], 'off', 'matrix source')
        const amount = within(toFiniteNumber(matrix[`amount${n}`], 0), -1, 1)
        const target = matrix[`target${n}`] ?? 'NOT'
        if (source === 0 || amount === 0 || target === 'NOT') continue
        if (target in LATE_SLOTS) lateRoutes.push([source, LATE_SLOTS[target], amount])
        else if (target in SLOTS) routes.push([source, SLOTS[target][0], amount * SLOTS[target][1]])
        else indexIn(MATRIX_TARGETS, target, 'NOT', 'modulation target')
    }
    return { routes, lateRoutes }
}

const oscFrequency = (vco, ratio) => {
    if (!vco || typeof vco !== 'object') return 0
    const octave = within(toFiniteNumber(vco.octave, 0), -4, 4)
    const semitone = within(toFiniteNumber(vco.semitone, 0), -12, 12)
    return C3_FREQ * ratio * 2 ** (octave + semitone / 12)
}

/** The voice mode of a preset: a note of a "mono" or "legato" one plays over the one before. */
export const voiceModeOf = (preset) => indexIn(VOICE_MODES, preset?.voice?.mode, 'poly', 'voice mode')

/**
 * @param {Record<string, any>} source - the preset
 * @param {{ratio?: number, velocity?: number, pan?: number, bpm?: number}} note
 */
export function synthPatch(source, note = {}) {
    const preset = withoutLegacyModulation(source)
    const { filter, noise, fm, voice, unison, pitchEnv } = preset
    const bpm = toFiniteNumber(note.bpm, 120)
    const ratio = Math.max(MIN_NOTE_RATIO, computeNoteRatio(note.ratio))
    const velocity = level(note.velocity, 0.8)
    const accent = level(voice?.accent)

    const vcos = [preset.vco1, preset.vco2, preset.vco3]
    const oscOff = [preset.bypassVco1, preset.bypassVco2, preset.bypassVco3].map((flag) => flag === true)
    const gains = vcos.map((vco, n) => (oscOff[n] ? 0 : level(vco?.gain)))
    const waves = vcos.map((vco) => OSC_WAVES[indexIn(OSC_WAVES, vco?.wave, 'sine', 'wave')])

    const envelope = adsr(preset.envelope, SYNTH_DEFAULTS.envelope)
    const filterEnv = preset.filterEnv ?? filter
    const filterEnvAmount = level(filterEnv?.filterEnvelopeAmount)
    const { routes, lateRoutes } = routesOf(preset.matrix)

    return {
        waves,
        freq: vcos.map((vco) => oscFrequency(vco, ratio)),
        gain: gains,
        detune: vcos.map((vco) => toFiniteNumber(vco?.detune, 0)),
        wave: waves.map((wave) => OSC_WAVES.indexOf(wave)),
        width: vcos.map((vco) => level(vco?.width, 0.5)),
        oscOff,
        ring: level(preset.vco2?.ring),
        isSynced: preset.vco2?.sync === 'vco1',
        subGain: level(preset.subGain),
        subWave: OSC_WAVES.indexOf(SUB_WAVES[indexIn(SUB_WAVES, preset.vco1?.subWave, 'sine', 'sub wave')]),

        noiseMix: level(noise?.mix),
        noiseMode: indexIn(NOISE_MODES, noise?.mode, 'white', 'noise mode'),
        noiseRate: within(toFiniteNumber(noise?.rate, 8000), 100, 32000),
        noiseFilterType: indexIn(
            ALL_FILTER_TYPES,
            noise?.filterType,
            SYNTH_DEFAULTS.noise.filterType,
            'noise filter type',
        ),
        noiseFilterFreq: toFiniteNumber(noise?.filterFreq, SYNTH_DEFAULTS.noise.filterFreq),
        noiseFilterQ: toFiniteNumber(noise?.filterQ, SYNTH_DEFAULTS.noise.filterQ),

        filterType: indexIn(ALL_FILTER_TYPES, filter?.type, 'lowpass', 'filter type'),
        filterFreq: toFiniteNumber(filter?.freq, SYNTH_DEFAULTS.filter.freq),
        filterQ: toFiniteNumber(filter?.Q, SYNTH_DEFAULTS.filter.Q),
        isSteep: toFiniteNumber(filter?.slope, 12) >= 18,
        drive: toFiniteNumber(filter?.drive, 0),
        // an accented note opens the filter further
        filterEnvAmount: filterEnvAmount + (1 - filterEnvAmount) * accent * velocity,
        filterAdsr: filterAdsr(preset.filterEnv, envelope),
        isFilterEnvInverted: preset.filterEnv?.invert === true,
        isFilterEnvInOctaves: preset.filterEnv?.curve === 'octaves',
        filter2: filter2(preset),

        envelope,
        modEnvelope: adsr(preset.modEnvelope, SYNTH_DEFAULTS.modEnvelope),
        pitchEnv: {
            amount: within(toFiniteNumber(pitchEnv?.amount, 0), -48, 48),
            decay: within(toFiniteNumber(pitchEnv?.decay, 0.05), 0.005, 1),
        },
        lfos: [synthLfo(preset.lfo, bpm), synthLfo(preset.lfo2, bpm)],
        fmAmount: level(fm?.amount),
        fmAlgorithm: within(Math.round(toFiniteNumber(fm?.algo, 0)), 0, 4),
        routes,
        lateRoutes,

        unisonCount: within(Math.round(toFiniteNumber(unison?.count, 1)), 1, 8),
        unisonDetune: within(toFiniteNumber(unison?.detune, 0), 0, 100),
        unisonSpread: level(unison?.spread),
        voiceMode: voiceModeOf(preset),
        glide: within(toFiniteNumber(voice?.glide, 0), 0, 2),

        bypass: {
            noise: preset.bypassNoise === true,
            filter: preset.bypassFilter === true,
            env: preset.bypassEnv === true,
            lfos: [preset.bypassLfo1 === true, preset.bypassLfo2 === true],
            fm: preset.bypassFm === true,
            modEnv: preset.bypassModEnv === true,
            filterEnv: preset.bypassFilterEnv === true,
            pitchEnv: preset.bypassPitchEnv === true,
        },

        peak: peakLevel(preset, gains, velocity, accent),
        pan: within(toFiniteNumber(note.pan, 0), -1, 1),
        velocity,
        key: within(Math.log2(ratio) / 2, -1, 1),
    }
}
