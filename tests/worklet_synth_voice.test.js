// What a synth preset sounds like: the real voice drives the real worklet processor.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { OSC_WAVES } from '../src/audio/fx_values.js'
import { MATRIX_TARGETS } from '../src/audio/synth_patch.js'
import { PLAIN, difference, pitchOf, playSynth, rms } from './helpers/synth_note.js'

const presets = JSON.parse(readFileSync('assets/data/synth_presets.json', 'utf8'))
const NOTE = pitchOfPlain()
async function pitchOfPlain() {
    return pitchOf((await playSynth(PLAIN)).left, 0.1, 0.4)
}
const left = async (preset, options) => (await playSynth({ ...PLAIN, ...preset }, options)).left

describe('shipped presets', () => {
    it('all sound, without a click out of range nor a broken sample', async () => {
        for (const [name, preset] of Object.entries(presets)) {
            const { left: l, right: r } = await playSynth(preset, { seconds: 0.25 })
            const peak = Math.max(...[l, r].map((side) => side.reduce((max, v) => Math.max(max, Math.abs(v)), 0)))
            expect(l.every(Number.isFinite) && r.every(Number.isFinite), name).toBe(true)
            expect(peak, name).toBeGreaterThan(0.001)
            expect(peak, name).toBeLessThan(4)
        }
    }, 60_000)
})

describe('oscillators', () => {
    it('follow the note, the octave, the semitones and the detune', async () => {
        const note = await NOTE
        expect(pitchOf(await left({}, { ratio: 1.5 }), 0.1, 0.4) / note).toBeCloseTo(1.5, 2)
        const tuned = await left({ vco1: { gain: 1, wave: 'sine', octave: 1, semitone: 7, detune: 50 } })
        expect(pitchOf(tuned, 0.1, 0.4) / note).toBeCloseTo(2 ** (1 + 7.5 / 12), 2)
    })

    it('each wave has a sound of its own', async () => {
        const played = []
        for (const wave of OSC_WAVES) played.push(await left({ vco1: { gain: 1, wave, width: 0.3 } }))
        for (let i = 0; i < played.length; i++) {
            expect(rms(played[i]), OSC_WAVES[i]).toBeGreaterThan(0.01)
            for (let j = 0; j < i; j++) {
                expect(difference(played[i], played[j]), `${OSC_WAVES[i]} / ${OSC_WAVES[j]}`).toBeGreaterThan(0.01)
            }
        }
    })

    it('add up, and a preset without any is silent', async () => {
        const second = await left({ vco1: { gain: 0 }, vco2: { gain: 0.5, wave: 'square' } })
        expect(rms(second)).toBeGreaterThan(0.01)
        const both = await left({ vco2: { gain: 0.5, wave: 'square' } })
        expect(difference(both, await left({}))).toBeGreaterThan(0.1)
        expect(rms(await left({ vco1: { gain: 0 } }))).toBe(0)
    })

    it('the noise is heard, and draws the same numbers at each export', async () => {
        const noise = { vco1: { gain: 0 }, noise: { mix: 0.5, filterFreq: 8000 } }
        const first = await left(noise)
        expect(rms(first)).toBeGreaterThan(0.005)
        expect(await left(noise)).toEqual(first)
        expect(rms(await left({ ...noise, bypassNoise: true }))).toBe(0)
    })

    it('unison spreads its layers over both sides', async () => {
        const saw = { ...PLAIN, vco1: { gain: 1, wave: 'sawtooth' } }
        const one = await playSynth(saw)
        expect(one.left).toEqual(one.right)
        const many = await playSynth({ ...saw, unison: { count: 5, detune: 20, spread: 1 } })
        expect(difference(many.left, many.right)).toBeGreaterThan(0.1)
    })

    it('frequency modulation changes the sound, each way of its own', async () => {
        const voices = { vco2: { gain: 0.5, octave: 1 }, vco3: { gain: 0.5, octave: 2 } }
        const plain = await left({ ...voices, fm: { amount: 0.6 }, bypassFm: true })
        const played = []
        for (const algo of [0, 1, 2, 3, 4]) played.push(await left({ ...voices, fm: { amount: 0.6, algo } }))
        for (const [i, one] of played.entries()) {
            expect(difference(plain, one)).toBeGreaterThan(0.01)
            for (const other of played.slice(0, i)) expect(difference(one, other)).toBeGreaterThan(0.01)
        }
    })
})

describe('envelopes', () => {
    it('the attack rises, the decay falls to the sustain, the release ends the note', async () => {
        const envelope = { attack: 0.1, decay: 0.1, sustain: 0.3, release: 0.1 }
        const { left: signal, isDone } = await playSynth(
            { ...PLAIN, envelope },
            { note: { lengthSteps: 3 }, seconds: 0.8 },
        )
        const peak = rms(signal, 0.09, 0.11)
        expect(rms(signal, 0, 0.03)).toBeLessThan(peak * 0.5)
        expect(rms(signal, 0.28, 0.37) / peak).toBeGreaterThan(0.2)
        expect(rms(signal, 0.28, 0.37) / peak).toBeLessThan(0.45)
        expect(rms(signal, 0.65, 0.8)).toBeLessThan(0.001)
        expect(isDone).toBe(true)
    })

    it('a softer note is quieter', async () => {
        expect(rms(await left({}, { note: { velocity: 0.4 } }))).toBeLessThan(rms(await left({})) * 0.7)
    })

    it('the pitch envelope, or the former pitch punch, starts high and comes back', async () => {
        const note = await NOTE
        for (const sweep of [{ pitchEnv: { amount: 24, decay: 0.1 } }, { pitchPunch: 1 }]) {
            const signal = await left(sweep)
            expect(pitchOf(signal, 0, 0.03)).toBeGreaterThan(note * 1.5)
            expect(pitchOf(signal, 0.35, 0.5) / note).toBeCloseTo(1, 1)
        }
    })

    it('the filter envelope opens the filter', async () => {
        const dark = {
            vco1: { gain: 1, wave: 'sawtooth' },
            bypassFilter: false,
            filter: { type: 'lowpass', freq: 200, Q: 1 },
        }
        const opened = { ...dark, filterEnv: { filterEnvelopeAmount: 1, sustain: 1 } }
        const closed = await left(dark)
        expect(difference(closed, await left(opened))).toBeGreaterThan(0.02)
        expect(difference(closed, await left({ ...opened, bypassFilterEnv: true }))).toBe(0)
    })
})

describe('modulation', () => {
    it('an LFO moves the pitch, whether it says its target or a line of the matrix does', async () => {
        const lfo = { wave: 'square', freq: 2 }
        const byTarget = await left({ lfo: { ...lfo, target: 'vco1.octave', depth: 1 } })
        const byMatrix = await left({ lfo, matrix: { source1: 'lfo1', target1: 'vco1.octave', amount1: 1 } })
        expect(byMatrix).toEqual(byTarget)
        const halves = [pitchOf(byTarget, 0.01, 0.12), pitchOf(byTarget, 0.14, 0.36)].sort((a, b) => a - b)
        expect(halves[1] / halves[0]).toBeGreaterThan(1.5)
    })

    it('every target of the matrix is heard', async () => {
        const rich = {
            ...PLAIN,
            ...{ masterVolume: 0.6, subGain: 0.3, bypassFilter: false },
            vco1: { gain: 0.5, wave: 'square', width: 0.4 },
            vco2: { gain: 0.4, wave: 'square', octave: 1, width: 0.4, ring: 0.3 },
            vco3: { gain: 0.4, wave: 'square', octave: -1, width: 0.4 },
            filter: { type: 'lowpass', freq: 1500, Q: 3, drive: 0.3 },
            filterEnv: { filterEnvelopeAmount: 0.4, attack: 0.05, decay: 0.1, sustain: 0.4, release: 0.1 },
            filter2: { type: 'highpass', freq: 300, Q: 2, balance: 0.5, routing: 'parallel' },
            fm: { amount: 0.3, algo: 0 },
            noise: { mix: 0.3, filterFreq: 3000, mode: 'short', rate: 6000 },
            envelope: { attack: 0.05, decay: 0.1, sustain: 0.5, release: 0.1 },
            modEnvelope: { attack: 0.05, decay: 0.1, sustain: 0.5, release: 0.1 },
            pitchEnv: { amount: 12, decay: 0.1 },
            unison: { count: 3, detune: 15, spread: 0.5 },
            lfo: { wave: 'sine', freq: 7 },
            lfo2: { wave: 'triangle', freq: 3 },
        }
        const matrix = {
            ...{ source1: 'lfo2', target1: 'vco1.detune', amount1: 0.3 },
            ...{ source2: 'modEnv', target2: 'vco2.detune', amount2: 0.3 },
        }
        const options = { note: { lengthSteps: 2 }, seconds: 0.4 }
        const plain = (await playSynth({ ...rich, matrix }, options)).left
        const silent = []
        for (const target of MATRIX_TARGETS.filter((name) => name !== 'NOT')) {
            const routed = { ...matrix, source3: 'lfo1', target3: target, amount3: 1 }
            const signal = (await playSynth({ ...rich, matrix: routed }, options)).left
            if (!(difference(plain, signal) > 1e-4)) silent.push(target)
        }
        expect(silent).toEqual([])
    })
})

describe('the voice', () => {
    it('pans, and is cut by a stop', async () => {
        const { left: l, right: r } = await playSynth(PLAIN, { pan: -1 })
        expect(rms(r)).toBeLessThan(rms(l) * 0.05)

        const { left: cut } = await playSynth(PLAIN, { actions: [[0.2, (voice) => voice.stop(0.2)]] })
        expect(rms(cut, 0.1, 0.2)).toBeGreaterThan(0.01)
        expect(rms(cut, 0.3, 0.5)).toBeLessThan(0.001)
    })

    it('takes an edit of its preset while it plays', async () => {
        const louder = { ...PLAIN, masterVolume: 0.2 }
        const signal = (await playSynth(PLAIN, { actions: [[0.25, (voice) => voice.updateGeneratedSound(louder)]] }))
            .left
        expect(rms(signal, 0.35, 0.5)).toBeLessThan(rms(signal, 0.1, 0.2) * 0.4)
    })

    it('glides from one note of a legato preset to the next', async () => {
        const preset = { ...PLAIN, voice: { mode: 'legato', glide: 0.2 } }
        const next = { fpitch: 2, pan: 0, track: { stepsPerBeat: 4 }, note: { velocity: 1, lengthSteps: 8 } }
        const signal = (
            await playSynth(preset, {
                seconds: 0.8,
                actions: [[0.2, (voice) => voice.playOver(next, 0.2, preset, 'P')]],
            })
        ).left
        const note = await NOTE
        expect(pitchOf(signal, 0.05, 0.18) / note).toBeCloseTo(1, 1)
        const middle = pitchOf(signal, 0.24, 0.3) / note
        expect(middle).toBeGreaterThan(1.05)
        expect(middle).toBeLessThan(1.95)
        expect(pitchOf(signal, 0.6, 0.8) / note).toBeCloseTo(2, 1)
    })
})
