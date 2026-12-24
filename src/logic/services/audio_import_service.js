import { logger } from '../../core/logger.js'
import { reportUserError } from '../../core/notify.js'
import { appState } from '../../state/app_state.js'
import { playbackEvents } from '../../state/event_bus.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { instrumentsManager } from './instruments_manager/index.js'
import { cacheSample, cacheDrumkits } from '../../cache/idb_cache.js'
import { EVENTS } from '../../core/events.js'

export default class AudioImportService {
    #registry

    /**
     * @param {object} deps
     * @param {typeof import('../../state/service_loader.js').serviceRegistry} deps.registry
     */
    constructor({ registry }) {
        this.#registry = registry
    }

    /** Sounds picked one by one have no folder to be named after, and must not replace another kit. */
    #freeKitName(name) {
        const names = new Set(soundRegistry.drumkitList.map((kit) => kit.name))
        let free = name
        for (let n = 2; names.has(free); n++) free = `${name} ${n}`
        return free
    }

    /**
     * Imports audio files as a new drumkit, named after their folder when they come from one.
     * A file that cannot be read or decoded is left out.
     * @param {FileList|File[]} files
     * @returns {Promise<{kitName: string, fileCount: number, skipped: string[], warning?: string}>}
     */
    async importDirectory(files) {
        const audioFiles = Array.from(files).filter((f) => /\.(wav|flac|mp3|aac)$/i.test(f.name))
        if (audioFiles.length === 0) {
            return { kitName: '', fileCount: 0, skipped: [], warning: 'No audio files found' }
        }

        const firstPath = files[0].webkitRelativePath ?? ''
        const kitName = firstPath.split('/')[0] || this.#freeKitName('Imported')

        const audioCtx = this.#registry.audioCtx
        const instruments = []
        /** @type {string[]} */
        const skipped = []

        for (const file of audioFiles) {
            const fileName = file.name
            const instrument = instrumentsManager.findInstrumentFromFileName(fileName)
            const key = instrument.id

            // two kits, or two folders of one, may hold a file of the same name
            const url = file.webkitRelativePath || `${kitName}/${fileName}`
            let arrayBuffer
            let buffer
            try {
                arrayBuffer = await file.arrayBuffer()
                buffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0))
            } catch (err) {
                logger.warn('AudioImport', `"${fileName}" cannot be read`, err)
                skipped.push(fileName)
                continue
            }

            soundRegistry.sounds[url] = {
                kitName: kitName,
                url,
                key,
                index: Object.keys(soundRegistry.sounds).length + 1,
                displayName: fileName,
                buffer,
                duration: Math.floor(buffer.duration * 1000),
                isLoad: true,
                playStatus: false,
            }

            instruments.push({ displayName: fileName, key, url })
            cacheSample(url, arrayBuffer, { isUserSample: true }).catch((e) => {
                reportUserError('AudioImport.sample', 'Imported samples could not be saved in the browser', {
                    cause: e,
                })
            })
        }

        if (instruments.length === 0) {
            return { kitName, fileCount: 0, skipped, warning: `Not readable as audio: ${skipped.join(', ')}` }
        }

        const existingIdx = soundRegistry.drumkitList.findIndex((d) => d.name === kitName)
        if (existingIdx >= 0) {
            soundRegistry.drumkitList[existingIdx] = { name: kitName, instruments, isEdited: true }
            appState.selectedDrumkitIdx = existingIdx
        } else {
            soundRegistry.drumkitList.push({ name: kitName, instruments })
            appState.selectedDrumkitIdx = soundRegistry.drumkitList.length - 1
        }

        try {
            await cacheDrumkits(Object.fromEntries(soundRegistry.drumkitList.map((d) => [d.name, d])))
        } catch (e) {
            reportUserError('AudioImport.kit', 'The imported kit could not be saved in the browser', { cause: e })
        }

        playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)

        return { kitName, fileCount: instruments.length, skipped }
    }

    /** @returns {Promise<any>} */
    async autoAssignSounds() {
        const pattern = appState.selectedPattern
        if (!pattern) {
            return { warning: 'No pattern selected' }
        }

        const autoAssign = await this.#registry.getAutoAssign()

        autoAssign.autoAssignSounds(pattern)
        return { message: 'Auto-assign complete' }
    }
}
