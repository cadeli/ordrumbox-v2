/**
 * Automation lanes of a song, from the file to what the player sounds.
 *
 * The player runs on the real flat notes and the real strip mapping; only the
 * voices and the audio parameters are replaced, to record what reaches them.
 * That a lane is heard is asserted on a render, in e2e/song-automation.spec.js.
 *
 * @vitest-environment jsdom
 */
import { readFileSync, readdirSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import Player from '../src/audio/player.js'
import { TICK, PLAYBACK_MODE } from '../src/core/constants.js'
import { fixPatterns, fixSongs } from '../src/patterns/fixer.js'
import { libraryFromFile, libraryToFile } from '../src/patterns/file_format.js'
import { recomputeFlatNotes } from '../src/patterns/pattern_engine.js'

const STEP = TICK / 4
const DEMOS_DIR = 'assets/data/demos/'

const lane = (instrument, target, points, extra = {}) => ({
    instrument,
    target,
    ...extra,
    points: points.map(([step, value]) => ({ step, value })),
})

/** A file with one 4-beat pattern looping over two measures: a note on every step of every track. */
function songFile(automations, tracks = [{ name: 'KICK' }, { name: 'BASS' }]) {
    const notes = Array.from({ length: 16 }, (_, i) => ({ beat: Math.floor(i / 4), step: i % 4, velocity: 0.8 }))
    return {
        patterns: [
            {
                id: 'a',
                name: 'A',
                bpm: 120,
                beatCount: 4,
                tracks: tracks.map((track) => ({ pan: 0, beatCount: 4, stepsPerBeat: 4, notes, ...track })),
            },
        ],
        songs: [
            {
                id: 's',
                name: 'S',
                bpm: 120,
                clips: [{ patternId: 'a', startMeasure: 0, measureCount: 2 }],
                automations,
            },
        ],
    }
}

function load(file) {
    const { patterns: rawPatterns, songs: rawSongs } = libraryFromFile(structuredClone(file))
    const patterns = fixPatterns(rawPatterns)
    return { patterns, song: fixSongs(rawSongs, patterns).songs[0] }
}

/** An AudioParam that keeps the last value it was sent to. */
const fakeParam = () => ({
    value: null,
    setTargetAtTime(value) {
        this.value = value
    },
})

function fakeStrip() {
    const strip = { output: { gain: fakeParam() }, pan: { pan: fakeParam() }, stripNode: { parameters: new Map() } }
    strip.stripNode.parameters.set('cutoff', fakeParam())
    strip.updateFilter = (type, freq, q) => Object.assign(strip, { filterType: type, freq, q })
    strip.updateSaturation = (type, amount) => Object.assign(strip, { saturation: amount })
    strip.updateReverb = (type, amount) => Object.assign(strip, { reverb: amount })
    strip.updateDelay = (type, beats, amount, time, feedback) => Object.assign(strip, { delay: amount, feedback })
    strip.updateSends = ({ echoSend, reverbSend }) => Object.assign(strip, { echoSend, reverbSend })
    return strip
}

/** Plays steps `from` to `to`, and returns what sounded at each, with its strips. */
async function play({ patterns, song }, from, to) {
    const strips = {}
    const mode = { current: PLAYBACK_MODE.SONG }
    const played = []
    const player = new Player({
        audioCtx: { currentTime: 0, sampleRate: 44100 },
        mixer: { strips, getOrCreateStrip: async (name) => (strips[name] ??= fakeStrip()) },
        sounds: {},
        generatedSounds: {},
        patterns,
        getSelectedPatternIdx: () => 0,
        getPlaybackMode: () => mode.current,
        getSong: () => song,
        getFlatNotes: (loop) => recomputeFlatNotes(patterns[0], loop, TICK),
        getFlatNotesForPattern: (pattern, loop, drawn) => recomputeFlatNotes(pattern, loop, TICK, drawn),
        computeFlatNotes: () => new Map(),
        TICK,
        isOffline: true,
        getBpm: () => 120,
    })
    player.sound.play = async (flatNote, time) => {
        const { name } = flatNote.track
        strips[name] ??= fakeStrip()
        player.sound.updateStripFromTrack(strips[name], flatNote.track, time)
        const semitones = Math.round(12 * Math.log2(flatNote.fpitch))
        played.push({ name, step: Math.floor(player.tick / STEP), semitones, swing: flatNote.swingTime })
    }
    for (player.tick = from * STEP; player.tick < to * STEP; player.tick++) {
        await player.playNotes(player.tick, player.tick / 64)
    }
    const stepsOf = (name) => played.filter((note) => note.name === name).map(({ step }) => step)
    return { player, strips, played, stepsOf, mode }
}

const range = (from, to) => Array.from({ length: to - from }, (_, i) => from + i)

describe('song automation: which notes play', () => {
    it('mutes an instrument between two points, and starts over with the loop of the song', async () => {
        const project = load(songFile([lane('BASS', 'mute', [[4, 1], [8, null]])])) // prettier-ignore
        const { stepsOf } = await play(project, 0, 48)
        expect(stepsOf('KICK')).toEqual(range(0, 48))
        expect(stepsOf('BASS')).toEqual([...range(0, 4), ...range(8, 36), ...range(40, 48)])
    })

    it('sounds a track its pattern mutes', async () => {
        const project = load(
            songFile([lane('BASS', 'mute', [[4, 0], [8, null]])], [{ name: 'KICK' }, { name: 'BASS', mute: true }]), // prettier-ignore
        )
        const { stepsOf } = await play(project, 0, 16)
        expect(stepsOf('BASS')).toEqual(range(4, 8))
    })

    it('silences every other instrument under a solo', async () => {
        const project = load(songFile([lane('KICK', 'solo', [[4, 1], [8, null]])])) // prettier-ignore
        const { stepsOf, strips } = await play(project, 0, 6)
        expect(stepsOf('KICK')).toEqual(range(0, 6))
        expect(stepsOf('BASS')).toEqual(range(0, 4))
        expect(strips.BASS.output.gain.value).toBe(0) // its tail too
    })

    it('draws each note under a probability lane, in place of the track probability', async () => {
        const project = load(
            songFile([lane('BASS', 'probability', [[0, 1], [4, 0], [8, null]])], [{ name: 'BASS', probability: 0 }]), // prettier-ignore
        )
        const { stepsOf } = await play(project, 0, 16)
        expect(stepsOf('BASS')).toEqual(range(0, 4))
    })

    it('leaves out a bypassed lane', async () => {
        const project = load(songFile([lane('BASS', 'mute', [[0, 1]], { bypassed: true })]))
        const { stepsOf } = await play(project, 0, 4)
        expect(stepsOf('BASS')).toEqual(range(0, 4))
    })
})

describe('song automation: how a note plays', () => {
    it('transposes in place of the track pitch', async () => {
        const project = load(songFile([lane('BASS', 'transpose', [[2, 0.646], [4, null]])], [{ name: 'BASS', transpose: 3 }])) // prettier-ignore
        const { played } = await play(project, 0, 6)
        expect(played.map(({ semitones }) => semitones)).toEqual([3, 3, 7, 7, 3, 3])
    })

    it('swings a straight track in pairs of steps, from the former key as well', async () => {
        const project = load(songFile([lane('BASS', 'swing', [[4, 0.5]])], [{ name: 'BASS' }]))
        const { played } = await play(project, 0, 8)
        expect(played.map(({ swing }) => swing)).toEqual([0, 0, 0, 0, 0, 0.25, 0, 0.25])
    })
})

describe('song automation: the strip of an instrument', () => {
    const TRACK = { name: 'BASS', volume: 0.5, pan: 0.2, delayMix: 0.1, reverbType: 'room', reverbMix: 0.1 }

    it('sets each control, then gives it back to the pattern', async () => {
        const levels = {
            volume: 1,
            pan: 0,
            cutoff: 0.5,
            q: 1,
            saturation: 0.6,
            delayMix: 0.7,
            delayFeedback: 1,
            reverbMix: 0.8,
        }
        const lanes = Object.entries(levels).map(([target, level]) => lane('BASS', target, [[0, level], [4, null]])) // prettier-ignore
        const project = load(songFile(lanes, [TRACK]))
        const before = structuredClone(project.patterns)

        const { strips } = await play(project, 0, 4)
        expect(strips.BASS).toMatchObject({ filterType: 'lowpass', saturation: 0.6, delay: 0.7, reverb: 0.8 })
        expect(strips.BASS.output.gain.value).toBe(1)
        expect(strips.BASS.pan.pan.value).toBe(-1)
        expect(strips.BASS.freq).toBeCloseTo(632.5, 0)
        expect(strips.BASS.q).toBeCloseTo(18.707)
        expect(strips.BASS.feedback).toBeCloseTo(0.95)

        const { strips: after } = await play(project, 0, 5)
        expect(after.BASS).toMatchObject({ filterType: 'allpass', delay: 0.1, reverb: 0.1, feedback: undefined })
        expect(after.BASS.output.gain.value).toBe(0.5)
        expect(after.BASS.pan.pan.value).toBe(0.2)
        expect(project.patterns).toEqual(before)
    })

    it('glides along a drawn curve, and holds a level set on its own', async () => {
        const curve = [[0, 0], [1, 0.25], [2, 0.5], [3, 0.5], [8, 1]] // prettier-ignore
        const project = load(songFile([lane('BASS', 'saturation', curve)], [TRACK]))
        const at = async (step) => (await play(project, 0, step)).strips.BASS.saturation
        expect(await at(0.5 + 1 / STEP)).toBeCloseTo(0.125)
        expect(await at(1.5 + 1 / STEP)).toBeCloseTo(0.375)
        expect(await at(7.5)).toBe(0.5)
        expect(await at(8 + 1 / STEP)).toBe(1)
    })

    it('takes the place of the LFO, which modulates again after it', async () => {
        const filterCutoffLfo = { type: 'sine', freq: 1, phase: 0, min: 1000, max: 1000 }
        const track = { ...TRACK, filterType: 'lowpass', filterCutoff: 500, filterCutoffLfo }
        const project = load(songFile([lane('BASS', 'cutoff', [[4, 1], [8, null]])], [track])) // prettier-ignore
        const modulated = async (from, to) =>
            (await play(project, from, to)).strips.BASS.stripNode.parameters.get('cutoff').value
        expect(await modulated(0, 4)).toBe(1500)
        expect(await modulated(4, 8)).toBeNull()
        expect(await modulated(4, 9)).toBe(1500)
    })

    it('gives the strips back when the pattern plays instead of the song', async () => {
        const project = load(songFile([lane('BASS', 'volume', [[0, 0]])], [TRACK]))
        const { player, strips, mode } = await play(project, 0, 1)
        expect(strips.BASS.output.gain.value).toBe(0)
        mode.current = PLAYBACK_MODE.PATTERN
        await player.playNotes(1, 0)
        expect(strips.BASS.output.gain.value).toBe(0.5)
    })
})

describe('song automation: the file', () => {
    it('keeps every lane of the demo songs, through a load and an export', () => {
        const files = readdirSync(DEMOS_DIR).filter((name) => name !== 'index.json')
        let laneCount = 0
        for (const name of files) {
            const file = JSON.parse(readFileSync(DEMOS_DIR + name, 'utf8'))
            const { patterns: rawPatterns, songs: rawSongs } = libraryFromFile(file)
            const patterns = fixPatterns(structuredClone(rawPatterns))
            const { songs } = fixSongs(rawSongs, patterns)
            const written = libraryToFile({ patterns, songs }).songs
            const withCurrentKeys = (lanes) =>
                lanes?.map((entry) => ({ ...entry, target: entry.target === 'swing' ? 'groove' : entry.target }))

            written.forEach((song, i) => {
                expect(song.automations).toEqual(withCurrentKeys(file.songs[i].automations))
                laneCount += song.automations?.length ?? 0
                const played = new Set(
                    song.clips
                        .flatMap(({ patternId }) => patterns.find(({ id }) => id === patternId).tracks)
                        .map((track) => track.name),
                )
                // a lane finds its tracks by name
                for (const { instrument } of song.automations ?? []) expect(played).toContain(instrument)
            })
        }
        expect(laneCount).toBeGreaterThan(100)
    })

    it('drops what cannot be played, and reads the rest', () => {
        const { song } = load(
            songFile([
                { instrument: '', target: 'mute', points: [] },
                lane('BASS', 'wobble', [[0, 1]]),
                lane('BASS', 'volume', [[8, 2], [4, 0.5], ['x', 1], [4, 0.6], [6, 'loud']]), // prettier-ignore
            ]),
        )
        expect(song.automations).toEqual([lane('BASS', 'volume', [[4, 0.6], [8, 1]])]) // prettier-ignore
    })
})
