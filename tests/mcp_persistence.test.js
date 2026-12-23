import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
})
