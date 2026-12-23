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

        const isMod = e.ctrlKey || e.metaKey
        const keyC = e.key === 'c' || e.key === 'C' || e.code === 'KeyC'
        const keyV = e.key === 'v' || e.key === 'V' || e.code === 'KeyV'

        if (isMod && keyC) {
            e.preventDefault()
            if (e.shiftKey) this.#editor.clipboardSection.copyTrack(tracks)
            else if (this.#editor.gridSelection.rowIdx !== -1) this.#editor.clipboardSection.copyStep(tracks)
            else this.#editor.clipboardSection.copyTrack(tracks)
            return
        }
        if (isMod && keyV) {
            e.preventDefault()
            if (e.shiftKey) this.#editor.clipboardSection.pasteTrack(pattern, tracks)
            else this.#editor.clipboardSection.pasteClipboard(pattern, tracks)
            return
        }
        if (isMod) return

        if (e.key === 'Escape') {
            e.preventDefault()
            this.#editor.gridSelection.reset()
            this.#editor.applySelection()
            return
        }

        const selection = this.#editor.gridSelection
        selection.ensureCursor()

        const isArrow = e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown'
        if (isArrow) {
            // Shift+Arrow has two meanings, told apart by what the cursor is on:
            // a note the mouse picked is nudged (velocity / pitch), anything
            // else keeps extending the range selection for a range delete.
            if (e.shiftKey && this.#nudgeSelectedNote(e.key.slice(5))) {
                e.preventDefault()
                return
            }
            if (e.shiftKey) selection.startRange()
            else selection.endRange()
        }

        const stepsPerBeat = tracks[selection.rowIdx]?.stepsPerBeat ?? 4
        const beatCount = pattern.beatCount ?? 4

        switch (e.key) {
            case 'ArrowRight':
            case 'ArrowLeft':
                e.preventDefault()
                selection.stepCursor(e.key === 'ArrowRight' ? 1 : -1, stepsPerBeat, beatCount)
                break
            case 'ArrowUp':
            case 'ArrowDown':
                e.preventDefault()
                selection.stepRow(e.key === 'ArrowDown' ? 1 : -1, tracks.length)
                break
            case 'Enter':
                e.preventDefault()
                {
                    const track = tracks[selection.rowIdx]
                    if (!track) return
                    this.handleNoteEnter(track)
                    break
                }
            case 'Delete':
            case 'Backspace':
                e.preventDefault()
                if (selection.rangeAnchor) this.#editor.selection.handleRangeDelete(tracks, pattern)
                else this.handleNoteDelete(tracks)
                return
            default:
                return
        }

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
        this.#editor.selection.announceCursor(track, note)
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
        this.#editor.selection.announceCursor(track, selected)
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
