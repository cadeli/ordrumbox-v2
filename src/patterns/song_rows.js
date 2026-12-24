// src/patterns/song_rows.js
//
// The rows of a song: one per pattern it places, whatever its number of clips.

/**
 * @typedef {import('../model/song_schema.js').Song} Song
 * @typedef {import('../model/pattern_schema.js').Pattern} Pattern
 * @typedef {'mutedRows'|'soloRows'} RowSwitch
 */

/**
 * Tells the rows that do not play: while a row with clips is soloed, those that
 * are not; otherwise the muted ones.
 * @param {Song} song
 * @returns {(patternId: string) => boolean}
 */
export function silentRowTest(song) {
    const { soloRows, mutedRows, clips = [] } = song
    if (soloRows?.length && clips.some(({ pattern }) => soloRows.includes(pattern))) {
        return (patternId) => !soloRows.includes(patternId)
    }
    return (patternId) => mutedRows?.includes(patternId) ?? false
}

/** @param {Song} song @param {string} patternId @param {RowSwitch} key */
export function toggleRow(song, patternId, key) {
    const rows = song[key] ?? []
    const others = rows.filter((id) => id !== patternId)
    setRows(song, key, others.length === rows.length ? [...rows, patternId] : others)
}

/** @param {Song} song @param {RowSwitch|'rowOrder'} key @param {string[]} ids */
export function setRows(song, key, ids) {
    if (ids.length > 0) song[key] = ids
    else delete song[key]
}

/**
 * The rows in the order they are shown: the one set by hand, then the one of the
 * library, then the patterns the library has lost.
 * @param {Song} song
 * @param {Pattern[]} patterns
 * @returns {Array<{id: string, pattern: Pattern|null}>}
 */
export function songRows(song, patterns) {
    const placed = new Set(song.clips.map(({ pattern }) => pattern))
    const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern]))
    const ordered = [...(song.rowOrder ?? []), ...patternById.keys(), ...placed]
    return [...new Set(ordered)]
        .filter((id) => placed.has(id))
        .map((id) => ({ id, pattern: patternById.get(id) ?? null }))
}

/**
 * Moves a row to the place of another.
 * @param {Song} song
 * @param {Pattern[]} patterns
 * @param {string} patternId
 * @param {number} toIdx
 */
export function moveRow(song, patterns, patternId, toIdx) {
    const ids = songRows(song, patterns)
        .map(({ id }) => id)
        .filter((id) => id !== patternId)
    ids.splice(toIdx, 0, patternId)
    setRows(song, 'rowOrder', ids)
}
