import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { handleToolCall, resetLibraryCache } from '../ordrumboxMcpserver.mjs'
import { appState } from '../src/state/app_state.js'

const call = async (name, args) => JSON.parse((await handleToolCall(name, args)).content[0].text)

describe('MCP tools persist to library.json', () => {
    let dir

    /** Forget the in-memory state, as a restarted server would. */
    const restart = () => {
        appState.reset()
        resetLibraryCache()
    }

    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'ordrumbox-mcp-'))
        await mkdir(join(dir, 'patterns'))
        await writeFile(join(dir, 'library.json'), JSON.stringify({ info: {}, songs: [], patterns: [] }))
        vi.stubEnv('ORDRUMBOX_MCP_DATA_DIR', dir)
        restart()
        await call('createNewPattern', { patternName: 'Beat' })
        await call('addNotesToPattern', { patternName: 'Beat', notes: [{ trackName: 'KICK', step: 5 }] })
    })

    afterEach(async () => {
        vi.unstubAllEnvs()
        restart()
        await rm(dir, { recursive: true, force: true })
    })

    it('updateTrack edits an existing track and survives a restart', async () => {
        const result = await call('updateTrack', {
            patternName: 'Beat',
            trackName: 'KICK',
            updates: { velocity: 0.5, filterType: 'lowpass', filterFreq: 400 },
            noteUpdates: { euclideanRotation: 3 },
        })
        expect(result).toMatchObject({ action: 'updated', trackName: 'KICK', notesUpdated: 1 })

        restart()
        const pattern = await call('loadPattern', { patternName: 'Beat' })
        expect(pattern).toMatchObject({ bpm: 120, beatCount: 4 })
        expect(pattern.tracks).toHaveLength(1)
        expect(pattern.tracks[0]).toMatchObject({ velocity: 0.5, filterType: 'lowpass', filterFreq: 400 })
        expect(pattern.tracks[0].notes[0]).toMatchObject({ beat: 1, beatStep: 1, euclideanRotation: 3 })
    })

    it('keeps every pattern when a client sends several calls at once', async () => {
        const names = ['A', 'B', 'C', 'D', 'E']
        await Promise.all(names.map((patternName) => call('createNewPattern', { patternName })))

        restart()
        expect((await call('listPatterns', {})).patterns).toEqual([...names, 'Beat'].sort())
    })

    it('updateTrack adds a missing track', async () => {
        const result = await call('updateTrack', { patternName: 'Beat', trackName: 'SNARE', updates: { pan: 0.2 } })
        expect(result.action).toBe('added')
        const { tracks } = await call('loadPattern', { patternName: 'Beat' })
        expect(tracks.map((t) => t.name)).toEqual(['KICK', 'SNARE'])
    })

    it('writes the same compact entry to library.json and to the pattern file', async () => {
        const library = JSON.parse(await readFile(join(dir, 'library.json'), 'utf8'))
        const file = JSON.parse(await readFile(join(dir, 'patterns', 'beat.json'), 'utf8'))
        expect(library.patterns).toEqual([file])
        expect(JSON.stringify(library)).not.toContain('stepPercent')
    })

    describe('createNewPattern checks the name', () => {
        const patternFiles = async () => (await readdir(join(dir, 'patterns'))).sort()

        it.each(['Beat', 'beat', ' BEAT '])(
            'refuses %j, already in the library after a restart',
            async (patternName) => {
                restart()
                const result = await call('createNewPattern', { patternName })
                expect(result.message).toMatch(/already/)
                expect((await call('listPatterns', {})).patterns).toEqual(['Beat'])
                expect((await call('loadPattern', { patternName: 'Beat' })).tracks).toHaveLength(1)
            },
        )

        it('refuses a name whose file belongs to another pattern', async () => {
            await call('createNewPattern', { patternName: 'Hip Hop' })
            expect((await call('createNewPattern', { patternName: 'hip-hop' })).message).toMatch(/already/)
        })

        it.each(['', '   ', '!!!'])('refuses %j, which cannot name a file', async (patternName) => {
            expect((await call('createNewPattern', { patternName })).status).toBe('error')
            expect(await patternFiles()).toEqual(['beat.json'])
        })

        it('gives each non-Latin name its own file', async () => {
            await call('createNewPattern', { patternName: 'ビート' })
            await call('createNewPattern', { patternName: 'Ритм 2' })
            await call('createNewPattern', { patternName: 'Café' })
            expect(await patternFiles()).toEqual(['beat.json', 'café.json', 'ритм_2.json', 'ビート.json'].sort())
        })
    })

    it('finds a pattern whatever the case of its name, right after a restart', async () => {
        restart()
        const result = await call('setPatternBpm', { patternName: 'beat', bpm: 95 })
        expect(result).toMatchObject({ patternName: 'Beat', bpm: 95 })
    })

    it('keeps note values within their range, for new notes and for noteUpdates', async () => {
        const firstNote = async () => (await call('loadPattern', { patternName: 'Beat' })).tracks[0].notes[0]

        await call('addNotesToPattern', {
            patternName: 'Beat',
            notes: [{ trackName: 'KICK', step: 5, velocity: 9, pan: -4, rate: 86 }],
        })
        expect(await firstNote()).toMatchObject({ velocity: 1, pan: -1, rate: 16 })

        await call('updateTrack', {
            patternName: 'Beat',
            trackName: 'KICK',
            updates: {},
            noteUpdates: { velocity: -2, pan: 7 },
        })
        expect(await firstNote()).toMatchObject({ velocity: 0, pan: 1 })
    })

    it('refuses a note value that is not a number, and writes nothing', async () => {
        const notes = [
            { trackName: 'KICK', step: 0 },
            { trackName: 'KICK', step: 1, velocity: 'loud' },
        ]
        const result = await call('addNotesToPattern', { patternName: 'Beat', notes })
        expect(result.message).toMatch(/velocity/)
        // nor may the rejected call come back with the next one
        await call('setPatternBpm', { patternName: 'Beat', bpm: 90 })
        expect((await call('loadPattern', { patternName: 'Beat' })).tracks[0].notes).toHaveLength(1)
    })
})
