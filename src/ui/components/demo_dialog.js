// src/ui/components/demo_dialog.js
// Demo browser of the Song and Pattern views: the songs and patterns of one style, or of all of them.

import { PLAYBACK_MODE } from '../../core/constants.js'
import { appState } from '../../state/app_state.js'
import { showToast } from '../../core/notify.js'
import { escapeHtml } from './ui_utils.js'

const ALL_STYLES = 'all'

/**
 * The panel the browser opens from.
 * @typedef {object} DemoHost
 * @property {Partial<import('../../state/service_loader.js').ServiceRegistry>} serviceRegistry
 * @property {import('../base_panel.js').default['listen']} listen
 * @property {() => void} sync
 */

const plural = (list, noun) => `${list.length} ${noun}${list.length === 1 ? '' : 's'}`

/** "House (2 songs, 14 patterns)" */
const countLabel = (name, songs, patterns) => {
    const counts = [songs.length && plural(songs, 'song'), patterns.length && plural(patterns, 'pattern')]
    return `${name} (${counts.filter(Boolean).join(', ')})`
}

export default class DemoDialog {
    #host
    #overlay
    /** @type {import('../../logic/services/demo_service.js').DemoStyle[]} */
    #styles = []

    /** @param {DemoHost} host */
    constructor(host) {
        this.#host = host
    }

    get #service() {
        return this.#host.serviceRegistry.demoService
    }

    /** The chosen style, or null for all of them. */
    get #style() {
        const { value } = /** @type {HTMLSelectElement} */ (this.#overlay.querySelector('#sg-demo-style'))
        return value === ALL_STYLES ? null : this.#styles[Number(value)]
    }

    async open() {
        try {
            this.#styles = await this.#service.listStyles()
        } catch (err) {
            showToast('Demos unavailable: ' + err.message, 'error')
            return
        }

        const allSongs = this.#styles.flatMap(({ songs }) => songs)
        const allPatterns = this.#styles.flatMap(({ patterns }) => patterns)
        const option = (value, label) => `<option value="${value}">${escapeHtml(label)}</option>`
        this.#overlay = document.createElement('div')
        this.#overlay.className = 'sg-modal-overlay'
        this.#overlay.innerHTML = `
            <div class="sg-modal sg-demos" role="dialog" aria-label="Demos">
                <div class="sg-modal-title">Demos</div>
                <select class="sg-modal-select" id="sg-demo-style" aria-label="Style">
                    ${option(ALL_STYLES, countLabel('All styles', allSongs, allPatterns))}
                    ${this.#styles.map(({ name, songs, patterns }, i) => option(i, countLabel(name, songs, patterns))).join('')}
                </select>
                <div class="sg-demo-desc"></div>
                <div class="sg-demo-list"></div>
                <div class="sg-modal-actions">
                    <button class="ne-btn" data-demo-all></button>
                    <button class="ne-btn" data-demo-close>Close</button>
                </div>
            </div>
        `
        document.body.appendChild(this.#overlay)
        this.#render()

        this.#host.listen(this.#overlay, 'change', () => {
            this.#render()
            this.#overlay.querySelector('.sg-demo-list').scrollTop = 0
        })
        this.#host.listen(this.#overlay, 'click', (/** @type {MouseEvent} */ e) => this.#onClick(e))
        this.#host.listen(this.#overlay, 'keydown', (/** @type {KeyboardEvent} */ e) => {
            if (e.key === 'Escape') this.#overlay.remove()
        })
        this.#overlay.querySelector('#sg-demo-style').focus()
    }

    #render() {
        const style = this.#style
        const songIds = new Set((appState.songs ?? []).map(({ id }) => id))
        const patternIds = new Set(appState.patterns.map(({ id }) => id))
        const rows = (file, kind, entries, ownIds) =>
            entries
                .map(
                    ({ id, name }) =>
                        `<button class="ne-btn sg-demo-item" data-demo-file="${escapeHtml(file)}" data-demo-${kind}="${escapeHtml(id)}">${ownIds.has(id) ? '✓ ' : ''}${escapeHtml(name)}</button>`,
                )
                .join('')
        const group = (title, html) => (html ? `<div class="sg-song-label">${escapeHtml(title)}</div>${html}` : '')
        const prefix = (name) => (style ? '' : `${name} - `)

        this.#overlay.querySelector('.sg-demo-desc').textContent =
            style?.description ?? 'Every demo of the orDrumbox library. Click one to add it, or add them all.'
        this.#overlay.querySelector('.sg-demo-list').innerHTML = (style ? [style] : this.#styles)
            .map(
                ({ file, name, songs, patterns }) =>
                    group(`${prefix(name)}Songs`, rows(file, 'song', songs, songIds)) +
                    group(`${prefix(name)}Patterns`, rows(file, 'pattern', patterns, patternIds)),
            )
            .join('')

        const addAll = /** @type {HTMLElement} */ (this.#overlay.querySelector('[data-demo-all]'))
        addAll.textContent = style ? 'All patterns' : 'Add everything'
        addAll.title = style ? 'Add every pattern of this style' : 'Add every song and pattern of every style'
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
        const { demoFile, demoSong, demoPattern } = button.dataset
        const style = this.#style

        button.disabled = true
        try {
            let label = button.textContent.replace('✓ ', '')
            if (demoSong) {
                await this.#service.addSong(demoFile, demoSong)
                // Play now plays the song just added.
                this.#host.serviceRegistry.cmd.setPlayMode(PLAYBACK_MODE.SONG)
            } else if (demoPattern) {
                await this.#service.addPatterns(demoFile, [demoPattern])
            } else if (style) {
                label = `${style.name} patterns`
                await this.#service.addPatterns(
                    style.file,
                    style.patterns.map(({ id }) => id),
                )
            } else {
                label = 'All styles'
                await this.#service.addAll()
            }
            this.#host.sync()
            this.#render()
            showToast(`"${label}" is in the library`, 'success')
        } catch (err) {
            showToast('Demo load failed: ' + err.message, 'error')
        } finally {
            button.disabled = false
        }
    }
}
