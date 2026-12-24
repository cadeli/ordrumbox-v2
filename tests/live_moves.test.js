/**
 * Fill, break and stutters, heard through the player: which notes sound on which tick.
 *
 * @vitest-environment jsdom
 */
import { beforeEach, describe, expect, it } from 'vitest'
import Player from '../src/audio/player.js'
import FlatNote from '../src/model/flat_note.js'
import { PLAYBACK_MODE, TICK } from '../src/core/constants.js'

const MEASURE = 4 * TICK

const track = (name, steps, more = {}) => ({
    name,
    stepsPerBeat: 4,
    beatCount: 4,
    notes: steps.map((step) => ({ beat: Math.floor(step / 4), beatStep: step % 4, velocity: 0.8, pitch: 0 })),
    ...more,
})

const makePattern = (beatCount = 4) => ({
    id: 'p',
    name: 'p',
    beatCount,
    tracks: [
        track('KICK', [0, 8]),
        track('SNARE', [4, 12]),
        track('CHH', [0, 2, 4, 6, 8, 10, 12, 14]),
        track('BASS', [0, 6, 13]),
        track('PIANO', [0, 12]),
    ],
})

const flatNotesOf = (pattern) => {
    const map = new Map()
    for (const owner of pattern.tracks) {
        for (const note of owner.notes) {
            const tick = (note.beat * 4 + note.beatStep) * (TICK / 4)
            map.set(tick, [...(map.get(tick) ?? []), new FlatNote(tick, owner, note)])
        }
    }
    return map
}

function makeDeck({ pattern = makePattern(), song = null } = {}) {
    let heard = []
    const player = new Player({
        audioCtx: { currentTime: 0, sampleRate: 44100 },
        mixer: {},
        sounds: {},
        generatedSounds: {},
        patterns: [pattern],
        getSelectedPatternIdx: () => 0,
        getPlaybackMode: () => (song ? PLAYBACK_MODE.SONG : PLAYBACK_MODE.PATTERN),
        getSong: () => song,
        getFlatNotes: () => flatNotesOf(pattern),
        getFlatNotesForPattern: flatNotesOf,
        computeFlatNotes: () => {},
        TICK,
        isOffline: true,
    })
    player.sound.play = async ({ track: { name }, note }) => {
        heard.push({ name, velocity: note.velocity })
    }
    let tick = 0
    return {
        moves: player.liveMoves,
        /** Plays up to `end`, excluded. @returns {{tick: number, name: string, velocity: number}[]} */
        async playTo(end) {
            const notes = []
            for (; tick < end; tick++) {
                heard = []
                await player.playNotes(tick, 0)
                notes.push(...heard.map((note) => ({ tick, ...note })))
            }
            return notes
        },
        restart: () => (tick = 0),
    }
}

const at = (notes, from = 0) => notes.map(({ tick, name }) => `${tick - from}:${name}`)
const namesOf = (notes) => [...new Set(notes.map(({ name }) => name))].sort()

describe('moves played by hand', () => {
    let deck
    let measure

    beforeEach(async () => {
        deck = makeDeck()
        measure = at(await makeDeck().playTo(MEASURE))
    })

    it('a fill rolls the snare louder and louder on the last beat, the other drums out', async () => {
        await deck.playTo(10)
        deck.moves.press('fill')
        expect(deck.moves.stateOf('fill')).toBe('armed')
        const before = await deck.playTo(3 * TICK)
        expect(at(before)).toEqual(measure.filter((n) => parseInt(n) >= 10 && parseInt(n) < 3 * TICK))

        const fill = await deck.playTo(MEASURE)
        const roll = fill.filter(({ name }) => name === 'SNARE')
        expect(roll.map(({ tick }) => tick - 3 * TICK)).toEqual([0, 4, 8, 12, 16, 20, 24, 28])
        expect(roll.map(({ velocity }) => velocity)).toEqual(roll.map(({ velocity }) => velocity).sort())
        expect(roll[0].velocity).toBeLessThan(roll[7].velocity)
        expect(namesOf(fill)).toEqual(['BASS', 'PIANO', 'SNARE'])
        expect(at(await deck.playTo(2 * MEASURE), MEASURE)).toEqual(measure)
        expect(deck.moves.stateOf('fill')).toBe('off')
    })

    it('a fill pressed during the last beat waits for the next one, and a second press calls it off', async () => {
        await deck.playTo(3 * TICK + 5)
        deck.moves.press('fill')
        const next = (await deck.playTo(2 * MEASURE)).filter(({ name }) => name === 'SNARE')
        expect(next.filter(({ tick }) => tick >= MEASURE + 3 * TICK)).toHaveLength(8)

        deck.moves.press('fill')
        deck.moves.press('fill')
        expect(at(await deck.playTo(3 * MEASURE), 2 * MEASURE)).toEqual(measure)
    })

    it('a fill without a snare to hear rolls another drum', async () => {
        const pattern = makePattern()
        pattern.tracks[1].mute = true
        deck = makeDeck({ pattern })
        await deck.playTo(1)
        deck.moves.press('fill')
        const last = (await deck.playTo(MEASURE)).filter(({ tick }) => tick >= 3 * TICK)
        expect(last.filter(({ name }) => name === 'CHH')).toHaveLength(8)
    })

    it('a break held takes the kick and the bass out until the beat after it is let go', async () => {
        await deck.playTo(1)
        deck.moves.press('break')
        const held = await deck.playTo(MEASURE + 5)
        expect(namesOf(held)).toEqual(['CHH', 'PIANO', 'SNARE'])
        deck.moves.release('break')
        const after = at(await deck.playTo(2 * MEASURE), MEASURE)
        expect(after).toEqual(measure.filter((n) => parseInt(n) >= 5))
    })

    it('a break clicked lasts to the end of the measure, and through the next one when it is near', async () => {
        await deck.playTo(1)
        deck.moves.press('break')
        deck.moves.release('break', true)
        expect(namesOf(await deck.playTo(MEASURE))).not.toContain('KICK')
        expect(at(await deck.playTo(MEASURE + 3 * TICK - 5), MEASURE)).toContain('0:KICK')

        deck.moves.press('break')
        deck.moves.release('break', true)
        await deck.playTo(MEASURE + 3 * TICK)
        expect(namesOf(await deck.playTo(3 * MEASURE))).toEqual(['CHH', 'PIANO', 'SNARE'])
        expect(at(await deck.playTo(4 * MEASURE), 3 * MEASURE)).toEqual(measure)
    })

    it.each([
        ['1', TICK],
        ['1/2', TICK / 2],
        ['1/4', TICK / 4],
        ['1/8', TICK / 8],
    ])(
        'a stutter of %s repeats what was just heard, then finds the pattern where it would be',
        async (move, length) => {
            await deck.playTo(TICK - 1)
            deck.moves.press(move)
            const pattern = at(await makeDeck().playTo(TICK), TICK - length).filter((n) => parseInt(n) >= 0)
            for (let i = 0; i < 5; i++) {
                const start = TICK + i * length
                expect(
                    at(
                        (await deck.playTo(start + length)).filter(({ tick }) => tick >= start),
                        start,
                    ),
                ).toEqual(pattern)
            }
            deck.moves.release(move)
            const until = TICK + 6 * length
            await deck.playTo(until)
            const rest = await deck.playTo(2 * MEASURE)
            const whole = [...measure, ...at(await makeDeck().playTo(MEASURE), -MEASURE)]
            expect(at(rest)).toEqual(whole.filter((n) => parseInt(n) >= until))
        },
    )

    it('a stutter clicked goes on to the end of the measure', async () => {
        await deck.playTo(2 * TICK - 1)
        deck.moves.press('1')
        deck.moves.release('1', true)
        const rolled = await deck.playTo(MEASURE)
        expect(at(rolled)).toEqual([
            '64:SNARE',
            '64:CHH',
            '80:CHH',
            '80:BASS',
            '96:SNARE',
            '96:CHH',
            '112:CHH',
            '112:BASS',
        ])
        expect(at(await deck.playTo(2 * MEASURE), MEASURE)).toEqual(measure)
    })

    it('one stutter takes over from another', async () => {
        await deck.playTo(TICK - 1)
        deck.moves.press('1')
        await deck.playTo(TICK + 3)
        deck.moves.press('1/4')
        await deck.playTo(TICK + 10)
        expect(deck.moves.stateOf('1')).toBe('off')
        expect(deck.moves.stateOf('1/4')).toBe('heard')
        expect(at(await deck.playTo(2 * TICK), TICK)).toEqual(['16:SNARE', '16:CHH', '24:SNARE', '24:CHH'])
    })

    it('the end of a short pattern is the end of its measure', async () => {
        const pattern = makePattern(3)
        deck = makeDeck({ pattern })
        await deck.playTo(1)
        deck.moves.press('fill')
        const roll = (await deck.playTo(3 * TICK)).filter(({ name, tick }) => name === 'SNARE' && tick >= 2 * TICK)
        expect(roll).toHaveLength(8)
    })

    it('a move does not outlive the transport sent elsewhere', async () => {
        await deck.playTo(2 * TICK)
        deck.moves.press('break')
        await deck.playTo(3 * TICK + 1)
        deck.restart()
        expect(at(await deck.playTo(MEASURE))).toEqual(measure)
        expect(deck.moves.stateOf('break')).toBe('off')
    })

    it('plays over a song as over a pattern', async () => {
        const song = { id: 's', name: 's', bpm: 120, clips: [{ pattern: 'p', startMeasure: 0, measureCount: 8 }] }
        deck = makeDeck({ song })
        await deck.playTo(1)
        deck.moves.press('fill')
        const fill = (await deck.playTo(MEASURE)).filter(({ tick }) => tick >= 3 * TICK)
        expect(fill.filter(({ name }) => name === 'SNARE')).toHaveLength(8)
        expect(namesOf(fill)).not.toContain('CHH')

        await deck.playTo(MEASURE + TICK - 1)
        deck.moves.press('1')
        await deck.playTo(MEASURE + TICK)
        deck.moves.release('1', true)
        const rolled = at(await deck.playTo(MEASURE + 3 * TICK), MEASURE + TICK)
        expect(rolled.filter((n) => n.endsWith('KICK'))).toEqual(['0:KICK', '32:KICK'])
        await deck.playTo(2 * MEASURE)
        expect(at(await deck.playTo(3 * MEASURE), 2 * MEASURE)).toEqual(measure)
    })
})
