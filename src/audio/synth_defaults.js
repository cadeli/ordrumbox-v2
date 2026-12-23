/**
 * What a synth preset plays where it says nothing. The voice and the editor both read
 * it, so the editor shows what is heard. A preset without oscillator, noise or
 * modulation has none: those groups are silent here.
 */
const VCO = Object.freeze({ gain: 0, octave: 0, detune: 0, wave: 'sine' })
const LFO = Object.freeze({ target: 'NOT', wave: 'sine', freq: 0, depth: 0, sync: 'off' })

export const SYNTH_DEFAULTS = Object.freeze({
    masterVolume: 0.8,
    subGain: 0,
    pitchPunch: 0,
    vco1: VCO,
    vco2: VCO,
    vco3: VCO,
    filter: Object.freeze({ type: 'lowpass', freq: 1000, Q: 0.7, drive: 0, slope: 12 }),
    filterEnv: Object.freeze({ filterEnvelopeAmount: 0 }),
    fm: Object.freeze({ amount: 0, algo: 0 }),
    lfo: LFO,
    lfo2: LFO,
    noise: Object.freeze({ mix: 0, filterType: 'lowpass', filterFreq: 1000, filterQ: 0.7 }),
    envelope: Object.freeze({ attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.1 }),
    modEnvelope: Object.freeze({ attack: 0.01, decay: 0.1, sustain: 0, release: 0.1, target: 'off' }),
})
