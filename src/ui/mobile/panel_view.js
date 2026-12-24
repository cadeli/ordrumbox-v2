// A panel that a wide screen shows as one more view of the shell: the grid of the pattern.

import { el } from '../components/view_dom.js'

/** @typedef {{container: HTMLElement, show: () => void, hide: () => void}} HostedPanel */

export default class PanelView {
    #panel

    /** @param {import('./mobile_shell.js').default} shell @param {HostedPanel} panel */
    constructor(shell, panel) {
        this.#panel = panel
    }

    createDOM() {
        this.#panel.hide()
        return el('div', { className: 'mb-panel' }, [this.#panel.container])
    }

    enter() {
        this.#panel.container.classList.remove('ui-hidden')
        this.#panel.show()
        // laid out by the shell (mobile.css), as a column
        this.#panel.container.style.display = 'flex'
    }

    leave() {
        this.#panel.hide()
    }

    /** The panel listens to the model by itself. */
    sync() {}
}
