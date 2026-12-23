import { makeAppStateMock } from './helpers/app_state_mock.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { buildMidi, buildMidiTrack, buildDrumMidi, buildEmptyMidi } from './helpers/midi_builder.js'

const sharedState = makeAppStateMock()

const mockAddPattern = vi.fn((name) => {
    const pattern = { name, beatCount: 32, bpm: 120, tracks: [] }
    sharedState.patterns.push(pattern)
    return pattern
})

const mockAddTrack = vi.fn((pattern, name, stepsPerBeat = 4) => {
    const track = { name, notes: [], stepsPerBeat }
    pattern.tracks.push(track)
    return track
})

const mockAddNote = vi.fn((track, beat, beatStep, pitch) => {
    const note = { pitch, beat, beatStep, velocity: 0.8 }
    track.notes.push(note)
    return note
})

const mockSetSelectedPatternIdx = vi.fn().mockResolvedValue(undefined)

vi.mock('../src/state/service_loader.js', () => ({
    serviceRegistry: {
        audioCtx: { currentTime: 0 },
        cmd: {
            addPattern: (...a) => mockAddPattern(...a),
            addTrack: (...a) => mockAddTrack(...a),
            addNote: (...a) => mockAddNote(...a),
            setSelectedPatternIdx: (...a) => mockSetSelectedPatternIdx(...a),
            recordTransaction: (_desc, fn) => fn(),
        },
        audioEngine: { invalidateCache: vi.fn() },
    },
    __esModule: true,
}))

vi.mock('../src/state/app_state.js', () => ({
    appState: sharedState,
    __esModule: true,
}))

vi.mock('../src/state/sound_registry.js', () => ({
    soundRegistry: {
        sounds: {},
        drumkitList: [],
    },
    __esModule: true,
}))

function makeFile(name, bytes) {
    const blob = new Blob([bytes], { type: 'audio/midi' })
    return new File([blob], name, { type: 'audio/midi' })
}

describe('MidiImportService', () => {
    let MidiImportService
    let appState

    beforeEach(async () => {
        vi.restoreAllMocks()
        mockAddPattern.mockClear()
        mockAddTrack.mockClear()
        mockAddNote.mockClear()
        mockSetSelectedPatternIdx.mockClear()

        sharedState.patterns = []
        sharedState.selectedPatternIdx = 0

        const mod = await import('../src/logic/services/midi_import_service.js')
        MidiImportService = mod.default
        const appMod = await import('../src/state/app_state.js')
        appState = appMod.appState
    })

    it('imports a simple drum MIDI file', async () => {
        const midiBytes = buildDrumMidi({
            bpm: 120,
            notes: [
                { tick: 0, note: 36, velocity: 100 },
                { tick: 96, note: 38, velocity: 80 },
                { tick: 192, note: 36, velocity: 100 },
            ],
        })
        const file = makeFile('test_drums.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        const result = await service.importFile(file)

        expect(result.trackCount).toBeGreaterThanOrEqual(1)
        expect(result.patternCount).toBeGreaterThanOrEqual(1)
        expect(result.message).toContain('MIDI imported')
        expect(mockAddPattern).toHaveBeenCalled()
        expect(mockAddTrack).toHaveBeenCalled()
        expect(mockAddNote).toHaveBeenCalled()
    })

    it('returns 0 tracks for empty MIDI file', async () => {
        const midiBytes = buildEmptyMidi({ division: 96, tempo: 120 })
        const file = makeFile('empty.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        const result = await service.importFile(file)

        expect(result.trackCount).toBe(0)
        expect(result.patternCount).toBe(0)
        expect(result.warning).toContain('No MIDI notes found')
    })

    it('returns 0 tracks for MIDI with no notes', async () => {
        const midiBytes = buildMidi({
            format: 1,
            division: 96,
            tempo: 120,
            tracks: [{ name: 'Empty Track', channel: 0, program: 0, notes: [] }],
        })
        const file = makeFile('no_notes.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        const result = await service.importFile(file)

        expect(result.trackCount).toBe(0)
        expect(result.patternCount).toBe(0)
    })

    it('imports multi-track MIDI with drums and bass', async () => {
        const midiBytes = buildMidi({
            format: 1,
            division: 96,
            tempo: 120,
            tracks: [
                {
                    name: 'Drums',
                    channel: 9,
                    program: 0,
                    notes: [
                        { tick: 0, note: 36, velocity: 100 },
                        { tick: 96, note: 36, velocity: 100 },
                    ],
                },
                {
                    name: 'Bass',
                    channel: 0,
                    program: 33,
                    notes: [
                        { tick: 0, note: 48, velocity: 100, duration: 48 },
                        { tick: 48, note: 50, velocity: 80, duration: 48 },
                    ],
                },
            ],
        })
        const file = makeFile('multi_track.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        const result = await service.importFile(file)

        expect(result.trackCount).toBeGreaterThanOrEqual(1)
        expect(result.patternCount).toBeGreaterThanOrEqual(1)
        expect(mockAddPattern).toHaveBeenCalled()
    })

    it('sets selected pattern to the newly created pattern', async () => {
        const midiBytes = buildDrumMidi({
            notes: [{ tick: 0, note: 36, velocity: 100 }],
        })
        const file = makeFile('sel_pat.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        await service.importFile(file)

        expect(mockSetSelectedPatternIdx).toHaveBeenCalled()
        const lastIdx = mockSetSelectedPatternIdx.mock.calls.at(-1)[0]
        expect(lastIdx).toBeGreaterThanOrEqual(0)
    })

    it('invalidates audio engine cache after import', async () => {
        const { serviceRegistry } = await import('../src/state/service_loader.js')
        const midiBytes = buildDrumMidi({
            notes: [{ tick: 0, note: 36, velocity: 100 }],
        })
        const file = makeFile('cache_inval.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        await service.importFile(file)

        expect(serviceRegistry.audioEngine.invalidateCache).toHaveBeenCalled()
    })

    /** Import one KICK track holding `track` extras, and return the created pattern. */
    async function importKick(track, options = {}) {
        const midiBytes = buildMidi({
            tracks: [{ name: 'KICK', channel: 9, notes: [{ tick: 0, note: 36, velocity: 100 }], ...track }],
            ...options,
        })
        await new MidiImportService({ registry: serviceRegistry }).importFile(makeFile('kick.mid', midiBytes))
        return mockAddPattern.mock.results[0].value
    }

    it.each([0, 1])('takes the tempo of a format %i file', async (format) => {
        expect((await importKick({}, { format, tempo: 140 })).bpm).toBe(140)
    })

    it('uses the tempo in effect at the first note, not a later change', async () => {
        const at = (bpm) => Math.round(60_000_000 / bpm)
        const pattern = await importKick({
            tempos: [
                { tick: 96, tempo: at(90) },
                { tick: 288, tempo: at(170) },
            ],
            notes: [{ tick: 192, note: 36, velocity: 100 }],
        })
        expect(pattern.bpm).toBe(90)
    })

    it('keeps an extreme tempo inside the range the app plays', async () => {
        expect((await importKick({}, { tempo: 900 })).bpm).toBe(300)
    })

    it('falls back to 120 BPM when the file sets no tempo', async () => {
        const chunk = buildMidiTrack({ name: 'KICK', channel: 9, notes: [{ tick: 0, note: 36, velocity: 100 }] })
        const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96]
        const file = makeFile('no_tempo.mid', new Uint8Array([...header, ...chunk]))
        await new MidiImportService({ registry: serviceRegistry }).importFile(file)
        expect(mockAddPattern.mock.results[0].value.bpm).toBe(120)
    })

    it('reads the notes that follow a SysEx message', async () => {
        const longSysEx = [0xf0, 0x81, 0x00, ...Array(127).fill(0x10), 0xf7]
        const pattern = await importKick({
            rawEvents: [
                { tick: 0, bytes: [0xf0, 0x05, 0x7e, 0x7f, 0x09, 0x01, 0xf7] }, // GM reset
                { tick: 96, bytes: longSysEx },
                { tick: 192, bytes: [0xf7, 0x02, 0x01, 0x02] },
            ],
            notes: [0, 96, 192].map((tick) => ({ tick, note: 36, velocity: 100 })),
        })
        expect(pattern.tracks.map((t) => [t.name, t.notes.map((n) => [n.beat, n.beatStep])])).toEqual([
            [
                'KICK',
                [
                    [0, 0],
                    [1, 0],
                    [2, 0],
                ],
            ],
        ])
    })

    describe('keeps every note', () => {
        /** Import the file and list its notes as `track beat.step pitch`, one array per pattern. */
        async function importNotes(midi) {
            const service = new MidiImportService({ registry: serviceRegistry })
            const result = await service.importFile(makeFile('file.mid', buildMidi(midi)))
            const patterns = sharedState.patterns.map((p) =>
                p.tracks.flatMap((t) => t.notes.map((n) => `${t.name} ${n.beat}.${n.beatStep} ${n.pitch}`)),
            )
            return { result, patterns }
        }
        const drums = (...notes) => ({
            name: 'Drums',
            channel: 9,
            notes: notes.map(([tick, note, velocity = 100]) => ({ tick, note, velocity })),
        })

        it('plays both GM bass drums on KICK, and the pedal hi-hat on a hi-hat', async () => {
            const { patterns } = await importNotes({ tracks: [drums([0, 35], [96, 36], [192, 44])] })
            expect(patterns).toEqual([['KICK 0.0 0', 'KICK 1.0 0', 'CHHK 2.0 0']])
        })

        it('gathers the keys of one instrument on one track', async () => {
            const { patterns } = await importNotes({ tracks: [drums([0, 38], [96, 40], [192, 38])] })
            expect(patterns).toEqual([['SNARE 0.0 0', 'SNARE 1.0 0', 'SNARE 2.0 0']])
        })

        it('writes one note, the louder, when two keys strike the same sound together', async () => {
            await importNotes({ tracks: [drums([0, 35, 50], [0, 36, 127])] })
            expect(sharedState.patterns[0].tracks[0].notes.map((n) => n.velocity)).toEqual([1])
        })

        it('plays a drum key outside General MIDI on PERC', async () => {
            const { patterns } = await importNotes({ tracks: [drums([0, 36], [96, 85])] })
            expect(patterns).toEqual([['KICK 0.0 0', 'PERC 1.0 0']])
        })

        it('gathers the channels that play the same melodic instrument', async () => {
            const bass = (channel, tick, note) => ({
                name: `Bass ${channel}`,
                channel,
                programChanges: [{ tick: 0, program: 33 }],
                notes: [{ tick, note, velocity: 100 }],
            })
            const { patterns } = await importNotes({ tracks: [bass(0, 0, 48), bass(1, 96, 51)] })
            expect(patterns).toEqual([['BASS 0.0 0', 'BASS 1.0 3']])
        })

        it('keeps the melody of a program that maps to a drum instrument', async () => {
            const { patterns } = await importNotes({
                tracks: [
                    {
                        name: 'Tubular Bells',
                        channel: 0,
                        programChanges: [{ tick: 0, program: 14 }],
                        notes: [48, 60, 96].map((note, i) => ({ tick: i * 96, note, velocity: 100 })),
                    },
                ],
            })
            expect(patterns).toEqual([['COWBELL 0.0 0', 'COWBELL 1.0 12', 'COWBELL 2.0 48']])
        })

        it('reads the notes of the first track of a format 1 file', async () => {
            const chunk = buildMidiTrack(drums([0, 36]))
            const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 1, 0, 96]
            const service = new MidiImportService({ registry: serviceRegistry })
            const result = await service.importFile(makeFile('one.mid', new Uint8Array([...header, ...chunk])))
            expect(result.trackCount).toBe(1)
        })

        it('reads the program changes of a format 0 file', async () => {
            const { patterns } = await importNotes({
                format: 0,
                tracks: [
                    {
                        name: 'Bass',
                        channel: 0,
                        programChanges: [{ tick: 0, program: 33 }],
                        notes: [{ tick: 0, note: 48, velocity: 100 }],
                    },
                ],
            })
            expect(patterns).toEqual([['BASS 0.0 0']])
        })

        it('rounds a late note to the next beat, or to the next pattern', async () => {
            const { patterns } = await importNotes({ tracks: [drums([94, 36], [32 * 96 - 2, 36])] })
            expect(patterns).toEqual([['KICK 1.0 0'], ['KICK 0.0 0']])
        })

        it('keeps a last note that falls exactly on the start of a new pattern', async () => {
            const { patterns } = await importNotes({ tracks: [drums([0, 36], [32 * 96, 36])] })
            expect(patterns).toEqual([['KICK 0.0 0'], ['KICK 0.0 0']])
        })

        it('uses a finer grid for a track with 32nd notes, and only for that one', async () => {
            const { patterns } = await importNotes({ tracks: [drums([0, 42], [12, 42], [24, 42], [24, 36])] })
            expect(patterns).toEqual([['CHH 0.0 0', 'CHH 0.1 0', 'CHH 0.2 0', 'KICK 0.1 0']])
        })

        it('says so when the file is longer than the patterns it can fill', async () => {
            const { result } = await importNotes({ tracks: [drums([0, 36], [32 * 16 * 96, 36])] })
            expect(result.patternCount).toBe(16)
            expect(result.warning).toContain('1 note')
        })
    })

    it('sets correct beatCount on created pattern', async () => {
        const midiBytes = buildMidi({
            format: 1,
            division: 96,
            tempo: 120,
            tracks: [
                {
                    name: 'KICK',
                    channel: 9,
                    notes: [
                        { tick: 0, note: 36, velocity: 100 },
                        { tick: 384, note: 36, velocity: 100 },
                    ],
                },
            ],
        })
        const file = makeFile('beats_test.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        await service.importFile(file)

        const pattern = mockAddPattern.mock.results[0].value
        expect(pattern.beatCount).toBeGreaterThanOrEqual(4)
    })

    it('places notes on correct beats and steps', async () => {
        const midiBytes = buildMidi({
            format: 1,
            division: 96,
            tempo: 120,
            tracks: [
                {
                    name: 'KICK',
                    channel: 9,
                    notes: [{ tick: 0, note: 36, velocity: 100 }],
                },
            ],
        })
        const file = makeFile('note_place.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        await service.importFile(file)

        expect(mockAddNote).toHaveBeenCalled()
        const noteCall = mockAddNote.mock.calls[0]
        expect(typeof noteCall[1]).toBe('number')
        expect(typeof noteCall[2]).toBe('number')
        expect(typeof noteCall[3]).toBe('number')
    })

    it('handles MIDI with program changes', async () => {
        const midiBytes = buildMidi({
            format: 1,
            division: 96,
            tempo: 120,
            tracks: [
                {
                    name: 'Synth Bass',
                    channel: 0,
                    program: 38,
                    programChanges: [{ tick: 0, program: 38 }],
                    notes: [{ tick: 0, note: 48, velocity: 100, duration: 48 }],
                },
            ],
        })
        const file = makeFile('prog_change.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        const result = await service.importFile(file)

        expect(result.trackCount).toBeGreaterThanOrEqual(1)
    })

    it('imports multi-measure MIDI (multiple patterns)', async () => {
        const notes = []
        for (let i = 0; i < 64; i++) {
            notes.push({ tick: i * 96, note: 36, velocity: 100 })
        }
        const midiBytes = buildMidi({
            format: 1,
            division: 96,
            tempo: 120,
            tracks: [
                {
                    name: 'KICK',
                    channel: 9,
                    notes,
                },
            ],
        })
        const file = makeFile('long_file.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        const result = await service.importFile(file)

        expect(result.patternCount).toBeGreaterThanOrEqual(2)
        expect(mockAddPattern).toHaveBeenCalledTimes(result.patternCount)
    })

    it('adds patterns to appState', async () => {
        expect(appState.patterns).toHaveLength(0)
        const midiBytes = buildDrumMidi({
            notes: [{ tick: 0, note: 36, velocity: 100 }],
        })
        const file = makeFile('state_test.mid', midiBytes)
        const service = new MidiImportService({ registry: serviceRegistry })
        await service.importFile(file)

        expect(appState.patterns.length).toBeGreaterThanOrEqual(1)
    })
})
