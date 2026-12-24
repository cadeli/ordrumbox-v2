// src/ui/song_view/song_hills.js
// The hills over the ruler, one per clip and as wide as it: the higher, the more
// intense it plays. As written, a clip stands as high as its pattern is busy and loud.

import { clamp } from '../../core/numbers.js'
import { ENERGY_MAX } from '../../model/song_schema.js'
import { writtenEnergy } from '../../patterns/song_energy.js'
import { HILLS_HEIGHT } from './song_layout.js'

/** What the tallest hill leaves over it. */
const HEADROOM = 4
const ROOM = HILLS_HEIGHT - HEADROOM
/** How low and how high a hill as written stands, in shares of the room: there is some to pull it either way. */
const WRITTEN = { min: 0.25, max: 0.85 }
const LOWEST = 0.1
/** However low, a hill is taken from this height. */
const GRAB = 0.25 * ROOM
/** This close to 0, an energy is 0. */
const SNAP = 4

/** @type {WeakMap<object, {revision: number, share: number}>} */
const writtenShares = new WeakMap()

/** @param {import('../../model/pattern_schema.js').Pattern & {_revision?: number}} pattern */
function writtenShareOf(pattern) {
    const revision = pattern._revision ?? 0
    const known = writtenShares.get(pattern)
    if (known?.revision === revision) return known.share
    const share = WRITTEN.min + (WRITTEN.max - WRITTEN.min) * writtenEnergy(pattern)
    writtenShares.set(pattern, { revision, share })
    return share
}

const heightShare = (written, energy) =>
    written + ((energy < 0 ? LOWEST : 1) - written) * Math.min(1, Math.abs(energy) / ENERGY_MAX)

/** @param {number} energy */
export const energyLabel = (energy) => (energy ? `${energy > 0 ? '+' : ''}${Math.round(energy)}` : 'as written')

/**
 * The energy of a clip once its hill is pulled up.
 * @param {any} pattern @param {number} energy before @param {number} up in pixels
 */
export function pulledEnergy(pattern, energy, up) {
    const written = writtenShareOf(pattern)
    const share = heightShare(written, energy) + up / ROOM
    const end = share < written ? LOWEST : 1
    const pulled = Math.round(((share - written) / Math.abs(end - written)) * ENERGY_MAX)
    return Math.abs(pulled) <= SNAP ? 0 : clamp(pulled, -ENERGY_MAX, ENERGY_MAX)
}

/**
 * @typedef {object} Hill
 * @property {import('../../model/song_schema.js').SongClip} clip
 * @property {number} center
 * @property {number} halfWidth
 * @property {number} height
 */

/**
 * The hills on the page, the tallest first: the lower ones stand before them.
 * @param {import('./song_layout.js').default} layout
 * @param {Array<{clip: any, startMeasure: number, measureCount: number, energy: number}>} shown the clips as they are shown
 * @param {any[]} patterns
 * @returns {Hill[]}
 */
export function hillsOf(layout, shown, patterns) {
    const patternById = new Map(patterns.map((pattern) => [pattern.id, pattern]))
    return shown
        .filter(({ clip }) => patternById.has(clip.pattern))
        .map(({ clip, startMeasure, measureCount, energy }) => {
            const halfWidth = (measureCount * layout.measureWidth) / 2
            const height = heightShare(writtenShareOf(patternById.get(clip.pattern)), energy) * ROOM
            return { clip, center: layout.xOf(startMeasure) + halfWidth, halfWidth, height }
        })
        .filter(({ center, halfWidth }) => center + halfWidth > 0 && center - halfWidth < layout.width)
        .sort((a, b) => b.height - a.height)
}

/** How high a hill is at `x`. @param {Hill} hill @param {number} x */
export const hillHeightAt = ({ center, halfWidth, height }, x) =>
    height * Math.sqrt(Math.max(0, 1 - ((x - center) / halfWidth) ** 2))

/** The hill drawn on top at a place. @param {Hill[]} hills @param {number} x @param {number} up from their foot */
export const hillAt = (hills, x, up) =>
    [...hills]
        .reverse()
        .find((hill) => Math.abs(x - hill.center) < hill.halfWidth && up <= Math.max(GRAB, hillHeightAt(hill, x)))
