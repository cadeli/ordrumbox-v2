// src/ui/pattern_panel/clipboard_section.js
// Step/track clipboard: copy & paste operations triggered by keyboard
// shortcuts (Ctrl+C/V) and by the track/cell context menus.

import { showToast } from '../../core/notify.js'
import { TRACK_COUNT } from '../../core/constants.js'
import { isTrackListFull } from '../../core/tracks.js'
import { notesAtStep } from '../../core/notes.js'
import { EVENTS } from '../../core/events.js'
import { notesLabel, beatLabel } from '../components/labels.js'

export default class ClipboardSection {
    #editor

    /** @type {{type: 'step', notes: import('../../core/note_schema.js').Note[]}|{type: 'track', track: import('../../model/track_schema.js').Track}|null} */
    #content = null

    /** @param {import('../pattern_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    /** What was copied last; only this section changes it. */
    get content() {
        return this.#content
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks */
    copyStep(tracks) {
        const editor = this.#editor
        const track = tracks[editor.gridSelection.rowIdx]
        if (!track) return
        const notes = notesAtStep(track, editor.gridSelection.beat, editor.gridSelection.beatStep).map((n) => ({
            ...n,
        }))
        this.#content = { type: 'step', notes }
        const at = beatLabel(editor.gridSelection.beat, editor.gridSelection.beatStep)
        showToast(
            notes.length > 0
                ? `Copied ${notesLabel(notes.length)} — ${track.name} @ ${at}`
                : `Copied empty step — ${track.name} @ ${at}`,
            'success',
        )
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks */
    copyTrack(tracks) {
        const editor = this.#editor
        const idx =
            editor.gridSelection.trackIdx !== -1
                ? editor.gridSelection.trackIdx
                : editor.gridSelection.rowIdx !== -1
                  ? editor.gridSelection.rowIdx
                  : (editor.appState.selectedTrackIdx ?? -1)
        const track = tracks[idx]
        if (!track) return
        const noteCount = (track.notes ?? []).length
        this.#content = { type: 'track', track: structuredClone(track) }
        showToast(`Copied track "${track.name}" (${notesLabel(noteCount)})`, 'success')
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks */
    pasteClipboard(pattern, tracks) {
        const editor = this.#editor
        if (!this.#content) {
            showToast('Clipboard is empty', 'info')
            return
        }
        if (this.#content.type === 'track') {
            this.pasteTrack(pattern, tracks)
            return
        }
        editor.gridSelection.ensureCursor()
        const track = tracks[editor.gridSelection.rowIdx]
        if (!track) return
        const notes = this.#content.notes ?? []
        editor.serviceRegistry.cmd.pasteStepNotes(
            track,
            editor.gridSelection.beat,
            editor.gridSelection.beatStep,
            notes,
        )
        editor.updateTrackCellsInPlace(editor.gridSelection.rowIdx, track, pattern)
        editor.applySelection()
        editor.playbackEvents.emit(EVENTS.PATTERN_CHANGE, [track])
        const at = beatLabel(editor.gridSelection.beat, editor.gridSelection.beatStep)
        showToast(
            notes.length > 0
                ? `Pasted ${notesLabel(notes.length)} — ${track.name} @ ${at}`
                : `Pasted empty step — ${track.name} @ ${at}`,
            'success',
        )
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks */
    pasteTrack(pattern, tracks) {
        const editor = this.#editor
        if (!this.#content || this.#content.type !== 'track') return
        if (isTrackListFull(pattern)) {
            showToast(`A pattern has ${TRACK_COUNT} tracks at most`, 'warning')
            return
        }
        const insertAfter =
            editor.gridSelection.rowIdx !== -1
                ? editor.gridSelection.rowIdx
                : editor.gridSelection.trackIdx !== -1
                  ? editor.gridSelection.trackIdx
                  : tracks.length - 1
        const clone = editor.serviceRegistry.cmd.pasteTrack(pattern, insertAfter + 1, this.#content.track)
        if (!clone) return
        editor.emitStructureChange()
        const noteCount = (clone.notes ?? []).length
        showToast(`Pasted track "${clone.name}" (${notesLabel(noteCount)})`, 'success')
    }
}
