// A panel that a wide screen shows as one more view of the shell: the grid of the pattern
// or the one of the song.

import { playbackEvents } from '../../state/event_bus.js'
import { EVENTS } from '../../core/events.js'
import { el } from './mobile_dom.js'

/** @typedef {{container: HTMLElement, show: () => void, hide: () => void}} HostedPanel */

export default class PanelView {
    #shell
    #panel

    /** @param {import('./mobile_shell.js').default} shell @param {HostedPanel} panel */
    constructor(shell, panel) {
        this.#shell = shell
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
        // its playhead follows the song only while it is in sight
        playbackEvents.emit(EVENTS.VIEW_CHANGED, this.#shell.currentView)
    }

    leave() {
        this.#panel.hide()
        playbackEvents.emit(EVENTS.VIEW_CHANGED, this.#shell.currentView)
    }

    /** The panel listens to the model by itself. */
    sync() {}
}
