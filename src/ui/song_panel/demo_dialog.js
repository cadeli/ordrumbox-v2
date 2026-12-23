// src/ui/song_panel/demo_dialog.js
// Demo browser: the styles, and the songs and patterns of the chosen one.

import { PLAYBACK_MODE } from '../../core/constants.js'
import { appState } from '../../state/app_state.js'
import { showToast } from '../../core/notify.js'
import { escapeHtml } from '../components/ui_utils.js'

export default class DemoDialog {
    #editor
    #overlay
    /** @type {import('../../logic/services/demo_service.js').DemoStyle[]} */
    #styles = []

    /** @param {import('../song_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    get #service() {
        return this.#editor.serviceRegistry.demoService
    }

    get #style() {
        const select = /** @type {HTMLSelectElement} */ (this.#overlay.querySelector('#sg-demo-style'))
        return this.#styles[Number(select.value)]
    }

    async open() {
        try {
            this.#styles = await this.#service.listStyles()
        } catch (err) {
            showToast('Demos unavailable: ' + err.message, 'error')
            return
        }

        this.#overlay = document.createElement('div')
        this.#overlay.className = 'sg-modal-overlay'
        this.#overlay.innerHTML = `
            <div class="sg-modal sg-demos" role="dialog" aria-label="Demos">
                <div class="sg-modal-title">Demos</div>
                <select class="sg-modal-select" id="sg-demo-style" aria-label="Style">
                    ${this.#styles.map((style, i) => `<option value="${i}">${escapeHtml(style.name)}</option>`).join('')}
                </select>
                <div class="sg-demo-desc"></div>
                <div class="sg-demo-list"></div>
                <div class="sg-modal-actions">
                    <button class="ne-btn" data-demo-all title="Add every pattern of this style">All patterns</button>
                    <button class="ne-btn" data-demo-close>Close</button>
                </div>
            </div>
        `
        document.body.appendChild(this.#overlay)
        this.#renderStyle()

        this.#editor.listen(this.#overlay, 'change', () => this.#renderStyle())
        this.#editor.listen(this.#overlay, 'click', (/** @type {MouseEvent} */ e) => this.#onClick(e))
        this.#editor.listen(this.#overlay, 'keydown', (/** @type {KeyboardEvent} */ e) => {
            if (e.key === 'Escape') this.#overlay.remove()
        })
        this.#overlay.querySelector('#sg-demo-style').focus()
    }

    #renderStyle() {
        const { description, songs, patterns } = this.#style
        const row = (kind, library) => (entry) => {
            const isAdded = library.some(({ id }) => id === entry.id)
            return `<button class="ne-btn sg-demo-item" data-demo-${kind}="${escapeHtml(entry.id)}">${isAdded ? '✓ ' : ''}${escapeHtml(entry.name)}</button>`
        }
        const group = (title, rows) => (rows.length ? `<div class="sg-song-label">${title}</div>${rows.join('')}` : '')

        this.#overlay.querySelector('.sg-demo-desc').textContent = description
        this.#overlay.querySelector('.sg-demo-list').innerHTML =
            group('Songs', songs.map(row('song', appState.songs ?? []))) +
            group('Patterns', patterns.map(row('pattern', appState.patterns)))
    }

    /** @param {MouseEvent} e */
    async #onClick(e) {
        const target = /** @type {HTMLElement} */ (e.target)
        if (target === this.#overlay || target.closest('[data-demo-close]')) {
            this.#overlay.remove()
            return
        }

        const button = /** @type {HTMLButtonElement|null} */ (target.closest('button'))
        if (!button) return
        const { file, name, patterns } = this.#style
        const { demoSong, demoPattern } = button.dataset
        const label = demoSong || demoPattern ? button.textContent.replace('✓ ', '') : `${name} patterns`

        button.disabled = true
        try {
            if (demoSong) {
                await this.#service.addSong(file, demoSong)
                // Play now plays the song just added.
                this.#editor.serviceRegistry.cmd.setPlayMode(PLAYBACK_MODE.SONG)
            } else await this.#service.addPatterns(file, demoPattern ? [demoPattern] : patterns.map(({ id }) => id))
            this.#editor.sync()
            this.#renderStyle()
            showToast(`"${label}" is in the library`, 'success')
        } catch (err) {
            showToast('Demo load failed: ' + err.message, 'error')
        } finally {
            button.disabled = false
        }
    }
}
