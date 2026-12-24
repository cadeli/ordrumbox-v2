// An arpeggio as it is edited: its intervals, its direction and the scale they come from,
// whichever of the forms of the file format the note holds it in.

import { normalizeArp } from './pattern_engine.js'

/** @typedef {'up'|'down'|'updown'|'random'} ArpMode */
/** @type {ArpMode[]} */
export const ARP_MODES = ['up', 'down', 'updown', 'random']

/**
 * @param {any} arp - the `arp` of a note
 * @returns {{intervals: number[], mode: ArpMode}|null} null when the note has none
 */
export function arpShape(arp) {
    const played = normalizeArp(arp)
    if (!played) return null
    const said = String((typeof arp === 'string' ? arp : arp.mode) ?? '')
        .trim()
        .toLowerCase()
    return {
        intervals: [...new Set(played.sequence)].sort((a, b) => a - b),
        mode: ARP_MODES.find((mode) => mode === said) ?? 'up',
    }
}

/**
 * The first tones of a scale, going on in the next octave.
 * @param {number[]} [scaleSteps]
 * @param {number} [count]
 * @returns {number[]}
 */
export function scaleIntervals(scaleSteps, count = 1) {
    if (!scaleSteps?.length) return [0]
    const { length } = scaleSteps
    return Array.from({ length: count }, (_, i) => scaleSteps[i % length] + Math.floor(i / length) * 12)
}

/**
 * The scale whose first tones are these intervals: one of `preferred` when several are.
 * @param {number[]} intervals
 * @param {Record<string, {scaleSteps: number[]}>} scales
 * @param {Array<string|undefined>} [preferred]
 * @returns {string} '' when they are of no scale
 */
export function scaleNameOf(intervals, scales, preferred = []) {
    const isFrom = (name) => {
        const tones = scales[name] && scaleIntervals(scales[name].scaleSteps, intervals.length)
        return Boolean(tones) && intervals.every((interval, i) => interval === tones[i])
    }
    return [...preferred, ...Object.keys(scales)].find((name) => name && isFrom(name)) ?? ''
}
