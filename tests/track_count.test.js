// A pattern has eight tracks at most: what is shown, generated and added keeps to it, and
// a pattern that came with more loses no note.
import { describe, it, expect } from 'vitest'
import { isTrackListFull, makeRoomForTrack, shownTrackIdxs } from '../src/core/tracks.js'
import SongStructure from '../src/logic/generators/song_structure.js'

const NOTE = { beat: 0, beatStep: 0 }
/** One letter per track: "x" has a note, "-" is empty. */
const tracksOf = (text) => [...text].map((mark, i) => ({ name: `T${i}`, notes: mark === 'x' ? [NOTE] : [] }))

describe('tracks of a pattern', () => {
    it('leaves out the last empty tracks past the eighth, never one with notes', () => {
        expect(shownTrackIdxs(tracksOf('x-x'))).toEqual([0, 1, 2])
        expect(shownTrackIdxs(tracksOf('x-xxxx-x-x'))).toEqual([0, 1, 2, 3, 4, 5, 7, 9])
        expect(shownTrackIdxs(tracksOf('xxxxxxxxxx'))).toHaveLength(10)
    })

    it('keeps the empty track being edited as long as there is room', () => {
        expect(shownTrackIdxs(tracksOf('xxxxxxx---'), 9)).toEqual([0, 1, 2, 3, 4, 5, 6, 9])
        expect(shownTrackIdxs(tracksOf('xxxxxxxx-'), 8)).toHaveLength(8)
    })

    it('makes room with an empty track, and refuses when all of them play', () => {
        const pattern = { tracks: tracksOf('xx-xx-xx') }
        expect(makeRoomForTrack(pattern)).toBe(true)
        expect(pattern.tracks.map(({ name }) => name)).toEqual(['T0', 'T1', 'T2', 'T3', 'T4', 'T6', 'T7'])
        const full = { tracks: tracksOf('xxxxxxxx') }
        expect(makeRoomForTrack(full)).toBe(false)
        expect(isTrackListFull(full)).toBe(true)
        expect(full.tracks).toHaveLength(8)
    })

    it('fits every generated style in eight tracks, with its kick and its bass', () => {
        const extras = Object.fromEntries(SongStructure.OPTIONAL_EXTRAS.map((name) => [name, 'any']))
        for (const structure of Object.values(SongStructure.STRUCTURES)) {
            const names = SongStructure.fitted({ ...extras, ...structure }).map(([name]) => name)
            expect(names.length).toBeLessThanOrEqual(8)
            expect(names).toContain('KICK')
            if (structure.BASS) expect(names).toContain('BASS')
        }
    })
})
