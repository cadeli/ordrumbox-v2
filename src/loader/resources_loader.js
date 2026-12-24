import { appState } from '../state/app_state.js'
import { soundRegistry } from '../state/sound_registry.js'
import { playbackEvents } from '../state/event_bus.js'
import { fixPatterns, fixSongs } from '../patterns/fixer.js'
import { kitsFromFile, libraryFromFile } from '../patterns/file_format.js'
import { mergeKits } from '../patterns/kit_merge.js'
import { mergePresets } from '../patterns/preset_merge.js'
import { idbGet, idbPut } from '../core/idb.js'
import {
    cachePatterns,
    getCachedPatterns,
    cacheDrumkits,
    getCachedDrumkits,
    cacheGeneratedSounds,
    getCachedGeneratedSounds,
} from '../cache/idb_cache.js'
import { getTracksArray } from '../core/tracks.js'
import { logger } from '../core/logger.js'
import { reportUserError, showToast } from '../core/notify.js'
import { EVENTS } from '../core/events.js'
import {
    DEFAULT_COLOR_SCHEME,
    FORMER_DEFAULT_COLOR_SCHEME,
    MASTER_BUS_DEFAULTS,
    RETURNS_DEFAULTS,
    SESSION_DEFAULTS,
    normalizeColorScheme,
    PLAYBACK_MODE,
} from '../core/constants.js'
import SampleLoadingSection from './sample_loading_section.js'

/**
 * Session snapshot persisted in soundRegistry.settings.session, filled field by
 * field by saveSession(), so every field is optional when loading.
 *
 * The `…Num` properties are the pre-rename spellings: read by restoreSession()
 * as a fallback (legacy snapshots are never rewritten), never written.
 * loadSettings() must NOT pre-fill them with SESSION_DEFAULTS — that would make
 * `newIdx ?? legacyIdx` always resolve to the new (0) field.
 * @typedef {object} SessionSnapshot
 * @property {number} [selectedDrumkitIdx]
 * @property {number} [selectedPatternIdx]
 * @property {number} [selectedTrackIdx]
 * @property {string} [currentView]
 * @property {string} [playMode] 'pattern' or 'song'
 */

/**
 * Whether the stored scheme is the one every browser saved before Cartoon became
 * the default, which nobody chose: it follows the new default, once.
 * @param {{colorScheme?: number, colorSchemeDefault?: number, colorSchemeFromFile?: number|null}} stored
 * @returns {boolean}
 */
function isFormerDefaultScheme({ colorScheme, colorSchemeDefault, colorSchemeFromFile }) {
    return (
        colorSchemeDefault === undefined &&
        colorScheme === FORMER_DEFAULT_COLOR_SCHEME &&
        colorSchemeFromFile !== FORMER_DEFAULT_COLOR_SCHEME
    )
}

export default class ResourcesLoader {
    static TAG = 'ResourcesLoader'
    static get KITS_PATH() {
        return 'assets/kits/'
    }
    static get SCALES_URL() {
        return 'assets/data/scales.json'
    }
    static get DRUMKITS_URL() {
        return 'assets/data/kits.json'
    }
    static get SONG_URL() {
        return 'assets/data/library.json'
    }
    static get DEMOS_PATH() {
        return 'assets/data/demos/'
    }
    static get GENERATED_SOUNDS_URL() {
        return 'assets/data/synth_presets.json'
    }
    static get SETTINGS_URL() {
        return 'assets/data/settings.json'
    }
    static get SETTINGS_KEY() {
        return 'ordrumbox_settings'
    }

    #audioCtx
    #serviceRegistry
    #autoPersistEnabled
    #loadGeneration = 0
    #samples

    constructor({ serviceRegistry = null, audioCtx = null } = {}) {
        this.#serviceRegistry = serviceRegistry
        this.#audioCtx = audioCtx
        this.#autoPersistEnabled = false
        this.#samples = new SampleLoadingSection(this)
        playbackEvents.on(EVENTS.PATTERN_CHANGE, () => {
            if (this.#autoPersistEnabled) this.persistPatterns()
        })
        playbackEvents.on(EVENTS.DRUMKIT_CHANGE, () => this.saveSession())
        playbackEvents.on(EVENTS.SELECTED_PATTERN_CHANGE, () => this.saveSession())
        playbackEvents.on(EVENTS.TRACK_PARAM_CHANGE, () => this.saveSession())
        playbackEvents.on(EVENTS.TOOLS_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.DRUMKIT_MANAGER_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.SONG_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.PLAY_MODE_CHANGE, () => this.saveSession())
        playbackEvents.on(EVENTS.ABOUT_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.MASTER_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.SYNTH_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.EDIT_TOGGLE, () => this.saveSession())
        playbackEvents.on(EVENTS.PROLL_TOGGLE, () => this.saveSession())
    }

    get audioCtx() {
        if (!this.#audioCtx) {
            const AudioContextCtor = globalThis.AudioContext ?? globalThis.webkitAudioContext
            if (!AudioContextCtor) {
                throw new Error('AudioContext is not available in this runtime')
            }
            this.#audioCtx = new AudioContextCtor()
        }
        if (this.#serviceRegistry && this.#serviceRegistry.audioCtx !== this.#audioCtx) {
            this.#serviceRegistry.audioCtx = this.#audioCtx
        }
        return this.#audioCtx
    }

    isDrumkitListLoaded = false
    patternsLoadFailed = false
    samplesLoadFailed = false
    /** @type {Promise<void> | null} In-flight single-flight promise for pattern loading */
    #patternsLoadingPromise = null
    /** @type {Promise<unknown> | null} In-flight single-flight promise for sample loading */
    #samplesLoadingPromise = null
    /** @type {Promise<void> | null} In-flight settings hydration */
    #settingsLoadingPromise = null

    async ensureResourcesLoaded() {
        // 1. Load Patterns if missing
        if (appState.patterns.length === 0) {
            if (this.patternsLoadFailed) return
            if (!this.#patternsLoadingPromise) {
                this.#patternsLoadingPromise = this.loadSong(ResourcesLoader.SONG_URL)
                    .catch((err) => {
                        this.patternsLoadFailed = true
                        throw err
                    })
                    .finally(() => {
                        this.#patternsLoadingPromise = null
                    })
            }
            await this.#patternsLoadingPromise
        }

        // 1b. Load Settings from IndexedDB (or fallback to JSON file)
        if (!soundRegistry.settings.loaded) {
            await this.loadSettings()
            soundRegistry.settings.loaded = true
        }

        // 2. Load Drumkit List if missing (needed for samples)
        if (soundRegistry.drumkitList.length === 0) {
            await this.loadDrumkitList(ResourcesLoader.DRUMKITS_URL)
        }

        // 3. Load Samples if missing
        if (Object.keys(soundRegistry.sounds).length === 0) {
            if (this.samplesLoadFailed) return
            const drumkit = soundRegistry.drumkitList[0]
            if (!drumkit) {
                this.samplesLoadFailed = true
                return
            }
            if (!this.#samplesLoadingPromise) {
                this.#samplesLoadingPromise = this.loadSamplesFromDrumkit(drumkit)
                    .catch((err) => {
                        this.samplesLoadFailed = true
                        throw err
                    })
                    .finally(() => {
                        this.#samplesLoadingPromise = null
                    })
            }
            await this.#samplesLoadingPromise
        }

        // 3b. Load the samples referenced by the patterns: an explicitly
        // assigned sound can live in another drumkit than the one loaded above,
        // and without this step those tracks stay silent after a reload.
        if (appState.patterns.length > 0) {
            await this.loadSamplesForPatterns(appState.patterns)
        }
    }

    async loadJsonResource(file) {
        try {
            const response = await fetch(file)
            if (!response.ok) {
                throw new Error(`HTTP ${response.status} for ${file}`)
            }
            return await response.json()
        } catch (error) {
            logger.error('ResourcesLoader', `ResourcesLoader::loadJsonResource: ${file}`, error)
            throw error
        }
    }

    async loadDrumkitList(file) {
        const gen = ++this.#loadGeneration
        let jsonDrumkits = await getCachedDrumkits()
        if (!jsonDrumkits) {
            const shipped = kitsFromFile(await this.loadJsonResource(file))
            const previous = Object.values((await getCachedDrumkits({ anyRevision: true })) ?? {})
            jsonDrumkits = mergeKits(shipped, previous)
            try {
                await cacheDrumkits(jsonDrumkits)
            } catch {
                // cacheDrumkits already logged — the kits just loaded still work
            }
        } else {
            logger.debug('ResourcesLoader', 'Drumkit list loaded from IDB cache')
        }
        if (this.#loadGeneration !== gen) return
        soundRegistry.drumkitList.length = 0
        Object.values(jsonDrumkits).forEach((drumkit) => {
            soundRegistry.drumkitList.push(drumkit)
        })
        this.isDrumkitListLoaded = true
    }

    async loadScales(file = ResourcesLoader.SCALES_URL) {
        const scales = await this.loadJsonResource(file)
        Object.assign(soundRegistry.scales, scales)
    }

    async loadGeneratedSounds(file = ResourcesLoader.GENERATED_SOUNDS_URL) {
        const gen = ++this.#loadGeneration
        let generatedSounds = await getCachedGeneratedSounds()
        if (!generatedSounds) {
            // another release may ship new presets: they go with the user's own
            const previous = await getCachedGeneratedSounds({ anyVersion: true })
            generatedSounds = mergePresets(await this.loadJsonResource(file), previous)
            try {
                await cacheGeneratedSounds(generatedSounds)
            } catch {
                // cacheGeneratedSounds already logged — the presets just loaded still work
            }
        } else {
            logger.debug('ResourcesLoader', 'Generated sounds loaded from IDB cache')
        }
        if (this.#loadGeneration !== gen) return
        Object.assign(soundRegistry.generatedSounds, generatedSounds)
    }

    /**
     * @param {boolean} [skipSingleFlight] internal: re-enter for the in-flight call
     */
    async loadSettings(skipSingleFlight = false) {
        if (!skipSingleFlight) {
            if (!this.#settingsLoadingPromise) {
                this.#settingsLoadingPromise = this.loadSettings(true).finally(() => {
                    this.#settingsLoadingPromise = null
                })
            }
            return this.#settingsLoadingPromise
        }
        // no version field: settings are merged key by key over these defaults,
        // so a stored version could never gate anything (see core/idb.js for the
        // schema versioning that is actually read)
        const defaults = {
            sampleDirs: [],
            maxSampleDirs: 10,
            colorScheme: DEFAULT_COLOR_SCHEME,
            colorSchemeFromFile: null,
            // Saved with the settings: tells a scheme the user chose from a default stored before this one
            colorSchemeDefault: DEFAULT_COLOR_SCHEME,
            master: { ...MASTER_BUS_DEFAULTS },
            returns: { ...RETURNS_DEFAULTS },
            session: { ...SESSION_DEFAULTS },
        }
        try {
            const raw = await idbGet('settings', ResourcesLoader.SETTINGS_KEY)
            if (raw) {
                if (raw.master) raw.master = { ...MASTER_BUS_DEFAULTS, ...raw.master }
                if (raw.returns) raw.returns = { ...RETURNS_DEFAULTS, ...raw.returns }
                if (raw.session) raw.session = { ...raw.session }
                if (isFormerDefaultScheme(raw)) raw.colorScheme = DEFAULT_COLOR_SCHEME
                Object.assign(soundRegistry.settings, defaults, raw)
                soundRegistry.settings.colorScheme = normalizeColorScheme(soundRegistry.settings.colorScheme)
                await this.#applyFileColorScheme()
                return
            }
        } catch (e) {
            logger.warn('ResourcesLoader', 'Failed to load settings from IndexedDB', e)
        }
        try {
            const settings = await this.loadJsonResource(ResourcesLoader.SETTINGS_URL)
            if (settings.master) settings.master = { ...MASTER_BUS_DEFAULTS, ...settings.master }
            if (settings.returns) settings.returns = { ...RETURNS_DEFAULTS, ...settings.returns }
            Object.assign(soundRegistry.settings, defaults, settings)
            soundRegistry.settings.colorScheme = normalizeColorScheme(soundRegistry.settings.colorScheme)
            if ('colorScheme' in settings) {
                // Fresh profile: remember the file value (same bookkeeping as
                // #applyFileColorScheme) so the next boot's IDB branch only
                // re-applies it once MCP actually writes a different scheme.
                soundRegistry.settings.colorSchemeFromFile = normalizeColorScheme(settings.colorScheme)
            }
        } catch (e) {
            logger.warn('ResourcesLoader', 'Failed to load settings from JSON, using defaults', e)
        }
    }

    /**
     * colorScheme is the one settings key with an external writer: the MCP
     * `setColorScheme` tool drops it straight into settings.json (it has no
     * browser channel), so the file wins over the stored copy — the deliberate
     * exception to the IDB-first rule above. To keep that from also wiping the
     * 'c' shortcut's stored choice at every reload, the file only wins when its
     * value differs from the last file value this browser applied
     * (colorSchemeFromFile), i.e. right after an MCP write; in-between, the
     * stored scheme stands. Offline or a file without the key: same.
     */
    async #applyFileColorScheme() {
        try {
            const response = await fetch(ResourcesLoader.SETTINGS_URL)
            if (!response.ok) return
            const file = await response.json()
            if (file && typeof file === 'object' && 'colorScheme' in file) {
                const fileScheme = normalizeColorScheme(file.colorScheme)
                if (soundRegistry.settings.colorSchemeFromFile !== fileScheme) {
                    soundRegistry.settings.colorScheme = fileScheme
                    soundRegistry.settings.colorSchemeFromFile = fileScheme
                    // Persist the seen marker right away: without it, the next
                    // boot would apply the same file value again and wipe a
                    // 'c' choice made during this session.
                    void this.saveSettings()
                }
            }
        } catch (e) {
            logger.debug('ResourcesLoader', 'No colorScheme override in settings.json', e)
        }
    }

    async saveSettings() {
        try {
            await idbPut('settings', ResourcesLoader.SETTINGS_KEY, structuredClone(soundRegistry.settings))
        } catch (e) {
            logger.warn('ResourcesLoader', 'Failed to save settings', e)
            showToast('Settings save failed', 'error')
        }
    }

    saveSession = () => {
        // Persist session snapshot from appState (authoritative runtime source).
        // soundRegistry.settings.session is a serialization buffer for IDB only.
        const settings = /** @type {{session?: SessionSnapshot}} */ (soundRegistry.settings)
        const s = (settings.session ??= {})
        s.selectedDrumkitIdx = appState.selectedDrumkitIdx
        s.selectedPatternIdx = appState.selectedPatternIdx
        s.selectedTrackIdx = appState.selectedTrackIdx
        s.currentView = this.#serviceRegistry?.viewManager?.currentView ?? appState.currentView ?? 'edit'
        appState.currentView = s.currentView
        s.playMode = appState.playMode
        this.saveSettings()
    }

    restoreSession = () => {
        const s = /** @type {SessionSnapshot|undefined} */ (soundRegistry.settings.session)
        if (!s) return
        if (typeof s.selectedDrumkitIdx === 'number') appState.selectedDrumkitIdx = s.selectedDrumkitIdx
        if (typeof s.selectedPatternIdx === 'number') appState.selectedPatternIdx = s.selectedPatternIdx
        if (typeof s.selectedTrackIdx === 'number') appState.selectedTrackIdx = s.selectedTrackIdx
        if (typeof s.currentView === 'string') appState.currentView = s.currentView
        appState.playMode = s.playMode === PLAYBACK_MODE.SONG ? PLAYBACK_MODE.SONG : PLAYBACK_MODE.PATTERN
    }

    #persistTimer = null
    #persistDrumkitsTimer = null

    /**
     * Drop the pending debounced writes. Called before clearing the caches and
     * before re-importing: a write armed <500ms earlier used to fire after the
     * clear and silently re-populate the entry the user had just wiped.
     */
    cancelPendingPersist = () => {
        clearTimeout(this.#persistTimer)
        this.#persistTimer = null
    }

    /** Same as cancelPendingPersist, for the drum kits. */
    cancelPendingDrumkitsPersist = () => {
        clearTimeout(this.#persistDrumkitsTimer)
        this.#persistDrumkitsTimer = null
    }

    /** Saves the kit list (debounced: a knob drag asks for it many times). */
    persistDrumkits = () => {
        this.cancelPendingDrumkitsPersist()
        this.#persistDrumkitsTimer = setTimeout(async () => {
            try {
                await cacheDrumkits(structuredClone(soundRegistry.drumkitList))
            } catch (err) {
                reportUserError('Drumkits.persist', 'Drum kit changes are not being saved', { cause: err })
            }
        }, 500)
    }

    persistPatterns = () => {
        if (this.#persistTimer) clearTimeout(this.#persistTimer)
        this.#persistTimer = setTimeout(async () => {
            try {
                const data = {
                    infos: appState.songInfos ?? {},
                    patterns: structuredClone(appState.patterns),
                    songs: structuredClone(appState.songs ?? []),
                }
                await cachePatterns(data)
            } catch (e) {
                logger.warn('ResourcesLoader', 'Failed to persist patterns', e)
                showToast('Pattern save failed', 'error')
            }
        }, 500)
    }

    /**
     * @param {string} file
     * @param {boolean} [skipSingleFlight] internal: re-enter for the in-flight call
     */
    async loadSong(file, skipSingleFlight = false) {
        this.cancelPendingPersist()
        if (!skipSingleFlight) {
            if (!this.#patternsLoadingPromise) {
                this.#patternsLoadingPromise = this.loadSong(file, true).finally(() => {
                    this.#patternsLoadingPromise = null
                })
            }
            return this.#patternsLoadingPromise
        }
        const gen = ++this.#loadGeneration
        let json = await getCachedPatterns()
        if (!json) {
            json = libraryFromFile(await this.loadJsonResource(file))
            try {
                await cachePatterns(json)
            } catch {
                // cachePatterns already logged — load from network must still succeed
            }
        } else {
            logger.debug('ResourcesLoader', 'Patterns loaded from IDB cache')
        }
        if (this.#loadGeneration !== gen) return
        const patterns = json.patterns ?? json
        appState.songInfos = {
            name: json.infos?.name ?? '',
            description: json.infos?.description ?? '',
            date: json.infos?.date ?? '',
        }
        const fixedPatterns = this.fix(Array.isArray(patterns) ? patterns : Object.values(patterns))
        this.applySongs(json.songs, fixedPatterns)
        appState.patterns.length = 0
        // Boot must not fill the undo stack: suppress per-pattern recording,
        // then reset history so the first Ctrl+Z can never wipe a loaded note.
        this.#serviceRegistry.cmd.withSuppressedRecord(() => {
            fixedPatterns.forEach((pattern) => {
                if (pattern?.tracks) {
                    getTracksArray(pattern).forEach((track) => {
                        if (track?.sampleId && track.sampleId !== 'NOT_DEFINED') {
                            if (track.useAutoAssignSound !== false) {
                                track.sampleId = 'NOT_DEFINED'
                            }
                        }
                    })
                }
                this.#serviceRegistry.cmd.importPatternFromJson(pattern)
            })
        })
        this.#serviceRegistry.history?.clear()
        this.#autoPersistEnabled = true
    }

    getUnloadedSamplesFromDrumkits = (drumkits) => {
        return this.#samples.getUnloadedSamplesFromDrumkits(drumkits)
    }

    loadMissingSamplesFromDrumkits = async (drumkits) => {
        return this.#samples.loadMissingSamplesFromDrumkits(drumkits)
    }

    /**
     * Loads every sample referenced by the given patterns that is not in the
     * registry yet. The samples are searched in all drumkits, because a track
     * can keep an explicit sound assigned from a kit that is not the selected
     * one (kit switches and reloads do not rewrite those ids).
     *
     * @param {object[] | object} patterns pattern or list of patterns
     * @returns {Promise<object[]>} the loaded sounds
     */
    loadSamplesForPatterns = async (patterns) => {
        return this.#samples.loadSamplesForPatterns(patterns)
    }

    loadSample = async (sample, kitName) => {
        return this.#samples.loadSample(sample, kitName)
    }

    loadSamplesFromDrumkit = (drumkit) => {
        return this.#samples.loadSamplesFromDrumkit(drumkit)
    }

    fix = (patterns) => {
        return fixPatterns(structuredClone(patterns))
    }

    /**
     * Validate the arrangements against the pattern ids that were just fixed and
     * hand them to appState. Clips pointing at a pattern id that no longer exists
     * are dropped and reported rather than failing the whole song load.
     * @param {unknown} rawSongs the `songs` array from the file, if any
     * @param {import('../model/pattern_schema.js').Pattern[]} fixedPatterns patterns after fixPatterns()
     */
    applySongs(rawSongs, fixedPatterns) {
        const { songs, dropped } = fixSongs(rawSongs, fixedPatterns)
        appState.songs = songs
        appState.selectedSongIdx = 0
        if (dropped.length > 0) {
            const names = dropped.map((d) => d.pattern).join(', ')
            showToast(`Ignored ${dropped.length} song clip(s) referencing an unknown pattern: ${names}`, 'warning')
        }
    }
}
