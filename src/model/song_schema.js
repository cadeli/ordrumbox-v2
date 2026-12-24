// src/model/song_schema.js
//
// Single source of truth for the *arrangement* format: a song is an ordered
// list of clips that place patterns on a measure timeline, and several clips may
// overlap.
//
// ## Format
//
// library.json is a pattern library shared by every arrangement (shown here with
// the runtime names; patterns/file_format.js holds the names on disk):
//
//     {
//       infos:   { name, description, date },
//       songs:   [ { id, name, description, bpm, clips: [...] } ],
//       patterns:[ { id, name, beatCount, tracks: [...] } ]
//     }
//
// A clip is `{ pattern, startMeasure, measureCount }`:
//   - `pattern`   the **id** of a pattern, never its index or name: indices
//                 shift when a pattern is removed, duplicated or undone, and a
//                 rename would silently detach every clip.
//   - `startMeasure`  0-based measure where the pattern starts (1 measure = 4 beats).
//   - `measureCount`  duration in measures. A clip added through
//                 `cmd.addSongClip()` defaults it to the pattern's own length
//                 (beatCount / 4), so an 8-beat pattern needs only
//                 `{pattern, startMeasure}`; `normalizeSong()`, which can be called
//                 without the pattern library, falls back to 1 measure instead.
//   - `offsetMeasures`  where in its pattern it starts, once cut out of a longer
//                 one; written only above 0.
//   - `energy`    -100 (calmest) to 100 (wildest), 0 being the pattern as
//                 written; written only when it is not 0. See patterns/song_energy.js.
//
// A row is all the clips of one pattern. `rowOrder`, `mutedRows` and `soloRows`
// list pattern ids, and are only there when they say something.
//
// ## Measure maths
//
// `beatCount` is authored in beats and may be any value in 1..MAX_BEATS, so a
// pattern is not necessarily a whole number of measures. We keep that: a clip may
// last 0.75 measure. Only *positions* snap to whole measures, because that is what a
// measure-based arrangement grid can draw.

/** Beats in one measure of 4/4. */
export const BEATS_PER_MEASURE = 4

/** How far the energy of a clip goes from 0, either way. */
export const ENERGY_MAX = 100

/** The rows of a song by pattern id: their order, the muted ones, the soloed ones. */
const ROW_KEYS = ['rowOrder', 'mutedRows', 'soloRows']

/** BPM bounds accepted in a song file. */
export const SONG_MIN_BPM = 20
export const SONG_MAX_BPM = 300

/**
 * One placement of a pattern on the measure timeline.
 * @typedef {{ pattern: string, startMeasure: number, measureCount: number, offsetMeasures?: number, energy?: number }} SongClip
 */

/**
 * A validated arrangement.
 * @typedef {object} Song
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {number} bpm
 * @property {number} [loopMeasureCount]
 * @property {SongClip[]} clips
 * @property {import('./automation_schema.js').AutomationLane[]} [automations] - only when the song has some
 * @property {string[]} [rowOrder] - pattern ids, those of the rows moved by hand
 * @property {string[]} [mutedRows]
 * @property {string[]} [soloRows]
 */

/**
 * A clip that was rejected during normalization, kept so the caller can tell the
 * user which pattern reference went stale instead of silently losing it.
 * @typedef {{ pattern: string, reason: string }} DroppedClip
 */

/** Song fields written by the exporter and expected on load. */
export const SONG_DEFAULTS = Object.freeze({
    name: '',
    description: '',
    bpm: 120,
    clips: [],
})

// The id helpers live in core/ids.js (core may not import model, and idb.js
// needs them for its migration); re-exported here as the domain-facing entry.
import { slugify, uniqueId, ensurePatternId } from '../core/ids.js'
import { clamp } from '../core/numbers.js'
import { normalizeAutomations } from './automation_schema.js'

export { slugify, uniqueId, ensurePatternId }

/**
 * Measures occupied by a pattern. A pattern shorter than a measure still occupies
 * measure it starts in — the grid cannot draw a fraction of a row.
 * @param {{ beatCount?: number }|null|undefined} pattern
 * @returns {number} measures, > 0
 */
export function measuresForPattern(pattern) {
    const beats = Number(pattern?.beatCount)
    if (!Number.isFinite(beats) || beats <= 0) return 1
    // Not floored to 1: beatCount is authored in beats and 1..MAX_BEATS are all
    // legal, so a 3-beat pattern really is 0.75 measure long.
    return beats / BEATS_PER_MEASURE
}

/**
 * How far the arrangement reaches: the furthest end across its clips.
 *
 * The measure after the last one, so a clip on measure 8 lasting 4 measures ends at 12.
 * The grid width and the loop length are both derived from this — see
 * songLengthMeasures and SongCommands.
 * @param {Song|null|undefined} song a normalized song
 * @returns {number} measures, 0 when the song has no clip
 */
export function songContentMeasures(song) {
    let end = 0
    for (const clip of song?.clips ?? []) end = Math.max(end, (clip.startMeasure ?? 0) + clip.measureCount)
    return end
}

/**
 * Total length of a song in measureCount: the furthest end across its clips, or
 * `loopMeasureCount` when the song declares one.
 * @param {Song|null|undefined} song a normalized song
 * @returns {number} measures, 0 when the song has no clip
 */
export function songLengthMeasures(song) {
    if (!song) return 0
    if (Number.isFinite(Number(song.loopMeasureCount)) && Number(song.loopMeasureCount) > 0) {
        return Number(song.loopMeasureCount)
    }
    return songContentMeasures(song)
}

/**
 * Resolve a song's tempo. A song plays every pattern at one BPM; its own value
 * wins, and `fallbackBpm` (the first pattern played) covers a file that omits it.
 * @param {{ bpm?: number }|null|undefined} song
 * @param {number} [fallbackBpm]
 * @returns {number}
 */
export function songBpm(song, fallbackBpm = SONG_DEFAULTS.bpm) {
    const bpm = Number(song?.bpm)
    if (Number.isFinite(bpm) && bpm >= SONG_MIN_BPM && bpm <= SONG_MAX_BPM) return bpm
    const fb = Number(fallbackBpm)
    return Number.isFinite(fb) ? fb : SONG_DEFAULTS.bpm
}

/** The ids of the library in a list of rows, each once. @param {unknown} raw @param {Set<string>} ids @returns {string[]} */
const knownIds = (raw, ids) => (Array.isArray(raw) ? [...new Set(raw)].filter((id) => ids.has(id)) : [])

/**
 * Validate and normalize one song. Unknown clips (referencing a pattern id that
 * is not in the library) are dropped and reported by name rather than failing
 * the whole file: a partially stale arrangement is still worth loading.
 *
 * @param {Record<string, any>} raw - validated to a non-array object by the guard below
 * @param {Map<string, object>|Set<string>} knownPatternIds library ids, or a Map id→pattern
 * @returns {{ ok: boolean, song?: Song, error?: string, dropped?: DroppedClip[] }}
 */
export function normalizeSong(raw, knownPatternIds) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { ok: false, error: 'Each song must be a JSON object' }
    }
    const ids = knownPatternIds instanceof Map ? new Set(knownPatternIds.keys()) : (knownPatternIds ?? new Set())
    const clips = []
    /** @type {DroppedClip[]} */
    const dropped = []

    if (raw.clips != null && !Array.isArray(raw.clips)) {
        return { ok: false, error: '"clips" must be an array' }
    }
    for (const [index, rawClip] of (raw.clips ?? []).entries()) {
        if (!rawClip || typeof rawClip !== 'object' || Array.isArray(rawClip)) {
            dropped.push({ pattern: `#${index}`, reason: 'clip is not an object' })
            continue
        }
        const ref = String(rawClip.pattern ?? '').trim()
        if (!ref) {
            dropped.push({ pattern: `#${index}`, reason: 'clip has no pattern' })
            continue
        }
        if (!ids.has(ref)) {
            dropped.push({ pattern: ref, reason: 'unknown pattern id' })
            continue
        }
        const startMeasure = Math.max(0, Math.floor(Number(rawClip.startMeasure) || 0))
        // Default length comes from the referenced pattern, which the caller may
        // not have handed us; 1 measure is the sane floor either way.
        const measureCount = Number(rawClip.measureCount) > 0 ? Number(rawClip.measureCount) : 1
        const offsetMeasures = Number(rawClip.offsetMeasures) || 0
        const energy = clamp(Number(rawClip.energy) || 0, -ENERGY_MAX, ENERGY_MAX)
        clips.push({
            pattern: ref,
            startMeasure,
            measureCount,
            ...(offsetMeasures > 0 ? { offsetMeasures } : {}),
            ...(energy !== 0 ? { energy } : {}),
        })
    }

    const bpm = Number(raw.bpm)
    const automations = normalizeAutomations(raw.automations)
    const rowEntries = ROW_KEYS.map((key) => [key, knownIds(raw[key], ids)]).filter(([, rows]) => rows.length > 0)
    return {
        ok: true,
        song: {
            id: String(raw.id ?? '').trim() || slugify(raw.name) || 'song',
            name: String(raw.name ?? SONG_DEFAULTS.name),
            description: String(raw.description ?? SONG_DEFAULTS.description),
            bpm: Number.isFinite(bpm) && bpm >= SONG_MIN_BPM && bpm <= SONG_MAX_BPM ? bpm : SONG_DEFAULTS.bpm,
            ...(Number(raw.loopMeasureCount) > 0 ? { loopMeasureCount: Number(raw.loopMeasureCount) } : {}),
            clips,
            ...(automations.length > 0 ? { automations } : {}),
            ...Object.fromEntries(rowEntries),
        },
        dropped,
    }
}

/**
 * Normalize a whole `songs` array, de-duplicating song ids on the way.
 * @param {unknown} raw - the file's `songs` value: Array.isArray() below is the gate
 * @param {Map<string, object>|Set<string>} knownPatternIds
 * @returns {{ songs: Song[], dropped: DroppedClip[] }}
 */
export function normalizeSongs(raw, knownPatternIds) {
    if (!Array.isArray(raw)) return { songs: [], dropped: [] }
    const taken = new Set()
    const songs = []
    const dropped = []
    for (const entry of raw) {
        const result = normalizeSong(entry, knownPatternIds)
        if (!result.ok || !result.song) continue
        const song = result.song
        if (taken.has(song.id)) song.id = uniqueId(`${song.id}-alt`, taken)
        else taken.add(song.id)
        dropped.push(...result.dropped)
        songs.push(song)
    }
    return { songs, dropped }
}
