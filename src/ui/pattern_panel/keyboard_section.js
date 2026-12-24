// src/ui/pattern_panel/keyboard_section.js
// Keyboard navigation and note editing for the pattern grid:
// cursor movement (arrows), copy/paste shortcuts, Enter/Delete on a cell,
// and Shift+Arrow note nudges (velocity up/down, pitch left/right).

import { getTracksArray } from '../../core/tracks.js'
import { notesAtStep } from '../../core/notes.js'
import { pageBeatWindow } from '../page_nav.js'
import { BEATS_PER_PAGE } from '../../core/constants.js'
import { isTextEntry } from '../../core/text_entry.js'
import { emitNotesChanged } from '../../state/event_bus.js'
import { applyNoteNudge } from '../components/note_nudge.js'

export default class KeyboardSection {
    #editor

    /** @param {import('../pattern_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    onFocus() {
        if (!this.#editor.gridSelection.hasCursor) {
            const pattern = this.#editor.appState.selectedPattern
            if (!pattern) return
            const tracks = getTracksArray(pattern)
            if (tracks.length === 0) return
            this.#editor.gridSelection.ensureCursor()
            this.#editor.applySelection()
        }
    }

    /** @param {KeyboardEvent} e */
    onKeyDown(e) {
        const pattern = this.#editor.appState.selectedPattern
        if (!pattern) return
        const tracks = getTracksArray(pattern)
        if (tracks.length === 0) return

        if (isTextEntry(e.target)) return

        if (e.ctrlKey || e.metaKey) return this.#onClipboardKey(e, pattern, tracks)

        const selection = this.#editor.gridSelection
        if (e.key === 'Escape') {
            e.preventDefault()
            selection.reset()
            this.#editor.applySelection()
            return
        }

        selection.ensureCursor()
        if (e.key.startsWith('Arrow')) {
            e.preventDefault()
            // Shift+Arrow has two meanings, told apart by what the cursor is on:
            // a note the mouse picked is nudged (velocity / pitch), anything
            // else keeps extending the range selection for a range delete.
            if (e.shiftKey && this.#nudgeSelectedNote(e.key.slice(5))) return
            this.#moveCursor(e, pattern, tracks)
            this.#showCursor(tracks)
        } else if (e.key === 'Enter') {
            e.preventDefault()
            this.handleNoteEnter(tracks[selection.rowIdx])
        } else if (e.key === 'Delete' || e.key === 'Backspace') {
            e.preventDefault()
            if (selection.rangeAnchor) this.#editor.selection.handleRangeDelete(tracks, pattern)
            else this.handleNoteDelete(tracks)
        }
    }

    /** Ctrl/⌘+C and V: the step under the cursor, or with Shift the whole track. */
    #onClipboardKey(e, pattern, tracks) {
        const { clipboardSection, gridSelection } = this.#editor
        const isKey = (letter) => e.key.toLowerCase() === letter || e.code === `Key${letter.toUpperCase()}`
        if (isKey('c')) {
            e.preventDefault()
            if (e.shiftKey || gridSelection.rowIdx === -1) clipboardSection.copyTrack(tracks)
            else clipboardSection.copyStep(tracks)
        } else if (isKey('v')) {
            e.preventDefault()
            if (e.shiftKey) clipboardSection.pasteTrack(pattern, tracks)
            else clipboardSection.pasteClipboard(pattern, tracks)
        }
    }

    /** One step or one row, extending the range while Shift is held. */
    #moveCursor(e, pattern, tracks) {
        const selection = this.#editor.gridSelection
        if (e.shiftKey) selection.startRange()
        else selection.endRange()
        const direction = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') selection.stepRow(direction, tracks.length)
        else selection.stepCursor(direction, tracks[selection.rowIdx]?.stepsPerBeat ?? 4, pattern.beatCount ?? 4)
    }

    /** Turns to the page of the cursor, and selects and plays the note it is on. */
    #showCursor(tracks) {
        const selection = this.#editor.gridSelection
        const track = tracks[selection.rowIdx]
        if (!track) return

        const { startBeat, endBeatPage } = pageBeatWindow(this.#editor.appState.currentPage)
        if (selection.beat < startBeat || selection.beat >= endBeatPage) {
            this.#editor.serviceRegistry.cmd.setCurrentPage(Math.floor(selection.beat / BEATS_PER_PAGE))
            this.#editor.sync()
        }

        const note = notesAtStep(track, selection.beat, selection.beatStep)[0] ?? null
        // The cursor walked here: this note was not picked, so Shift+Arrow on it
        // is still range selection.
        selection.selectNote(selection.rowIdx, note)
        this.#editor.applySelection()
        if (note) this.#editor.serviceRegistry.seq?.simpleBeep(selection.rowIdx, note)
    }

    /**
     * One Shift+Arrow step on the note the pointer picked: Up/Down velocity,
     * Left/Right pitch. No-op (false) when there is nothing picked to edit, or
     * when a range selection is being extended.
     *
     * @param {string} dir - 'Left' | 'Right' | 'Up' | 'Down'
     * @returns {boolean} whether the note was edited
     */
    #nudgeSelectedNote(dir) {
        if (this.#editor.gridSelection.rangeAnchor !== null) return false
        const note = this.#editor.gridSelection.note
        const trackIdx = this.#editor.gridSelection.trackIdx
        if (!note || !this.#editor.gridSelection.isPicked || trackIdx < 0) return false
        const track = this.#editor.resolveTrack(trackIdx)
        if (!track || !(track.notes ?? []).includes(note)) return false

        const {
            key,
            changed,
            trackPitch,
            dir: nudgeDir,
        } = applyNoteNudge({
            registry: this.#editor.serviceRegistry,
            track,
            trackIdx,
            note,
            dir,
        })
        if (changed) {
            // Repaint the slice now instead of waiting for the NOTE_CHANGE sync.
            this.#editor.updateTrackCellsInPlace(trackIdx, track, this.#editor.appState.selectedPattern)
            this.#editor.applySelection()
            emitNotesChanged(track)
        }
        this.#editor.gauge.show({ note, trackPitch, label: key, dir: nudgeDir })
        return true
    }

    /** @param {import('../../model/track_schema.js').Track} track */
    handleNoteEnter(track) {
        if (!track) return
        const pattern = this.#editor.appState.selectedPattern
        if (!pattern) return

        const selection = this.#editor.gridSelection
        const { rowIdx, beat, beatStep } = selection
        if (!this.#editor.cellMap.has(`${rowIdx}:${beat}:${beatStep}`)) return

        const { cmd } = this.#editor.serviceRegistry
        const note = notesAtStep(track, beat, beatStep)[0]
        if (note && selection.note === note && selection.trackIdx === rowIdx) {
            cmd.deleteNote(track, note)
            this.#editor.clearSelection()
            this.#editor.updateTrackCellsInPlace(rowIdx, track, pattern)
            return
        }
        const selected = note ?? cmd.addNote(track, beat, beatStep)
        selection.selectNote(rowIdx, selected)
        if (!note) this.#editor.updateTrackCellsInPlace(rowIdx, track, pattern)
        this.#editor.applySelection()
        this.#editor.serviceRegistry.seq?.simpleBeep(rowIdx, selected)
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks */
    handleNoteDelete(tracks) {
        const track = tracks[this.#editor.gridSelection.rowIdx]
        if (!track) return
        const pattern = this.#editor.appState.selectedPattern
        if (!pattern) return

        const atStep = notesAtStep(track, this.#editor.gridSelection.beat, this.#editor.gridSelection.beatStep)
        if (atStep.length > 0) {
            const { cmd } = this.#editor.serviceRegistry
            cmd.recordTransaction(`Delete step on ${track.name}`, () => {
                for (const note of atStep) cmd.deleteNote(track, note)
            })
            this.#editor.updateTrackCellsInPlace(this.#editor.gridSelection.rowIdx, track, pattern)
        }
        this.#editor.clearSelection()
    }
}
