// src/ui/toast.js
// Displays the messages of core/notify.js. main.js imports it before the services,
// so that no message is lost.

import { setToastRenderer } from '../core/notify.js'

const CONTAINER_ID = 'odbox-toast-container'

const TOAST_STYLES = {
    info: { bg: 'var(--surface)', border: 'var(--line)' },
    success: { bg: 'var(--bg-success)', border: 'var(--color-success)' },
    error: { bg: 'var(--bg)', border: 'var(--color-danger)' },
    warning: { bg: 'var(--bg)', border: 'var(--color-warning)' },
}

const DURATIONS = { info: 3000, success: 3000, error: 4500, warning: 3500 }
const DISMISS_FADE_MS = 250

function ensureContainer() {
    let c = document.getElementById(CONTAINER_ID)
    if (c) return c
    c = document.createElement('div')
    c.id = CONTAINER_ID
    // Bottom-centre band, full width so it can never fall outside the window:
    // the stack grows upward from the bottom edge (the page never scrolls) and
    // clampStack() drops the oldest toast if it would reach the top of the view.
    c.style.cssText = `
        position:fixed; left:0; right:0;
        bottom:calc(20px + env(safe-area-inset-bottom, 0px) + var(--toast-bottom-offset, 0px));
        z-index:var(--z-toast);
        display:flex; flex-direction:column-reverse; align-items:center; gap:8px;
        padding-inline:16px;
        pointer-events:none; font-family:var(--font);
    `
    document.body.appendChild(c)
    ensureStyles()
    return c
}

/**
 * Keeps the toast stack inside the viewport: toasts are appended upward from
 * the bottom edge and the page cannot scroll, so a long stack would leave the
 * top of the window. Drops the oldest toasts (bottom of the column) until the
 * remaining ones fit.
 * @param {HTMLElement} container
 */
function clampStack(container) {
    const offset = parseFloat(getComputedStyle(container).bottom) || 20
    const maxHeight = Math.max(120, window.innerHeight - offset - 16)
    let guard = 0
    while (container.childElementCount > 1 && container.getBoundingClientRect().height > maxHeight && guard++ < 30) {
        container.firstElementChild.remove()
    }
}

function ensureStyles() {
    if (document.getElementById('odbox-toast-keyframes')) return
    const s = document.createElement('style')
    s.id = 'odbox-toast-keyframes'
    s.textContent = `@keyframes odbox-toast-in{from{transform:translateY(40px);opacity:0}to{transform:translateY(0);opacity:1}}`
    document.head.appendChild(s)
}

/**
 * @param {string} message
 * @param {import('../core/notify.js').ToastType} type
 * @param {import('../core/notify.js').ToastOptions} options
 */
function renderToast(message, type, options) {
    const { actions, dismissible, duration } = options
    const container = ensureContainer()
    const { bg, border } = TOAST_STYLES[type] ?? TOAST_STYLES.info

    const el = document.createElement('div')
    el.style.cssText = `
        background:${bg}; color:var(--text); padding:12px 20px;
        border-radius:8px; border:1px solid ${border};
        box-shadow:0 4px 12px var(--toast-shadow);
        pointer-events:auto; width:480px; max-width:100%;
        box-sizing:border-box; word-break:break-word;
        display:flex; align-items:center; gap:12px;
        animation:odbox-toast-in 0.3s ease-out;
        font-size:var(--fs-base);
    `

    const msgSpan = document.createElement('span')
    msgSpan.style.flex = '1'
    // Multi-line messages (undo/redo reports) keep their newlines; single-line
    // toasts contain no \n so this is a no-op for them.
    msgSpan.style.whiteSpace = 'pre-line'
    msgSpan.textContent = message
    el.appendChild(msgSpan)

    if (actions) {
        for (const { label, onClick } of actions) {
            const btn = document.createElement('button')
            btn.textContent = label
            btn.style.cssText = `
                background:var(--accent); color:var(--text); border:1px solid var(--line);
                padding:6px 14px; border-radius:4px; cursor:pointer;
                font-weight:600; font-size:var(--fs-sm); white-space:nowrap;
            `
            btn.addEventListener('click', () => {
                onClick()
                dismiss()
            })
            el.appendChild(btn)
        }
    }

    if (dismissible) {
        const closeBtn = document.createElement('button')
        closeBtn.textContent = '\u00d7'
        closeBtn.style.cssText = `
                background:transparent; color:var(--muted); border:none;
            cursor:pointer; font-size:18px; padding:0 4px; line-height:1;
        `
        closeBtn.addEventListener('click', dismiss)
        el.appendChild(closeBtn)
    }

    container.appendChild(el)
    clampStack(container)

    /** @type {ReturnType<typeof setTimeout> | null} */
    let dismissTimer = null
    function dismiss() {
        if (dismissTimer) {
            clearTimeout(dismissTimer)
            dismissTimer = null
        }
        el.style.transition = 'opacity 0.25s'
        el.style.opacity = '0'
        // no timer handle: a second dismiss is harmless (remove on a detached node is a no-op)
        setTimeout(() => el.remove(), DISMISS_FADE_MS)
    }

    if (!actions && !dismissible) {
        dismissTimer = setTimeout(dismiss, duration ?? DURATIONS[type] ?? DURATIONS.info)
    }
}

setToastRenderer(renderToast)
