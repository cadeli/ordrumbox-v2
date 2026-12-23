// Messages to the user, from any layer. What displays them is ui/toast.js, which
// registers itself; without it (Node, tests) they are dropped.

/**
 * @typedef {'info'|'success'|'error'|'warning'} ToastType
 * @typedef {object} ToastOptions
 * @property {Array<{label:string, onClick:Function}>} [actions] - action buttons (disables auto-dismiss)
 * @property {boolean} [dismissible] - show a × close button (disables auto-dismiss)
 * @property {number} [duration] - auto-dismiss delay in ms (overrides the type default)
 */

/** @type {((message: string, type: ToastType, options: ToastOptions) => void)|null} */
let toastRenderer = null

/** @param {(message: string, type: ToastType, options: ToastOptions) => void} renderer */
export function setToastRenderer(renderer) {
    toastRenderer = renderer
}

/**
 * Shows a toast notification.
 * @param {string} message - text to display
 * @param {ToastType} [type]
 * @param {ToastOptions} [options]
 */
export function showToast(message, type = 'info', options = {}) {
    toastRenderer?.(message, type, options)
}

/**
 * Keys already reported in this session — a degraded path that fires per tick
 * or per note must not spam the user with identical toasts.
 * @type {Set<string>}
 */
const reportedOnce = new Set()

/**
 * Single user-visible channel for degraded/failed paths.
 *
 * Production builds drop `console.*` (vite.config.js `drop_console`), so a
 * logger call alone is invisible to users: every "keep playing but something is
 * wrong" branch must go through here instead.
 *
 * @param {string} context   stable identifier, used as dedup key (e.g. 'Mixer.worklet')
 * @param {string} message   user-facing text (no technical detail)
 * @param {Object} [options]
 * @param {'info'|'success'|'error'|'warning'} [options.type]       default 'warning'
 * @param {boolean} [options.once]      report only the first time per session (default true)
 * @param {Error} [options.cause]       logged for developers (dev builds only)
 * @param {Array<{label:string, onClick:Function}>} [options.actions]
 * @returns {boolean} true when a report was actually emitted
 */
export function reportUserError(context, message, options = {}) {
    const { type = 'warning', once = true, cause, actions } = options
    if (once) {
        if (reportedOnce.has(context)) return false
        reportedOnce.add(context)
    }
    if (cause && import.meta.env?.MODE !== 'production') {
        console.warn(`[${context}]`, cause)
    }
    showToast(message, type, actions ? { actions } : {})
    return true
}

/** Test helper: forget which contexts were already reported. */
export function resetUserErrorReports() {
    reportedOnce.clear()
}
