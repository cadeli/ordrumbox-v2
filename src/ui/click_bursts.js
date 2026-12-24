/**
 * Click bursts — every click answers with a colored ring (see styles.css .click-burst).
 *
 * Pure DOM + CSS: the element is pointer-events:none and removed after its
 * animation, so it never interferes with hit testing, layout or drag flows.
 */

import { pickRandom } from '../core/random.js'

const BURST_CLASS = 'click-burst'
const COLORS = ['--toy-pink', '--toy-cyan', '--toy-yellow', '--toy-violet', '--toy-orange', '--toy-lime']
const MAX_ACTIVE = 14
const LIFETIME_MS = 700

let active = 0
let installed = false

/** @param {number} x @param {number} y */
function spawn(x, y) {
    if (active >= MAX_ACTIVE) return
    const el = document.createElement('div')
    el.className = BURST_CLASS
    el.style.setProperty('--burst-color', `var(${pickRandom(COLORS)})`)
    el.style.left = `${Math.round(x)}px`
    el.style.top = `${Math.round(y)}px`

    document.body.appendChild(el)
    active++
    setTimeout(() => {
        el.remove()
        active--
    }, LIFETIME_MS)
}

/** @param {PointerEvent} event */
function onPointerDown(event) {
    try {
        spawn(event.clientX, event.clientY)
    } catch {
        active = 0
    }
}
/** Registers the global pointer listener once. Safe to call repeatedly. */
export function initClickBursts() {
    if (installed || typeof document === 'undefined') return
    installed = true
    document.addEventListener('pointerdown', onPointerDown, { passive: true })
}
