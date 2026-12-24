// src/patterns/song_automation.js
//
// What the automation lanes of a song set as it plays. Pure: a lane is laid over
// a copy of the track, so neither the track nor a control of the UI ever changes.

import { clamp } from '../core/numbers.js'
import { TICK } from '../core/constants.js'
import { BEATS_PER_MEASURE } from '../model/song_schema.js'
import { TRACK_VALUE_RANGES } from '../model/track_schema.js'
import FlatNote from '../model/flat_note.js'
import { songMeasureAtTick } from './song_playback.js'

/**
 * @typedef {import('../model/automation_schema.js').AutomationLane} AutomationLane
 * @typedef {import('../model/track_schema.js').Track} Track
 * @typedef {import('../model/song_schema.js').Song} Song
 */

/** Steps of an automation lane in a measure, whatever the grid of the tracks. */
const LANE_STEPS_PER_MEASURE = 4 * BEATS_PER_MEASURE

/** The quietest a volume lane sets above silence. Its top is 0 dB. */
const VOLUME_FLOOR_DB = -60

const MAX_DELAY_FEEDBACK = 0.95

/** A track without a swing of its own swings in pairs of steps under a groove lane. */
const SWING_PAIR = 2

const FILTER_OFF = 'allpass'

const isOn = (value) => value >= 0.5

const inRange = (level, { min, max }) => min + level * (max - min)

/** @param {number} level @returns {number} a gain */
function volumeGain(level) {
    return level > 0 ? 10 ** ((VOLUME_FLOOR_DB * (1 - level) ** 2) / 20) : 0
}

/** @param {number} level @returns {number} hertz, the travel being logarithmic */
function cutoffHz(level) {
    const { min, max } = TRACK_VALUE_RANGES.filterFreq
    return min * (max / min) ** level
}

/**
 * The strip fields each target sets, for a level of 0 to 1. A lane also takes
 * the place of the LFO of its control, and turns on an effect that is off.
 * @type {Record<string, (level: number, track: Track) => object>}
 */
const STRIP_FIELDS = {
    volume: (level) => ({ velocity: volumeGain(level), velocityLfo: null }),
    pan: (level) => ({ pan: inRange(level, TRACK_VALUE_RANGES.pan), panLfo: null }),
    cutoff: (level, track) => ({
        filterFreq: cutoffHz(level),
        filterFreqLfo: null,
        filterType: (track.filterType ?? FILTER_OFF) === FILTER_OFF ? 'lowpass' : track.filterType,
    }),
    q: (level) => ({ filterQ: inRange(level, TRACK_VALUE_RANGES.filterQ), filterQLfo: null }),
    saturation: (level) => ({ saturationAmount: level, sat: true }),
    reverbMix: (level) => ({ reverbAmount: level, reverbOn: true }),
    delayMix: (level) => ({ delayDepth: level, delayOn: true }),
    delayFeedback: (level) => ({ delayFeedback: level * MAX_DELAY_FEEDBACK }),
    echoSend: (level) => ({ echoSend: level }),
    reverbSend: (level) => ({ reverbSend: level }),
}

/** Index of the last point at or before `step`, -1 before the first. @param {AutomationLane['points']} points @param {number} step */
function pointIdxAt(points, step) {
    // Read on every tick, and a drawn curve has a point per step: binary search
    let low = 0
    let high = points.length
    while (low < high) {
        const middle = (low + high) >> 1
        if (points[middle].step <= step) low = middle + 1
        else high = middle
    }
    return low - 1
}

/**
 * What a lane sets at `position`, in steps with their fraction; null where it
 * leaves the control to the pattern. A level glides inside a drawn curve, that is
 * three points or more on adjacent steps; set on its own, it holds.
 * @param {AutomationLane} lane
 * @param {number} position
 * @returns {number|null}
 */
export function laneValueAt({ target, points }, position) {
    const step = Math.floor(position)
    const idx = pointIdxAt(points, step)
    const value = points[idx]?.value ?? null
    if (value === null || target === 'mute' || target === 'solo') return value

    const isStep = (i, expected) => points[i]?.step === expected
    const isCurve =
        isStep(idx, step) && isStep(idx + 1, step + 1) && (isStep(idx - 1, step - 1) || isStep(idx + 2, step + 2))
    const next = isCurve ? points[idx + 1].value : null
    return next === null ? value : value + (next - value) * (position - step)
}

export default class SongAutomation {
    /** @type {Map<string, Map<string, AutomationLane[]>>} instrument -> target -> lanes */
    #lanes = new Map()
    /** @type {AutomationLane[]} */
    #soloLanes
    /**
     * Instruments whose notes are drawn one by one as they start, by drawNote():
     * their pattern must expand all of them.
     * @type {Set<string>}
     */
    drawnInstruments

    /** @param {AutomationLane[]} lanes */
    constructor(lanes) {
        for (const lane of lanes) {
            const byTarget = this.#lanes.get(lane.instrument) ?? new Map()
            byTarget.set(lane.target, [...(byTarget.get(lane.target) ?? []), lane])
            this.#lanes.set(lane.instrument, byTarget)
        }
        this.#soloLanes = lanes.filter((lane) => lane.target === 'solo')
        this.drawnInstruments = new Set(
            lanes.filter((lane) => lane.target === 'probability').map((lane) => lane.instrument),
        )
    }

    /** @param {string} instrument @param {string} target @param {number} position @returns {number|null} */
    #valueAt(instrument, target, position) {
        for (const lane of this.#lanes.get(instrument)?.get(target) ?? []) {
            const value = laneValueAt(lane, position)
            if (value !== null) return value
        }
        return null
    }

    /** @param {Track} track @param {number} position @returns {boolean} */
    #isSolo(track, position) {
        const value = this.#valueAt(track.name, 'solo', position)
        return value === null ? track.solo === true : isOn(value)
    }

    /**
     * Whether a track is muted, or silenced by a solo. A solo lane that is on
     * silences the other instruments in every pattern, a track's own solo only
     * those of its pattern.
     * @param {Track} track
     * @param {Track[]} tracks - those of its pattern
     * @param {number} position
     * @returns {boolean}
     */
    isSilent(track, tracks, position) {
        if (this.#isSolo(track, position)) return false
        const isSongSolo = this.#soloLanes.some((lane) => isOn(laneValueAt(lane, position) ?? 0))
        if (isSongSolo || tracks.some((other) => this.#isSolo(other, position))) return true
        const mute = this.#valueAt(track.name, 'mute', position)
        return mute === null ? track.mute === true : isOn(mute)
    }

    /**
     * The track as its strip plays it at `position`: the track itself when no lane
     * sets anything, otherwise a copy.
     * @param {Track} track
     * @param {number} position
     * @returns {Track}
     */
    stripTrack(track, position) {
        const targets = this.#lanes.get(track.name)
        if (!targets && this.#soloLanes.length === 0) return track

        // Runs on every tick, for every track heard: nothing is copied before a lane sets something
        let automated = track
        for (const target of targets?.keys() ?? []) {
            const level = STRIP_FIELDS[target] ? this.#valueAt(track.name, target, position) : null
            if (level !== null) automated = { ...automated, ...STRIP_FIELDS[target](level, track) }
        }
        // The other tracks of the pattern do not matter here: a track they silence is not heard
        const mute = this.isSilent(track, [], position)
        if (mute) return { ...automated, mute, velocityLfo: null }
        return track.mute === true ? { ...automated, mute } : automated
    }

    /**
     * A note as it starts at `position`, null when its probability lane skips it.
     * @param {FlatNote} flatNote
     * @param {number} position
     * @param {() => number} [random]
     * @returns {FlatNote|null} the note itself when no lane shapes it, otherwise a copy
     */
    drawNote(flatNote, position, random = Math.random) {
        const { note, track } = flatNote
        if (!this.#lanes.has(track.name)) return flatNote

        const step = Math.floor(position)
        if (this.drawnInstruments.has(track.name)) {
            const own = track.auto ? 1 : (track.probability ?? 1)
            const probability = this.#valueAt(track.name, 'probability', step) ?? own
            if (probability < 1 && random() >= probability) return null
        }

        const transpose = this.#valueAt(track.name, 'transpose', step)
        if (transpose === null) return flatNote
        // The lane takes the place of the track's transpose, which is added to the note's
        const semitones = Math.round(inRange(transpose, TRACK_VALUE_RANGES.pitch)) - (track.pitch ?? 0)
        return new FlatNote(flatNote.tick, track, { ...note, pitch: (note.pitch ?? 0) + semitones })
    }

    /**
     * The track whose pan and swing shape a note that starts at `position`.
     * @param {Track} track
     * @param {number} position
     * @returns {Track}
     */
    noteTrack(track, position) {
        const automated = this.stripTrack(track, position)
        const groove = this.#valueAt(track.name, 'groove', Math.floor(position))
        if (groove === null) return automated
        const swingResolution = track.swingResolution > 1 ? track.swingResolution : SWING_PAIR
        return { ...automated, swingAmount: clamp(groove, 0, 1), swingResolution }
    }
}

/** @type {WeakMap<AutomationLane[], SongAutomation|null>} */
const automationByLanes = new WeakMap()

/**
 * The automation of a song, null when none of its lanes plays.
 * @param {Song|null|undefined} song
 * @returns {SongAutomation|null}
 */
export function songAutomation(song) {
    const lanes = song?.automations
    if (!lanes) return null
    if (!automationByLanes.has(lanes)) {
        const played = lanes.filter((lane) => !lane.bypassed && lane.points.length > 0)
        automationByLanes.set(lanes, played.length > 0 ? new SongAutomation(played) : null)
    }
    return automationByLanes.get(lanes)
}

/**
 * Where the transport is on the lanes: steps from the start of the song, with
 * their fraction. The song's loop starts them over.
 * @param {Song} song
 * @param {number} tick
 * @returns {number}
 */
export function automationPositionAt(song, tick) {
    return songMeasureAtTick(song, tick, TICK) * LANE_STEPS_PER_MEASURE
}
