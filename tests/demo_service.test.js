import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { appState } from '../src/state/app_state.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { kitsFromFile, libraryFromFile } from '../src/patterns/file_format.js'
import Commander from '../src/logic/commands/commander.js'
import HistoryManager from '../src/logic/history_manager.js'
import { DemoService } from '../src/logic/services/demo_service.js'
import { buildDemoIndex, demoFileNames } from '../scripts/sync_rust_assets.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const DEMOS_DIR = join(ROOT, 'assets/data/demos')
const readJson = (path) => JSON.parse(readFileSync(join(ROOT, path), 'utf8'))
const STARTER = readJson('assets/data/library.json')
const ids = (list) => list.map(({ id }) => id)

describe('shipped demos', () => {
    const files = demoFileNames(DEMOS_DIR)
    const demos = files.map((file) => libraryFromFile(readJson(`assets/data/demos/${file}`)))

    it('are listed by the index as they are', () => {
        expect(readJson('assets/data/demos/index.json')).toEqual(buildDemoIndex(DEMOS_DIR))
    })

    it('have unique ids, and the starter library is among them', () => {
        const patternIds = demos.flatMap(({ patterns }) => ids(patterns))
        expect(new Set(patternIds).size).toBe(patternIds.length)
        expect(patternIds).toEqual(expect.arrayContaining(ids(STARTER.patterns)))
    })

    it('keep a song and the patterns it plays in one file', () => {
        for (const { songs = [], patterns } of demos) {
            for (const { clips } of songs) {
                expect(ids(patterns)).toEqual(expect.arrayContaining(clips.map(({ pattern }) => pattern)))
            }
        }
    })
})

describe('DemoService', () => {
    let service
    let registry

    beforeEach(() => {
        appState.patterns = []
        appState.songs = []
        appState.selectedPatternIdx = 0
        appState.selectedSongIdx = 0
        soundRegistry.sounds = {}
        soundRegistry.drumkitList = kitsFromFile(readJson('assets/data/kits.json'))
        soundRegistry.generatedSounds = readJson('assets/data/synth_presets.json')
        const history = new HistoryManager()
        registry = {
            history,
            flatNotes: { applyFlatNotes: vi.fn() },
            resourcesLoader: {
                loadJsonResource: vi.fn(async (path) => readJson(path)),
                loadSamplesForPatterns: vi.fn(async () => []),
                persistPatterns: vi.fn(),
            },
        }
        registry.cmd = new Commander({ history, registry })
        service = new DemoService(registry)
    })

    it('lists the styles from the index alone', async () => {
        const styles = await service.listStyles()
        expect(styles).toHaveLength(demoFileNames(DEMOS_DIR).length)
        expect(registry.resourcesLoader.loadJsonResource).toHaveBeenCalledTimes(1)
    })

    it('adds a song with the patterns it plays, in one undo step', async () => {
        await service.addSong('01-house.json', readJson('assets/data/demos/01-house.json').songs[1].id)

        const [song] = appState.songs
        expect(new Set(song.clips.map(({ pattern }) => pattern))).toEqual(new Set(ids(appState.patterns)))
        const patternCount = appState.patterns.length

        registry.history.undo()
        expect([appState.patterns.length, appState.songs.length]).toEqual([0, 0])
        registry.history.redo()
        expect([appState.patterns.length, appState.songs.length]).toEqual([patternCount, 1])
    })

    it('adds every song and pattern of every style at once, in one undo step', async () => {
        await service.addPatterns('02-techno.json', ['techno'])
        const styles = await service.listStyles()

        await service.addAll()

        expect(new Set(ids(appState.patterns))).toEqual(new Set(styles.flatMap(({ patterns }) => ids(patterns))))
        expect(appState.patterns).toHaveLength(styles.flatMap(({ patterns }) => patterns).length)
        expect(ids(appState.songs)).toEqual(styles.flatMap(({ songs }) => ids(songs)))
        expect(appState.patterns[appState.selectedPatternIdx].id).toBe('techno')

        registry.history.undo()
        expect([ids(appState.patterns), appState.songs]).toEqual([['techno'], []])
    })

    it('keeps a pattern already in the library, and selects it', async () => {
        await service.addPatterns('01-house.json', ['house'])
        await service.addPatterns('02-techno.json', ['techno'])
        appState.patterns[0].bpm = 99

        await service.addPatterns('01-house.json', ['house'])

        expect(ids(appState.patterns)).toEqual(['house', 'techno'])
        expect(appState.patterns[0].bpm).toBe(99)
        expect(appState.selectedPatternIdx).toBe(0)
    })

    it('leaves no synth track of any demo without a sound this app has', async () => {
        const sampleUrls = new Set(
            soundRegistry.drumkitList.flatMap(({ instruments }) => instruments.map(({ url }) => url)),
        )
        for (const { file, patterns } of await service.listStyles()) await service.addPatterns(file, ids(patterns))

        const tracks = appState.patterns.flatMap((pattern) => Object.values(pattern.tracks))
        for (const track of tracks.filter(({ useSoftSynth }) => useSoftSynth)) {
            expect(soundRegistry.generatedSounds, track.name).toHaveProperty(track.synthSoundKey)
        }
        for (const track of tracks.filter((t) => !t.useSoftSynth && !t.useAutoAssignSound)) {
            expect(sampleUrls, track.name).toContain(track.sampleId)
        }
        expect(tracks.some(({ sampleId }) => sampleId === 'metallic/crash.wav')).toBe(true)
    })
})
