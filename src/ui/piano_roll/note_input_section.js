// src/ui/piano_roll/note_input_section.js
// Entering and editing notes in the piano roll with a click or the keyboard.

import { NOTE_DEFAULTS } from '../../core/note_schema.js'
import { BEATS_PER_PAGE } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'
import { stepToBeat } from '../../core/notes.js'
import { isTextEntry } from '../../core/text_entry.js'
import FlatNote from '../../model/flat_note.js'
import NoteParams from '../../patterns/note_params.js'
import { appState } from '../../state/app_state.js'
import { playbackEvents, emitNotesChanged } from '../../state/event_bus.js'
import { applyNoteNudge } from '../components/note_nudge.js'
import { MIDDLE_C, MIDI_MIN } from './piano_roll_constants.js'
import { pointToCell, findNoteAt } from './hit_test.js'

/** Pitch of a key, relative to the track. */
const relativePitchOf = (track, midi) => midi - MIDDLE_C - (track.pitch ?? 0)

export default class NoteInputSection {
    #editor

    /** @param {import('../piano_roll_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    /** @param {MouseEvent} e */
    onClick(e) {
        const target = /** @type {Element} */ (e.target)
        const key = /** @type {HTMLElement|null} */ (target.closest('.pp-pr-key'))
        if (key) {
            this.#playKey(parseInt(key.dataset.midi, 10))
            return
        }
        const gridEl = target.closest('#pp-piano-grid')
        if (gridEl) this.#onGridClick(e, gridEl)
    }

    /** @param {MouseEvent} e @param {Element} gridEl */
    #onGridClick(e, gridEl) {
        const { track, selection } = this.#editor
        const { cmd, seq } = this.#editor.serviceRegistry
        if (!track || !cmd) return
        const cell = pointToCell(e, gridEl, this.#editor.viewport.cellWidth, this.#editor.pageInfo())
        if (!cell) return
        const { step, row, beat, beatStep } = cell
        const midi = MIDI_MIN + row
        const hit = findNoteAt(track, beat, beatStep, midi)

        if (hit && selection.note === hit) {
            this.#deleteSelectedNote(track)
            return
        }

        const note = hit ?? cmd.addNote(track, beat, beatStep, relativePitchOf(track, midi))
        selection.selectNote(note)
        selection.moveCursorTo(step, row)
        this.#editor.applySelection()
        if (!hit) emitNotesChanged(track)
        const trackIdx = this.#editor.selectedTrackIdx
        playbackEvents.emit(EVENTS.TRACK_SELECT, { track, trackIdx })
        this.#announce(note, beat, beatStep)
        seq?.simpleBeep(trackIdx, note)
    }

    /** @param {number} midi */
    #playKey(midi) {
        const { track } = this.#editor
        if (!track || Number.isNaN(midi)) return
        const flatNote = new FlatNote(0, track, { ...NOTE_DEFAULTS, pitch: relativePitchOf(track, midi) })
        NoteParams.applyNoteParams(flatNote, appState.secondsPerTick)
        const { audioEngine } = this.#editor.serviceRegistry
        audioEngine?.sound?.play(flatNote, audioEngine.audioCtx.currentTime)
    }

    /** @param {import('../../model/track_schema.js').Track} track */
    #deleteSelectedNote(track) {
        this.#editor.serviceRegistry.cmd.deleteNote(track, this.#editor.selection.note)
        this.#editor.clearSelection()
        emitNotesChanged(track)
    }

    /** @param {import('../../core/note_schema.js').Note|null} note @param {number} beat @param {number} beatStep */
    #announce(note, beat, beatStep) {
        const { track, selectedTrackIdx: trackIdx } = this.#editor
        playbackEvents.emit(EVENTS.NOTE_SELECT, { track, trackIdx, note, beat, beatStep })
    }

    /** @param {KeyboardEvent} e */
    onKeyDown(e) {
        if (!this.#editor.isVisible) return
        const { track, selection } = this.#editor
        const { cmd } = this.#editor.serviceRegistry
        if (!track || !appState.selectedPattern) return

        const isArrow = e.key.startsWith('Arrow')
        const isAction = e.key === 'Enter' || e.key === 'Delete' || e.key === 'Backspace'
        if (!isArrow && !isAction) return
        // Bound on document, so the key may belong to a focused control: a text
        // field takes them all, a knob or slider has already used its arrows,
        // and a list uses arrows and Enter.
        if (e.defaultPrevented || isTextEntry(e.target)) return
        const targetTag = /** @type {HTMLElement|null} */ (e.target)?.tagName
        if (targetTag === 'SELECT' && (isArrow || e.key === 'Enter')) return
        e.preventDefault()

        if (isArrow) {
            const direction = /** @type {'Left'|'Right'|'Up'|'Down'} */ (e.key.slice('Arrow'.length))
            if (e.shiftKey && this.#nudgeSelectedNote(direction)) return
            selection.moveCursor(direction, this.#editor.pageInfo())
            this.#syncCursor()
        } else if (e.key === 'Enter') {
            this.#onEnter(track)
        } else if (selection.note && cmd) {
            this.#deleteSelectedNote(track)
        }
    }

    /** Selects the note under the cursor, deletes it when it already is, adds one on an empty cell. */
    #onEnter(track) {
        const { selection } = this.#editor
        if (!selection.hasCursor) return
        const { beat, beatStep } = stepToBeat(selection.step, track.stepsPerBeat ?? 4)
        const midi = MIDI_MIN + selection.row
        const hit = findNoteAt(track, beat, beatStep, midi)

        if (hit && selection.note === hit) {
            this.#deleteSelectedNote(track)
            return
        }
        const { cmd } = this.#editor.serviceRegistry
        selection.selectNote(hit ?? cmd.addNote(track, beat, beatStep, relativePitchOf(track, midi)))
        if (!hit) emitNotesChanged(track)
        this.#editor.applySelection()
        if (selection.note) this.#announce(selection.note, beat, beatStep)
    }

    /**
     * Shift+Arrow edits the selected note instead of moving the cursor:
     * Up/Down step its velocity, Left/Right transpose it down/up a semitone.
     *
     * @param {string} direction - 'Left' | 'Right' | 'Up' | 'Down'
     * @returns {boolean} true when the key was consumed (a note was selected)
     */
    #nudgeSelectedNote(direction) {
        const { track, selection, serviceRegistry } = this.#editor
        const note = selection.note
        if (!track || !note || !serviceRegistry.cmd?.updateNote) return false

        const { key, changed, trackPitch, dir } = applyNoteNudge({
            registry: serviceRegistry,
            track,
            trackIdx: this.#editor.selectedTrackIdx,
            note,
            dir: direction,
        })

        // The cursor follows the note: transposing must leave the selection under it.
        selection.followNote(track)
        if (changed) emitNotesChanged(track)
        // Re-renders the notes (velocity drives the opacity), re-selects and
        // refreshes the note editor knobs through NOTE_SELECT.
        this.#syncCursor()
        this.#editor.gauge.show({ note, trackPitch, label: key, dir })
        return true
    }

    /** Turns to the page of the cursor and selects what is under it. */
    #syncCursor() {
        const { track, selection } = this.#editor
        const stepsPerBeat = track.stepsPerBeat ?? 4
        const page = Math.floor(selection.step / stepsPerBeat / BEATS_PER_PAGE)
        if (page !== appState.currentPage) {
            this.#editor.serviceRegistry.cmd.setCurrentPage(page)
            this.#editor.render.invalidateGrid()
        }
        const { beat, beatStep } = stepToBeat(selection.step, stepsPerBeat)
        const note = findNoteAt(track, beat, beatStep, MIDI_MIN + selection.row) ?? null
        selection.selectNote(note)
        this.#editor.applySelection()
        this.#announce(note, beat, beatStep)
        this.#editor.sync()
    }
}
