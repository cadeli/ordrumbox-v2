import { makeAppStateMock } from './helpers/app_state_mock.js'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { serviceRegistry } from '../src/state/service_loader.js'

const mockDecodeAudioData = vi.fn().mockResolvedValue({
    duration: 0.5,
    numberOfChannels: 1,
    sampleRate: 44100,
    length: 22050,
    getChannelData: () => new Float32Array(22050),
})

const mockCacheSample = vi.fn().mockResolvedValue(undefined)
const mockCacheDrumkits = vi.fn().mockResolvedValue(undefined)

vi.mock('../src/cache/idb_cache.js', () => ({
    cacheSample: (...a) => mockCacheSample(...a),
    cacheDrumkits: (...a) => mockCacheDrumkits(...a),
}))

const mockPlaybackEmit = vi.fn()
vi.mock('../src/state/event_bus.js', () => ({
    playbackEvents: {
        emit: (...a) => mockPlaybackEmit(...a),
    },
    __esModule: true,
}))

const sharedSoundRegistry = {
    sounds: {},
    drumkitList: [],
}

vi.mock('../src/state/service_loader.js', () => ({
    serviceRegistry: {
        audioCtx: {
            decodeAudioData: (...a) => mockDecodeAudioData(...a),
        },
        cmd: null,
    },
    __esModule: true,
}))

const sharedAppState = makeAppStateMock()

vi.mock('../src/state/app_state.js', () => ({
    appState: sharedAppState,
    __esModule: true,
}))

vi.mock('../src/state/sound_registry.js', () => ({
    soundRegistry: sharedSoundRegistry,
    __esModule: true,
}))

function makeWavFile(name, webkitRelativePath = '') {
    const buffer = new ArrayBuffer(100)
    const blob = new Blob([buffer], { type: 'audio/wav' })
    const file = new File([blob], name, { type: 'audio/wav' })
    Object.defineProperty(file, 'webkitRelativePath', { value: webkitRelativePath })
    return file
}

describe('AudioImportService', () => {
    let AudioImportService

    beforeEach(async () => {
        vi.restoreAllMocks()
        mockDecodeAudioData.mockClear()
        mockCacheSample.mockClear()
        mockCacheDrumkits.mockClear()
        mockPlaybackEmit.mockClear()

        sharedSoundRegistry.sounds = {}
        sharedSoundRegistry.drumkitList = []
        sharedAppState.selectedDrumkitIdx = 0
        sharedAppState.patterns = []
        sharedAppState.selectedPatternIdx = 0

        const mod = await import('../src/logic/services/audio_import_service.js')
        AudioImportService = mod.default
    })

    it('imports a directory of WAV files as a drumkit', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav'), makeWavFile('snare.wav', 'my_drums/snare.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        const result = await service.importDirectory(files)

        expect(result.kitName).toBe('my_drums')
        expect(result.fileCount).toBe(2)
    })

    it('registers sounds in soundRegistry', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        expect(sharedSoundRegistry.sounds['my_drums/kick.wav']).toBeDefined()
        expect(sharedSoundRegistry.sounds['my_drums/kick.wav'].kitName).toBe('my_drums')
        expect(sharedSoundRegistry.sounds['my_drums/kick.wav'].isLoad).toBe(true)
    })

    it('registers drumkit in soundRegistry', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        const kit = sharedSoundRegistry.drumkitList.find(({ name }) => name === 'my_drums')
        expect(kit.instruments).toHaveLength(1)
    })

    it('adds drumkit to drumkitList', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav'), makeWavFile('hat.wav', 'my_drums/hat.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        const kit = sharedSoundRegistry.drumkitList.find((d) => d.name === 'my_drums')
        expect(kit).toBeDefined()
        expect(kit.instruments).toHaveLength(2)
    })

    it('updates selectedDrumkitIdx', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        expect(sharedAppState.selectedDrumkitIdx).toBeGreaterThanOrEqual(0)
    })

    it('decodes audio data for each file', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav'), makeWavFile('snare.wav', 'my_drums/snare.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        expect(mockDecodeAudioData).toHaveBeenCalledTimes(2)
    })

    it('caches samples to IDB', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        expect(mockCacheSample).toHaveBeenCalledWith('my_drums/kick.wav', expect.any(ArrayBuffer), {
            isUserSample: true,
        })
    })

    it('caches drumkits to IDB', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        expect(mockCacheDrumkits).toHaveBeenCalledWith(expect.objectContaining({ my_drums: expect.any(Object) }))
    })

    it('emits drumkitChange event', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        expect(mockPlaybackEmit).toHaveBeenCalledWith('drumkitChange')
    })

    it('returns successful result with kitName and fileCount', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        const result = await service.importDirectory(files)

        expect(result.kitName).toBe('my_drums')
        expect(result.fileCount).toBe(1)
        expect(result.warning).toBeUndefined()
    })

    it('returns 0 files for directory with no audio files', async () => {
        const files = [makeWavFile('readme.txt', 'my_drums/readme.txt')]
        const service = new AudioImportService({ registry: serviceRegistry })
        const result = await service.importDirectory(files)

        expect(result.fileCount).toBe(0)
        expect(result.kitName).toBe('')
    })

    it('returns warning for empty directory', async () => {
        const files = [makeWavFile('readme.txt', 'my_drums/readme.txt')]
        const service = new AudioImportService({ registry: serviceRegistry })
        const result = await service.importDirectory(files)

        expect(result.warning).toContain('No audio files found')
    })

    it('updates existing drumkit if name matches', async () => {
        sharedSoundRegistry.drumkitList.push({ name: 'my_drums', instruments: [] })

        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        const kit = sharedSoundRegistry.drumkitList.find((d) => d.name === 'my_drums')
        expect(kit.instruments).toHaveLength(1)
        expect(sharedAppState.selectedDrumkitIdx).toBe(0)
    })

    it('assigns instrument keys via InstrumentsManager', async () => {
        const files = [makeWavFile('kick.wav', 'my_drums/kick.wav')]
        const service = new AudioImportService({ registry: serviceRegistry })
        await service.importDirectory(files)

        const sound = sharedSoundRegistry.sounds['my_drums/kick.wav']
        expect(sound.key).toBeDefined()
        expect(typeof sound.key).toBe('string')
    })
})
