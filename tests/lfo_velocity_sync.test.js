/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { computeLfoValue } from '../src/audio/math.js'
import InstrumentsManager from '../src/logic/services/instruments_manager/index.js'

import TrackEditor from '../src/ui/track_editor.js'
import { appState } from '../src/state/app_state.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import WorkletLoader from '../src/audio/worklets/worklet_loader.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { EVENTS } from '../src/core/events.js'
import MidiExporter from '../src/logic/midi/midi_exporter.js'
import { parseMidi, findAllNotes } from './helpers/midi_reader.js'

// Drives the private LFO step watch: PLAYBACK_START starts its rAF loop,
// two frames let the async update apply. afterEach stops it.
async function runLfoStepWatch() {
    playbackEvents.emit(EVENTS.PLAYBACK_START)
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await new Promise((resolve) => requestAnimationFrame(resolve))
}

afterEach(() => playbackEvents.emit(EVENTS.PLAYBACK_STOP))

function allNoteOns(bytes) {
    return findAllNotes(parseMidi(bytes))
}

describe('LFO Velocity Sync Verification', () => {
    describe('TrackEditor Integration (freq=2)', () => {
        let editor, track
        const lfoConfig = { freq: 2, phase: 0, min: 0, max: 1, waveform: 0 }

        const valueOf = (key) => parseFloat(editor.container.querySelector(`.ne-val[data-key="${key}"]`).textContent)

        beforeEach(() => {
            document.body.innerHTML = ''
            vi.spyOn(WorkletLoader, 'isSupported').mockReturnValue(true)
            vi.spyOn(WorkletLoader, 'ensureLoaded').mockResolvedValue(true)

            track = { name: 'KICK', velocity: 0.5, velocityLfo: lfoConfig, stepsPerBeat: 4, beatCount: 8 }
            appState.patterns = [{ tracks: [track], beatCount: 8, bpm: 120 }]
            appState.selectedPatternIdx = 0

            editor = new TrackEditor({ serviceRegistry })
            editor.init()
            editor.setTrack(track, 0)
            editor.sync()

            serviceRegistry.transport = { isRunning: true, tick: 0 }
        })

        it('animates to 1.0 (Peak) at tick 32 (freq=2, phase=0)', async () => {
            serviceRegistry.transport.tick = 32
            await runLfoStepWatch()
            expect(valueOf('velocity')).toBe(100)
        })

        it('animates to 0.0 (trough) at tick 64 (freq=2, phase=0)', async () => {
            serviceRegistry.transport.tick = 64
            await runLfoStepWatch()
            expect(valueOf('velocity')).toBe(0)
        })

        it('an edit starts from the track value, not from the LFO value on display', async () => {
            serviceRegistry.cmd = { updateTrack: vi.fn((t, updates) => Object.assign(t, updates)) }
            serviceRegistry.transport.tick = 32
            await runLfoStepWatch()
            const knob = editor.container.querySelector('.or-knob[data-or-knob="velocity"]')
            knob.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
            expect(track.velocity).toBeCloseTo(0.51, 5)
        })

        it('shows the track value again when playback stops', async () => {
            serviceRegistry.transport.tick = 32
            await runLfoStepWatch()
            playbackEvents.emit(EVENTS.PLAYBACK_STOP)
            expect(valueOf('velocity')).toBe(50)
        })
    })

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
    describe('TrackEditor Integration', () => {
        let editor, track

        const valueOf = (key) => parseFloat(editor.container.querySelector(`.ne-val[data-key="${key}"]`).textContent)

        beforeEach(() => {
            document.body.innerHTML = ''
            vi.spyOn(WorkletLoader, 'isSupported').mockReturnValue(true)
            vi.spyOn(WorkletLoader, 'ensureLoaded').mockResolvedValue(true)
            soundRegistry.drumkitList = [{ name: 'real', instruments: [{ key: 'KICK', url: 'real/kick.wav' }] }]
            soundRegistry.sounds = {
                'real/kick.wav': { key: 'KICK', url: 'real/kick.wav', buffer: {} },
            }
            appState.trackEditorVisibility = {
                basic: true,
                filters: true,
                effects: true,
                sound: false,
                loop: false,
                lfo: true,
            }
        })

        it('pitch slider shows LFO value directly, not track.pitch + LFO', async () => {
            track = {
                name: 'KICK',
                velocity: 0.8,
                pitch: 5,
                pan: 0,
                pitchLfo: { freq: 1, min: 0, max: 6, phase: 0.25, type: 'sine' },
                stepsPerBeat: 4,
                beatCount: 4,
                loopAtStep: 16,
                filterType: 'lowpass',
                filterFreq: 0.5,
                filterQ: 0.5,
                reverbAmount: 0,
                reverbType: 'none',
                delayDepth: 0,
                delayTime: 0.25,
                delayType: 'none',
                saturationAmount: 0,
                saturationType: 'soft',
                mute: false,
                mono: false,
                useAutoAssignSound: false,
                useSoftSynth: false,
                synthSoundKey: null,
                sampleId: '',
                swingAmount: 0,
            }
            appState.patterns = [{ tracks: [track], beatCount: 4 }]
            appState.selectedPatternIdx = 0
            serviceRegistry.transport = { isRunning: true, tick: 0 }

            editor = new TrackEditor({ serviceRegistry })
            editor.init()
            editor.setTrack(track, 0)
            editor.sync()

            // At tick 0, phase 0.25: localPhase=0.25, p=0, sin(0)=0, normalized=0.5, val=0+0.5*6=3
            await runLfoStepWatch()

            // Replacement: slider shows LFO value (3), NOT track.pitch + LFO (5 + 3 = 8)
            expect(valueOf('pitch')).toBeCloseTo(3, 5)
        })

        it('pitch slider uses LFO value, ignoring track.pitch', async () => {
            track = {
                name: 'KICK',
                velocity: 0.8,
                pitch: -10,
                pan: 0,
                pitchLfo: { freq: 1, min: 0, max: 12, phase: 0.25, type: 'sine' },
                stepsPerBeat: 4,
                beatCount: 4,
                loopAtStep: 16,
                filterType: 'lowpass',
                filterFreq: 0.5,
                filterQ: 0.5,
                reverbAmount: 0,
                reverbType: 'none',
                delayDepth: 0,
                delayTime: 0.25,
                delayType: 'none',
                saturationAmount: 0,
                saturationType: 'soft',
                mute: false,
                mono: false,
                useAutoAssignSound: false,
                useSoftSynth: false,
                synthSoundKey: null,
                sampleId: '',
                swingAmount: 0,
            }
            appState.patterns = [{ tracks: [track], beatCount: 4 }]
            appState.selectedPatternIdx = 0
            serviceRegistry.transport = { isRunning: true, tick: 0 }

            editor = new TrackEditor({ serviceRegistry })
            editor.init()
            editor.setTrack(track, 0)
            editor.sync()

            // At tick 0, phase 0.25: localPhase=0.25, p=0, sin(0)=0, normalized=0.5, val=0+0.5*12=6
            await runLfoStepWatch()

            // Replacement: 6, NOT -10 + 6 = -4
            expect(valueOf('pitch')).toBeCloseTo(6, 5)
        })

        it('velocity slider uses LFO value directly', async () => {
            track = {
                name: 'KICK',
                velocity: 0.5,
                pitch: 0,
                pan: 0,
                velocityLfo: { freq: 1, min: 0.6, max: 1, phase: 0.25, type: 'sine' },
                stepsPerBeat: 4,
                beatCount: 4,
                loopAtStep: 16,
                filterType: 'lowpass',
                filterFreq: 0.5,
                filterQ: 0.5,
                reverbAmount: 0,
                reverbType: 'none',
                delayDepth: 0,
                delayTime: 0.25,
                delayType: 'none',
                saturationAmount: 0,
                saturationType: 'soft',
                mute: false,
                mono: false,
                useAutoAssignSound: false,
                useSoftSynth: false,
                synthSoundKey: null,
                sampleId: '',
                swingAmount: 0,
            }
            appState.patterns = [{ tracks: [track], beatCount: 4 }]
            appState.selectedPatternIdx = 0
            serviceRegistry.transport = { isRunning: true, tick: 0 }

            editor = new TrackEditor({ serviceRegistry })
            editor.init()
            editor.setTrack(track, 0)
            editor.sync()

            // At tick 0, phase 0.25: localPhase=0.25, p=0, sin(0)=0, normalized=0.5, val=0.6+0.5*0.4=0.8
            await runLfoStepWatch()

            expect(valueOf('velocity')).toBe(80)
        })
    })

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
