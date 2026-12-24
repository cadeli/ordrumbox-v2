// src/ui/toolbar/overflow_menu.js
// Overflow menu: tools and about.

import { playbackEvents } from '../../state/event_bus.js'
import { EVENTS } from '../../core/events.js'
import { Lifecycle } from '../../core/lifecycle.js'

export default class OverflowMenu {
    /** Owns every listener bound through #life — released by destroy(). */
    #life = new Lifecycle()
    /** @type {HTMLButtonElement} */
    #toolsBtn
    /** @type {HTMLButtonElement} */
    #aboutBtn

    get toolsBtn() {
        return this.#toolsBtn
    }

    get aboutBtn() {
        return this.#aboutBtn
    }

    /** Releases every DOM listener bound through listen(). */
    destroy() {
        this.#life.destroy()
    }

    createDOM() {
        this.#toolsBtn = document.createElement('button')
        this.#toolsBtn.className = 'tb-tools'
        this.#toolsBtn.textContent = '⚙'
        this.#toolsBtn.title = 'Tools'

        this.#aboutBtn = document.createElement('button')
        this.#aboutBtn.className = 'tb-about'
        this.#aboutBtn.textContent = '⋮'
        this.#aboutBtn.title = 'About'

        return {
            toolsBtn: this.#toolsBtn,
            aboutBtn: this.#aboutBtn,
        }
    }

    bindEvents() {
        // Fresh signal if this is a re-init cycle after destroy().
        this.#life.reset()

        this.#life.listen(this.#toolsBtn, 'click', () => {
            playbackEvents.emit(EVENTS.TOOLS_TOGGLE, true)
        })

        this.#life.listen(this.#aboutBtn, 'click', () => {
            playbackEvents.emit(EVENTS.ABOUT_TOGGLE, true)
        })
    }
}
