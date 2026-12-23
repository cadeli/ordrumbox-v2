// src/core/text_entry.js
// Tells the global key handlers when a key belongs to the focused field.

const TEXT_INPUT_TYPES = /^(text|search|password|email|url|tel|number)$/i

/**
 * True when the event target is a field the user types into, so a shortcut
 * must leave the key alone.
 * @param {EventTarget|null} target
 * @returns {boolean}
 */
export function isTextEntry(target) {
    const el = /** @type {(HTMLElement & {type?: string})|null} */ (target)
    if (!el) return false
    if (el.tagName === 'TEXTAREA' || el.isContentEditable) return true
    return el.tagName === 'INPUT' && TEXT_INPUT_TYPES.test(el.type ?? 'text')
}
