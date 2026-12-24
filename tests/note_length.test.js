/** The length of a note (`lengthSteps`): kept by the files, and played by the synth and MIDI. */
import { describe, it, expect, vi } from 'vitest'
import WorkletLoader from '../src/audio/worklets/worklet_loader.js'
import WorkletSynthVoice from '../src/audio/voices/worklet_synth_voice.js'
import MidiExporter from '../src/logic/midi/midi_exporter.js'
import { Exporter } from '../src/patterns/exporter.js'
import { patternFromFile } from '../src/patterns/file_format.js'
import { compactArrayToNote } from '../src/core/note_schema.js'
import { instrumentsManager } from '../src/logic/services/instruments_manager/index.js'

const note = (beat, extra = {}) => ({ beat, beatStep: 0, velocity: 1, pitch: 0, every: 1, prob: 1, ...extra })
const pattern = (notes, track = {}) => ({
    name: 'p',
    bpm: 120,
    beatCount: 4,
    tracks: [{ name: 'BASS', stepsPerBeat: 4, beatCount: 4, loopAtStep: 16, notes, ...track }],
})

describe('synth voice', () => {
    async function startedVoice(lengthSteps, stepsPerBeat = 4) {
        const postMessage = vi.fn()
        vi.spyOn(WorkletLoader, 'ensureLoaded').mockResolvedValue()
        vi.spyOn(WorkletLoader, 'createNode').mockReturnValue({ port: { postMessage }, connect() {}, disconnect() {} })
        const voice = new WorkletSynthVoice({ currentTime: 0 }, { voicesInput: {} }, { vco1: { gain: 1 } })
        await voice.setup({ fpitch: 1, pan: 0, track: { stepsPerBeat }, note: { velocity: 1, lengthSteps } }, 0)
        voice.start(1)
        const messages = () => postMessage.mock.calls.map(([message]) => message)
        const releaseTime = () =>
            messages().findLast(({ type }) => type === 'release')?.time ??
            messages().find(({ type }) => type === 'note').releaseTime
        return { voice, releaseTime }
    }

    it.each([
        [undefined, 4, 1.125],
        [8, 4, 2],
        [0.5, 4, 1.0625],
        [3, 3, 1.5],
    ])('is released after %s steps of %s a beat', async (lengthSteps, stepsPerBeat, expected) => {
        const { releaseTime } = await startedVoice(lengthSteps, stepsPerBeat)
        expect(releaseTime()).toBeCloseTo(expected, 6)
    })

    it('is cut by an earlier stop, never held longer by a later one', async () => {
        const cut = await startedVoice(8)
        cut.voice.stop(1.5)
        expect(cut.releaseTime()).toBe(1.5)

        const ended = await startedVoice(1)
        ended.voice.stop(3)
        expect(ended.releaseTime()).toBeCloseTo(1.125, 6)
    })
})

describe('files', () => {
    it('keep the length through an export and an import', () => {
        const [track] = patternFromFile(Exporter.export(pattern([note(0, { lengthSteps: 6.5 }), note(1)]))).tracks
        const lengths = track.notes.map((n) => compactArrayToNote(n, track.noteKeys).lengthSteps ?? 1)
        expect(lengths).toEqual([6.5, 1])
    })

    it('MIDI notes last their length, up to the next strike of the same key', () => {
        const bytes = new MidiExporter(instrumentsManager).export(
            pattern([note(0, { lengthSteps: 6 }), note(1), note(2, { lengthSteps: 8, pitch: 5 }), note(3)]),
        )
        expect(noteLengths(bytes)).toEqual([96, 24, 192, 24])
    })
})

/** Ticks between each Note On and the next Note Off of its key, in order of the Note Ons. */
function noteLengths(bytes) {
    const lengths = []
    const open = new Map()
    let at = 14
    while (at < bytes.length) {
        const size = new DataView(bytes.buffer).getUint32(at + 4)
        const end = at + 8 + size
        let tick = 0
        const vlq = () => {
            let value = 0
            let byte
            do {
                byte = bytes[at++]
                value = (value << 7) | (byte & 0x7f)
            } while (byte & 0x80)
            return value
        }
        for (at += 8; at < end;) {
            tick += vlq()
            const status = bytes[at++]
            if (status === 0xff) {
                at++
                const skipped = vlq()
                at += skipped
            } else if (status >> 4 === 0xc) at++
            else {
                const [key] = bytes.slice(at, (at += 2))
                if (status >> 4 === 9) open.set(key, lengths.push(tick) - 1)
                else lengths[open.get(key)] = tick - lengths[open.get(key)]
            }
        }
    }
    return lengths
}
