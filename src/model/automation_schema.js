// src/model/automation_schema.js
//
// The automation lanes of a song: each sets one control of an instrument along
// the song, at the resolution of a step (a sixteenth note). They are written by
// the Rust app and shared with it; docs/file-formats.md describes the format.

import { clamp } from '../core/numbers.js'

/**
 * From `step` on (sixteenths from the start of the song) the control has
 * `value`, 0 to 1; `null` gives it back to the pattern.
 * @typedef {{ step: number, value: number|null }} AutomationPoint
 */

/**
 * @typedef {object} AutomationLane
 * @property {string} instrument - the name of the tracks it acts on, in every pattern of the song
 * @property {string} target - one of AUTOMATION_TARGETS
 * @property {number} [rows] - how tall the Rust app draws it, when more than 1
 * @property {boolean} [bypassed] - kept but not played
 * @property {AutomationPoint[]} points - by step, one per step at most
 */

/** What a lane can set. The last three have no control in this app: kept, not heard. */
export const AUTOMATION_TARGETS = Object.freeze([
    'mute',
    'solo',
    'volume',
    'pan',
    'cutoff',
    'q',
    'reverbMix',
    'delayMix',
    'delayFeedback',
    'saturation',
    'transpose',
    'probability',
    'groove',
    'echoSend',
    'reverbSend',
    'bitcrush',
    'hardClip',
    'compMix',
])

/** The key of the groove lane before it was renamed. */
const FORMER_GROOVE_TARGET = 'swing'

/** @param {any} raw @returns {AutomationPoint|null} */
function normalizePoint(raw) {
    const step = raw?.step
    if (!Number.isFinite(step) || step < 0) return null
    if (raw.value !== null && !Number.isFinite(raw.value)) return null
    return { step: Math.floor(step), value: raw.value === null ? null : clamp(raw.value, 0, 1) }
}

/** @param {any} raw @returns {AutomationLane|null} null when it names no instrument or no known target */
function normalizeLane(raw) {
    const instrument = String(raw?.instrument ?? '').trim()
    const target = raw?.target === FORMER_GROOVE_TARGET ? 'groove' : raw?.target
    if (!instrument || !AUTOMATION_TARGETS.includes(target)) return null

    const rawPoints = Array.isArray(raw.points) ? raw.points : []
    // a repeated step keeps its last point
    const pointByStep = new Map(
        rawPoints
            .map(normalizePoint)
            .filter(Boolean)
            .map((point) => [point.step, point]),
    )
    return {
        instrument,
        target,
        ...(Number.isInteger(raw.rows) && raw.rows > 1 ? { rows: raw.rows } : {}),
        ...(raw.bypassed === true ? { bypassed: true } : {}),
        points: [...pointByStep.values()].sort((a, b) => a.step - b.step),
    }
}

/** @param {unknown} raw - the `automations` of a song @returns {AutomationLane[]} */
export function normalizeAutomations(raw) {
    return Array.isArray(raw) ? raw.map(normalizeLane).filter(Boolean) : []
}
