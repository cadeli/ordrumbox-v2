// src/ui/piano_roll/render_section.js
// Renders the piano roll: key column, grid, loop point, notes and cursor.

import { getHeldSteps, getNoteAbsoluteStep } from '../../core/notes.js'
import { getTrackLoopAtStep } from '../../core/tracks.js'
import { noteOpacity, noteTriggerKind } from '../components/note_paint.js'
import { createStepResolver } from '../../patterns/step_resolver.js'
import { getNoteSubPositions } from '../../patterns/note_positions.js'
import { formatNoteTooltip } from '../components/ui_utils.js'
import { BLACK_KEY_INDICES, GRID_HEIGHT, MIDI_MIN, NOTE_HEIGHT, TOTAL_KEYS, midiName } from './piano_roll_constants.js'
import { rowOfPitch } from './roll_selection.js'

export default class RenderSection {
    #editor
    // What the next sync() has to redraw besides the notes
    #isKeysStale = true
    #isGridStale = true
    #isCenterPending = true

    /** @param {import('../piano_roll_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    /** The columns changed (page, width, subdivision): redraw the grid at the next sync(). */
    invalidateGrid() {
        this.#isGridStale = true
    }

    /** The pattern or the track changed: redraw keys and grid at the next sync(). */
    invalidateAll() {
        this.#isKeysStale = true
        this.#isGridStale = true
    }

    /** Scroll to the centre row of the track at the next sync(). */
    requestCenter() {
        this.#isCenterPending = true
    }

    sync() {
        if (!this.#editor.container) return
        this.#editor.viewport.clampPage()
        this.#editor.viewport.measureCellWidth()
        if (this.#isKeysStale) {
            this.#renderKeys()
            this.#isKeysStale = false
        }
        if (this.#isGridStale) {
            this.#renderGrid()
            this.#isGridStale = false
        }
        this.#renderLoopPoint()
        this.#renderNotes()
        this.#updateTrackName()
        this.#editor.viewport.updatePageInfo()
        this.#editor.playback.reattach()
        if (this.#isCenterPending) {
            this.#editor.viewport.scrollToTrackCenter()
            this.#isCenterPending = false
        }
    }

    syncNotes() {
        if (!this.#editor.container || !this.#editor.isVisible) return
        this.#editor.viewport.clampPage()
        this.#renderLoopPoint()
        this.#renderNotes()
        this.#editor.playback.reattach()
    }

    #updateTrackName() {
        const label = this.#editor.container.querySelector('#pp-pr-track-name')
        if (label) label.textContent = this.#editor.track?.name ? ` — ${this.#editor.track.name}` : ''
    }

    #renderKeys() {
        const el = /** @type {HTMLElement|null} */ (this.#editor.container.querySelector('#pp-piano-keys'))
        if (!el) return
        el.style.height = `${GRID_HEIGHT}px`
        let html = ''
        for (let i = 0; i < TOTAL_KEYS; i++) {
            const midi = MIDI_MIN + i
            const mod = ((midi % 12) + 12) % 12
            const isBlack = BLACK_KEY_INDICES.has(mod)
            const isC = mod === 0
            html += `<div class="pp-pr-key ${isBlack ? 'black' : 'white'} ${isC ? 'is-c' : ''}" data-pitch-class="${mod}" data-midi="${midi}" title="${midiName(midi)}">${isC ? midiName(midi) : ''}</div>`
        }
        el.innerHTML = html
    }

    #renderGrid() {
        const gridEl = /** @type {HTMLElement|null} */ (this.#editor.container.querySelector('#pp-piano-grid'))
        if (!gridEl || !this.#editor.track) return
        const { stepsPerBeat, pageStartStep, visibleSteps } = this.#editor.pageInfo()
        const gridWidth = visibleSteps * this.#editor.viewport.cellWidth
        gridEl.style.height = `${GRID_HEIGHT}px`
        gridEl.style.width = `${gridWidth}px`

        let html = ''
        for (let s = 0; s < visibleSteps; s++) {
            const stepInBeat = (pageStartStep + s) % stepsPerBeat
            const cls =
                stepInBeat === 0 ? 'beat' : stepsPerBeat >= 4 && stepInBeat === stepsPerBeat / 2 ? 'half' : 'step'
            html += `<div class="pp-pr-col ${cls}" style="left:${s * this.#editor.viewport.cellWidth}px;width:${this.#editor.viewport.cellWidth}px"></div>`
        }
        for (let i = 0; i < TOTAL_KEYS; i++) {
            const mod = (((MIDI_MIN + i) % 12) + 12) % 12
            html += `<div class="pp-pr-row ${mod === 0 ? 'octave' : ''}" data-pitch-class="${mod}" style="bottom:${i * NOTE_HEIGHT}px;height:${NOTE_HEIGHT}px;width:${gridWidth}px"></div>`
        }
        gridEl.innerHTML = html

        this.#renderLoopPoint(gridEl)
    }

    /** @param {HTMLElement} [gridEl] */
    #renderLoopPoint(gridEl) {
        if (!gridEl) gridEl = this.#editor.container?.querySelector('#pp-piano-grid')
        if (!gridEl) return
        gridEl.querySelectorAll('.pp-pr-loop-point').forEach((el) => el.remove())
        const track = this.#editor.track
        if (!track) return
        const { pageStartStep, visibleSteps } = this.#editor.pageInfo()
        const loopAtStep = getTrackLoopAtStep(track)
        if (loopAtStep > pageStartStep && loopAtStep <= pageStartStep + visibleSteps) {
            const lpEl = document.createElement('div')
            lpEl.className = 'pp-pr-loop-point'
            lpEl.style.left = `${(loopAtStep - pageStartStep) * this.#editor.viewport.cellWidth}px`
            lpEl.style.height = `${GRID_HEIGHT}px`
            gridEl.appendChild(lpEl)
        }
    }

    #renderNotes() {
        const gridEl = this.#editor.container.querySelector('#pp-piano-grid')
        if (!gridEl) return
        gridEl.querySelectorAll('.pp-pr-note, .pp-pr-ghost, .pp-pr-cursor').forEach((n) => n.remove())
        const track = this.#editor.track
        if (!track) return
        const { stepsPerBeat, totalSteps, pageStartStep, pageEndStep, visibleSteps } = this.#editor.pageInfo()
        const trackPitchOffset = track.pitch ?? 0
        const notes = track.notes ?? []
        const resolveSpanEnd = createStepResolver(track)
        const fragment = document.createDocumentFragment()

        notes.forEach((note, noteIdx) => {
            const step = getNoteAbsoluteStep(note, stepsPerBeat)
            if (step < pageStartStep || step >= pageEndStep) return
            const row = rowOfPitch(track, note.pitch)
            if (row < 0 || row >= TOTAL_KEYS) return

            const pageStep = step - pageStartStep

            const el = document.createElement('div')
            el.className = `pp-pr-note${this.#editor.selection.note === note ? ' selected' : ''}`
            el.style.left = `${pageStep * this.#editor.viewport.cellWidth + 1}px`
            // only a synth note is held for its length: a sample plays to its own end
            const heldSteps = track.useSoftSynth ? Math.min(getHeldSteps(note), pageEndStep - step) : 1
            el.style.width = `${Math.max(4, heldSteps * this.#editor.viewport.cellWidth - 2)}px`
            el.style.bottom = `${row * NOTE_HEIGHT + 1}px`
            el.style.height = `${NOTE_HEIGHT - 2}px`
            el.style.opacity = noteOpacity(note.velocity).toFixed(2)
            el.dataset.pitchClass = String((MIDI_MIN + row) % 12)
            el.title = formatNoteTooltip(note, trackPitchOffset)
            el.dataset.note = String(noteIdx)
            // the step is recoverable without inverting the pixel geometry
            el.dataset.step = String(step)

            const trigKind = noteTriggerKind(note)
            if (trigKind) {
                el.classList.add(`pp-pr-trig-${trigKind}`)
                el.dataset.trig = String(trigKind === 'rand' ? Math.round((note.prob ?? 1) * 10) : (note.every ?? 1))
            }
            fragment.appendChild(el)

            getNoteSubPositions(note, track, totalSteps, resolveSpanEnd).forEach(({ pos, type, pitchOffset }) => {
                const ghStep = pos - pageStartStep
                if (ghStep < 0 || ghStep >= visibleSteps) return
                const ghRow = row + (pitchOffset ?? 0)
                if (ghRow < 0 || ghRow >= TOTAL_KEYS) return
                const gh = document.createElement('div')
                gh.className = `pp-pr-ghost pp-pr-ghost-${type}`
                gh.style.left = `${ghStep * this.#editor.viewport.cellWidth}px`
                gh.style.bottom = `${ghRow * NOTE_HEIGHT}px`
                gh.style.width = `${this.#editor.viewport.cellWidth}px`
                gh.style.height = `${NOTE_HEIGHT}px`
                gh.dataset.step = String(pos)
                fragment.appendChild(gh)
            })
        })

        if (
            this.#editor.selection.step >= pageStartStep &&
            this.#editor.selection.step < pageEndStep &&
            this.#editor.selection.row >= 0 &&
            this.#editor.selection.row < TOTAL_KEYS &&
            !this.#editor.selection.note
        ) {
            const cursor = document.createElement('div')
            cursor.className = 'pp-pr-cursor'
            cursor.style.left = `${(this.#editor.selection.step - pageStartStep) * this.#editor.viewport.cellWidth}px`
            cursor.style.bottom = `${this.#editor.selection.row * NOTE_HEIGHT}px`
            cursor.style.width = `${this.#editor.viewport.cellWidth}px`
            cursor.style.height = `${NOTE_HEIGHT}px`
            fragment.appendChild(cursor)
        }

        gridEl.appendChild(fragment)
    }
}
