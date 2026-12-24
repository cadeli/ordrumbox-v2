// src/patterns/automation_targets.js
//
// What each control a lane sets is: its name, and how the values of a lane, 0 to 1,
// read in the unit of the control.

import { clamp } from '../core/numbers.js'
import { TRACK_VALUE_RANGES } from '../model/track_schema.js'

/** The quietest a volume lane sets above silence. Its top is 0 dB. */
const VOLUME_FLOOR_DB = -60

export const MAX_DELAY_FEEDBACK = 0.95

export const isOn = (value) => value >= 0.5

export const inRange = (level, { min, max }) => min + level * (max - min)

const { filterFreq: CUTOFF, filterQ: Q, pan: PAN, pitch: PITCH } = TRACK_VALUE_RANGES

/** @param {number} level @returns {number} decibels, -Infinity at the bottom */
const volumeDb = (level) => (level > 0 ? VOLUME_FLOOR_DB * (1 - level) ** 2 : -Infinity)

/** @param {number} level @returns {number} a gain */
export const volumeGain = (level) => (level > 0 ? 10 ** (volumeDb(level) / 20) : 0)

/** @param {number} level @returns {number} hertz, the travel being logarithmic */
export const cutoffHz = (level) => CUTOFF.min * (CUTOFF.max / CUTOFF.min) ** level

const levelIn = (value, { min, max }) => (value - min) / (max - min)

const percentLabel = (value) => `${Math.round(value * 100)}%`

/**
 * @typedef {object} AutomationTarget
 * @property {string} label
 * @property {boolean} [isSwitch] on from one half, off under it
 * @property {number} [neutral] the level that leaves the sound as it is
 * @property {string} unit in which a value is typed
 * @property {(level: number) => string} format a level as shown
 * @property {(value: number) => number} parse a typed value to a level, not held in 0..1
 */

/** @param {string} label @returns {AutomationTarget} */
const onOff = (label) => ({
    label,
    isSwitch: true,
    unit: '0 or 1',
    format: (level) => (isOn(level) ? 'on' : 'off'),
    parse: (value) => (isOn(value) ? 1 : 0),
})

/** @param {string} label @param {number} [max] @returns {AutomationTarget} */
const share = (label, max = 1) => ({
    label,
    unit: '%',
    format: (level) => percentLabel(level * max),
    parse: (value) => value / 100 / max,
})

/**
 * The controls this app plays, in the order they are offered; a lane of another one,
 * written by the Rust app, is kept and shown but not heard.
 * @type {Record<string, AutomationTarget>}
 */
const TARGETS = {
    mute: onOff('Mute'),
    solo: onOff('Solo'),
    volume: {
        label: 'Volume',
        neutral: 1,
        unit: 'dB',
        format: (level) => (level > 0 ? `${(volumeDb(level) + 0).toFixed(1)} dB` : 'silent'),
        parse: (value) => (value <= VOLUME_FLOOR_DB ? 0 : 1 - Math.sqrt(Math.min(value, 0) / VOLUME_FLOOR_DB)),
    },
    pan: {
        label: 'Pan',
        neutral: 0.5,
        unit: '%, left below 0',
        format: (level) => {
            const pan = inRange(level, PAN)
            if (Math.abs(pan) < 0.005) return 'center'
            return `${pan < 0 ? 'left' : 'right'} ${percentLabel(Math.abs(pan))}`
        },
        parse: (value) => levelIn(value / 100, PAN),
    },
    cutoff: {
        label: 'Cutoff',
        unit: 'Hz',
        format: (level) => {
            const hz = cutoffHz(level)
            return hz >= 1000 ? `${(hz / 1000).toFixed(2)} kHz` : `${Math.round(hz)} Hz`
        },
        parse: (value) =>
            Math.log(clamp(value, CUTOFF.min, CUTOFF.max) / CUTOFF.min) / Math.log(CUTOFF.max / CUTOFF.min),
    },
    q: {
        label: 'Q',
        unit: 'amount',
        format: (level) => inRange(level, Q).toFixed(2),
        parse: (value) => levelIn(value, Q),
    },
    echoSend: share('Echo send'),
    reverbSend: share('Reverb send'),
    reverbMix: share('Reverb mix'),
    delayMix: share('Delay mix'),
    delayFeedback: share('Delay feedback', MAX_DELAY_FEEDBACK),
    saturation: share('Saturation'),
    transpose: {
        label: 'Transpose',
        neutral: 0.5,
        unit: 'semitones',
        format: (level) => {
            const semitones = Math.round(inRange(level, PITCH))
            return `${semitones > 0 ? '+' : ''}${semitones} st`
        },
        parse: (value) => levelIn(value, PITCH),
    },
    probability: share('Probability'),
    groove: share('Groove'),
}

const SILENT_TARGETS = { bitcrush: share('Bitcrush'), hardClip: share('Hard clip'), compMix: share('Comp mix') }

/** The controls a new lane can set. */
export const PLAYED_TARGETS = Object.keys(TARGETS)

/** @param {string} key @returns {AutomationTarget} */
export const automationTarget = (key) => TARGETS[key] ?? SILENT_TARGETS[key]

/**
 * The level a typed value sets, held within the lane.
 * @param {string} key @param {string} text
 * @returns {number|null} null when it is not a value
 */
export function typedLevel(key, text) {
    const value = Number.parseFloat(text.replace(',', '.'))
    if (key === 'volume' && text.trim().toLowerCase() === 'silent') return 0
    return Number.isFinite(value) ? clamp(automationTarget(key).parse(value), 0, 1) : null
}
