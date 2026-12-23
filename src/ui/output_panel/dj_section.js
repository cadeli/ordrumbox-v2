// src/ui/output_panel/dj_section.js
// The DJ of the Cartoon scheme: he goes through his poses while the app plays.

import { TICK } from '../../core/constants.js'

/** Poses of assets/images/dj.png, one under the other. */
const POSE_COUNT = 8
/** Both hands on the records, while nothing plays. */
const REST_POSE = 2
/** How many beats he takes to go through his poses. */
const BEATS_PER_LOOP = 2
const TICKS_PER_POSE = (BEATS_PER_LOOP * TICK) / POSE_COUNT

/**
 * @param {boolean} isRunning
 * @param {number} tick - transport position
 * @returns {number} index of the pose to show
 */
export function djPose(isRunning, tick) {
    return isRunning ? Math.floor(Math.max(0, tick) / TICKS_PER_POSE) % POSE_COUNT : REST_POSE
}

export default class DjSection {
    #editor
    #getTransport
    /** @type {HTMLElement|null} */
    #el = null
    #pose = -1

    /**
     * @param {import('../output_panel.js').default} editor
     * @param {() => {isRunning: boolean, tick: number}|null} getTransport
     */
    constructor(editor, getTransport) {
        this.#editor = editor
        this.#getTransport = getTransport
    }

    createDOM() {
        this.#el = document.createElement('div')
        this.#el.className = 'op-dj'
        this.#el.setAttribute('aria-hidden', 'true')
        this.#editor.container.appendChild(this.#el)
        this.#pose = -1
        this.update()
    }

    /** Called once per frame by the panel's animation: writes only when the pose changes. */
    update() {
        if (!this.#el) return
        const transport = this.#getTransport()
        const pose = djPose(Boolean(transport?.isRunning), transport?.tick ?? 0)
        if (pose === this.#pose) return
        this.#pose = pose
        this.#el.style.setProperty('--pose', String(pose))
    }
}
