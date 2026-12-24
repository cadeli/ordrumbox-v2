// Plays a synth preset through the real voice and the real worklet processor, without
// a browser, and gives back the samples it rendered.
import { vi } from 'vitest'
import WorkletLoader from '../../src/audio/worklets/worklet_loader.js'
import WorkletSynthVoice from '../../src/audio/voices/worklet_synth_voice.js'
import SYNTH_VOICE_SOURCE from '../../src/audio/worklets/processors/synth_voice_source.js'

export const SAMPLE_RATE = 44100
const BLOCK = 128

/** One oscillator, a held sine at full level, with nothing else in the way. */
export const PLAIN = {
    masterVolume: 1,
    vco1: { gain: 1, wave: 'sine' },
    bypassFilter: true,
    envelope: { attack: 0.001, decay: 0.001, sustain: 1, release: 0.01 },
}

/**
 * @param {object} preset
 * @param {object} [options]
 * @param {object} [options.note] what the note says besides its velocity
 * @param {number} [options.seconds] how long to listen for
 * @param {Array<[number, (voice: WorkletSynthVoice) => void]>} [options.actions] what is
 *   done to the voice, and when, in seconds
 * @returns {Promise<{left: Float32Array, right: Float32Array, isDone: boolean}>}
 */
export async function playSynth(preset, { note = {}, pan = 0, ratio = 1, seconds = 0.5, actions = [] } = {}) {
    let Processor
    class AudioWorkletProcessor {
        port = { onmessage: null, postMessage() {} }
    }
    const clock = { currentTime: 0 }
    // the clock is a plain variable of the processor, as fast to read as in a browser
    const setClock = new Function(
        'AudioWorkletProcessor',
        'registerProcessor',
        'sampleRate',
        `let currentTime = 0, currentFrame = 0
        ${SYNTH_VOICE_SOURCE}
        return (frame) => { currentFrame = frame; currentTime = frame / sampleRate }`,
    )(AudioWorkletProcessor, (_name, cls) => (Processor = cls), SAMPLE_RATE)
    const processor = new Processor()
    vi.spyOn(WorkletLoader, 'ensureLoaded').mockResolvedValue(true)
    vi.spyOn(WorkletLoader, 'createNode').mockReturnValue(
        /** @type {any} */ ({
            port: { postMessage: (data) => processor.port.onmessage({ data }) },
            connect() {},
            disconnect() {},
        }),
    )
    const voice = new WorkletSynthVoice(/** @type {any} */ (clock), /** @type {any} */ ({ voicesInput: {} }), preset)
    // held for the whole time unless the note says otherwise: 2 beats a second, 4 steps a beat
    const flatNote = {
        fpitch: ratio,
        pan,
        track: { stepsPerBeat: 4 },
        note: { velocity: 1, lengthSteps: seconds * 8, ...note },
    }
    await voice.setup(flatNote, 0)
    voice.start(0)

    const length = Math.ceil(seconds * SAMPLE_RATE)
    const left = new Float32Array(length)
    const right = new Float32Array(length)
    const waiting = [...actions]
    let isAlive = true
    for (let start = 0; start < length; start += BLOCK) {
        setClock(start)
        clock.currentTime = start / SAMPLE_RATE
        while (waiting[0]?.[0] <= clock.currentTime) waiting.shift()[1](voice)
        const output = [new Float32Array(BLOCK), new Float32Array(BLOCK)]
        isAlive = processor.process([[]], [output], {})
        left.set(output[0].subarray(0, length - start), start)
        right.set(output[1].subarray(0, length - start), start)
    }
    return { left, right, isDone: !isAlive }
}

/** @param {Float32Array} signal @param {number} from seconds @param {number} to seconds */
export function rms(signal, from = 0, to = signal.length / SAMPLE_RATE) {
    const part = signal.subarray(Math.round(from * SAMPLE_RATE), Math.round(to * SAMPLE_RATE))
    return Math.sqrt(part.reduce((sum, v) => sum + v * v, 0) / part.length)
}

/** Frequency between two times, counted on the rising zero crossings. */
export function pitchOf(signal, from, to) {
    const crossings = []
    for (let i = Math.round(from * SAMPLE_RATE) + 1; i < to * SAMPLE_RATE; i++) {
        if (signal[i - 1] <= 0 && signal[i] > 0) crossings.push(i - signal[i] / (signal[i] - signal[i - 1]))
    }
    return ((crossings.length - 1) * SAMPLE_RATE) / (crossings.at(-1) - crossings[0])
}

/** How much two renders differ: 0 when they are the same, 1 as loud as the first one. */
export function difference(a, b) {
    return rms(a.map((v, i) => v - b[i])) / rms(a)
}
