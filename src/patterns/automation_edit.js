// src/patterns/automation_edit.js
//
// The edits of an automation lane: painting, and its points moved along as the
// measures of the song are. Pure: each returns new points and leaves the lane as it
// was, so that what plays never sees a lane half edited (song_automation.js caches
// the lanes by identity).

import { clamp } from '../core/numbers.js'
import { BEATS_PER_MEASURE } from '../model/song_schema.js'

/**
 * @typedef {import('../model/automation_schema.js').AutomationPoint} AutomationPoint
 * @typedef {AutomationPoint[]} Points
 * @typedef {(step: number) => number|null} Stroke
 */

/** Steps of a lane in a measure, whatever the grid of the tracks. */
export const LANE_STEPS_PER_MEASURE = 4 * BEATS_PER_MEASURE

/** Values closer than this are the same one: a drawn line leaves no point for nothing. */
const VALUE_RESOLUTION = 1000

const kept = (value) => (value === null ? null : Math.round(clamp(value, 0, 1) * VALUE_RESOLUTION) / VALUE_RESOLUTION)

/** @param {Points} points @param {number} step @returns {AutomationPoint|undefined} the last one at or before `step` */
const lastPointAt = (points, step) => points.filter((point) => point.step <= step).at(-1)

/** What the points set at `step`, without the glide of a drawn curve. @param {Points} points @param {number} step */
export const heldValueAt = (points, step) => lastPointAt(points, step)?.value ?? null

/** @param {Points} points @returns {Points} by step, without those that repeat the value before them */
function tidied(points) {
    let previous = null
    return [...points]
        .sort((a, b) => a.step - b.step)
        .filter(({ value }) => {
            const isKept = value !== previous
            previous = value
            return isKept
        })
}

/** Points that set from step `to` on what `points` sets over `from..end`. @param {Points} points */
function copied(points, from, end, to) {
    if (end <= from) return []
    const inside = points.filter(({ step }) => step > from && step < end)
    return [{ step: to, value: heldValueAt(points, from) }, ...inside.map((p) => ({ ...p, step: p.step - from + to }))]
}

/** A line between two steps, whichever comes first. @returns {Stroke} */
export function lineStroke(fromStep, fromValue, toStep, toValue) {
    return (step) =>
        toStep === fromStep ? toValue : fromValue + ((toValue - fromValue) * (step - fromStep)) / (toStep - fromStep)
}

/**
 * The steps `a` to `b`, either way round, set by `stroke`; after them the lane goes
 * back to what it set there.
 * @param {Points} points @param {number} a @param {number} b @param {Stroke} stroke @returns {Points}
 */
export function paintSteps(points, a, b, stroke) {
    const from = Math.min(a, b)
    const next = Math.max(a, b) + 1
    const painted = []
    for (let step = from; step < next; step++) painted.push({ step, value: kept(stroke(step)) })
    return tidied([
        ...points.filter(({ step }) => step < from || step > next),
        ...painted,
        { step: next, value: heldValueAt(points, next) },
    ])
}

/**
 * The stretch that holds one value around `step`, both ends in it.
 * @param {Points} points @param {number} step @param {number} stepCount those of the song
 */
export function segmentAt(points, step, stepCount) {
    const first = lastPointAt(points, step)?.step ?? 0
    const end = points.find((point) => point.step > step)?.step ?? stepCount
    return { first, last: Math.max(end - 1, step) }
}

/** `count` steps inserted at `at`: the lane holds in them what it set just before. @param {Points} points */
export const insertSteps = (points, at, count) =>
    points.map((point) => (point.step >= at ? { ...point, step: point.step + count } : point))

/** Steps `from..end` taken out. @param {Points} points */
export const removeSteps = (points, from, end) =>
    tidied([
        ...points.filter(({ step }) => step < from),
        { step: from, value: heldValueAt(points, end) },
        ...points.filter(({ step }) => step > end).map((p) => ({ ...p, step: p.step - (end - from) })),
    ])

/** Steps `from..end` repeated right after themselves. @param {Points} points */
export const repeatSteps = (points, from, end) =>
    tidied([
        ...points.filter(({ step }) => step < end),
        ...copied(points, from, end, end),
        { step: 2 * end - from, value: heldValueAt(points, end) },
        ...insertSteps(
            points.filter(({ step }) => step > end),
            end,
            end - from,
        ),
    ])

/**
 * What the lane sets over two stretches in each other's place; what is between stays between.
 * @param {Points} points @param {{first: number, end: number}} a @param {{first: number, end: number}} b after `a`
 */
export function swapSteps(points, a, b) {
    const between = a.first + (b.end - b.first)
    return tidied([
        ...points.filter(({ step }) => step < a.first),
        ...copied(points, b.first, b.end, a.first),
        ...copied(points, a.end, b.first, between),
        ...copied(points, a.first, a.end, between + (b.first - a.end)),
        { step: b.end, value: heldValueAt(points, b.end) },
        ...points.filter(({ step }) => step > b.end),
    ])
}
