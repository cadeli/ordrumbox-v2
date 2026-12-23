import { idbGet, idbPut, idbDelete, idbClearStore, idbGetAllEntries } from '../core/idb.js'
import { APP_VERSION, ASSETS_REVISION } from '../core/constants.js'
import { logger } from '../core/logger.js'

const PATTERNS_STORE = 'patterns'
const DRUMKITS_STORE = 'drumkits'
const SAMPLES_STORE = 'samples'
const SETTINGS_STORE = 'settings'
const SONGS_STORE = 'songs'
const GENERATED_SOUNDS_STORE = 'generated_sounds'

// Key of the pattern-library bundle inside the PATTERNS store (it holds infos +
// patterns + songs). The literal predates that: it has nothing to do with the
// SONGS_STORE, which is keyed by song name (song_service.js).
// The store a cache `type` maps to. `removeCacheEntry` used to resolve only the
// first three by hand, so deleting a settings / songs / generated_sounds entry from
// the Tools panel silently did nothing while the row stayed on screen.
const STORE_BY_TYPE = {
    patterns: PATTERNS_STORE,
    drumkits: DRUMKITS_STORE,
    samples: SAMPLES_STORE,
    settings: SETTINGS_STORE,
    songs: SONGS_STORE,
    generated_sounds: GENERATED_SOUNDS_STORE,
}

const PATTERNS_KEY = 'song_data'
const DRUMKITS_KEY = 'drumkits_data'
const GEN_SOUNDS_KEY = 'generated_sounds_data'

// ── Cache TTL (milliseconds) ──────────────────────────────────────
// Settings have no TTL (user preferences). Samples have a long TTL
// because they are large and expensive to re-fetch.
const CACHE_TTL = {
    [PATTERNS_STORE]: 7 * 24 * 60 * 60 * 1000, // 7 days
    [DRUMKITS_STORE]: 7 * 24 * 60 * 60 * 1000, // 7 days
    [SAMPLES_STORE]: 30 * 24 * 60 * 60 * 1000, // 30 days
    [GENERATED_SOUNDS_STORE]: 7 * 24 * 60 * 60 * 1000, // 7 days
    [SETTINGS_STORE]: Infinity, // no expiry
    [SONGS_STORE]: 30 * 24 * 60 * 60 * 1000, // 30 days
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
        store: storeName,
    }
}

function unwrap(entry, storeName) {
    if (!entry || typeof entry !== 'object' || !('data' in entry)) return entry

    // Version check: reject stale cache from a previous app version
    if (entry.version !== APP_VERSION) {
        logger.debug(
            'IdbCache',
            `Cache version mismatch (got "${entry.version}", expected "${APP_VERSION}") — discarding`,
        )
        return null
    }

    // TTL check: reject expired entries
    const ttl = CACHE_TTL[storeName] ?? Infinity
    if (ttl !== Infinity && entry.savedAt && Date.now() - entry.savedAt > ttl) {
        logger.debug(
            'IdbCache',
            `Cache expired for store "${storeName}" (age ${Math.round((Date.now() - entry.savedAt) / 60000)} min) — discarding`,
        )
        return null
    }

    return entry.data
}

/** True when an entry was cached from an older set of shipped kits. */
const isOutdatedAsset = (entry) => !!entry && entry.assetsRevision !== ASSETS_REVISION

function extractMeta(entry) {
    if (!entry) return { size: 0, savedAt: null }
    if ('size' in entry && 'savedAt' in entry) {
        return { size: entry.size, savedAt: entry.savedAt }
    }
    return { size: measureBytes(entry), savedAt: entry?.savedAt ?? null }
}

function accumulateStats(stats, entries, typeKey) {
    for (const { key, value } of entries) {
        const { size, savedAt } = extractMeta(value)
        stats[typeKey].count++
        stats[typeKey].bytes += size
        stats.entries.push({ key, type: typeKey, size, savedAt })
    }
}

export async function cachePatterns(json) {
    try {
        await idbPut(PATTERNS_STORE, PATTERNS_KEY, wrapWithMeta(json, PATTERNS_STORE))
        logger.debug('IdbCache', 'Patterns cached')
    } catch (e) {
        logger.warn('IdbCache', 'Failed to cache patterns', e)
        throw e
    }
}

export async function getCachedPatterns() {
    try {
        const entry = (await idbGet(PATTERNS_STORE, PATTERNS_KEY)) ?? null
        return unwrap(entry, PATTERNS_STORE)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached patterns', e)
        return null
    }
}

export async function cacheDrumkits(json) {
    try {
        await idbPut(DRUMKITS_STORE, DRUMKITS_KEY, wrapWithMeta(json, DRUMKITS_STORE))
        logger.debug('IdbCache', 'Drumkits cached')
    } catch (e) {
        logger.warn('IdbCache', 'Failed to cache drumkits', e)
    }
}

/**
 * @param {{ anyRevision?: boolean }} [options] anyRevision also returns the list cached
 *   from older shipped kits, which is where the user's imported kits are found
 */
export async function getCachedDrumkits({ anyRevision = false } = {}) {
    try {
        const entry = (await idbGet(DRUMKITS_STORE, DRUMKITS_KEY)) ?? null
        if (!anyRevision && isOutdatedAsset(entry)) return null
        return unwrap(entry, DRUMKITS_STORE)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached drumkits', e)
        return null
    }
}

export async function cacheSample(url, arrayBuffer) {
    try {
        await idbPut(SAMPLES_STORE, url, wrapWithMeta(arrayBuffer, SAMPLES_STORE))
    } catch (e) {
        logger.warn('IdbCache', `Failed to cache sample "${url}"`, e)
    }
}

export async function getCachedSample(url) {
    try {
        const entry = (await idbGet(SAMPLES_STORE, url)) ?? null
        // Shipped samples live in a kit folder; an imported one is a bare file name,
        // and the cache holds its only copy.
        if (url.includes('/') && isOutdatedAsset(entry)) return null
        return unwrap(entry, SAMPLES_STORE)
    } catch (e) {
        logger.warn('IdbCache', `Failed to read cached sample "${url}"`, e)
        return null
    }
}

export async function cacheGeneratedSounds(json) {
    try {
        await idbPut(GENERATED_SOUNDS_STORE, GEN_SOUNDS_KEY, wrapWithMeta(json, GENERATED_SOUNDS_STORE))
        logger.debug('IdbCache', 'Generated sounds cached')
    } catch (e) {
        logger.warn('IdbCache', 'Failed to cache generated sounds', e)
    }
}

export async function getCachedGeneratedSounds() {
    try {
        const entry = (await idbGet(GENERATED_SOUNDS_STORE, GEN_SOUNDS_KEY)) ?? null
        return unwrap(entry, GENERATED_SOUNDS_STORE)
    } catch (e) {
        logger.warn('IdbCache', 'Failed to read cached generated sounds', e)
        return null
    }
}

/**
 * Deletes one cache entry.
 * @param {string} type one of the STORE_BY_TYPE keys (getCacheStats reports all of
 *   them, and the Tools panel offers a delete button for each); unknown keys are
 *   rejected by the storeMap lookup below
 * @param {IDBValidKey} key
 * @returns {Promise<boolean>} false when `type` is not a cache store
 */
export async function removeCacheEntry(type, key) {
    const store = STORE_BY_TYPE[type]
    if (!store) {
        logger.warn('IdbCache', `removeCacheEntry: unknown cache type "${type}"`)
        return false
    }
    await idbDelete(store, key)
    logger.debug('IdbCache', `Removed ${type} entry: "${key}"`)
    return true
}

export async function clearPatternsCache() {
    await idbClearStore(PATTERNS_STORE)
    logger.debug('IdbCache', 'Patterns cache cleared')
}

export async function clearDrumkitsCache() {
    await idbClearStore(DRUMKITS_STORE)
    logger.debug('IdbCache', 'Drumkits cache cleared')
}

export async function clearSamplesCache() {
    await idbClearStore(SAMPLES_STORE)
    logger.debug('IdbCache', 'Samples cache cleared')
}

export async function clearAllCache() {
    await Promise.all([
        idbClearStore(PATTERNS_STORE),
        idbClearStore(DRUMKITS_STORE),
        idbClearStore(SAMPLES_STORE),
        idbClearStore(SETTINGS_STORE),
        idbClearStore(SONGS_STORE),
        idbClearStore(GENERATED_SOUNDS_STORE),
    ])
    logger.debug('IdbCache', 'All cache cleared')
}

/**
 * Returns detailed cache info: per-type totals plus a flat list of entries.
 * Each entry: { key, type, size, savedAt }
 */
export async function getCacheStats() {
    const stats = {
        patterns: { count: 0, bytes: 0 },
        drumkits: { count: 0, bytes: 0 },
        samples: { count: 0, bytes: 0 },
        settings: { count: 0, bytes: 0 },
        songs: { count: 0, bytes: 0 },
        generated_sounds: { count: 0, bytes: 0 },
        totalBytes: 0,
        entries: [],
    }

    try {
        const [patternEntries, drumkitEntries, sampleEntries, settingsEntries, songEntries, genSoundEntries] =
            await Promise.all([
                idbGetAllEntries(PATTERNS_STORE).catch((e) => {
                    logger.warn('IdbCache', 'Failed to read pattern entries', e)
                    return []
                }),
                idbGetAllEntries(DRUMKITS_STORE).catch((e) => {
                    logger.warn('IdbCache', 'Failed to read drumkit entries', e)
                    return []
                }),
                idbGetAllEntries(SAMPLES_STORE).catch((e) => {
                    logger.warn('IdbCache', 'Failed to read sample entries', e)
                    return []
                }),
                idbGetAllEntries(SETTINGS_STORE).catch((e) => {
                    logger.warn('IdbCache', 'Failed to read settings entries', e)
                    return []
                }),
                idbGetAllEntries(SONGS_STORE).catch((e) => {
                    logger.warn('IdbCache', 'Failed to read song entries', e)
                    return []
                }),
                idbGetAllEntries(GENERATED_SOUNDS_STORE).catch((e) => {
                    logger.warn('IdbCache', 'Failed to read generated sound entries', e)
                    return []
                }),
            ])

        accumulateStats(stats, patternEntries, 'patterns')
        accumulateStats(stats, drumkitEntries, 'drumkits')
        accumulateStats(stats, sampleEntries, 'samples')
        accumulateStats(stats, settingsEntries, 'settings')
        accumulateStats(stats, songEntries, 'songs')
        accumulateStats(stats, genSoundEntries, 'generated_sounds')

        stats.totalBytes =
            stats.patterns.bytes +
            stats.drumkits.bytes +
            stats.samples.bytes +
            stats.settings.bytes +
            stats.songs.bytes +
            stats.generated_sounds.bytes
    } catch (e) {
        logger.warn('IdbCache', 'Failed to compute cache stats', e)
    }

    return stats
}

export function formatBytes(bytes) {
    if (bytes === 0) return '0 B'
    const units = ['B', 'KB', 'MB', 'GB']
    const i = Math.floor(Math.log(bytes) / Math.log(1024))
    return (bytes / Math.pow(1024, i)).toFixed(i > 0 ? 1 : 0) + ' ' + units[i]
}

export function formatDate(timestamp) {
    if (timestamp == null) return '-'
    const d = new Date(timestamp)
    const pad = (n) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
