// src/ui/piano_roll/viewport_section.js
// Piano roll paging, cell-width measurement and page navigation UI.

import { appState } from '../../state/app_state.js'
import { emitPageChanged } from '../../state/event_bus.js'
import { clamp } from '../../core/numbers.js'
import { pageCountFor } from '../page_nav.js'
import { BEATS_PER_PAGE } from '../../core/constants.js'
import { KEYS_COLUMN_WIDTH, MIN_CELL_WIDTH, NOTE_HEIGHT, TOTAL_KEYS } from './piano_roll_constants.js'
import { rowOfPitch } from './roll_selection.js'

/** Before the panel is laid out. */
const DEFAULT_CELL_WIDTH = 24

export default class ViewportSection {
    #editor
    #cellWidth = DEFAULT_CELL_WIDTH

    /** @param {import('../piano_roll_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    /** Width of one step, in pixels. */
    get cellWidth() {
        return this.#cellWidth
    }

    onResize() {
        const prev = this.#cellWidth
        this.measureCellWidth()
        if (this.#cellWidth !== prev) {
            this.#editor.render.invalidateGrid()
            this.#editor.sync()
        }
    }

    measureCellWidth() {
        const scrollEl = this.#editor.container.querySelector('#pp-piano-scroll')
        if (!scrollEl || !this.#editor.track) {
            this.#cellWidth = DEFAULT_CELL_WIDTH
            return
        }
        const pageSteps = BEATS_PER_PAGE * (this.#editor.track.stepsPerBeat ?? 4)
        this.#cellWidth = Math.max(MIN_CELL_WIDTH, (scrollEl.clientWidth - KEYS_COLUMN_WIDTH) / pageSteps)
    }

    updatePageInfo() {
        const nav = /** @type {HTMLElement|null} */ (this.#editor.container.querySelector('#pp-pr-page-nav'))
        const info = this.#editor.container.querySelector('#pp-pr-page-info')
        if (!info || !nav) return
        const total = this.#totalPages()
        if (total <= 1) {
            nav.style.display = 'none'
            return
        }
        nav.style.display = 'flex'
        info.textContent = `${appState.currentPage + 1}/${total}`
        const prev = /** @type {HTMLButtonElement|null} */ (this.#editor.container.querySelector('#pp-pr-prev'))
        const next = /** @type {HTMLButtonElement|null} */ (this.#editor.container.querySelector('#pp-pr-next'))
        if (prev) prev.disabled = appState.currentPage <= 0
        if (next) next.disabled = appState.currentPage >= total - 1
    }

    #totalPages() {
        if (!this.#editor.track) return 1
        return pageCountFor(appState.selectedPattern)
    }

    clampPage() {
        this.#editor.serviceRegistry.cmd.setCurrentPage(clamp(appState.currentPage, 0, this.#totalPages() - 1))
    }

    prevPage() {
        if (appState.currentPage <= 0) return
        this.#editor.serviceRegistry.cmd.setCurrentPage(appState.currentPage - 1)
        emitPageChanged()
    }

    nextPage() {
        if (appState.currentPage >= this.#totalPages() - 1) return
        this.#editor.serviceRegistry.cmd.setCurrentPage(appState.currentPage + 1)
        emitPageChanged()
    }

    /** @param {WheelEvent} e */
    onWheel(e) {
        if (!this.#editor.isVisible || !e.shiftKey) return
        if (e.deltaY > 0 || e.deltaX > 0) this.nextPage()
        else if (e.deltaY < 0 || e.deltaX < 0) this.prevPage()
        e.preventDefault()
    }

    scrollToTrackCenter() {
        const scrollEl = this.#editor.container.querySelector('#pp-piano-scroll')
        if (!scrollEl) return
        const row = rowOfPitch(this.#editor.track ?? {})
        scrollEl.scrollTop = Math.max(0, (TOTAL_KEYS - 1 - row) * NOTE_HEIGHT - scrollEl.clientHeight / 2)
    }
}
