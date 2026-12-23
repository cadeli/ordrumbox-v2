// src/ui/piano_roll/roll_selection.js
// What is selected in the piano roll: a note, and the keyboard cursor. Plain
// state, without DOM nor events: the sections read it freely and change it only
// through the operations below.

import { getNoteAbsoluteStep } from '../../core/notes.js'
import { MIDDLE_C, MIDI_MIN, TOTAL_KEYS } from './piano_roll_constants.js'

/**
 * @typedef {import('../../core/note_schema.js').Note} Note
 * @typedef {import('../../model/track_schema.js').Track} Track
 */

/**
 * Row a pitch is drawn on.
 * @param {Pick<Track, 'pitch'>} track
 * @param {number} [pitch] - relative to the track
 * @returns {number}
 */
export function rowOfPitch(track, pitch = 0) {
    return MIDDLE_C + (track.pitch ?? 0) + pitch - MIDI_MIN
}

export default class RollSelection {
    /** @type {Note|null} */
    #note = null
    #step = -1
    #row = -1

    get note() {
        return this.#note
    }

    /** Column of the cursor, in steps from the start of the pattern. -1 when there is no cursor. */
    get step() {
        return this.#step
    }

    /** Row of the cursor, from the lowest key. -1 when there is no cursor. */
    get row() {
        return this.#row
    }

    get hasCursor() {
        return this.#step >= 0 && this.#row >= 0
    }

    /**
     * Select a note, the cursor staying where it is.
     * @param {Note|null|undefined} note
     */
    selectNote(note) {
        this.#note = note ?? null
    }

    /**
     * Select a note and put the cursor on its cell.
     * @param {Note|null|undefined} note
     * @param {Pick<Track, 'pitch'|'stepsPerBeat'>} track
     */
    selectNoteAndCell(note, track) {
        this.selectNote(note)
        this.followNote(track)
    }

    /**
     * Put the cursor back on the selected note, so that it follows a transpose.
     * @param {Pick<Track, 'pitch'|'stepsPerBeat'>} track
     */
    followNote(track) {
        if (!this.#note || !track) return
        this.moveCursorTo(getNoteAbsoluteStep(this.#note, track.stepsPerBeat ?? 4), rowOfPitch(track, this.#note.pitch))
    }

    /** @param {number} step @param {number} row */
    moveCursorTo(step, row) {
        this.#step = step
        this.#row = row
    }

    /**
     * Move the cursor by one cell, around the ends. Without a cursor yet, it
     * enters the page from the side it is heading away from.
     * @param {'Left'|'Right'|'Up'|'Down'} direction
     * @param {{pageStartStep: number, totalSteps: number}} page
     */
    moveCursor(direction, { pageStartStep, totalSteps }) {
        if (direction === 'Left' || direction === 'Right') {
            if (this.#step < 0) this.moveCursorTo(pageStartStep, TOTAL_KEYS - 1 - Math.floor(TOTAL_KEYS / 2))
            this.#step = (this.#step + (direction === 'Right' ? 1 : -1) + totalSteps) % totalSteps
            return
        }
        const isUp = direction === 'Up'
        if (this.#row < 0) this.moveCursorTo(pageStartStep, isUp ? TOTAL_KEYS - 1 : 0)
        this.#row = (this.#row + (isUp ? 1 : -1) + TOTAL_KEYS) % TOTAL_KEYS
    }

    clear() {
        this.#note = null
        this.moveCursorTo(-1, -1)
    }
}
