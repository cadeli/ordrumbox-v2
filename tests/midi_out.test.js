/**
 * Live MIDI output: what the player sounds must reach the selected MIDI output,
 * on the same channels and keys as the MIDI file export.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import MidiOut from '../src/logic/midi/midi_out.js'
import Player from '../src/audio/player.js'
import MidiExporter from '../src/logic/midi/midi_exporter.js'
import { parseMidi, findAllNotes } from '../src/logic/midi/midi_parser.js'
import { instrumentsManager } from '../src/logic/services/instruments_manager/index.js'
import { recomputeFlatNotes } from '../src/patterns/pattern_engine.js'
import { TICK, PLAYBACK_MODE } from '../src/core/constants.js'

const note = (beat, extra = {}) => ({ beat, beatStep: 0, velocity: 1, pitch: 0, every: 1, prob: 1, ...extra })

const track = (name, notes, extra = {}) => ({
    name,
    notes,
    velocity: 1,
    pitch: 0,
    stepsPerBeat: 4,
    beatCount: 4,
    loopAtStep: 16,
    ...extra,
})

const pattern = (id, tracks) => ({ id, name: id, bpm: 120, beatCount: 4, tracks })

function setup({ patterns, song = null }) {
    const sent = []
    const midi = {
        isReady: true,
        selectedOutputId: 'out-1',
        sendNoteOn: (channel, key, velocity, time) => sent.push({ channel, key, velocity, time }),
        sendNoteOff: vi.fn(),
    }
    // MIDI is off when the audio engine is built: the user enables it later
    const registry = { midiManager: null }
    const audioCtx = { currentTime: 0, sampleRate: 44100 }
    const midiOut = new MidiOut({
        audioCtx,
        getMidiManager: () => registry.midiManager,
        getSounds: () => ({}),
        instrumentsManager,
    })
    const player = new Player({
        audioCtx,
        mixer: { channels: new Map(), masterGain: {}, isOffline: true },
        sounds: {},
        generatedSounds: {},
        patterns,
        getSelectedPatternIdx: () => 0,
        getPlaybackMode: () => (song ? PLAYBACK_MODE.SONG : PLAYBACK_MODE.PATTERN),
        getSong: () => song,
        getFlatNotes: (loop) => recomputeFlatNotes(patterns[0], loop, TICK),
        getFlatNotesForPattern: (p, loop) => recomputeFlatNotes(p, loop, TICK),
        computeFlatNotes: () => {},
        TICK,
        isOffline: true,
        midiOut,
    })
    player.sound.play = () => Promise.resolve()
    return { player, sent, midi, enable: () => (registry.midiManager = midi) }
}

async function play(player, fromTick, toTick) {
    for (let tick = fromTick; tick < toTick; tick++) await player.playNotes(tick, 0)
}

describe('live MIDI output', () => {
    beforeEach(() => vi.spyOn(performance, 'now').mockReturnValue(1000))

    it('stays silent until MIDI is enabled, then plays without a restart', async () => {
        const { player, sent, midi, enable } = setup({ patterns: [pattern('a', [track('KICK', [note(0), note(1)])])] })
        await play(player, 0, TICK)
        expect(sent).toEqual([])

        enable()
        await play(player, TICK, 2 * TICK)
        expect(sent).toEqual([{ channel: 9, key: 36, velocity: 127, time: 1000 }])
        expect(midi.sendNoteOff).toHaveBeenCalledExactlyOnceWith(9, 36, 1125) // one step at 120 BPM
    })

    it('plays the notes the MIDI export writes: channels, keys, velocities', async () => {
        const source = pattern('a', [
            track('KICK', [note(0), note(2, { velocity: 0.5 })]),
            track('BASS', [note(0, { pitch: 3 }), note(1, { pitch: -5 })], { pitch: 2 }),
            track('PIANO', [note(1, { pitch: 7 })], { velocityLfo: { freq: 1, min: 0.2, max: 0.6, type: 'sine' } }),
            track('SYNTH', [note(3)], { pitchLfo: { freq: 1, min: -4, max: 4, type: 'triangle' } }),
        ])
        const { player, sent, enable } = setup({ patterns: [source] })
        enable()
        await play(player, 0, 4 * TICK)

        const exported = findAllNotes(parseMidi(new MidiExporter(instrumentsManager).export(source)))
        const order = (a, b) => a.localeCompare(b)
        expect(sent.map((n) => `${n.channel}/${n.key}/${n.velocity}`).sort(order)).toEqual(
            exported.map((n) => `${n.channel}/${n.note}/${n.velocity}`).sort(order),
        )
        expect(sent).toHaveLength(6)
        // three melodic tracks, three channels, none of them the drums'
        expect(new Set(sent.map((n) => n.channel))).toEqual(new Set([9, 0, 1, 2]))
    })

    it('never gives a melodic track the drum channel', async () => {
        const names = ['BASS', 'PIANO', 'ORGAN', 'GUITAR', 'SAX', 'PIPE', 'REED', 'BRASS', 'STRINGS', 'ETHNIC', 'MELO']
        const { player, sent, enable } = setup({
            patterns: [
                pattern(
                    'a',
                    names.map((name) => track(name, [note(0)])),
                ),
            ],
        })
        enable()
        await play(player, 0, 1)
        expect(sent.map((n) => n.channel)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11])
    })

    it('skips muted tracks without moving the channel of the others', async () => {
        const bass = track('BASS', [note(0), note(1)])
        const { player, sent, enable } = setup({ patterns: [pattern('a', [bass, track('PIANO', [note(0), note(1)])])] })
        enable()
        await play(player, 0, 1)
        bass.mute = true
        await play(player, TICK, TICK + 1)
        expect(sent.map((n) => n.channel)).toEqual([0, 1, 1])
    })

    it('delays a swung note like the sound', async () => {
        const kick = track('KICK', [note(0, { beatStep: 1 })], { swingResolution: 2, swingAmount: 0.5 })
        const { player, sent, enable } = setup({ patterns: [pattern('a', [kick])] })
        enable()
        await play(player, 0, TICK)
        expect(sent.map((n) => n.time)).toEqual([1250]) // half a beat at 120 bpm
    })

    it('plays the arrangement in song mode, not the pattern on screen', async () => {
        const onScreen = pattern('screen', [track('CLAP', [note(0)])])
        const rock = pattern('rock', [track('KICK', [note(0)])])
        const lead = pattern('lead', [track('SNARE', [note(0)])])
        const song = {
            id: 's',
            bpm: 120,
            clips: [
                { pattern: 'rock', startMeasure: 0, measureCount: 1 },
                { pattern: 'lead', startMeasure: 0, measureCount: 1 },
            ],
        }
        const { player, sent, enable } = setup({ patterns: [onScreen, rock, lead], song })
        enable()
        await play(player, 0, 1)
        expect(sent.map((n) => n.key).sort()).toEqual([36, 38])
    })

    it('sends a previewed note at its own pitch, the track pitch counted once', async () => {
        const bass = track('BASS', [], { pitch: 4 })
        const { player, sent, enable } = setup({ patterns: [pattern('a', [bass])] })
        enable()
        await player.simpleBeep(0)
        await player.simpleBeep(0, note(0, { pitch: 3 }))
        expect(sent.map((n) => n.key)).toEqual([52, 55])
    })
})
