import { describe, it, expect, beforeEach } from 'vitest'
import Commander from '../src/logic/commands/commander.js'
import HistoryManager from '../src/logic/history_manager.js'
import AutoAssign from '../src/logic/services/auto_assign.js'
import InstrumentsManager from '../src/logic/services/instruments_manager/index.js'
import { assignChannels } from '../src/logic/midi/midi_mapping.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { appState } from '../src/state/app_state.js'
import { computeTrackPan, detectTrackType, isMelodicTrack, TRACK_KINDS } from '../src/core/drum_taxonomy.js'
import { Exporter } from '../src/patterns/exporter.js'

describe('the type of a track', () => {
    it('is melodic for the instruments that play notes, and for them only', () => {
        // PERC and LOOP are not flagged as drums, though they play no notes
        const instruments = InstrumentsManager.DATA.instruments.filter(({ id }) => !['PERC', 'LOOP'].includes(id))
        expect(instruments.length).toBeGreaterThan(50)
        const wrong = instruments.filter(({ id, drum }) => isMelodicTrack({ name: id }) === drum).map(({ id }) => id)
        expect(wrong).toEqual([])
    })
})

// The name is what the mixer strips, the MIDI channels and the MIDI file tracks are
// keyed by: two tracks sharing one would share volume, pan and effects.
describe('track names are unique within a pattern', () => {
    let cmd
    let history
    let pattern
    const names = () => pattern.tracks.map((t) => t.name)

    beforeEach(() => {
        appState.reset()
        history = new HistoryManager(50)
        cmd = new Commander({ history })
        pattern = cmd.addPattern('Beat')
    })

    it('numbers a track added under a name already taken', () => {
        cmd.addTrack(pattern, 'SNARE')
        cmd.addTrack(pattern, 'SNARE')
        cmd.addTrack(pattern, 'SNARE')
        expect(names()).toEqual(['SNARE', 'SNARE 2', 'SNARE 3'])
        // still the same instrument
        expect(detectTrackType(names()[1])).toBe('SNARE')
        expect(pattern.tracks[1].pan).toBe(computeTrackPan(TRACK_KINDS.SNARE.panIdx))
    })

    it('numbers a track renamed to a name already taken, and undoes it', () => {
        cmd.addTrack(pattern, 'KICK')
        const track = cmd.addTrack(pattern, 'CLAP')
        expect(cmd.changeTrackName(track, 'KICK')).toBe('KICK 2')
        expect(names()).toEqual(['KICK', 'KICK 2'])
        history.undo()
        expect(names()).toEqual(['KICK', 'CLAP'])
    })

    it('keeps the name of a track renamed to its own name', () => {
        const track = cmd.addTrack(pattern, 'KICK')
        expect(cmd.changeTrackName(track, 'KICK')).toBe('KICK')
    })

    it('gives a numbered or copied track the sound and the MIDI key of its instrument', () => {
        soundRegistry.reset()
        const ids = InstrumentsManager.DATA.instruments.map((i) => i.id)
        soundRegistry.sounds = Object.fromEntries(
            ids.map((id) => [`snd_${id}`, { key: id, kitName: 'kit', url: `kits/kit/${id}.wav` }]),
        )
        soundRegistry.drumkitList = [{ name: 'kit', instruments: [] }]
        const autoAssign = new AutoAssign()
        const instruments = new InstrumentsManager()

        for (const id of ids) {
            for (const name of [`${id} 2`, `${id} copy`, `${id} copy 2`]) {
                const track = cmd.createTrack(4, name)
                autoAssign.autoAssignTrackSounds(track)
                expect([name, track.sampleId]).toEqual([name, `snd_${id}`])

                const midiNote = (trackName) => assignChannels(instruments, [trackName]).get(trackName).midiNote
                expect([name, midiNote(name)]).toEqual([name, midiNote(id)])
            }
        }
    })

    it('allows the same name in two patterns', () => {
        cmd.addTrack(pattern, 'KICK')
        const other = cmd.addPattern('Other')
        expect(cmd.addTrack(other, 'KICK').name).toBe('KICK')
    })

    it('separates the homonyms of an imported file, each with its own settings and notes', () => {
        const source = {
            name: 'Twins',
            tracks: [
                { name: 'KICK', pan: -0.5, notes: [{ beat: 0, beatStep: 0 }] },
                {
                    name: 'KICK',
                    pan: 0.5,
                    notes: [
                        { beat: 1, beatStep: 0 },
                        { beat: 2, beatStep: 0 },
                    ],
                },
            ],
        }
        const imported = cmd.importPatternFromJson(source)
        const summary = (p) => p.tracks.map((t) => [t.name, t.pan, t.notes.length])
        const expected = [
            ['KICK', -0.5, 1],
            ['KICK 2', 0.5, 2],
        ]
        expect(summary(imported)).toEqual(expected)
        // and the names stay put through a save and a reload
        expect(summary(cmd.importPatternFromJson(Exporter.export(imported)))).toEqual(expected)
    })
})
