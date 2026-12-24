import { clamp } from '../../core/numbers.js'
import { getPanFromTrackName } from '../../core/drum_taxonomy.js'
import { addLoopToTrackIfPossible, getTracksArray, uniqueTrackName } from '../../core/tracks.js'
import { NOT_FOUND } from '../../core/constants.js'
import { clampStepsPerBeat, normalizeTrack, TRACK_VALUE_RANGES } from '../../model/track_schema.js'
import { reportUserError } from '../../core/notify.js'
import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { captureKeys, isSameState, restoreKeys } from './state_snapshot.js'
import RandomGenerator from '../generators/random_generator.js'

const TRACK_STATE_KEYS = ['notes', 'loopAtStep']

/**
 * @typedef {import('../../model/track_schema.js').Track} Track
 * @typedef {import('../../model/pattern_schema.js').Pattern} Pattern
 */

/**
 * Track commands — sub-module of the Commander (see CommanderHost in ./commander.js).
 */
export default class TrackCommands {
    #host
    #randomGen = new RandomGenerator()
    /**
     * The loop point `setStepsPerBeat()` gave each track, with its exact length in beats:
     * turning the knob through a coarse grid and back must not drift by rounding.
     * @type {WeakMap<Track, {stepsPerBeat: number, loopAtStep: number, loopBeats: number}>}
     */
    #scaledLoops = new WeakMap()

    /** @param {import('./commander.js').CommanderHost} host */
    constructor(host) {
        this.#host = host
    }

    /**
     * Run mutate, save, and record an undo step that restores the given keys.
     * mutate may return false to skip recording (no-op).
     *
     * The changed keys (before → after) are recorded as meta.params/prev so
     * the undo/redo report toast can show exactly what this command touched.
     *
     * @param {Track} track
     * @param {string[]} keys
     * @param {string} desc
     * @param {() => false | void} mutate
     * @param {{coalesceKey?: string}} [opts] coalesceKey merges rapid same-key
     *   updates into one undo step
     */
    #withUndo(track, keys, desc, mutate, { coalesceKey } = {}) {
        // a copy of the lists: the report must show the count of that moment
        const report = () => keys.map((key) => (Array.isArray(track[key]) ? [...track[key]] : track[key]))
        const save = () => {
            this.#host.incrementPatternVersionByTrack(track)
            this.#host.persist()
        }

        const before = captureKeys(track, keys)
        const reportBefore = report()
        if (mutate() === false) return
        save()
        const after = captureKeys(track, keys)
        const reportAfter = report()

        const params = { track: track.name }
        const prev = {}
        keys.forEach((key, i) => {
            if (isSameState(before.get(key), after.get(key))) return
            params[key] = reportAfter[i]
            prev[key] = reportBefore[i]
        })
        const apply = (snapshots) => {
            restoreKeys(track, snapshots)
            save()
        }
        this.#host.record({
            desc,
            coalesceKey,
            params,
            prev,
            execute: () => apply(after),
            undo: () => apply(before),
        })
    }

    /**
     * @param {Pattern} pattern
     * @param {string} type - the name wanted; numbered when the pattern already has it
     * @param {number} [stepsPerBeat]
     * @returns {Track}
     */
    addTrack(pattern, type, stepsPerBeat = 4) {
        const track = this.createTrack(pattern.beatCount, type, stepsPerBeat)
        track.name = uniqueTrackName(pattern.tracks, track.name)
        // Clamp here rather than at first note: an out-of-grid track must be
        // corrected before any stepPercent/beatStep is derived from it.
        if (clampStepsPerBeat(track)) {
            reportUserError('Track.stepsPerBeat', `"${track.name}" uses ${track.stepsPerBeat} steps per beat`)
        }
        const trackIdx = pattern.tracks.length
        pattern.tracks.push(track)
        this.#host.persist()
        this.#host.record({
            desc: `Add track ${track.name}`,
            params: { track: track.name, index: trackIdx, type, stepsPerBeat },
            execute: () => {
                if (!pattern.tracks.includes(track)) {
                    pattern.tracks.splice(Math.min(trackIdx, pattern.tracks.length), 0, track)
                    this.#host.persist()
                }
            },
            undo: () => {
                const i = pattern.tracks.indexOf(track)
                if (i >= 0) pattern.tracks.splice(i, 1)
                this.#host.persist()
            },
        })
        return track
    }

    /** @param {Pattern} pattern @param {number} trackIdx */
    removeTrack(pattern, trackIdx) {
        if (!Array.isArray(pattern.tracks)) {
            pattern.tracks = getTracksArray(pattern)
        }
        const tracks = pattern.tracks
        if (trackIdx < 0 || trackIdx >= tracks.length) return
        const removed = tracks[trackIdx]
        tracks.splice(trackIdx, 1)
        this.#host.persist()
        this.#host.record({
            desc: `Remove track ${removed.name}`,
            params: { track: removed.name, index: trackIdx, notes: removed.notes.length },
            execute: () => {
                const i = pattern.tracks.indexOf(removed)
                if (i >= 0) pattern.tracks.splice(i, 1)
                this.#host.persist()
            },
            undo: () => {
                pattern.tracks.splice(Math.min(trackIdx, pattern.tracks.length), 0, removed)
                this.#host.persist()
            },
        })
    }

    /** @param {Pattern} pattern @param {number} insertIdx @param {Track} sourceTrack */
    pasteTrack(pattern, insertIdx, sourceTrack) {
        if (!pattern || !sourceTrack) return null
        if (!Array.isArray(pattern.tracks)) {
            pattern.tracks = getTracksArray(pattern)
        }
        const tracks = pattern.tracks
        const name = uniqueTrackName(tracks, `${sourceTrack.name ?? 'TRACK'} copy`)

        const clone = structuredClone(sourceTrack)
        clone.name = name
        clone.notes = (sourceTrack.notes ?? []).map((note) => ({ ...note }))

        const idx = clamp(insertIdx, 0, tracks.length)
        tracks.splice(idx, 0, clone)
        this.#host.persist()
        this.#host.record({
            desc: `Paste track ${name}`,
            params: { track: name, index: idx, from: sourceTrack.name },
            execute: () => {
                if (!pattern.tracks.includes(clone)) {
                    pattern.tracks.splice(Math.min(idx, pattern.tracks.length), 0, clone)
                    this.#host.persist()
                }
            },
            undo: () => {
                const i = pattern.tracks.indexOf(clone)
                if (i >= 0) pattern.tracks.splice(i, 1)
                this.#host.persist()
            },
        })
        return clone
    }

    /** @param {number} beatCount @param {string} name @param {number} [stepsPerBeat] @returns {Track} */
    createTrack(beatCount, name, stepsPerBeat = 4) {
        const newTrack = normalizeTrack({
            name,
            beatCount: beatCount,
            stepsPerBeat,
            loopAtStep: beatCount * stepsPerBeat,
            pan: getPanFromTrackName(name),
        })
        return newTrack
    }

    /**
     * Set stepsPerBeat to an absolute value (clamped 1..8) and migrate the
     * notes / loop point proportionally:
     * - notes: stepPercent (absolute position) is preserved → beatStep rescaled
     * - loopAtStep keeps its length in beats, rounded to the new grid
     * @param {Track} track
     * @param {number} value - target steps per beat
     * @param {object} [opts]
     * @param {boolean} [opts.coalesce] - merge rapid changes into one undo step
     * @returns {boolean} true when a change was applied
     */
    setStepsPerBeat(track, value, { coalesce = false } = {}) {
        const range = TRACK_VALUE_RANGES.stepsPerBeat
        const target = Math.round(clamp(value, range.min, range.max))
        if (!track || !Number.isFinite(target) || target === track.stepsPerBeat) return false

        this.#withUndo(
            track,
            ['stepsPerBeat', 'loopAtStep', 'notes'],
            `Steps per beat on ${track.name}`,
            () => {
                const oldStepsPerBeat = track.stepsPerBeat
                track.stepsPerBeat = target

                if (track.notes) {
                    for (const note of track.notes) {
                        // `??` would keep a legacy NaN stepPercent (old imports
                        // computed it from a missing beatStep); derive from
                        // beatStep unless it is finite.
                        const stepPercent = Number.isFinite(note.stepPercent)
                            ? note.stepPercent
                            : Math.round(((Number(note.beatStep) || 0) * 100) / (oldStepsPerBeat ?? 4))
                        note.stepPercent = stepPercent
                        note.beatStep = Math.min(Math.round((stepPercent / 100) * target), target - 1)
                    }
                }

                this.#scaleLoop(track, oldStepsPerBeat ?? 4)
            },
            {
                coalesceKey: coalesce ? `track:${this.#host.coalesceId(track)}:stepsPerBeat` : undefined,
            },
        )
        return true
    }

    /** @param {Track} track @param {number} oldStepsPerBeat */
    #scaleLoop(track, oldStepsPerBeat) {
        const { stepsPerBeat, loopAtStep } = track
        if (!(loopAtStep > 0)) return // no loop point: the whole track plays
        const last = this.#scaledLoops.get(track)
        const isLast = last?.stepsPerBeat === oldStepsPerBeat && last.loopAtStep === loopAtStep
        const loopBeats = isLast ? last.loopBeats : loopAtStep / oldStepsPerBeat
        const maxSteps = (track.beatCount ?? 4) * stepsPerBeat
        track.loopAtStep = clamp(Math.round(loopBeats * stepsPerBeat), 1, maxSteps)
        this.#scaledLoops.set(track, { stepsPerBeat, loopAtStep: track.loopAtStep, loopBeats })
    }

    /** One step up on the subdivision cycle, wrapping 8 → 1. */
    /** @param {Track} track */
    incrStepsPerBeat(track) {
        // Cyclic wrap: 8 → 1 (intentional, not a bug)
        const next = track.stepsPerBeat >= 8 ? 1 : track.stepsPerBeat + 1
        this.setStepsPerBeat(track, next)
    }

    /** Moves the loop point BACK by one step, wrapping to the track end. */
    /** @param {Track} track */
    decrLoopPoint(track) {
        this.#withUndo(track, ['loopAtStep'], `Loop point back on ${track.name}`, () => {
            track.loopAtStep--
            if (track.loopAtStep < 1) {
                track.loopAtStep = track.stepsPerBeat * track.beatCount
            }
        })
    }

    /** @param {Pattern} pattern */
    cleanPattern(pattern) {
        this.#host.recordTransaction(
            `Clean pattern "${pattern.name}"`,
            () => {
                for (const track of getTracksArray(pattern)) this.cleanTrack(track)
            },
            { pattern: pattern.name },
        )
    }

    /** @param {Track} track */
    cleanTrack(track) {
        this.#withUndo(track, TRACK_STATE_KEYS, `Clean ${track.name}`, () => {
            track.notes = []
            track.loopAtStep = track.beatCount * track.stepsPerBeat
        })
    }

    /** @param {Track} track */
    compactTrack(track) {
        let result
        this.#withUndo(track, TRACK_STATE_KEYS, `Compact ${track.name}`, () => {
            result = addLoopToTrackIfPossible(track)
            return result.changed ? undefined : false
        })
        return result
    }

    /** @param {Track} track @param {Pattern} pattern */
    randomizeTrack(track, pattern) {
        this.#withUndo(track, TRACK_STATE_KEYS, `Randomize ${track.name}`, () => {
            this.#randomGen.generateRandom(track, pattern)
        })
    }

    /** @param {Track} track @param {string} sampleId */
    changeTrackSound(track, sampleId) {
        this.#withUndo(track, ['sampleId', 'useAutoAssignSound', 'useSoftSynth'], `Sound on ${track.name}`, () => {
            track.sampleId = sampleId
            track.useAutoAssignSound = false
            track.useSoftSynth = false
        })
    }

    /**
     * @param {Track} track
     * @param {string} newName - numbered when another track of the pattern has it
     * @returns {string} the name given
     */
    changeTrackName(track, newName) {
        const siblings = appState.patterns.map(getTracksArray).find((tracks) => tracks.includes(track)) ?? []
        const name = uniqueTrackName(
            siblings.filter((other) => other !== track),
            newName,
        )
        this.#withUndo(track, ['name'], `Rename track → ${name}`, () => {
            track.name = name
        })
        return name
    }

    /** @param {string} url @returns {string} */
    getSampleIdFromUrl(url) {
        const entry = Object.entries(soundRegistry.sounds).find(([, s]) => s.url === url)
        return entry?.[0] ?? NOT_FOUND
    }
}
