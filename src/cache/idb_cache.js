import { idbGet, idbPut, idbClearStore } from '../core/idb.js'
import { APP_VERSION, ASSETS_REVISION, PRESETS_REVISION } from '../core/constants.js'
import { logger } from '../core/logger.js'
import { reportUserError } from '../core/notify.js'

const PATTERNS_STORE = 'patterns'
const DRUMKITS_STORE = 'drumkits'
const SAMPLES_STORE = 'samples'
const SETTINGS_STORE = 'settings'
const SONGS_STORE = 'songs'
const GENERATED_SOUNDS_STORE = 'generated_sounds'

const PATTERNS_KEY = 'song_data'
const DRUMKITS_KEY = 'drumkits_data'
const GEN_SOUNDS_KEY = 'generated_sounds_data'
const SETTINGS_KEY = 'ordrumbox_settings'

/**
 * Entries that could not be read: `store` -> keys. The app then runs on shipped content,
 * which must not be written over work that is still there, so they are kept as they are
 * until the page is reloaded or the user clears the store.
 * @type {Map<string, Set<IDBValidKey>>}
 */
const unreadable = new Map()

/**
 * Reads one entry, trying twice. A failure protects the entry from being overwritten.
 * @param {string} store
 * @param {IDBValidKey} key
 * @returns {Promise<any>} null when there is no such entry
 */
async function readEntry(store, key) {
    try {
        return (await idbGet(store, key)) ?? null
    } catch (e) {
        logger.info('IdbCache', `Reading "${key}" again`, e)
    }
    try {
        return (await idbGet(store, key)) ?? null
    } catch (e) {
        if (!unreadable.has(store)) unreadable.set(store, new Set())
        unreadable.get(store)?.add(key)
        reportUserError(
            'IdbCache.read',
            'Your saved work could not be read. Reload the page: until then, changes may not be saved.',
            { type: 'error', cause: e },
        )
        throw e
    }
}

/** @param {string} store @param {IDBValidKey} key @param {any} value */
async function writeEntry(store, key, value) {
    if (unreadable.get(store)?.has(key)) {
        throw new Error(`"${key}" could not be read, it is not overwritten`)
    }
    await idbPut(store, key, value)
}

/** @param {string} store */
async function clearStore(store) {
    await idbClearStore(store)
    unreadable.delete(store)
}

function measureBytes(value) {
    if (value instanceof ArrayBuffer) return value.byteLength
    if (ArrayBuffer.isView(value)) return value.byteLength
    try {
        return new Blob([JSON.stringify(value)]).size
    } catch (e) {
        logger.warn('IdbCache', 'measureBytes failed', e)
        return 0
    }
}

function wrapWithMeta(value, storeName) {
    return {
        data: value,
        savedAt: Date.now(),
        size: measureBytes(value),
        version: APP_VERSION,
        assetsRevision: ASSETS_REVISION,
        presetsRevision: PRESETS_REVISION,
        store: storeName,
    }
}

/**
 * Entries never expire: these stores hold the user's own work (patterns, edited kits
 * and presets, imported samples), often its only copy. What a newer release must
 * refresh is decided by its reader: ASSETS_REVISION for the shipped kits and samples,
 * the app version and PRESETS_REVISION for the synth presets.
 */
function unwrap(entry) {
    if (!entry || typeof entry !== 'object' || !('data' in entry)) return entry
    return entry.data
}

/** True when an entry was cached from an older set of shipped kits. */
const isOutdatedAsset = (entry) => !!entry && entry.assetsRevision !== ASSETS_REVISION

export async function cachePatterns(json) {
    try {
        await writeEntry(PATTERNS_STORE, PATTERNS_KEY, wrapWithMeta(json, PATTERNS_STORE))
        logger.debug('IdbCache', 'Patterns cached')
    } catch (e) {
        logger.warn('IdbCache', 'Failed to cache patterns', e)
        throw e
    }
}

export async function getCachedPatterns() {
    try {
        const entry = await readEntry(PATTERNS_STORE, PATTERNS_KEY)
        return unwrap(entry)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached patterns', e)
        return null
    }
}

export async function cacheDrumkits(json) {
    try {
        await writeEntry(DRUMKITS_STORE, DRUMKITS_KEY, wrapWithMeta(json, DRUMKITS_STORE))
        logger.debug('IdbCache', 'Drumkits cached')
    } catch (e) {
        logger.warn('IdbCache', 'Failed to cache drumkits', e)
        throw e
    }
}

/**
 * @param {{ anyRevision?: boolean }} [options] anyRevision also returns the list cached
 *   from older shipped kits, which is where the user's imported kits are found
 */
export async function getCachedDrumkits({ anyRevision = false } = {}) {
    try {
        const entry = await readEntry(DRUMKITS_STORE, DRUMKITS_KEY)
        if (!anyRevision && isOutdatedAsset(entry)) return null
        return unwrap(entry)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached drumkits', e)
        return null
    }
}

/**
 * @param {string} url
 * @param {ArrayBuffer} arrayBuffer the encoded file
 * @param {{ isUserSample?: boolean }} [options] isUserSample marks audio the user supplied
 *   in place of a shipped sample: a newer set of shipped kits does not replace it
 */
export async function cacheSample(url, arrayBuffer, { isUserSample = false } = {}) {
    try {
        const entry = { ...wrapWithMeta(arrayBuffer, SAMPLES_STORE), isUserSample }
        // a sample the user supplies replaces the stored one, a shipped one must not
        if (isUserSample) await idbPut(SAMPLES_STORE, url, entry)
        else await writeEntry(SAMPLES_STORE, url, entry)
    } catch (e) {
        logger.warn('IdbCache', `Failed to cache sample "${url}"`, e)
        throw e
    }
}

export async function getCachedSample(url) {
    try {
        const entry = await readEntry(SAMPLES_STORE, url)
        // Shipped samples live in a kit folder; an imported one is a bare file name,
        // and the cache holds its only copy.
        if (url.includes('/') && !entry?.isUserSample && isOutdatedAsset(entry)) return null
        return unwrap(entry)
    } catch (e) {
        logger.warn('IdbCache', `Failed to read cached sample "${url}"`, e)
        return null
    }
}

export async function cacheGeneratedSounds(json) {
    try {
        await writeEntry(GENERATED_SOUNDS_STORE, GEN_SOUNDS_KEY, wrapWithMeta(json, GENERATED_SOUNDS_STORE))
        logger.debug('IdbCache', 'Generated sounds cached')
    } catch (e) {
        logger.warn('IdbCache', 'Failed to cache generated sounds', e)
        throw e
    }
}

/**
 * @param {{ anyVersion?: boolean }} [options] anyVersion also returns the presets cached
 *   by another release, which is where the user's own presets are found
 */
export async function getCachedGeneratedSounds({ anyVersion = false } = {}) {
    try {
        const entry = await readEntry(GENERATED_SOUNDS_STORE, GEN_SOUNDS_KEY)
        const isCurrent = entry?.version === APP_VERSION && entry.presetsRevision === PRESETS_REVISION
        if (!anyVersion && !isCurrent) return null
        return unwrap(entry)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached generated sounds', e)
        return null
    }
}

/** The settings are stored as they are, without metadata. */
export async function getCachedSettings() {
    try {
        return await readEntry(SETTINGS_STORE, SETTINGS_KEY)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached settings', e)
        return null
    }
}

/** @param {object} settings */
export function cacheSettings(settings) {
    return writeEntry(SETTINGS_STORE, SETTINGS_KEY, settings)
}

export async function clearAllCache() {
    await Promise.all([
        clearStore(PATTERNS_STORE),
        clearStore(DRUMKITS_STORE),
        clearStore(SAMPLES_STORE),
        clearStore(SETTINGS_STORE),
        clearStore(SONGS_STORE),
        clearStore(GENERATED_SOUNDS_STORE),
    ])
    logger.debug('IdbCache', 'All cache cleared')
}
