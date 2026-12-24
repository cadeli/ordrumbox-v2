import { createStepSignatureMap, getNoteAbsoluteStep } from './notes.js'
import { isMelodicTrack } from './drum_taxonomy.js'
import { TRACK_COUNT } from './constants.js'

/**
 * Returns the tracks of a pattern as an array, regardless of
 * the original format (Array or indexed object).
 *
 * @param {{tracks?: object|object[]}} pattern
 * @returns {import('../model/track_schema.js').Track[]}
 */
export function getTracksArray(pattern) {
    if (!pattern?.tracks) return []
    return /** @type {import('../model/track_schema.js').Track[]} */ (
        Array.isArray(pattern.tracks) ? pattern.tracks : Object.values(pattern.tracks)
    )
}

/** @param {{notes?: any}} track */
const isEmpty = (track) => Object.keys(track?.notes ?? {}).length === 0

/** Whether a pattern has all its tracks. @param {{tracks?: object|object[]}} pattern */
export const isTrackListFull = (pattern) => getTracksArray(pattern).length >= TRACK_COUNT

/**
 * Places of the tracks to show. A pattern may come with more than TRACK_COUNT of them (a
 * demo, a MIDI file, an older one): its last empty tracks are then left out, never one
 * that has notes, since it is heard.
 *
 * @param {Array<{notes?: any}>} tracks
 * @param {number} [keptIdx] the last empty track to leave out: the one being edited
 * @returns {number[]}
 */
export function shownTrackIdxs(tracks, keptIdx = -1) {
    const shown = tracks.map((_, trackIdx) => trackIdx)
    for (let i = tracks.length - 1; i >= 0 && shown.length > TRACK_COUNT; i--) {
        if (i !== keptIdx && isEmpty(tracks[i])) shown.splice(i, 1)
    }
    if (shown.length > TRACK_COUNT && isEmpty(tracks[keptIdx])) return shown.filter((i) => i !== keptIdx)
    return shown
}

/**
 * Makes room for one more track, at the expense of the last empty one when there are
 * already TRACK_COUNT.
 *
 * @param {{tracks?: any}} pattern
 * @returns {boolean} false when every track has notes
 */
export function makeRoomForTrack(pattern) {
    if (!isTrackListFull(pattern)) return true
    const tracks = getTracksArray(pattern)
    const emptyIdx = tracks.map(isEmpty).lastIndexOf(true)
    if (tracks.length > TRACK_COUNT || emptyIdx < 0) return false
    pattern.tracks = tracks.filter((_, i) => i !== emptyIdx)
    return true
}

/**
 * The name to give a track so that no other one of the pattern has it: `name` itself
 * when it is free, "name 2", "name 3"… otherwise. Mixer strips, MIDI channels and MIDI
 * file tracks are keyed by track name, so homonyms would share their sound settings.
 *
 * @param {{name?: string}[]} otherTracks
 * @param {string} name
 * @returns {string}
 */
export function uniqueTrackName(otherTracks, name) {
    const taken = new Set(otherTracks.map((t) => t?.name))
    if (!taken.has(name)) return name
    let n = 2
    while (taken.has(`${name} ${n}`)) n++
    return `${name} ${n}`
}

/**
 * The name a numbered track or a copy was made from: "SNARE" for "SNARE 2", "SNARE copy"
 * and "SNARE copy 2". It still tells the instrument.
 *
 * @param {string} name
 * @returns {string}
 */
export function baseTrackName(name) {
    return name.replace(/\s+\d+$/, '').replace(/\s+copy$/i, '')
}

/**
 * Keep only the melodic tracks (BASS, PIANO, ORGAN) that have notes.
 * Returns a NEW array; `tracks` is left untouched.
 *
 * @param {any[]} tracks
 * @returns {any[]}
 */
export function filterEmptyMelodicTracks(tracks) {
    return tracks.filter((t) => !isMelodicTrack(t) || (t.notes && t.notes.length > 0))
}

/**
 * Compute how many steps a track spans: its declared beatCount × stepsPerBeat,
 * widened to the last note when that reaches further.
 *
 * @param {{stepsPerBeat?: number, beatCount?: number, notes?: any, loopAtStep?: number}} track
 * @returns {number}
 */
export function getTrackStepLength(track) {
    const stepsPerBeat = Number(track?.stepsPerBeat)
    const beats = Number(track?.beatCount)
    const declaredSteps =
        Number.isFinite(beats) && beats > 0 && Number.isFinite(stepsPerBeat) && stepsPerBeat > 0
            ? Math.floor(beats * stepsPerBeat)
            : 0
    const notesLastStep = Math.max(
        0,
        ...Object.values(track?.notes ?? []).map((note) => getNoteAbsoluteStep(note, stepsPerBeat) + 1),
    )
    return Math.max(declaredSteps, notesLastStep)
}

/**
 * The step the track loops at: its `loopAtStep` when set, its full length
 * otherwise — `loopAtStep` is the single source of truth for the loop.
 *
 * @param {{stepsPerBeat?: number, beatCount?: number, notes?: any, loopAtStep?: number}} track
 * @returns {number}
 */
export function getTrackLoopAtStep(track) {
    const loopAtStep = Number(track?.loopAtStep)
    if (Number.isFinite(loopAtStep) && loopAtStep > 0) {
        return Math.floor(loopAtStep)
    }

    return getTrackStepLength(track)
}

/**
 * Whether the notes of a track repeat identically for `trackSteps` steps when
 * truncated to `loopAtStep` — the test `addLoopToTrackIfPossible` uses to find
 * the shortest real loop instead of storing a duplicate of the pattern length.
 *
 * @param {{stepsPerBeat?: number, beatCount?: number, notes?: any[], loopAtStep?: number, [key: string]: any}} track
 * @param {number} loopAtStep
 * @param {number} [trackSteps] - defaults to the track length
 * @returns {boolean}
 */
export function trackNotesMatchLoop(track, loopAtStep, trackSteps = getTrackStepLength(track)) {
    const stepsPerBeat = Number(track.stepsPerBeat)
    const original = createStepSignatureMap(track.notes, stepsPerBeat, (step) => step)
    // Only the first cycle is folded back: notes past loopAtStep are what the
    // loop would have to repeat, so comparing them would compare the loop to itself.
    const looped = createStepSignatureMap(
        track.notes.filter((note) => getNoteAbsoluteStep(note, stepsPerBeat) < loopAtStep),
        stepsPerBeat,
        (step) => step % loopAtStep,
    )

    for (let step = 0; step < trackSteps; step++) {
        const originalSignature = original.get(step) ?? ''
        const loopedSignature = looped.get(step % loopAtStep) ?? ''
        if (originalSignature !== loopedSignature) {
            return false
        }
    }
    return true
}

/**
 * Shorten a track to its shortest repeating loop, when it has one.
 *
 * @param {{stepsPerBeat?: number, beatCount?: number, notes?: any[], loopAtStep?: number}} track - mutated in place (notes filtered, loopAtStep written)
 * @returns {{changed: boolean, reason: string, loopAtStep: number|null, removedNotes: number}}
 */
export function addLoopToTrackIfPossible(track) {
    if (!track || !Array.isArray(track.notes)) {
        return { changed: false, reason: 'invalid-track', loopAtStep: null, removedNotes: 0 }
    }

    const stepsPerBeat = Number(track.stepsPerBeat)
    if (!Number.isInteger(stepsPerBeat) || stepsPerBeat <= 0) {
        return { changed: false, reason: 'invalid-beat-quantize', loopAtStep: null, removedNotes: 0 }
    }

    const trackSteps = getTrackStepLength(track)
    if (trackSteps <= 1) {
        return { changed: false, reason: 'track-too-short', loopAtStep: null, removedNotes: 0 }
    }

    const currentLoopAtStep = getTrackLoopAtStep(track)

    if (track.notes.length === 0) {
        return {
            changed: false,
            reason: 'no-notes',
            loopAtStep: currentLoopAtStep,
            removedNotes: 0,
        }
    }

    for (let loopAtStep = 1; loopAtStep < currentLoopAtStep; loopAtStep++) {
        if (!trackNotesMatchLoop(track, loopAtStep, trackSteps)) {
            continue
        }

        const previousNoteCount = track.notes.length
        track.notes = track.notes
            .filter((note) => getNoteAbsoluteStep(note, stepsPerBeat) < loopAtStep)
            .sort((a, b) => getNoteAbsoluteStep(a, stepsPerBeat) - getNoteAbsoluteStep(b, stepsPerBeat))

        track.loopAtStep = loopAtStep

        return {
            changed: true,
            reason: 'loop-added',
            loopAtStep,
            removedNotes: previousNoteCount - track.notes.length,
        }
    }

    return {
        changed: false,
        reason: 'no-identical-loop-found',
        loopAtStep: currentLoopAtStep,
        removedNotes: 0,
    }
}

/**
 * Determine whether a track should produce sound given solo/mute state.
 * When any track has solo=true, only soloed tracks play.
 * Otherwise, all non-muted tracks play.
 *
 * @param {{mute?: boolean, solo?: boolean, [key: string]: any}} track       - track object with mute/solo properties
 * @param {boolean} anySolo - whether any track in the pattern has solo=true
 * @returns {boolean}
 */
export function shouldTrackPlay(track, anySolo) {
    return anySolo ? track.solo === true : track.mute !== true
}

/**
 * Compute whether any track in a tracks collection has solo enabled.
 *
 * @param {object[]|object} tracks - array or object values of tracks
 * @returns {boolean}
 */
export function hasAnySolo(tracks) {
    const arr = Array.isArray(tracks) ? tracks : Object.values(tracks)
    return arr.some((t) => t.solo === true)
}
