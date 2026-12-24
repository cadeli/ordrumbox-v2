// src/patterns/song_arrange.js
//
// A song arranged by whole measures: some inserted, deleted, repeated or swapped, its
// clips and its automation lanes moving together. Port of `song/arrange.rs` of the
// Rust app. Every function changes the song it is given, with new clips and new lanes
// in place of those it moves: run them inside cmd.editSong().

import { insertSteps, LANE_STEPS_PER_MEASURE, removeSteps, repeatSteps, swapSteps } from './automation_edit.js'

/**
 * @typedef {import('../model/song_schema.js').Song} Song
 * @typedef {import('../model/song_schema.js').SongClip} SongClip
 * @typedef {{first: number, end: number}} Measures from `first` up to `end`, which is not in them
 */

/** @param {SongClip} clip */
export const clipEnd = ({ startMeasure, measureCount }) => startMeasure + measureCount

/** Where in its pattern a clip is at a measure of the song. @param {SongClip} clip @param {number} measure */
const offsetAt = (clip, measure) => (clip.offsetMeasures ?? 0) + measure - clip.startMeasure

/** @param {SongClip} clip @param {{offsetMeasures?: number, energy?: number, [key: string]: any}} changes @returns {SongClip} */
export function changedClip(clip, changes) {
    const changed = { ...clip, ...changes }
    // these two are only written when they say something
    if (!(changed.offsetMeasures > 0)) delete changed.offsetMeasures
    if (!changed.energy) delete changed.energy
    return changed
}

const isInside = (clip, measure) => measure > clip.startMeasure && measure < clipEnd(clip)

/** The pieces that a cut at each of `measures`, rising, makes. @param {SongClip} clip @param {number[]} measures */
function pieces(clip, measures) {
    const cuts = measures.filter((measure) => isInside(clip, measure))
    if (cuts.length === 0) return [clip]
    const starts = [clip.startMeasure, ...cuts]
    return starts.map((startMeasure, i) =>
        changedClip(clip, {
            startMeasure,
            measureCount: (cuts[i] ?? clipEnd(clip)) - startMeasure,
            offsetMeasures: offsetAt(clip, startMeasure),
        }),
    )
}

/** The pieces of one clip, each that goes on with the one before made one again. @param {SongClip[]} parts */
function rejoined(parts) {
    const clips = []
    for (const part of parts) {
        const last = clips.at(-1)
        const goesOn =
            last &&
            clipEnd(last) === part.startMeasure &&
            offsetAt(last, part.startMeasure) === (part.offsetMeasures ?? 0)
        if (goesOn) clips[clips.length - 1] = { ...last, measureCount: last.measureCount + part.measureCount }
        else clips.push(part)
    }
    return clips
}

const moved = (clip, by) => ({ ...clip, startMeasure: clip.startMeasure + by })

/** Points of every lane through `edit`, in new lanes. @param {Song} song @param {(points: any[]) => any[]} edit */
function editLanes(song, edit) {
    if (song.automations) song.automations = song.automations.map((lane) => ({ ...lane, points: edit(lane.points) }))
}

const toSteps = ({ first, end }) => ({ first: first * LANE_STEPS_PER_MEASURE, end: end * LANE_STEPS_PER_MEASURE })

/** @param {Song} song @param {SongClip} clip @param {number} measure */
export function splitClip(song, clip, measure) {
    song.clips = song.clips.flatMap((other) => (other === clip ? pieces(clip, [measure]) : [other]))
}

/** Empty measures from `at` on: a clip across it is cut there. @param {Song} song @param {number} at @param {number} [count] */
export function insertMeasures(song, at, count = 1) {
    song.clips = song.clips
        .flatMap((clip) => pieces(clip, [at]))
        .map((clip) => (clip.startMeasure >= at ? moved(clip, count) : clip))
    editLanes(song, (points) => insertSteps(points, at * LANE_STEPS_PER_MEASURE, count * LANE_STEPS_PER_MEASURE))
}

/** Measures taken out with what is in them: what follows moves back. @param {Song} song @param {Measures} measures */
export function deleteMeasures(song, { first, end }) {
    song.clips = song.clips
        .flatMap((clip) => pieces(clip, [first, end]))
        .filter((clip) => clip.startMeasure < first || clip.startMeasure >= end)
        .map((clip) => (clip.startMeasure >= end ? moved(clip, first - end) : clip))
    const steps = toSteps({ first, end })
    editLanes(song, (points) => removeSteps(points, steps.first, steps.end))
}

/** Measures repeated right after themselves, what follows moved on. @param {Song} song @param {Measures} measures */
export function repeatMeasures(song, { first, end }) {
    const count = end - first
    const copies = song.clips
        .flatMap((clip) => pieces(clip, [first, end]))
        .filter((clip) => clip.startMeasure >= first && clip.startMeasure < end)
        .map((clip) => moved(clip, count))
    song.clips = song.clips
        .flatMap((clip) => pieces(clip, [end]))
        .map((clip) => (clip.startMeasure >= end ? moved(clip, count) : clip))
        .concat(copies)
    const steps = toSteps({ first, end })
    editLanes(song, (points) => repeatSteps(points, steps.first, steps.end))
}

/** Two runs of measures in each other's place. @param {Song} song @param {Measures} a @param {Measures} b after `a` */
export function swapMeasures(song, a, b) {
    const movedTo = (measure) => {
        if (measure < a.first || measure >= b.end) return measure
        if (measure < a.end) return measure + b.end - a.end
        if (measure >= b.first) return measure - b.first + a.first
        return measure - a.end + a.first + b.end - b.first
    }
    const edges = [a.first, a.end, b.first, b.end]
    song.clips = song.clips.flatMap((clip) => {
        const parts = pieces(clip, edges).map((part) => ({ ...part, startMeasure: movedTo(part.startMeasure) }))
        return rejoined(parts)
    })
    const [first, second] = [toSteps(a), toSteps(b)]
    editLanes(song, (points) => swapSteps(points, first, second))
}

/**
 * The energy of the clips over some measures, cut at their edges.
 * @param {Song} song
 * @param {Measures} measures
 * @param {(energy: number) => number} change
 * @returns {boolean} whether it changed one
 */
export function changeEnergy(song, { first, end }, change) {
    let hasChanged = false
    song.clips = song.clips.flatMap((clip) => {
        const energy = change(clip.energy ?? 0)
        const parts = pieces(clip, [first, end])
        const isIn = ({ startMeasure }) => startMeasure >= first && startMeasure < end
        if (energy === (clip.energy ?? 0) || !parts.some(isIn)) return [clip]
        hasChanged = true
        return parts.map((part) => (isIn(part) ? changedClip(part, { energy }) : part))
    })
    return hasChanged
}
