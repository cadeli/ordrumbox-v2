// src/ui/pattern_panel/context_menu_section.js
// Right-click menus for the pattern grid: track menu and cell (notes) menu.

import ContextMenu from '../components/context_menu.js'
import { notesAtStep } from '../../core/notes.js'
import { TRACK_COUNT } from '../../core/constants.js'
import { getTracksArray, isTrackListFull } from '../../core/tracks.js'
import { showToast } from '../../core/notify.js'
import { beatLabel, notesLabel } from '../components/labels.js'
import { emitNotesChanged } from '../../state/event_bus.js'

export default class ContextMenuSection {
    #editor
    #contextMenu

    /** @param {import('../pattern_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
        this.#contextMenu = new ContextMenu()
    }

    /** @param {MouseEvent} e */
    onContextMenu(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        const trackEl = /** @type {HTMLElement | null} */ (target.closest('.pp-track:not(.pp-master-track)'))
        if (!trackEl) {
            this.#contextMenu.hide()
            return
        }
        const trackNameEl = /** @type {HTMLElement|null} */ (trackEl.querySelector('.pp-track-name[data-track]'))
        const trackIdx = parseInt(trackNameEl?.dataset.track, 10)
        if (isNaN(trackIdx)) return

        const cellEl = /** @type {HTMLElement|null} */ (target.closest('.pp-cell'))
        if (cellEl) {
            const beat = parseInt(cellEl.dataset.beat, 10)
            const beatStep = parseInt(cellEl.dataset.step, 10)
            if (!isNaN(beat) && !isNaN(beatStep)) {
                e.preventDefault()
                this.#showCellContextMenu(trackIdx, beat, beatStep, e.clientX, e.clientY)
                return
            }
        }

        e.preventDefault()
        this.#showContextMenu(trackIdx, e.clientX, e.clientY)
    }

    #hasCopiedNotes() {
        const { content } = this.#editor.clipboardSection
        return content?.type === 'step' && content.notes.length > 0
    }

    #hasCopiedTrack() {
        return this.#editor.clipboardSection.content?.type === 'track'
    }

    /** @param {number} trackIdx @param {number} beat @param {number} beatStep @param {number} x @param {number} y */
    #showCellContextMenu(trackIdx, beat, beatStep, x, y) {
        this.#contextMenu.hide()
        const pattern = this.#editor.appState.selectedPattern
        if (!pattern) return
        const tracks = getTracksArray(pattern)
        const track = tracks[trackIdx]
        if (!track) return

        const canPasteNotes = this.#hasCopiedNotes()
        const stepNotes = notesAtStep(track, beat, beatStep)
        const header = `${track.name ?? 'Track'} @ ${beat + 1}.${beatStep + 1}`
        const actions = [
            { label: 'Copy notes', run: () => this.#menuCopyNotes(tracks, trackIdx, beat, beatStep) },
            {
                label: 'Paste notes',
                disabled: !canPasteNotes,
                run: () => this.#menuPasteNotes(pattern, tracks, trackIdx, beat, beatStep),
            },
            {
                label: 'Delete note',
                disabled: stepNotes.length === 0,
                run: () => this.#menuDeleteNote(pattern, tracks, trackIdx, beat, beatStep),
            },
            { label: 'Add rnd note', run: () => this.#menuAddRndNote(pattern, tracks, trackIdx, beat, beatStep) },
        ]
        this.#contextMenu.show(header, actions, x, y)
    }

    /** @param {number} trackIdx @param {number} x @param {number} y */
    #showContextMenu(trackIdx, x, y) {
        this.#contextMenu.hide()
        const pattern = this.#editor.appState.selectedPattern
        if (!pattern) return
        const tracks = getTracksArray(pattern)
        const track = tracks[trackIdx]
        if (!track) return

        const canPasteTrack = this.#hasCopiedTrack()
        const actions = [
            { label: 'Rename track', run: () => this.#menuRenameTrack(track) },
            { label: 'Copy track', run: () => this.#menuCopyTrack(tracks, trackIdx) },
            {
                label: 'Paste tracks',
                disabled: !canPasteTrack,
                run: () => this.#menuPasteTrack(pattern, tracks, trackIdx),
            },
            { label: 'Duplicate track', run: () => this.#menuDuplicateTrack(pattern, tracks, trackIdx) },
            { label: 'Delete track', run: () => this.#menuDeleteTrack(pattern, tracks, trackIdx) },
            { label: 'Randomize', run: () => this.#menuRandomizeTrack(track, pattern) },
            { label: 'Clear notes', run: () => this.#menuClearTrackNotes(track, pattern, trackIdx) },
        ]
        this.#contextMenu.show(track.name ?? 'Track', actions, x, y)
    }

    /** @param {import('../../model/track_schema.js').Track} track */
    #menuRenameTrack(track) {
        const input = prompt('Rename track:', track.name ?? '')
        if (input === null) return
        const newName = input.trim()
        // An empty or unchanged name would only pollute the undo stack
        if (newName === '' || newName === track.name) return
        const appliedName = this.#editor.serviceRegistry.cmd.changeTrackName(track, newName)
        this.#editor.emitStructureChange()
        showToast(`Renamed track to "${appliedName}"`, 'success')
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx */
    #menuCopyTrack(tracks, trackIdx) {
        this.#editor.gridSelection.selectTrack(trackIdx)
        this.#editor.gridSelection.focusRow(trackIdx)
        this.#editor.clipboardSection.copyTrack(tracks)
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx */
    #menuPasteTrack(pattern, tracks, trackIdx) {
        if (!this.#hasCopiedTrack()) {
            showToast('Clipboard does not contain a track', 'info')
            return
        }
        this.#editor.gridSelection.focusRow(trackIdx)
        this.#editor.clipboardSection.pasteTrack(pattern, tracks)
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx */
    #menuDuplicateTrack(pattern, tracks, trackIdx) {
        const source = tracks[trackIdx]
        if (!source) return
        if (isTrackListFull(pattern)) {
            showToast(`A pattern has ${TRACK_COUNT} tracks at most`, 'warning')
            return
        }
        const clone = this.#editor.serviceRegistry.cmd.pasteTrack(pattern, trackIdx + 1, source)
        if (!clone) return
        this.#editor.emitStructureChange()
        showToast(`Duplicated track as "${clone.name}"`, 'success')
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx */
    #menuDeleteTrack(pattern, tracks, trackIdx) {
        if (tracks.length <= 1) {
            showToast('Cannot delete the last track', 'warning')
            return
        }
        this.#editor.serviceRegistry.cmd.removeTrack(pattern, trackIdx)
        this.#editor.gridSelection.removeRow(trackIdx)
        this.#editor.emitStructureChange()
        showToast('Track deleted', 'success')
    }

    /** @param {import('../../model/track_schema.js').Track} track @param {import('../../model/pattern_schema.js').Pattern} pattern */
    #menuRandomizeTrack(track, pattern) {
        this.#editor.serviceRegistry.cmd.randomizeTrack(track, pattern)
        this.#editor.serviceRegistry.audioEngine?.invalidateCache()
        this.#editor.markTrackDataDirty()
        emitNotesChanged(null, this.#editor.playbackEvents)
        this.#editor.requestSync()
        showToast(`Randomized "${track.name}"`, 'success')
    }

    /** @param {import('../../model/track_schema.js').Track} track @param {import('../../model/pattern_schema.js').Pattern} pattern @param {number} trackIdx */
    #menuClearTrackNotes(track, pattern, trackIdx) {
        this.#editor.serviceRegistry.cmd.cleanTrack(track)
        this.#editor.updateTrackCellsInPlace(trackIdx, track, pattern)
        emitNotesChanged(null, this.#editor.playbackEvents)
        showToast(`Cleared notes on "${track.name}"`, 'success')
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx @param {number} beat @param {number} beatStep */
    #menuCopyNotes(tracks, trackIdx, beat, beatStep) {
        this.#editor.gridSelection.moveCursorTo(trackIdx, beat, beatStep)
        this.#editor.clipboardSection.copyStep(tracks)
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx @param {number} beat @param {number} beatStep */
    #menuPasteNotes(pattern, tracks, trackIdx, beat, beatStep) {
        if (!this.#hasCopiedNotes()) {
            showToast('Clipboard has no notes', 'info')
            return
        }
        this.#editor.gridSelection.moveCursorTo(trackIdx, beat, beatStep)
        this.#editor.clipboardSection.pasteClipboard(pattern, tracks)
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx @param {number} beat @param {number} beatStep */
    #menuDeleteNote(pattern, tracks, trackIdx, beat, beatStep) {
        const track = tracks[trackIdx]
        if (!track) return
        const notes = notesAtStep(track, beat, beatStep)
        if (notes.length === 0) {
            showToast('No note to delete', 'info')
            return
        }
        const { cmd } = this.#editor.serviceRegistry
        cmd.recordTransaction(`Delete step on ${track.name}`, () => {
            for (const note of [...notes]) cmd.deleteNote(track, note)
        })
        const selection = this.#editor.gridSelection
        selection.moveCursorTo(trackIdx, beat, beatStep)
        if (selection.note && notes.includes(selection.note)) selection.deselect()
        this.#editor.updateTrackCellsInPlace(trackIdx, track, pattern)
        this.#editor.applySelection()
        emitNotesChanged(track, this.#editor.playbackEvents)
        const at = beatLabel(beat, beatStep)
        showToast(`Deleted ${notesLabel(notes.length)} — ${track.name} @ ${at}`, 'success')
    }

    /** @param {import('../../model/pattern_schema.js').Pattern} pattern @param {import('../../model/track_schema.js').Track[]} tracks @param {number} trackIdx @param {number} beat @param {number} beatStep */
    #menuAddRndNote(pattern, tracks, trackIdx, beat, beatStep) {
        const track = tracks[trackIdx]
        if (!track) return
        const range = Math.max(1, track.pitchRange ?? 12)
        const pitch = Math.floor(Math.random() * (range * 2 + 1)) - range
        const note = this.#editor.serviceRegistry.cmd.addNote(track, beat, beatStep, pitch)
        this.#editor.gridSelection.moveCursorTo(trackIdx, beat, beatStep)
        this.#editor.gridSelection.selectNote(trackIdx, note, { isPicked: true })
        this.#editor.updateTrackCellsInPlace(trackIdx, track, pattern)
        this.#editor.applySelection()
        emitNotesChanged(track, this.#editor.playbackEvents)
        this.#editor.serviceRegistry.seq?.simpleBeep(trackIdx, note)
        showToast(`Added note (pitch ${pitch}) — ${track.name} @ ${beatLabel(beat, beatStep)}`, 'success')
    }

    destroy() {
        this.#contextMenu.hide()
    }
}
