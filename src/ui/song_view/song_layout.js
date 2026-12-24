// src/ui/song_view/song_layout.js
// Where everything of the song stands: its measures across, at the zoom, its rows and
// its lanes down. Pure geometry, shared by the drawing and the gestures.

import { clamp } from '../../core/numbers.js'
import { BEATS_PER_MEASURE, songContentMeasures } from '../../model/song_schema.js'
import { LANE_STEPS_PER_MEASURE } from '../../patterns/automation_edit.js'
import { songRows } from '../../patterns/song_rows.js'

export const HILLS_HEIGHT = 46
export const RULER_HEIGHT = 22
export const ROW_HEIGHT = 28
/** Room of a clip and of a band in their row. */
export const ROW_INSET = 2

/** A measure from a long song shown whole to each step 24 px wide; it opens on every step 8 px wide. */
const MIN_MEASURE_WIDTH = 2
const MAX_MEASURE_WIDTH = 24 * LANE_STEPS_PER_MEASURE
const FIRST_MEASURE_WIDTH = 8 * LANE_STEPS_PER_MEASURE
/** The narrowest beat and step that show their tick on the ruler. */
const BEAT_TICK = 10
const STEP_TICK = 5
/** Room to go on past the end of the song, in measures. */
const ROOM_AFTER = 4

export const MAX_LANE_ROWS = 4

/** How many rows a lane is drawn over. @param {{rows?: number}} lane */
export const laneRows = ({ rows = 1 }) => clamp(rows, 1, MAX_LANE_ROWS)

/**
 * A line of the song: a pattern, a lane, or the place of a button that adds one.
 * @typedef {object} SongLine
 * @property {'pattern'|'addPattern'|'lane'|'addLane'} kind
 * @property {number} idx among those of its kind
 * @property {number} top
 * @property {number} height
 * @property {string} [id] of the pattern
 * @property {import('../../model/pattern_schema.js').Pattern|null} [pattern] null when the library has lost it
 * @property {import('../../model/automation_schema.js').AutomationLane} [lane]
 */

/** @param {import('../../model/song_schema.js').Song|null} song @param {any[]} patterns @returns {SongLine[]} */
function linesOf(song, patterns) {
    if (!song) return []
    /** @type {any[]} */
    const lines = [
        ...songRows(song, patterns).map((row, idx) => ({ kind: 'pattern', idx, ...row })),
        { kind: 'addPattern', idx: 0 },
        ...(song.automations ?? []).map((lane, idx) => ({ kind: 'lane', idx, lane })),
        ...(song.clips.length > 0 ? [{ kind: 'addLane', idx: 0 }] : []),
    ]
    let top = 0
    return lines.map((line) => {
        const height = ROW_HEIGHT * (line.lane ? laneRows(line.lane) : 1)
        const placed = { ...line, top, height }
        top += height
        return placed
    })
}

export default class SongLayout {
    /** @type {SongLine[]} */
    lines = []
    /** Pixels the measures are shown in. */
    width = 1
    measureWidth = FIRST_MEASURE_WIDTH
    /** First measure shown, with its fraction. */
    first = 0
    /** Where the last clip ends. */
    songEnd = 0

    /** @param {import('../../model/song_schema.js').Song|null} song @param {any[]} patterns */
    update(song, patterns) {
        this.lines = linesOf(song, patterns)
        this.songEnd = songContentMeasures(song)
        this.scrollTo(this.first)
    }

    get height() {
        const last = this.lines.at(-1)
        return last ? last.top + last.height : ROW_HEIGHT
    }

    /** Measures shown at once. */
    get span() {
        return this.width / this.measureWidth
    }

    /** Measures there are to scroll through: the song, and room after it. */
    get total() {
        return Math.max(Math.ceil(this.songEnd) + ROOM_AFTER, Math.ceil(this.span))
    }

    /** What a loop and a painted stretch are made of at this zoom, in measures: a measure, a beat or a step. */
    get snap() {
        if (this.measureWidth / LANE_STEPS_PER_MEASURE >= STEP_TICK) return 1 / LANE_STEPS_PER_MEASURE
        if (this.measureWidth / BEATS_PER_MEASURE >= BEAT_TICK) return 1 / BEATS_PER_MEASURE
        return 1
    }

    /** @param {number} measure @returns {number} */
    xOf(measure) {
        return (measure - this.first) * this.measureWidth
    }

    /** @param {number} x @returns {number} a measure with its fraction */
    measureAt(x) {
        return this.first + x / this.measureWidth
    }

    /** The line of the zoom nearest to `x`. @param {number} x */
    snappedAt(x) {
        return Math.max(0, Math.round(this.measureAt(x) / this.snap) * this.snap)
    }

    /** @param {number} y @returns {SongLine|undefined} */
    lineAt(y) {
        return this.lines.find(({ top, height }) => y >= top && y < top + height)
    }

    /** @param {number} measure */
    scrollTo(measure) {
        this.first = clamp(measure, 0, Math.max(0, this.total - this.span))
    }

    /** Zooms in on what is at `x`. @param {number} width of a measure @param {number} [x] */
    zoomTo(width, x = 0) {
        const held = this.measureAt(x)
        this.measureWidth = clamp(width, MIN_MEASURE_WIDTH, MAX_MEASURE_WIDTH)
        this.scrollTo(held - x / this.measureWidth)
    }

    /** The whole song across the page. */
    fit() {
        this.zoomTo(this.width / Math.max(1, this.songEnd))
        this.scrollTo(0)
    }
}
