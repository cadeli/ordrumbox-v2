import { describe, it, expect, beforeEach } from 'vitest'
import { appState } from '../src/state/app_state.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { DrumkitService } from '../src/logic/services/drumkit_service.js'

let drumkitService

describe('drumkit service — sound lookups', () => {
    beforeEach(() => {
        drumkitService = new DrumkitService({})
        appState.reset()
        soundRegistry.reset()
        soundRegistry.drumkitList = [{ name: 'real' }, { name: '808' }]
        appState.selectedDrumkitIdx = 0
        soundRegistry.sounds = {
            'real/kick.wav': { kitName: 'real', buffer: null },
            '808/kick.wav': { kitName: '808', buffer: null },
        }
    })

    // getCurrentKitSounds() returned every kit's sounds, so the drumkit manager
    // listed foreign samples under the current kit and pre-selected one of them.
    it('current kit sounds exclude the other kits', () => {
        expect(drumkitService.getCurrentKitSounds().map((s) => s.url)).toEqual(['real/kick.wav'])
    })

    it('getAllSounds spans every kit', () => {
        expect(drumkitService.getAllSounds().map((s) => s.url)).toEqual(['real/kick.wav', '808/kick.wav'])
    })

    it('follows the selected kit', () => {
        appState.selectedDrumkitIdx = 1
        expect(drumkitService.getCurrentKitSounds().map((s) => s.url)).toEqual(['808/kick.wav'])
    })
})

describe('drumkit service — kit edits', () => {
    const urls = (name) => soundRegistry.drumkitList.find((kit) => kit.name === name)?.instruments.map(({ url }) => url)
    const buffer = { duration: 0.5 }
    const wav = (name) => ({ name, arrayBuffer: async () => new ArrayBuffer(8) })

    beforeEach(() => {
        drumkitService = new DrumkitService({})
        appState.reset()
        soundRegistry.reset()
        appState.selectedDrumkitIdx = 0
    })

    it('a sample added without any kit goes into a kit that is listed, so it is saved', async () => {
        const { kitName } = await drumkitService.addSample(wav('kick.wav'), buffer)

        expect(kitName).toBe('imported')
        expect(urls('imported')).toEqual(['kick.wav'])
        expect(drumkitService.currentKitName()).toBe('imported')
    })

    it('a sample is in one kit at a time while it is added, moved and removed', async () => {
        soundRegistry.drumkitList = [{ name: 'a', instruments: [] }]
        await drumkitService.addSample(wav('kick.wav'), buffer)
        soundRegistry.sounds['kick.wav'].gainDb = -3
        drumkitService.moveToKit('kick.wav', 'b')

        expect(urls('a')).toEqual([])
        expect(urls('b')).toEqual(['kick.wav'])
        expect(soundRegistry.drumkitList[1].instruments[0].gainDb).toBe(-3)

        drumkitService.removeSample('kick.wav')
        expect(urls('b')).toEqual([])
    })
})
