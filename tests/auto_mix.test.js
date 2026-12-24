// The automatic mix, by what it does to the balance of a pattern.
import { describe, it, expect } from 'vitest'
import { autoMix, sampleLoudness } from '../src/logic/auto_mix.js'

const NAMES = ['KICK', 'SNARE', 'CLAP', 'CHH', 'OHH', 'BASS', 'PIANO']
const tracks = NAMES.map((name) => ({ name }))
const mixOf = (options) => Object.fromEntries(autoMix(tracks, options).map((mix, i) => [NAMES[i], mix]))

describe('autoMix', () => {
    it('leads with the kick, keeps the low end in the middle and spreads the rest', () => {
        const mix = mixOf()
        for (const name of NAMES.slice(1)) expect(mix.KICK.velocity).toBeGreaterThan(mix[name].velocity)
        expect([mix.KICK.pan, mix.BASS.pan, mix.SNARE.pan]).toEqual([0, 0, 0])
        expect(mix.CHH.pan * mix.OHH.pan).toBeLessThan(0)
        expect([mix.KICK.reverbSend, mix.BASS.reverbSend]).toEqual([0, 0])
        expect(mix.PIANO.reverbSend).toBeGreaterThan(0)
    })

    it('turns a loud sound down and a feeble one up, which does not sink the kick', () => {
        const loudHat = mixOf({ loudnessOf: ({ name }) => (name === 'CHH' ? 0.4 : 0.2) })
        expect(loudHat.CHH.velocity).toBeLessThan(mixOf().CHH.velocity)
        const feebleBass = mixOf({ loudnessOf: ({ name }) => (name === 'BASS' ? 0.02 : 0.2) })
        expect(feebleBass.BASS.velocity).toBe(1)
        expect(feebleBass.KICK.velocity).toBeGreaterThanOrEqual(0.6)
    })

    it('follows the style: echo in reggae, saturation in rock', () => {
        const [reggae, rock] = ['reggae', 'rock'].map((genre) => mixOf({ genre }))
        expect(reggae.PIANO.echoSend).toBeGreaterThan(rock.PIANO.echoSend)
        expect(rock.KICK.saturationSend).toBeGreaterThan(reggae.KICK.saturationSend)
    })

    it('mixes a pattern without any track', () => {
        expect(autoMix([])).toEqual([])
    })
})

describe('sampleLoudness', () => {
    it('is the level of the loudest moment, not of the silence after it', () => {
        const samples = new Float32Array(44100)
        samples.fill(0.5, 0, 4410)
        expect(sampleLoudness({ sampleRate: 44100, getChannelData: () => samples })).toBeCloseTo(0.5)
    })
})
