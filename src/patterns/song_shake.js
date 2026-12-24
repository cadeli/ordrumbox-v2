// src/patterns/song_shake.js
//
// Three rearrangements of a song to try out: two of its parts swapped, a break
// before a part, a finish that climbs. The patterns stay as they are. Port of
// `song/shake.rs` of the Rust app.

import { pickRandom } from '../core/random.js'
import { ENERGY_MAX, songContentMeasures } from '../model/song_schema.js'
import { changeEnergy, clipEnd, swapMeasures } from './song_arrange.js'
import { silentRowTest } from './song_rows.js'

/**
 * @typedef {import('../model/song_schema.js').Song} Song
 * @typedef {import('./song_arrange.js').Measures} Measures
 * @typedef {Measures & {patterns: string}} Part measures that play the same patterns; none in a silence
 */

/** From this many measures on, a part is long: its break takes two measures. */
const LONG_PART = 8
/** The measures of a phrase, before which a break goes in a song of a single part. */
const PHRASE = 4
/** What a finish climbs over, half of the song at most, and in how many steps. */
const FINISH_MEASURES = 8
const FINISH_STEPS = 4

const lengthOf = ({ first, end }) => end - first

/** The song from its start to its last clip. @param {Song} song @returns {Part[]} */
function partsOf(song) {
    const isSilent = silentRowTest(song)
    const heard = song.clips
        .filter(({ pattern }) => !isSilent(pattern))
        .map((clip) => ({ pattern: clip.pattern, first: clip.startMeasure, end: Math.ceil(clipEnd(clip)) }))
    const edges = [...new Set([0, ...heard.flatMap(({ first, end }) => [first, end])])].sort((a, b) => a - b)
    const parts = []
    for (let i = 1; i < edges.length; i++) {
        const [first, end] = [edges[i - 1], edges[i]]
        const ids = heard.filter((clip) => clip.first < end && clip.end > first).map(({ pattern }) => pattern)
        const patterns = [...new Set(ids)].sort().join('\n')
        if (parts.at(-1)?.patterns === patterns) parts.at(-1).end = end
        else parts.push({ first, end, patterns })
    }
    return parts
}

/** The pairs of parts that play different patterns. @param {Part[]} parts */
function differentPairs(parts) {
    const heard = parts.filter(({ patterns }) => patterns)
    return heard.flatMap((a, i) => heard.slice(i + 1).flatMap((b) => (a.patterns === b.patterns ? [] : [[a, b]])))
}

/**
 * Swaps two parts that play different patterns; the first and the last ones stay
 * when others can.
 * @param {Song} song
 * @returns {Measures[]|null} where they were
 */
export function swapParts(song) {
    const parts = partsOf(song)
    const inner = differentPairs(parts.slice(1, -1))
    const pair = pickRandom(inner.length > 0 ? inner : differentPairs(parts))
    if (!pair) return null
    swapMeasures(song, pair[0], pair[1])
    return pair
}

/** The breaks the ends of some parts have room for, and that are not calm yet. @param {Song} song @param {Part[]} parts */
function breaksIn(song, parts) {
    const isCalm = ({ first, end }) =>
        song.clips
            .filter((clip) => clip.startMeasure < end && clipEnd(clip) > first)
            .every(({ energy }) => energy <= -ENERGY_MAX)
    return parts
        .filter(({ patterns }) => patterns)
        .map((part) => ({ ...part, first: part.end - (lengthOf(part) < LONG_PART ? 1 : 2), start: part.first }))
        .filter((measures) => measures.first > measures.start && !isCalm(measures))
}

/** The phrases of a part that another one follows. @param {Part} part @returns {Part[]} */
function phrasesBeforeAnother({ first, end, patterns }) {
    const phrases = []
    for (let start = first; end - start > PHRASE; start += PHRASE) {
        phrases.push({ first: start, end: start + PHRASE, patterns })
    }
    return phrases
}

/**
 * Calms the end of a part before the next one, or before a phrase when no part is
 * left without a break.
 * @param {Song} song
 * @returns {Measures|null} the measures of the break
 */
export function surpriseBreak(song) {
    const parts = partsOf(song)
    const beforeAPart = breaksIn(
        song,
        parts.filter((_, i) => parts[i + 1]?.patterns),
    )
    const measures = pickRandom(
        beforeAPart.length > 0 ? beforeAPart : breaksIn(song, parts.flatMap(phrasesBeforeAnother)),
    )
    if (!measures) return null
    changeEnergy(song, measures, () => -ENERGY_MAX)
    return measures
}

/**
 * The last measures climb to the wildest; what is wilder already stays.
 * @param {Song} song
 * @returns {Measures|null} the measures that climb, null when that changes nothing
 */
export function buildFinish(song) {
    const end = Math.ceil(songContentMeasures(song))
    const first = end - Math.min(Math.ceil(end / 2), FINISH_MEASURES)
    const step = Math.max(1, Math.ceil((end - first) / FINISH_STEPS))
    const stepCount = Math.ceil((end - first) / step)
    let hasChanged = false
    for (let i = 0; i < stepCount; i++) {
        const from = first + i * step
        const energy = (ENERGY_MAX * (i + 1)) / stepCount
        const measures = { first: from, end: Math.min(from + step, end) }
        hasChanged = changeEnergy(song, measures, (written) => Math.max(written, energy)) || hasChanged
    }
    return hasChanged ? { first, end } : null
}
