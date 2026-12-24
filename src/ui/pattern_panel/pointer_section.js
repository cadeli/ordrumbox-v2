// src/ui/pattern_panel/pointer_section.js
// Mouse interactions on the grid: click routing, volume sliders, hover tooltip.

import { notesAtStep } from '../../core/notes.js'
import { TRACK_COUNT } from '../../core/constants.js'
import { showToast } from '../../core/notify.js'
import { getTracksArray, isTrackListFull } from '../../core/tracks.js'
import { EVENTS } from '../../core/events.js'
import { emitTrackChanged } from '../../state/event_bus.js'
import { emitNotePicked } from '../components/note_edit.js'
import { formatNoteTooltip } from '../components/ui_utils.js'

export default class PointerSection {
    #editor
    #tooltip = null

    /** @param {import('../pattern_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    #ensureTooltip() {
        if (!this.#tooltip || !this.#editor.container.contains(this.#tooltip)) {
            if (this.#tooltip) this.#tooltip.remove()
            this.#tooltip = document.createElement('div')
            this.#tooltip.className = 'pp-tooltip'
            this.#tooltip.style.display = 'none'
            this.#editor.container.appendChild(this.#tooltip)
        }
    }

    /** Hides the hover bubble (the edit gauge must be the only readout). */
    hideTooltip() {
        if (this.#tooltip) this.#tooltip.style.display = 'none'
    }

    /** @param {MouseEvent} e */
    onMouseOver(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        const cell = /** @type {HTMLElement|null} */ (target.closest('.pp-cell.filled'))
        if (!cell) return
        // The edit gauge is describing this same note: no second bubble.
        if (this.#editor.gauge?.isVisible) {
            this.hideTooltip()
            return
        }
        const trackIdx = parseInt(cell.dataset.track, 10)
        const beat = parseInt(cell.dataset.beat, 10)
        const beatStep = parseInt(cell.dataset.step, 10)
        if (isNaN(trackIdx) || isNaN(beat) || isNaN(beatStep)) return

        const resolved = this.#resolveNotesAtStep(trackIdx, beat, beatStep)
        if (!resolved) return
        const { track, notesAtStep } = resolved
        if (notesAtStep.length === 0) return

        const sliceEl = /** @type {HTMLElement|null} */ (target.closest('.pp-note-slice'))
        const voiceIdx = sliceEl ? parseInt(sliceEl.dataset.voiceIdx, 10) : 0
        const note = notesAtStep[Math.min(voiceIdx, notesAtStep.length - 1)]

        const trackPitch = track.pitch ?? 0

        this.#ensureTooltip()
        this.#tooltip.textContent = formatNoteTooltip(note, trackPitch)
        this.#tooltip.style.display = 'block'

        const rect = (sliceEl ?? cell).getBoundingClientRect()
        const containerRect = this.#editor.container.getBoundingClientRect()
        this.#tooltip.style.left = `${rect.left - containerRect.left + rect.width / 2 - this.#tooltip.offsetWidth / 2}px`
        this.#tooltip.style.top = `${rect.top - containerRect.top - this.#tooltip.offsetHeight - 4}px`
    }

    /** @param {MouseEvent} e */
    onMouseOut(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        const cell = /** @type {HTMLElement | null} */ (target.closest('.pp-cell.filled'))
        if (!cell) return
        if (this.#tooltip) this.#tooltip.style.display = 'none'
    }

    /** @param {number} trackIdx @param {number} beat @param {number} beatStep */
    #resolveNotesAtStep(trackIdx, beat, beatStep) {
        const pattern = this.#editor.appState.selectedPattern
        if (!pattern) return null
        const tracks = getTracksArray(pattern)
        const track = tracks[trackIdx]
        if (!track) return null
        const stepNotes = notesAtStep(track, beat, beatStep)
        return { track, notesAtStep: stepNotes, pattern }
    }

    /** @param {number} idx @param {string} prop */
    #toggleTrackProp(idx, prop) {
        const track = this.#editor.resolveTrack(idx)
        if (!track) return
        const newVal = track[prop] !== true
        this.#editor.serviceRegistry.cmd?.updateTrack(
            track,
            { [prop]: newVal },
            {
                desc: `${prop} on ${track.name}`,
            },
        )

        const trackEl = this.#editor.container
            .querySelector(`.pp-track-name[data-track="${idx}"]`)
            ?.closest('.pp-track')
        if (trackEl) {
            if (prop === 'mute') {
                trackEl.classList.toggle('pp-muted', newVal)
                const divider = trackEl.querySelector('.pp-divider')
                divider?.classList.toggle('muted', newVal)
            } else if (prop === 'solo') {
                const solo = trackEl.querySelector('.pp-solo')
                solo?.classList.toggle('active', newVal)
            }
        }
        emitTrackChanged(track, this.#editor.playbackEvents)
    }

    /** @param {MouseEvent} e */
    onClick(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        // A cell drag ends over the cell it started on, and clicking an already
        // selected note deletes it: that click is not a click.
        if (this.#editor.drag?.consumeClick()) return

        const selection = this.#editor.gridSelection
        selection.endRange()

        const actionBtn = /** @type {HTMLElement|null} */ (target.closest('.pp-action-btn'))
        if (actionBtn) {
            this.#editor.actions.run(actionBtn.dataset.ppAction)
            return
        }

        const masterTrackEl = /** @type {HTMLElement | null} */ (target.closest('.pp-master-track'))
        if (masterTrackEl) {
            this.#editor.playbackEvents.emit(EVENTS.MASTER_TOGGLE, true)
            return
        }

        const trackEl = /** @type {HTMLElement | null} */ (target.closest('.pp-track'))
        if (
            trackEl &&
            !target.closest('.pp-track-name') &&
            !target.closest('.pp-divider') &&
            !target.closest('.pp-solo') &&
            !target.closest('.pp-cell') &&
            !target.closest('.pp-volume')
        ) {
            const trackIdx = parseInt(
                /** @type {HTMLElement|null} */ (trackEl.querySelector('.pp-track-name'))?.dataset.track,
                10,
            )
            if (isNaN(trackIdx)) return
            this.#editor.selection.selectTrack(trackIdx)
            return
        }

        const trackNameEl = /** @type {HTMLElement|null} */ (target.closest('.pp-track-name'))
        if (trackNameEl) {
            const trackIdx = parseInt(trackNameEl.dataset.track, 10)
            if (isNaN(trackIdx)) return
            this.#editor.selection.selectTrack(trackIdx)
            return
        }

        const dividerEl = /** @type {HTMLElement|null} */ (target.closest('.pp-divider'))
        if (dividerEl) {
            const trackIdx = parseInt(dividerEl.dataset.track, 10)
            if (isNaN(trackIdx)) return
            this.#toggleTrackProp(trackIdx, 'mute')
            return
        }

        const soloEl = /** @type {HTMLElement|null} */ (target.closest('.pp-solo'))
        if (soloEl) {
            const trackIdx = parseInt(soloEl.dataset.track, 10)
            if (isNaN(trackIdx)) return
            this.#toggleTrackProp(trackIdx, 'solo')
            return
        }

        if (target.closest('#pp-add-track')) {
            const pattern = this.#editor.appState.selectedPattern
            if (!pattern) return
            if (isTrackListFull(pattern)) {
                showToast(`A pattern has ${TRACK_COUNT} tracks at most`, 'warning')
                return
            }
            const names = new Set(getTracksArray(pattern).map((t) => t.name))
            let trackNumber = names.size + 1
            while (names.has(`T${trackNumber}`)) trackNumber++
            this.#editor.serviceRegistry.cmd?.addTrack(pattern, `T${trackNumber}`)
            this.#editor.emitStructureChange()
            return
        }

        if (target.closest('#pp-delete-track')) {
            const pattern = this.#editor.appState.selectedPattern
            if (!pattern) return
            const tracks = getTracksArray(pattern)
            if (tracks.length <= 1) return
            const trackIdx = this.#editor.effectiveTrackIdx
            if (trackIdx < 0 || trackIdx >= tracks.length) return
            this.#editor.serviceRegistry.cmd?.removeTrack(pattern, trackIdx)
            selection.removeRow(trackIdx)
            this.#editor.emitStructureChange()
            return
        }

        const cell = /** @type {HTMLElement|null} */ (target.closest('.pp-cell'))
        if (!cell) return
        const trackIdx = parseInt(cell.dataset.track, 10)
        const beat = parseInt(cell.dataset.beat, 10)
        const beatStep = parseInt(cell.dataset.step, 10)
        if (isNaN(trackIdx) || isNaN(beat) || isNaN(beatStep)) return

        selection.moveCursorTo(trackIdx, beat, beatStep)

        const resolved = this.#resolveNotesAtStep(trackIdx, beat, beatStep)
        if (!resolved) return
        const { track, notesAtStep, pattern } = resolved

        if (notesAtStep.length > 0) {
            const sliceEl = /** @type {HTMLElement|null} */ (target.closest('.pp-note-slice'))
            const voiceIdx = sliceEl ? parseInt(sliceEl.dataset.voiceIdx, 10) : 0
            const note = notesAtStep[Math.min(voiceIdx, notesAtStep.length - 1)]

            if (selection.note === note && selection.trackIdx === trackIdx) {
                this.#editor.serviceRegistry.cmd.deleteNote(track, note)
                this.#editor.clearSelection()
                this.#editor.updateTrackCellsInPlace(trackIdx, track, pattern)
            } else {
                this.#pickNote(track, trackIdx, note)
            }
            return
        }

        const newNote = this.#editor.serviceRegistry.cmd.addNote(track, beat, beatStep)
        this.#editor.updateTrackCellsInPlace(trackIdx, track, pattern)
        this.#pickNote(track, trackIdx, newNote)
    }

    /** @param {import('../../model/track_schema.js').Track} track @param {number} trackIdx @param {import('../../core/note_schema.js').Note} note */
    #pickNote(track, trackIdx, note) {
        this.#editor.gridSelection.selectNote(trackIdx, note, { isPicked: true })
        this.#editor.applySelection()
        emitNotePicked({ bus: this.#editor.playbackEvents, track, trackIdx, note })
        this.#editor.serviceRegistry.seq?.simpleBeep(trackIdx, note)
    }

    /** @param {Event} e */
    onInput(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        const volSlider = /** @type {HTMLInputElement|null} */ (target.closest('.pp-volume'))
        if (volSlider) {
            const trackIdx = parseInt(volSlider.dataset.track, 10)
            if (isNaN(trackIdx)) return
            const pattern = this.#editor.appState.selectedPattern
            const tracks = getTracksArray(pattern)
            const track = tracks[trackIdx]
            if (!track) return
            const velocity = parseFloat(volSlider.value)
            if (!Number.isFinite(velocity)) return
            this.#editor.serviceRegistry.cmd?.updateTrack(
                track,
                { velocity },
                { desc: `Volume on ${track.name}`, coalesce: true },
            )
            emitTrackChanged(track, this.#editor.playbackEvents)
        }
        const masterSlider = /** @type {HTMLInputElement|null} */ (target.closest('.pp-master-volume'))
        if (masterSlider) {
            const value = parseFloat(masterSlider.value)
            this.#editor.serviceRegistry.audioEngine?.mixer?.setMasterBus({ master: value })
            // The output panel owns the master settings: it saves the value.
            this.#editor.playbackEvents.emit(EVENTS.MASTER_VOLUME_CHANGE, value)
        }
    }
}
