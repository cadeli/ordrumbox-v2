import { appState } from '../../state/app_state.js'
import { playbackEvents } from '../../state/event_bus.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { instrumentsManager } from './instruments_manager/index.js'
import { kitFromFile, kitToFile } from '../../patterns/file_format.js'
import { analyzeSample, clearAnalysisCache } from '../../audio/sample_analyzer.js'
import { bufferToWav } from '../../audio/export/wav_encoder.js'
import { cacheSample } from '../../cache/idb_cache.js'
import { logger } from '../../core/logger.js'
import { reportUserError } from '../../core/notify.js'
import { EVENTS } from '../../core/events.js'

const TAG = 'DrumkitService'

/** What a kit stores about one of its sounds. @param {import('../../state/sound_registry.js').SoundEntry} sound */
const kitEntryOf = (sound) => ({
    url: sound.url,
    displayName: sound.displayName,
    key: sound.key,
    rootMidi: sound.rootMidi ?? null,
    peakDb: sound.peakDb ?? null,
    decay: sound.decay ?? null,
    gainDb: sound.gainDb ?? 0,
    tune: sound.tune ?? 0,
})

export class DrumkitService {
    #registry

    /**
     * @param {object} registry - service container
     */
    constructor(registry) {
        this.#registry = registry
    }

    /** @param {string} name */
    #findKit(name) {
        return soundRegistry.drumkitList.find((kit) => kit.name === name)
    }

    /** Lists a loaded sound in a kit, created when it does not exist. */
    #addToKit(name, sound) {
        let kit = this.#findKit(name)
        if (!kit) {
            kit = { name, instruments: [] }
            soundRegistry.drumkitList.push(kit)
        }
        kit.instruments.push(kitEntryOf(sound))
    }

    /** @param {string} name @param {string} url */
    #removeFromKit(name, url) {
        const kit = this.#findKit(name)
        if (kit?.instruments) kit.instruments = kit.instruments.filter((entry) => entry.url !== url)
    }

    /**
     * Copies the settings of the loaded sounds back into the entries of their kit, which
     * is what gets stored, then saves the kits. Every edit of a kit ends here.
     * @param {...string} kitNames the kits that changed
     */
    #saveKits(...kitNames) {
        for (const name of kitNames) {
            const kit = this.#findKit(name)
            if (!kit) continue
            kit.isEdited = true
            kit.instruments = (kit.instruments ?? []).map((entry) => {
                const sound = soundRegistry.sounds[entry.url]
                return sound ? { ...entry, ...kitEntryOf(sound), url: entry.url } : entry
            })
        }
        this.#registry.resourcesLoader?.persistDrumkits?.()
    }

    /** Stores the audio of an edited sample: the browser holds its only copy. */
    async #saveSampleFile(url, arrayBuffer) {
        try {
            await cacheSample(url, arrayBuffer, { isUserSample: true })
        } catch (err) {
            reportUserError('DrumkitService.sample', 'The sample could not be saved in the browser', { cause: err })
        }
    }

    /** Saves the settings (gain, tune, decay) of one sound with its kit. @param {string} soundKey */
    saveSound(soundKey) {
        const kitName = soundRegistry.sounds[soundKey]?.kitName
        if (kitName) this.#saveKits(kitName)
    }

    /** Every loaded sound, whatever kit it belongs to. */
    /** @returns {Array<import('../../state/sound_registry.js').SoundEntry & {url: string}>} */
    getAllSounds() {
        return Object.entries(soundRegistry.sounds).map(([url, s]) => ({ url, ...s }))
    }

    /**
     * Sounds of the selected kit only.
     *
     * This used to return every kit's sounds, so the drumkit manager listed foreign
     * samples under the current kit and pre-selected one of them.
     */
    /** @returns {Array<import('../../state/sound_registry.js').SoundEntry & {url: string}>} */
    getCurrentKitSounds() {
        const kit = this.currentKitName()
        return this.getAllSounds().filter((sound) => sound.kitName === kit)
    }

    /** @returns {string} */
    currentKitName() {
        return soundRegistry.drumkitList[appState.selectedDrumkitIdx]?.name ?? null
    }

    /** @returns {{name: string, samples: object[]}|null} the current kit as a file holds it */
    exportCurrentKit() {
        const name = this.currentKitName()
        if (!name) return null

        const instruments = Object.values(soundRegistry.sounds)
            .filter((sound) => sound.kitName === name)
            .map(kitEntryOf)

        // no version field: restoreDrumkit validates the shape it needs, so a
        // stored number could never gate anything
        return kitToFile({ name, instruments })
    }

    /** @param {Record<string, unknown>} raw @returns {Promise<string>} */
    async restoreDrumkit(raw) {
        const data = kitFromFile(raw)
        if (!data || typeof data.name !== 'string' || !Array.isArray(data.instruments)) {
            throw new Error('Missing drumkit name or instruments')
        }

        const instruments = data.instruments
            .filter((sample) => typeof sample?.url === 'string' && typeof sample?.key === 'string')
            .map((sample) => ({
                url: sample.url,
                displayName: sample.displayName ?? sample.url,
                key: sample.key,
                rootMidi: sample.rootMidi ?? null,
                peakDb: sample.peakDb ?? null,
                decay: sample.decay ?? null,
                gainDb: sample.gainDb ?? 0,
                tune: sample.tune ?? 0,
            }))
        if (!instruments.length) throw new Error('No valid instruments')

        const kit = { name: data.name, instruments: structuredClone(instruments) }
        const existingIdx = soundRegistry.drumkitList.findIndex((entry) => entry.name === kit.name)
        if (existingIdx === -1) soundRegistry.drumkitList.push(kit)
        else soundRegistry.drumkitList.splice(existingIdx, 1, kit)

        for (const sample of instruments) {
            const sound = soundRegistry.sounds[sample.url]
            if (!sound) continue
            Object.assign(sound, sample, { kitName: kit.name })
        }

        const kitIdx = soundRegistry.drumkitList.findIndex((entry) => entry.name === kit.name)
        appState.selectedDrumkitIdx = kitIdx
        appState.selectedDrumkit = kit.name
        this.#saveKits(kit.name)
        try {
            await this.#registry.resourcesLoader?.loadMissingSamplesFromDrumkits([kit])
            await this.#registry.cmd?.autoAssignSoundsForNewDrumkit?.()
        } catch (err) {
            logger.warn(TAG, `Some samples could not be loaded for "${kit.name}": ${err.message}`)
            throw err
        }

        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        return kit.name
    }

    /** @param {string} soundKey @param {string} newKitName */
    moveToKit(soundKey, newKitName) {
        const sound = soundRegistry.sounds[soundKey]
        if (!sound) return null
        const oldKitName = sound.kitName

        if (oldKitName === newKitName) return null

        sound.kitName = newKitName

        this.#removeFromKit(oldKitName, soundKey)
        this.#addToKit(newKitName, sound)
        this.#saveKits(oldKitName, newKitName)
        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        return sound.displayName
    }

    /** @param {string} soundKey @param {string} instrumentKey */
    setInstrument(soundKey, instrumentKey) {
        const sound = soundRegistry.sounds[soundKey]
        if (!sound || !instrumentKey || sound.key === instrumentKey) return false

        sound.key = instrumentKey
        const kitName = sound.kitName
        this.#saveKits(kitName)

        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        return sound.displayName
    }

    /** @param {string} soundKey @returns {string|null} */
    removeSample(soundKey) {
        const sound = soundRegistry.sounds[soundKey]
        if (!sound) return null

        const kitName = sound.kitName
        delete soundRegistry.sounds[soundKey]

        this.#removeFromKit(kitName, soundKey)
        this.#saveKits(kitName)

        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        return sound.displayName
    }

    /**
     * @param {string} soundKey
     * @param {File} file the new sample, stored in place of the old one
     * @param {AudioBuffer} buffer the decoded file
     * @returns {Promise<boolean>} false when the sample is no longer loaded
     */
    async replaceSample(soundKey, file, buffer) {
        const oldSound = soundRegistry.sounds[soundKey]
        if (!oldSound) return false

        clearAnalysisCache(oldSound.buffer)
        oldSound.buffer = buffer
        oldSound.displayName = file.name
        oldSound.duration = Math.floor(buffer.duration * 1000)
        await this.#saveSampleFile(soundKey, await file.arrayBuffer())
        this.saveSound(soundKey)

        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        return true
    }

    /** @param {File} file @param {AudioBuffer} buffer @returns {Promise<{fileName: string, kitName: string|null}>} */
    async addSample(file, buffer) {
        const instrument = instrumentsManager.findInstrumentFromFileName(file.name)
        const key = instrument.id
        const kitName = soundRegistry.drumkitList[appState.selectedDrumkitIdx]?.name ?? 'imported'

        soundRegistry.sounds[file.name] = {
            kitName: kitName,
            url: file.name,
            key,
            index: Object.keys(soundRegistry.sounds).length + 1,
            displayName: file.name,
            buffer,
            duration: Math.floor(buffer.duration * 1000),
            isLoad: true,
            playStatus: false,
        }

        this.#addToKit(kitName, soundRegistry.sounds[file.name])
        await this.#saveSampleFile(file.name, await file.arrayBuffer())
        this.#saveKits(kitName)

        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        return { fileName: file.name, kitName }
    }

    /** Normalizes every sample of the current kit. @returns {Promise<number>} how many changed */
    async normalizeAll() {
        const sounds = this.getCurrentKitSounds()
        const ctx = this.#registry.audioCtx
        let count = 0

        for (const s of sounds) {
            if (!s.buffer || !ctx) continue
            const analysis =
                /** @type {{peakDb?: number, peakLinear?: number, duration?: number, envelope?: number[]}} */ (
                    analyzeSample(s.buffer)
                )
            if (!analysis?.peakLinear || analysis.peakLinear <= 0) continue

            const gainDb = -analysis.peakDb
            const gainLinear = Math.pow(10, gainDb / 20)

            const newBuffer = ctx.createBuffer(s.buffer.numberOfChannels, s.buffer.length, s.buffer.sampleRate)
            for (let ch = 0; ch < s.buffer.numberOfChannels; ch++) {
                const input = s.buffer.getChannelData(ch)
                const output = newBuffer.getChannelData(ch)
                for (let i = 0; i < input.length; i++) {
                    output[i] = input[i] * gainLinear
                }
            }

            clearAnalysisCache(s.buffer)
            soundRegistry.sounds[s.url].buffer = newBuffer
            await this.#saveSampleFile(s.url, await bufferToWav(newBuffer).arrayBuffer())
            count++
        }

        return count
    }

    async autoDetectAll() {
        const pattern = appState.selectedPattern
        if (!pattern) return false
        const autoAssign = await this.#registry.getAutoAssign()
        autoAssign.autoAssignSounds(pattern)
        return true
    }

    getAnalysisInfo(sound) {
        if (!sound?.buffer) return null
        return analyzeSample(sound.buffer)
    }
}
