import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { emitStructureChanged } from '../../state/event_bus.js'
import ResourcesLoader from '../../loader/resources_loader.js'
import { libraryFromFile } from '../../patterns/file_format.js'
import { normalizeSongs } from '../../model/song_schema.js'
import { clamp } from '../../core/numbers.js'

/**
 * @typedef {{ id: string, name: string }} DemoEntry
 * @typedef {object} DemoStyle
 * @property {string} file        file of the demos folder holding the style
 * @property {string} name
 * @property {string} description
 * @property {DemoEntry[]} songs
 * @property {DemoEntry[]} patterns
 */

/**
 * Rust presets the web synth cannot play, by name prefix: the kit whose samples
 * were rendered from them, one per instrument (`MTL_CRASH` = metallic's CRASH).
 */
const KIT_BY_PRESET_PREFIX = {
    MTL: 'metallic',
    VOX: 'formant',
    IND: 'industrial',
    GLT: 'glitch',
    MOD: 'modal',
    FM: 'fm',
    ZAP: 'zap',
    GHO: 'ghost',
    DRN: 'drone',
}

/** @param {string} presetKey @returns {string|null} url of the kit sample rendered from that preset */
function sampleOfPreset(presetKey) {
    const [prefix, ...rest] = presetKey.split('_')
    const kit = soundRegistry.drumkitList.find(({ name }) => name === KIT_BY_PRESET_PREFIX[prefix])
    return kit?.instruments.find(({ key }) => key === rest.join('_'))?.url ?? null
}

/** Play the matching kit sample on a synth track whose preset this app does not ship. */
function withPlayableSound(track) {
    const presetKey = track.synthSoundKey
    if (!track.useSoftSynth || !presetKey || soundRegistry.generatedSounds[presetKey]) return track
    const sampleId = sampleOfPreset(presetKey)
    if (!sampleId) return track
    return { ...track, useSoftSynth: false, synthSoundKey: null, useAutoAssignSound: false, sampleId }
}

/** Insert the items whose id the list does not hold yet. */
function addMissing(list, items) {
    const ids = new Set(list.map(({ id }) => id))
    list.push(...items.filter(({ id }) => !ids.has(id)))
}

function removeByIds(list, ids) {
    const kept = list.filter(({ id }) => !ids.has(id))
    list.splice(0, list.length, ...kept)
}

/**
 * The demos, one library file per style. Only the index is read to list them; a
 * style's file is fetched when one of its demos is added, so they cost nothing
 * at startup. A pattern or song whose id is already in the library is kept as is.
 */
export class DemoService {
    #registry

    /** @param {import('../../state/service_loader.js').ServiceRegistry} registry */
    constructor(registry) {
        this.#registry = registry
    }

    /** @returns {Promise<DemoStyle[]>} */
    listStyles() {
        return this.#registry.resourcesLoader.loadJsonResource(`${ResourcesLoader.DEMOS_PATH}index.json`)
    }

    /**
     * Copy a song and the patterns it plays into the library, and select it.
     * @param {string} file
     * @param {string} songId
     */
    async addSong(file, songId) {
        const library = await this.#loadStyle(file)
        const song = library.songs?.find(({ id }) => id === songId)
        if (!song) throw new Error(`No song "${songId}" in ${file}`)
        const played = new Set(song.clips.map(({ pattern }) => pattern))
        await this.#add(
            song.name,
            library.patterns.filter(({ id }) => played.has(id)),
            [song],
        )
        this.#registry.cmd.setSelectedSongIdx(appState.songs.findIndex(({ id }) => id === song.id))
        await this.#selectPattern(song.clips[0].pattern)
    }

    /**
     * Copy patterns into the library, and select the first one.
     * @param {string} file
     * @param {string[]} patternIds
     */
    async addPatterns(file, patternIds) {
        const { patterns } = await this.#loadStyle(file)
        const chosen = patterns.filter(({ id }) => patternIds.includes(id))
        if (chosen.length === 0) throw new Error(`No such pattern in ${file}`)
        await this.#add(chosen.length === 1 ? chosen[0].name : `${chosen.length} patterns`, chosen)
        await this.#selectPattern(chosen[0].id)
    }

    /** Copy every song and pattern of every style into the library; the selection stays where it is. */
    async addAll() {
        const styles = await this.listStyles()
        const libraries = await Promise.all(styles.map(({ file }) => this.#loadStyle(file)))
        await this.#add(
            'All styles',
            libraries.flatMap(({ patterns }) => patterns),
            libraries.flatMap(({ songs = [] }) => songs),
        )
        emitStructureChanged()
    }

    async #loadStyle(file) {
        return libraryFromFile(await this.#registry.resourcesLoader.loadJsonResource(ResourcesLoader.DEMOS_PATH + file))
    }

    async #add(label, patterns, songs = []) {
        const { cmd, resourcesLoader } = this.#registry
        const knownPatterns = new Set(appState.patterns.map(({ id }) => id))
        const newPatterns = patterns.filter(({ id }) => !knownPatterns.has(id))
        cmd.withSuppressedRecord(() => {
            for (const pattern of newPatterns) {
                cmd.importPatternFromJson({ ...pattern, tracks: pattern.tracks.map(withPlayableSound) })
            }
        })
        const newPatternIds = new Set(newPatterns.map(({ id }) => id))
        const addedPatterns = appState.patterns.filter(({ id }) => newPatternIds.has(id))

        appState.songs ??= []
        const knownSongs = new Set(appState.songs.map(({ id }) => id))
        const { songs: addedSongs } = normalizeSongs(
            songs.filter(({ id }) => !knownSongs.has(id)),
            new Set(appState.patterns.map(({ id }) => id)),
        )
        appState.songs.push(...addedSongs)

        if (addedPatterns.length > 0 || addedSongs.length > 0) {
            this.#record(label, addedPatterns, addedSongs)
            resourcesLoader.persistPatterns()
        }

        // the samples of every pattern, not only of the selected one: a song plays them all
        await resourcesLoader.loadSamplesForPatterns(
            patterns.map(({ id }) => appState.patterns.find((p) => p.id === id)),
        )
    }

    /** @param {string} patternId */
    async #selectPattern(patternId) {
        const { cmd } = this.#registry
        await cmd.setSelectedPatternIdx(appState.patterns.findIndex(({ id }) => id === patternId))
        cmd.resetPage()
        emitStructureChanged()
    }

    /** One undo step for all that was added. */
    #record(label, addedPatterns, addedSongs) {
        const { cmd, resourcesLoader } = this.#registry
        const patternIds = new Set(addedPatterns.map(({ id }) => id))
        const songIds = new Set(addedSongs.map(({ id }) => id))
        cmd.record({
            desc: `Add demo "${label}"`,
            execute: () => {
                addMissing(appState.patterns, addedPatterns)
                addMissing(appState.songs, addedSongs)
                resourcesLoader.persistPatterns()
                emitStructureChanged()
            },
            undo: () => {
                removeByIds(appState.patterns, patternIds)
                removeByIds(appState.songs, songIds)
                appState.selectedPatternIdx = clamp(
                    appState.selectedPatternIdx,
                    0,
                    Math.max(0, appState.patterns.length - 1),
                )
                appState.selectedSongIdx = clamp(appState.selectedSongIdx, 0, Math.max(0, appState.songs.length - 1))
                resourcesLoader.persistPatterns()
                emitStructureChanged()
            },
        })
    }
}
