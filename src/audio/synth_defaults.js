/**
 * What a synth preset plays where it says nothing. The voice and the editor both read
 * it, so the editor shows what is heard. A preset without oscillator, noise or
 * modulation has none: those groups are silent here. Two parts of a preset have no
 * default, for they change the sound as soon as they are there: the stages of its filter
 * envelope (it follows the amplitude's without them) and its second filter.
 */
const VCO = Object.freeze({ gain: 0, octave: 0, semitone: 0, detune: 0, wave: 'sine', width: 0.5 })
const LFO = Object.freeze({
    ...{ target: 'NOT', wave: 'sine', freq: 0, depth: 0, sync: 'off' },
    ...{ delay: 0, retrigger: false },
})

export const SYNTH_DEFAULTS = Object.freeze({
    masterVolume: 0.8,
    subGain: 0,
    vco1: Object.freeze({ ...VCO, subWave: 'sine' }),
    vco2: Object.freeze({ ...VCO, ring: 0, sync: 'off' }),
    vco3: VCO,
    filter: Object.freeze({ type: 'lowpass', freq: 1000, Q: 0.7, drive: 0, slope: 12 }),
    filterEnv: Object.freeze({ filterEnvelopeAmount: 0, invert: false, curve: 'linear' }),
    fm: Object.freeze({ amount: 0, algo: 0 }),
    lfo: LFO,
    lfo2: LFO,
    noise: Object.freeze({
        ...{ mix: 0, filterType: 'lowpass', filterFreq: 1000, filterQ: 0.7 },
        ...{ mode: 'white', rate: 8000 },
    }),
    envelope: Object.freeze({ attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.1 }),
    modEnvelope: Object.freeze({ attack: 0.01, decay: 0.1, sustain: 0, release: 0.1, target: 'off' }),
    pitchEnv: Object.freeze({ amount: 0, decay: 0.05 }),
    unison: Object.freeze({ count: 1, detune: 0, spread: 0 }),
    voice: Object.freeze({ mode: 'poly', glide: 0, accent: 0 }),
})
