import { NOTE_DEFAULTS } from '../../core/note_schema.js'
import { notesAtStep } from '../../core/notes.js'
import { getTracksArray } from '../../core/tracks.js'
import { appState } from '../../state/app_state.js'
import { clampStepsPerBeat } from '../../model/track_schema.js'
import { reportUserError } from '../../core/notify.js'
import { captureState, restoreState } from './state_snapshot.js'

/**
 * @typedef {import('../../model/track_schema.js').Track} Track
 * @typedef {import('../../core/note_schema.js').Note} Note
 */

function findPatternForTrack(track) {
    return appState.patterns.find((p) => getTracksArray(p).includes(track))
}

/**
 * Note commands — sub-module of the Commander (see CommanderHost in ./commander.js).
 */
export default class NoteCommands {
    #host

    /** @param {import('./commander.js').CommanderHost} host */
    constructor(host) {
        this.#host = host
    }

    /** @param {Track} track @param {Note} selectedNote */
    deleteNote(track, selectedNote) {
        const values = Object.values(track.notes)
        for (let i = values.length - 1; i >= 0; i--) {
            const note = values[i]
            if (
                note.beatStep === selectedNote.beatStep &&
                note.beat === selectedNote.beat &&
                (note.pitch ?? 0) === (selectedNote.pitch ?? 0)
            ) {
                const noteIdx = track.notes.indexOf(note)
                track.notes.splice(noteIdx, 1)
                this.#host.incrementPatternVersionByTrack(track)
                this.#host.persist()
                const patName = findPatternForTrack(track)?.name ?? ''
                this.#host.record({
                    desc: `Delete note on ${track.name} in "${patName}"`,
                    params: {
                        track: track.name,
                        beat: note.beat,
                        beatStep: note.beatStep,
                        pitch: note.pitch ?? 0,
                    },
                    execute: () => {
                        const i = track.notes.indexOf(note)
                        if (i >= 0) track.notes.splice(i, 1)
                        this.#host.incrementPatternVersionByTrack(track)
                        this.#host.persist()
                    },
                    undo: () => {
                        // the same object: the entries before this one refer to it
                        track.notes.splice(noteIdx, 0, note)
                        this.#host.incrementPatternVersionByTrack(track)
                        this.#host.persist()
                    },
                })
                return
            }
        }
    }

    /**
     * Adds a note out of the history: what a track evolves into as it plays is not an
     * action of the user, who would have to undo it before their own.
     * @param {Track} track @param {number} beat @param {number} beatStep @param {number} [pitch] @returns {Note}
     */
    placeNote(track, beat, beatStep, pitch = 0) {
        // Defensive: addTrack already normalises, but a direct field write can
        // still leave the grid. Clamp + rescale (and say so) instead of
        // silently rewriting the track to 8 and leaving earlier notes stale.
        if (clampStepsPerBeat(track)) {
            reportUserError('Note.stepsPerBeat', `"${track.name}" uses ${track.stepsPerBeat} steps per beat`)
        }
        const stepPercent = Math.round((beatStep * 100) / track.stepsPerBeat)
        const note = {
            ...NOTE_DEFAULTS,
            beatStep,
            stepPercent,
            beat,
            pitch,
        }
        track.notes.push(note)
        this.#host.incrementPatternVersionByTrack(track)
        this.#host.persist()
        return note
    }

    /** @param {Track} track @param {number} beat @param {number} beatStep @param {number} [pitch] @returns {Note} */
    addNote(track, beat, beatStep, pitch = 0) {
        const noteIdx = track.notes.length
        const note = this.placeNote(track, beat, beatStep, pitch)
        const patName = findPatternForTrack(track)?.name ?? ''
        this.#host.record({
            desc: `Add note on ${track.name} in "${patName}"`,
            params: { track: track.name, beat, beatStep, pitch },
            execute: () => {
                if (track.notes.indexOf(note) === -1) {
                    track.notes.splice(Math.min(noteIdx, track.notes.length), 0, note)
                    this.#host.incrementPatternVersionByTrack(track)
                    this.#host.persist()
                }
            },
            undo: () => {
                const i = track.notes.indexOf(note)
                if (i >= 0) {
                    track.notes.splice(i, 1)
                    this.#host.incrementPatternVersionByTrack(track)
                    this.#host.persist()
                }
            },
        })
        return note
    }

    /**
     * Apply a partial note update (velocity, pitch, prob, arp, …), persist
     * and record one undoable entry. Diffed against the current values so
     * no-op updates never reach the history.
     * @param {Track} track - owning track (version bump + persistence)
     * @param {Note} note - the note object being edited
     * @param {Partial<Note>} updates - key → value
     * @param {object} [opts]
     * @param {string} [opts.desc] - history label
     * @param {boolean} [opts.coalesce] - merge rapid same-key updates of
     *   this note into ONE undo step (continuous sliders/knobs)
     * @returns {Note} the note
     */
    updateNote(track, note, updates, { desc, coalesce = false } = {}) {
        if (!note || !updates || typeof updates !== 'object') return note

        const oldValues = {}
        const newValues = {}
        for (const [k, v] of Object.entries(updates)) {
            if (Object.is(note[k], v)) continue
            oldValues[k] = note[k]
            newValues[k] = v
        }
        if (Object.keys(newValues).length === 0) return note

        const applyValues = (values) => {
            Object.assign(note, values)
            this.#host.incrementPatternVersionByTrack(track)
            this.#host.persist()
        }
        const coalesceKey = coalesce
            ? `note:${this.#host.coalesceId(note)}:${Object.keys(newValues).sort().join(',')}`
            : undefined
        applyValues(newValues)
        this.#host.record({
            desc: desc ?? `Edit note on ${track?.name ?? 'track'}`,
            coalesceKey,
            params: { track: track?.name ?? '', ...newValues },
            prev: { ...oldValues },
            execute: () => applyValues(newValues),
            undo: () => applyValues(oldValues),
        })
        return note
    }

    /** @param {Track} track @param {number} beat @param {number} beatStep @param {Note[]} sourceNotes */
    pasteStepNotes(track, beat, beatStep, sourceNotes) {
        if (!track || !Array.isArray(sourceNotes)) return
        const spb = track.stepsPerBeat ?? 4
        track.notes ??= []
        const before = captureState(track.notes)

        const replaced = new Set(notesAtStep(track, beat, beatStep))

        const added = sourceNotes.map((src) => ({
            ...NOTE_DEFAULTS,
            ...src,
            beat,
            beatStep,
            stepPercent: Math.round((beatStep * 100) / spb),
        }))
        track.notes = [...track.notes.filter((n) => !replaced.has(n)), ...added]
        const after = captureState(track.notes)

        const applyNotes = (snapshot) => {
            track.notes = restoreState(snapshot)
            this.#host.incrementPatternVersionByTrack(track)
            this.#host.persist()
        }
        this.#host.incrementPatternVersionByTrack(track)
        this.#host.persist()
        const patName = findPatternForTrack(track)?.name ?? ''
        this.#host.record({
            desc: `Paste step on ${track.name} in "${patName}"`,
            params: { track: track.name, beat, beatStep, notes: added.length },
            execute: () => applyNotes(after),
            undo: () => applyNotes(before),
        })
    }
}
