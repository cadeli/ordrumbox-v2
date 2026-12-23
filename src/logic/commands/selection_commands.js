import { PLAYBACK_MODE } from '../../core/constants.js'
import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { playbackEvents } from '../../state/event_bus.js'
import { getAutoAssignService } from '../../state/service_loader.js'
import { logger } from '../../core/logger.js'
import { showToast } from '../../core/notify.js'
import { EVENTS } from '../../core/events.js'

/**
 * Selection & state commands — stateless, drives appState/events directly.
 */
export default class SelectionCommands {
    #registry

    /**
     * @param {object} deps
     * @param {typeof import('../../state/service_loader.js').serviceRegistry} deps.registry - mutable service registry (services assigned later)
     */
    constructor({ registry }) {
        this.#registry = registry
    }

    /** @param {number} num */
    async setSelectedDrumkitIdx(num) {
        const previousIdx = appState.selectedDrumkitIdx
        try {
            appState.selectedDrumkitIdx = num
            await this.#registry.resourcesLoader.loadMissingSamplesFromDrumkits([soundRegistry.drumkitList[num]])
            if (appState.selectedDrumkitIdx !== num) return
            await this.autoAssignSoundsForNewDrumkit()
            if (appState.selectedDrumkitIdx !== num) return
            playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        } catch (err) {
            appState.selectedDrumkitIdx = previousIdx
            logger.error('Commander', 'cmd::setSelectedDrumkitIdx failed', err)
            showToast('Drumkit switch failed', 'error')
        }
    }

    /** @returns {Promise<void>} */
    async autoAssignSoundsForNewDrumkit() {
        try {
            const selectedPattern = appState.selectedPattern
            this.#registry.seq.setBpm(selectedPattern.bpm)
            const autoAssign = await getAutoAssignService()
            autoAssign.autoAssignSounds(selectedPattern)
            this.#registry.flatNotes.applyFlatNotes(selectedPattern)
            this.#registry.audioEngine?.invalidateCache()
        } catch (err) {
            logger.error('Commander', 'cmd::autoAssignSoundsForNewDrumkit failed', err)
            showToast('Sound assignment failed', 'error')
        }
    }

    /** @param {number} num */
    async setSelectedPatternIdx(num) {
        const previousIdx = appState.selectedPatternIdx
        try {
            if (appState.patterns.length > 0) {
                const target = Math.max(0, Math.min(Math.trunc(Number(num)) || 0, appState.patterns.length - 1))
                appState.selectedPatternIdx = target
                const selectedPattern = appState.patterns[target]
                if (!selectedPattern) throw new Error(`No pattern at index ${target}`)
                // Same defensive treatment as the rest of the switch: a missing
                // sequencer must not roll the whole selection back (which would
                // abort the sample loading and the change event below).
                this.#registry.seq?.setBpm(selectedPattern.bpm)
                if (Object.keys(soundRegistry.sounds).length > 0) {
                    const autoAssign = await getAutoAssignService()
                    autoAssign.autoAssignSounds(selectedPattern)
                }
                // The awaits above give the user time to select another pattern:
                // finishing this one would re-assign sounds on the pattern they
                // just left and then announce "pattern changed" for it.
                if (appState.selectedPatternIdx !== target) return
                this.#registry.flatNotes.applyFlatNotes(selectedPattern)
                // Explicit sound assignments can point to samples of another
                // drumkit than the selected one — load them on demand so the
                // pattern is audible right after a switch or a reload.
                // Isolated: a missing loader or a failed fetch must never
                // abort the switch itself (the emit below still has to run).
                try {
                    await this.#registry.resourcesLoader?.loadSamplesForPatterns([selectedPattern])
                } catch (err) {
                    logger.warn('Commander', 'cmd::setSelectedPatternIdx sample loading failed', err)
                }
                if (appState.selectedPatternIdx !== target) return
                playbackEvents.emit(EVENTS.SELECTED_PATTERN_CHANGE)
            }
        } catch (err) {
            // The index was written before anything could fail and was never
            // restored, leaving every later appState.patterns[idx] undefined.
            appState.selectedPatternIdx = previousIdx
            logger.error('Commander', 'cmd::setSelectedPatternIdx failed', err)
            showToast('Pattern switch failed', 'error')
        }
    }

    /** @param {number} num */
    setSelectedTrackIdx(num) {
        appState.selectedTrackIdx = num
    }

    /** @param {number} page */
    setCurrentPage(page) {
        const n = Number.isFinite(page) ? Math.max(0, Math.floor(page)) : 0
        appState.currentPage = n
    }

    /** @returns {void} */
    resetPage() {
        appState.currentPage = 0
    }

    /**
     * The mode switch: what Play and Space play. From the song to the pattern
     * while the song plays, the pattern heard now becomes the selected one.
     * @param {string} mode 'pattern' or 'song'
     */
    setPlayMode(mode) {
        const next = mode === PLAYBACK_MODE.SONG ? PLAYBACK_MODE.SONG : PLAYBACK_MODE.PATTERN
        if (appState.playMode === next) return
        const heardIdx = next === PLAYBACK_MODE.PATTERN ? (this.#registry?.seq?.heardSongPatternIdx?.() ?? -1) : -1
        appState.playMode = next
        playbackEvents.emit(EVENTS.PLAY_MODE_CHANGE, next)
        if (heardIdx >= 0 && heardIdx !== appState.selectedPatternIdx) void this.setSelectedPatternIdx(heardIdx)
    }

    /** @param {string} view */
    setCurrentView(view) {
        if (typeof view === 'string') appState.currentView = view
    }

    /** @returns {void} */
    toggleShowVus() {
        appState.showVus = !appState.showVus
        playbackEvents.emit(EVENTS.TRACK_PARAM_CHANGE, null)
    }
}
