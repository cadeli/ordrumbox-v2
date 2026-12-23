/**
 * What the audio code makes heard, measured on the signal: filter curves, the sub
 * oscillator, the tuning of the notes and the swing.
 */
import { describe, it, expect } from 'vitest'
import STRIP_SOURCE from '../src/audio/worklets/processors/strip_source.js'
import SYNTH_VOICE_SOURCE from '../src/audio/worklets/processors/synth_voice_source.js'
import Player from '../src/audio/player.js'
import FlatNote from '../src/model/flat_note.js'
import { PLAYBACK_MODE, TICK } from '../src/core/constants.js'

const SAMPLE_RATE = 44100
const BLOCK = 128
const SECOND = Math.ceil(SAMPLE_RATE / BLOCK) * BLOCK

/** Runs a processor for one second. @returns {Float32Array} its left output */
function render(source, params, { input = null, onReady = () => {} } = {}) {
    let Processor
    class AudioWorkletProcessor {
        port = { onmessage: null, postMessage() {} }
    }
    const clock = { currentTime: 0, currentFrame: 0 }
    new Function('AudioWorkletProcessor', 'registerProcessor', 'sampleRate', 'clock', `with (clock) {${source}}`)(
        AudioWorkletProcessor,
        (_name, cls) => (Processor = cls),
        SAMPLE_RATE,
        clock,
    )
    const processor = new Processor()
    onReady(processor)
    const values = Object.fromEntries(
        Processor.parameterDescriptors.map(({ name, defaultValue }) => [
            name,
            new Float32Array([params[name] ?? defaultValue]),
        ]),
    )
    const result = new Float32Array(SECOND)
    for (let start = 0; start < SECOND; start += BLOCK) {
        clock.currentFrame = start
        clock.currentTime = start / SAMPLE_RATE
        const output = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
        const block = input?.subarray(start, start + BLOCK)
        processor.process(block ? [[block, block]] : [[]], [output], values)
        result.set(output[0], start)
    }
    return result
}

/** Level in dB of one frequency, over the second half of the signal. */
function levelAt(signal, freq) {
    let re = 0
    let im = 0
    const from = SECOND - SAMPLE_RATE / 2
    for (let i = from; i < SECOND; i++) {
        const angle = (2 * Math.PI * freq * i) / SAMPLE_RATE
        re += signal[i] * Math.cos(angle)
        im += signal[i] * Math.sin(angle)
    }
    return 20 * Math.log10((2 * Math.hypot(re, im)) / (SAMPLE_RATE / 2) + 1e-9)
}

const sine = (freq) => Float32Array.from({ length: SECOND }, (_, i) => Math.sin((2 * Math.PI * freq * i) / SAMPLE_RATE))

describe('track strip filter', () => {
    const LOWPASS = 0
    const HIGHPASS = 1
    const NOTCH = 3
    /** Gain in dB of the filter for a sine of this frequency. */
    const gain = (filterMode, freq, cutoff) =>
        levelAt(render(STRIP_SOURCE, { filterMode, cutoff, q: 0.707 }, { input: sine(freq) }), freq)

    it('cuts 12 dB per octave on the far side of the cutoff, and nothing on the near side', () => {
        // [mode, cutoff, octave step away from the passed side]
        for (const [mode, cutoff, octave] of [
            [HIGHPASS, 2000, 0.5],
            [LOWPASS, 200, 2],
        ]) {
            const passed = cutoff / octave ** 3
            const cut = cutoff * octave ** 3
            expect(gain(mode, passed, cutoff), `mode ${mode} passes ${passed} Hz`).toBeCloseTo(0, 0)
            const slope = gain(mode, cut, cutoff) - gain(mode, cut * octave, cutoff)
            expect(slope, `mode ${mode} slope`).toBeGreaterThan(11)
            expect(slope, `mode ${mode} slope`).toBeLessThan(13)
        }
        expect(gain(HIGHPASS, 100, 5000)).toBeLessThan(-65)
    })

    it('notch removes the cutoff frequency and keeps both sides', () => {
        expect(gain(NOTCH, 1000, 1000)).toBeLessThan(-50)
        expect(gain(NOTCH, 60, 1000)).toBeCloseTo(0, 0)
        expect(gain(NOTCH, 8000, 1000)).toBeCloseTo(0, 0)
    })
})

describe('synth voice', () => {
    const C = 220
    const HELD_SINE = {
        ...{ osc1Freq: C, osc1Wave: 0, osc1Gain: 1, osc2Gain: 0, osc3Gain: 0, noiseMix: 0 },
        ...{ attack: 0, decay: 0, sustain: 1, velocity: 1, master: 1, filterFreq: 20000 },
    }
    /** A held note of the first oscillator alone, a sine. */
    const note = (params) =>
        render(
            SYNTH_VOICE_SOURCE,
            { ...HELD_SINE, ...params },
            {
                onReady: ({ port }) => {
                    port.onmessage({ data: { type: 'trigger', startTime: 0 } })
                    port.onmessage({ data: { type: 'update', ...params } })
                },
            },
        )

    it('the sub oscillator plays a sine one octave below, and nothing else', () => {
        const signal = note({ osc1Gain: 0, subGain: 1 })
        const sub = levelAt(signal, C / 2)
        expect(sub).toBeGreaterThan(-12)
        expect(levelAt(signal, C)).toBeLessThan(sub - 50)
        const mean = signal.reduce((sum, v) => sum + v, 0) / signal.length
        expect(Math.abs(mean)).toBeLessThan(0.001)
    })

    it('the pitch punch starts two octaves high and is over after 60 ms', () => {
        const signal = note({ pitchPunch: 1 })
        /** Cycles between two times, counted on the rising zero crossings. */
        const cycles = (from, to) => {
            let count = 0
            for (let i = Math.round(from * SAMPLE_RATE) + 1; i < to * SAMPLE_RATE; i++) {
                if (signal[i - 1] <= 0 && signal[i] > 0) count++
            }
            return count
        }
        // the pitch falls exponentially from 4C to C: 3C / ln 4 on average
        const expected = ((C * 3) / Math.log(4)) * 0.06
        expect(Math.abs(cycles(0, 0.06) - expected)).toBeLessThanOrEqual(1.5)
        expect(Math.abs(cycles(0.1, 0.6) - C * 0.5)).toBeLessThanOrEqual(1)
    })

    it('the highpass cuts 12 dB per octave, twice as much on the 24 dB slope', () => {
        const filtered = (cutoff, filterSlope) =>
            levelAt(note({ filterType: 1, filterFreq: cutoff, filterQ: 0.707, filterSlope }), C)
        const slope12 = filtered(C * 8, 12) - filtered(C * 16, 12)
        const slope24 = filtered(C * 8, 24) - filtered(C * 16, 24)
        expect(Math.abs(slope12 - 12)).toBeLessThan(1)
        expect(Math.abs(slope24 - 24)).toBeLessThan(1)
    })
})

describe('notes sent to the voices', () => {
    /** Plays the off-beat note of a one-track pattern. */
    function playNote({ track = {}, note = {}, getBpm = () => 120 }) {
        const fullTrack = { name: 'BASS', pitch: 0, swingAmount: 0, swingResolution: 2, ...track }
        const flatNote = new FlatNote(0, fullTrack, { beat: 0, beatStep: 1, pitch: 0, ...note })
        const pattern = { beatCount: 4, tracks: [fullTrack] }
        const player = new Player({
            audioCtx: { currentTime: 0, sampleRate: SAMPLE_RATE },
            mixer: { channels: new Map(), masterGain: {}, isOffline: true },
            sounds: {},
            generatedSounds: {},
            patterns: [pattern],
            getSelectedPatternIdx: () => 0,
            getPlaybackMode: () => PLAYBACK_MODE.PATTERN,
            computeFlatNotes: () => new Map(),
            getFlatNotes: () => new Map([[8, [flatNote]]]),
            TICK,
            getBpm,
            isOffline: true,
        })
        const times = []
        player.sound.play = async (_note, time) => times.push(time)
        return { flatNote, play: () => player.playNotes(8, 0), times }
    }

    it('every semitone is in tune', async () => {
        for (let pitch = -36; pitch <= 36; pitch++) {
            const { flatNote, play } = playNote({ track: { pitch: 5 }, note: { pitch: pitch - 5 } })
            await play()
            expect(1200 * Math.log2(flatNote.fpitch), `${pitch} semitones, in cents`).toBeCloseTo(pitch * 100, 3)
        }
    })

    it('the swing follows a tempo changed while the pattern plays', async () => {
        let bpm = 120
        const { play, times } = playNote({ track: { swingAmount: 0.5 }, getBpm: () => bpm })
        await play()
        bpm = 60
        await play()
        // half a beat: 0.25 s at 120 BPM, 0.5 s at 60
        expect(times).toEqual([0.25, 0.5])
    })
})
