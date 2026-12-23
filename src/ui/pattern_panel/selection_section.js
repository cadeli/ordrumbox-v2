// src/ui/pattern_panel/selection_section.js
// Track/note selection and shift-range selection for the pattern grid.

import { getTracksArray } from '../../core/tracks.js'
import { getNoteAbsoluteStep, notesAtStep } from '../../core/notes.js'
import { isMobileViewport } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'

export default class SelectionSection {
    #editor

    /** @param {import('../pattern_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    /** @param {number} trackIdx */
    selectTrack(trackIdx) {
        const track = this.#editor.resolveTrack(trackIdx)
        if (!track) return
        const selection = this.#editor.gridSelection
        selection.endRange()
        selection.focusRow(trackIdx)

        if (selection.trackIdx === trackIdx && !selection.note) {
            if (isMobileViewport()) {
                this.#editor.playbackEvents.emit(EVENTS.TRACK_SELECT, { track, trackIdx })
            } else {
                this.clearSelection()
            }
        } else {
            selection.selectTrack(trackIdx)
            this.applySelection()
            this.#editor.playbackEvents.emit(EVENTS.TRACK_SELECT, { track, trackIdx })
            this.#editor.serviceRegistry.seq?.simpleBeep(trackIdx)
        }
    }

    /** @param {import('../../model/track_schema.js').Track} track @param {number} beat @param {number} beatStep */
    #fracPos(track, beat, beatStep) {
        const spb = track?.stepsPerBeat ?? 4
        return beat + beatStep / spb
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks */
    #getRangeInfo(tracks) {
        const { rangeAnchor: anchor, rowIdx, beat, beatStep } = this.#editor.gridSelection
        if (!anchor || rowIdx === -1) return null
        const anchorTrack = tracks[anchor.trackIdx]
        const cursorTrack = tracks[rowIdx]
        if (!anchorTrack || !cursorTrack) return null
        const anchorPos = this.#fracPos(anchorTrack, anchor.beat, anchor.beatStep)
        const cursorPos = this.#fracPos(cursorTrack, beat, beatStep)
        if (anchorPos === cursorPos && anchor.trackIdx === rowIdx) return null
        return {
            trackMin: Math.min(anchor.trackIdx, rowIdx),
            trackMax: Math.max(anchor.trackIdx, rowIdx),
            fracMin: Math.min(anchorPos, cursorPos),
            fracMax: Math.max(anchorPos, cursorPos),
        }
    }

    /** @param {number} trackIdx @param {number} beat @param {number} beatStep @param {import('../../model/track_schema.js').Track} track @param {{trackMin: number, trackMax: number, fracMin: number, fracMax: number}} info */
    #cellInInfoRange(trackIdx, beat, beatStep, track, info) {
        if (trackIdx < info.trackMin || trackIdx > info.trackMax) return false
        const frac = this.#fracPos(track, beat, beatStep)
        const eps = 1e-9
        return frac >= info.fracMin - eps && frac <= info.fracMax + eps
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks @param {import('../../model/pattern_schema.js').Pattern} pattern */
    handleRangeDelete(tracks, pattern) {
        const info = this.#getRangeInfo(tracks)
        this.#editor.gridSelection.endRange()
        if (!info) {
            this.#editor.keyboard.handleNoteDelete(tracks)
            return
        }
        const { cmd } = this.#editor.serviceRegistry
        cmd.recordTransaction('Delete range', () => {
            for (let t = info.trackMin; t <= info.trackMax; t++) {
                const track = tracks[t]
                if (!track) continue
                for (const note of [...(track.notes ?? [])]) {
                    if (this.#cellInInfoRange(t, note.beat, note.beatStep, track, info)) cmd.deleteNote(track, note)
                }
                this.#editor.updateTrackCellsInPlace(t, track, pattern)
            }
        })
        this.#editor.gridSelection.selectTrack(this.#editor.gridSelection.rowIdx)
        this.applySelection()
    }

    /** @param {import('../../model/track_schema.js').Track[]} tracks */
    #applyRangeClasses(tracks) {
        const info = this.#getRangeInfo(tracks)
        if (!info) return
        for (const [key, cell] of this.#editor.cellMap) {
            const parts = key.split(':')
            const trackIdx = Number(parts[0])
            const beat = Number(parts[1])
            const step = Number(parts[2])
            const track = tracks[trackIdx]
            if (!track) continue
            if (this.#cellInInfoRange(trackIdx, beat, step, track, info)) cell.classList.add('pp-range')
        }
    }

    clearSelection() {
        this.#editor.gridSelection.deselect()
        this.#editor.gridSelection.endRange()
        const selected = this.#editor.container.querySelectorAll(
            '.pp-cell.selected, .pp-track-name.selected, .pp-track.pp-selected, .pp-note-slice.selected, .pp-cell.pp-range',
        )
        selected.forEach((el) => el.classList.remove('selected', 'pp-selected', 'pp-range'))
        this.#editor.playbackEvents.batch(() => {
            this.#editor.playbackEvents.emit(EVENTS.NOTE_SELECT, null)
            this.#editor.playbackEvents.emit(EVENTS.TRACK_SELECT, null)
        })
    }

    applySelection() {
        const selected = this.#editor.container.querySelectorAll(
            '.pp-cell.selected, .pp-track-name.selected, .pp-cell.cursor, .pp-note-slice.selected, .pp-track.pp-selected, .pp-cell.pp-range',
        )
        selected.forEach((el) => el.classList.remove('selected', 'cursor', 'pp-selected', 'pp-range'))

        const pattern = this.#editor.appState.selectedPattern
        const tracks = pattern ? getTracksArray(pattern) : []
        const selection = this.#editor.gridSelection
        if (selection.rangeAnchor && tracks.length > 0) this.#applyRangeClasses(tracks)

        const currentTrackIdx = this.#editor.effectiveTrackIdx

        if (selection.trackIdx !== -1) {
            if (selection.note) {
                const { trackIdx, note } = selection
                const { beat, beatStep: step } = note
                const sel = this.#editor.cellMap.get(`${trackIdx}:${beat}:${step}`)
                if (sel) {
                    sel.classList.add('selected')
                    const slices = sel.querySelectorAll('.pp-note-slice')
                    if (slices.length > 0) {
                        const idx = notesAtStep(tracks[trackIdx], beat, step).indexOf(note)
                        if (idx >= 0 && idx < slices.length) slices[idx].classList.add('selected')
                    }
                }
            } else if (selection.hasCursor) {
                const sel = this.#editor.cellMap.get(`${selection.rowIdx}:${selection.beat}:${selection.beatStep}`)
                if (sel) sel.classList.add('cursor')
                this.#trackNameEl(selection.rowIdx)?.classList.add('selected')
            } else {
                this.#trackNameEl(selection.trackIdx)?.classList.add('selected')
            }
        }

        if (currentTrackIdx !== -1) {
            const trackSel = this.#trackNameEl(currentTrackIdx)
            if (trackSel) trackSel.classList.add('selected')
            const trackEl = trackSel?.closest('.pp-track')
            if (trackEl) trackEl.classList.add('pp-selected')
        }
    }

    /** @param {number} trackIdx @returns {Element|null} */
    #trackNameEl(trackIdx) {
        return this.#editor.container.querySelector(`.pp-track-name[data-track="${trackIdx}"]`)
    }

    /**
     * Tell the note editor what the cursor is on.
     * @param {import('../../model/track_schema.js').Track} track
     * @param {import('../../core/note_schema.js').Note|null} note - null for an empty step
     */
    announceCursor(track, note) {
        const { rowIdx: trackIdx, beat, beatStep } = this.#editor.gridSelection
        const at = { track, trackIdx, note, beat, beatStep }
        if (note) Object.assign(at, { pos: getNoteAbsoluteStep(note, track.stepsPerBeat ?? 4) })
        this.#editor.playbackEvents.emit(EVENTS.NOTE_SELECT, at)
        if (note) this.#editor.serviceRegistry.seq?.simpleBeep(trackIdx, note)
    }
}
