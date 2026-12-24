/**
 * @vitest-environment jsdom
 */
import { describe, it, expect } from 'vitest'
import { computeLfoValue } from '../src/audio/math.js'
import InstrumentsManager from '../src/logic/services/instruments_manager/index.js'

import MidiExporter from '../src/logic/midi/midi_exporter.js'
import { parseMidi, findAllNotes } from './helpers/midi_reader.js'

function allNoteOns(bytes) {
    return findAllNotes(parseMidi(bytes))
}

describe('LFO Velocity Sync Verification', () => {
    describe('MIDI Export Verification', () => {
        it('exports correct modulated velocities in MIDI bytes', () => {
            const lfoConfig = { freq: 1, phase: 0, min: 0, max: 1, waveform: 0 }
            const track = {
                name: 'KICK',
                stepsPerBeat: 4,
                beatCount: 4,
                velocityLfo: lfoConfig,
                notes: [
                    { beat: 0, beatStep: 0, velocity: 1.0 }, // tick 0   -> LFO 0.0 -> Vel 0
                    { beat: 1, beatStep: 0, velocity: 1.0 }, // tick 32  -> LFO 0.5 -> Vel 64
                    { beat: 2, beatStep: 0, velocity: 1.0 }, // tick 64  -> LFO 1.0 -> Vel 127
                ],
            }
            const pattern = { name: 'MidiTest', beatCount: 4, tracks: [track], bpm: 120 }

            const exporter = new MidiExporter()
            const midiBytes = exporter.export(pattern)

            const findSeq = (seq) => {
                for (let i = 0; i < midiBytes.length - seq.length; i++) {
                    let match = true
                    for (let j = 0; j < seq.length; j++)
                        if (midiBytes[i + j] !== seq[j]) {
                            match = false
                            break
                        }
                    if (match) return i
                }
                return -1
            }

            expect(findSeq([0x99, 0x24, 0x00])).toBeGreaterThan(-1) // Note On, Kick, Vel 0
            expect(findSeq([0x99, 0x24, 0x40])).toBeGreaterThan(-1) // Note On, Kick, Vel 64
            expect(findSeq([0x99, 0x24, 0x7f])).toBeGreaterThan(-1) // Note On, Kick, Vel 127
        })
    })

    describe('WAV Export (Offline) Verification', () => {
        it('calculates identical discrete LFO values used for offline rendering', () => {
            const lfoConfig = { freq: 1, phase: 0, min: 0, max: 1, waveform: 0 }

            // In exportOffline(), we schedule notes and the Worklet uses the same math
            // as math.js. We verify here that the discrete amplitudes at the exact
            // sample/tick offsets of the notes match the expected LFO curve.

            const expected = [
                { tick: 0, val: 0.0 }, // Start
                { tick: 32, val: 0.5 }, // Mid rise
                { tick: 64, val: 1.0 }, // Peak
                { tick: 96, val: 0.5 }, // Mid fall
                { tick: 128, val: 0.0 }, // End
            ]

            expected.forEach((ex) => {
                const actual = computeLfoValue(lfoConfig, ex.tick)
                expect(actual).toBeCloseTo(ex.val, 2)
            })
        })
    })
})

describe('LFO Pitch Replacement Semantics', () => {
    describe('MIDI Export Replacement', () => {
        function makeTrack(name, opts = {}) {
            return {
                name,
                stepsPerBeat: 4,
                beatCount: 4,
                mute: false,
                velocity: 0.8,
                pitch: opts.pitch ?? 0,
                ...opts,
            }
        }
        function makeNote(beat, beatStep, props = {}) {
            return { beat, beatStep, ...props }
        }

        it('pitchLfo ADDS to note pitch (the app plays them together)', () => {
            const pattern = {
                name: 'PitchReplace',
                bpm: 120,
                beatCount: 1,
                tracks: [
                    makeTrack('KICK', {
                        pitchLfo: { freq: 1, min: 0, max: 12, phase: 0.25 },
                        notes: [makeNote(0, 0, { pitch: 5 })],
                    }),
                ],
            }
            const im = new InstrumentsManager()
            const exporter = new MidiExporter(im)
            const midiBytes = Array.from(exporter.export(pattern, { loops: 1 }))
            // LFO at phase 0.25 → 6 semitones, plus the note's own 5:
            // sample_voice.js multiplies the playback rate by the LFO on top of
            // fpitch, so the export must land on 36 + 5 + 6 = 47, not 42.
            const unshifted = allNoteOns(midiBytes).filter((n) => n.channel === 9 && n.note === 36)
            const lfoOnly = allNoteOns(midiBytes).filter((n) => n.channel === 9 && n.note === 42)
            const combined = allNoteOns(midiBytes).filter((n) => n.channel === 9 && n.note === 47)
            expect(unshifted).toHaveLength(0)
            expect(lfoOnly).toHaveLength(0)
            expect(combined).toHaveLength(1)
        })

        it('without pitchLfo, note.pitch is still applied', () => {
            const pattern = {
                name: 'NoLfoPitch',
                bpm: 120,
                beatCount: 1,
                tracks: [
                    makeTrack('KICK', {
                        pitchLfo: null,
                        notes: [makeNote(0, 0, { pitch: 5 })],
                    }),
                ],
            }
            const im = new InstrumentsManager()
            const exporter = new MidiExporter(im)
            const midiBytes = Array.from(exporter.export(pattern, { loops: 1 }))
            const noteOns = allNoteOns(midiBytes).filter((n) => n.channel === 9)
            // Without LFO: note.pitch=5 → 36 + 5 = 41
            expect(noteOns[0].note).toBe(41)
        })
    })
})
