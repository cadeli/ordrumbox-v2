// src/ui/pattern_panel/grid_selection.js
// What is selected in the pattern grid: the track and its note, the keyboard
// cursor, and the anchor of a range. Plain state, without DOM nor events: the
// sections read it freely and change it only through the operations below, which
// keep its fields consistent with each other.

/**
 * @typedef {import('../../core/note_schema.js').Note} Note
 * @typedef {{trackIdx: number, beat: number, beatStep: number}} GridPosition
 */

export default class GridSelection {
    #trackIdx = -1
    /** @type {Note|null} */
    #note = null
    #isPicked = false
    #rowIdx = -1
    #beat = 0
    #beatStep = 0
    /** @type {GridPosition|null} */
    #rangeAnchor = null

    /**
     * Row selected *in the grid*, -1 when nothing is: appState.selectedTrackIdx
     * is a different thing and never -1.
     */
    get trackIdx() {
        return this.#trackIdx
    }

    /** The selected note, on the selected track. */
    get note() {
        return this.#note
    }

    /**
     * True when the note was picked with the pointer (click or drag), not by
     * walking the cursor with the arrows. This is what tells Shift+Arrow the two
     * apart: it edits a note the mouse picked, and keeps extending the range
     * selection when the cursor merely moved over a filled cell.
     */
    get isPicked() {
        return this.#isPicked
    }

    /** Row of the keyboard cursor, also the paste target. -1 when there is no cursor. */
    get rowIdx() {
        return this.#rowIdx
    }

    get beat() {
        return this.#beat
    }

    get beatStep() {
        return this.#beatStep
    }

    get hasCursor() {
        return this.#rowIdx !== -1
    }

    /** Where the range selection started, null when there is none. */
    get rangeAnchor() {
        return this.#rangeAnchor
    }

    /**
     * Select a note, or the bare step under the cursor when `note` is null.
     * @param {number} trackIdx
     * @param {Note|null|undefined} note
     * @param {{isPicked?: boolean}} [opts] isPicked: with the pointer
     */
    selectNote(trackIdx, note, { isPicked = false } = {}) {
        this.#trackIdx = trackIdx
        this.#note = note ?? null
        this.#isPicked = isPicked && this.#note !== null
    }

    /** Select a whole track. @param {number} trackIdx */
    selectTrack(trackIdx) {
        this.selectNote(trackIdx, null)
    }

    /**
     * Follow the track selected elsewhere: its note stays selected if it is the same track.
     * @param {number} trackIdx
     */
    followTrack(trackIdx) {
        if (trackIdx !== this.#trackIdx) this.selectTrack(trackIdx)
    }

    /** Nothing selected any more. The keyboard cursor and the range stay. */
    deselect() {
        this.selectTrack(-1)
    }

    /** Nothing selected, no range, no keyboard cursor. */
    reset() {
        this.deselect()
        this.endRange()
        this.#rowIdx = -1
    }

    /** Put the cursor on a row, on the step it was on. @param {number} rowIdx */
    focusRow(rowIdx) {
        this.#rowIdx = rowIdx
    }

    /** @param {number} rowIdx @param {number} beat @param {number} beatStep */
    moveCursorTo(rowIdx, beat, beatStep) {
        this.#rowIdx = rowIdx
        this.#beat = beat
        this.#beatStep = beatStep
    }

    /** Give the grid a cursor, on its first cell, unless it has one. */
    ensureCursor() {
        if (!this.hasCursor) this.moveCursorTo(0, 0, 0)
    }

    /**
     * Move the cursor along its row, around the end of the pattern.
     * @param {1|-1} direction
     * @param {number} stepsPerBeat
     * @param {number} beatCount
     */
    stepCursor(direction, stepsPerBeat, beatCount) {
        this.#beatStep += direction
        if (this.#beatStep >= stepsPerBeat) {
            this.#beatStep = 0
            this.#beat = this.#beat + 1 >= beatCount ? 0 : this.#beat + 1
        } else if (this.#beatStep < 0) {
            this.#beatStep = stepsPerBeat - 1
            this.#beat = this.#beat <= 0 ? beatCount - 1 : this.#beat - 1
        }
    }

    /**
     * Move the cursor one row down or up, stopping at the ends.
     * @param {1|-1} direction
     * @param {number} rowCount
     */
    stepRow(direction, rowCount) {
        const next = this.#rowIdx + direction
        if (next >= 0 && next < rowCount) this.#rowIdx = next
    }

    /** Start a range at the cursor, unless one is being extended. */
    startRange() {
        this.#rangeAnchor ??= { trackIdx: this.#rowIdx, beat: this.#beat, beatStep: this.#beatStep }
    }

    endRange() {
        this.#rangeAnchor = null
    }

    /**
     * A track left the pattern: nothing is selected, and the cursor stays on its row.
     * @param {number} trackIdx
     */
    removeRow(trackIdx) {
        this.deselect()
        this.endRange()
        if (this.#rowIdx === trackIdx) this.#rowIdx = -1
        else if (this.#rowIdx > trackIdx) this.#rowIdx--
    }
}
