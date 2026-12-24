/**
 * Shared UI utilities — single source of truth for small helpers
 * used across multiple UI components.
 */

import { clamp } from '../../core/numbers.js'
import { NOTE_NAMES } from '../../core/note_names.js'

/**
 * Prompt the user for a numeric value, returning the clamped result or null if cancelled.
 * @param {string} label  - display name for the input
 * @param {number} min    - minimum allowed value
 * @param {number} max    - maximum allowed value
 * @param {number} current - default value to show
 * @param {string} [unit] - optional unit suffix
 * @param {(num: number) => number} [clampFn] - optional custom clamp; defaults to Math.min/max
 * @returns {number|null}
 */
export function promptNumericInput(label, min, max, current, unit, clampFn) {
    const title = `Enter value for ${label} (${min}–${max}${unit ? ' ' + unit : ''}):`
    const raw = window.prompt(title, String(current))
    if (raw === null || raw.trim() === '') return null
    const num = parseFloat(raw)
    if (Number.isNaN(num)) return null
    return clampFn ? clampFn(num) : clamp(num, min, max)
}

/**
 * Format a number to at most 2 decimal places.
 * @param {number} v
 * @returns {number}
 */
export const fmt = (v) => parseFloat(Number(v).toFixed(2))

/**
 * Escape HTML special characters to prevent XSS in template literals.
 * @param {*} value
 * @returns {string}
 */
export function escapeHtml(value) {
    const str = String(value ?? '')
    return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * Convert a MIDI note number to a human-readable name (e.g. 60 → "C4").
 * @param {number} pitch    - pitch relative to base MIDI 60
 * @param {number} [trackPitch=0] - additional pitch offset from track
 * @returns {string}
 */
export function pitchToNoteName(pitch, trackPitch = 0) {
    const baseMidi = 60
    const midiNote = baseMidi + trackPitch + pitch
    const noteIdx = ((midiNote % 12) + 12) % 12
    const octave = Math.floor(midiNote / 12) - 1
    return `${NOTE_NAMES[noteIdx]}${octave}`
}

/**
 * Compute the MIDI note number from pitch and track pitch offset.
 * @param {number} pitch - pitch relative to base MIDI 60
 * @param {number} [trackPitch=0] - additional pitch offset from track
 * @returns {number}
 */
export function pitchToMidi(pitch, trackPitch = 0) {
    return 60 + trackPitch + pitch
}

/**
 * Build a detailed tooltip string for a note, including MIDI number and properties.
 * @param {Object} note
 * @param {number} trackPitch
 * @returns {string}
 */
export function formatNoteTooltip(note, trackPitch = 0) {
    const pitch = note.pitch ?? 0
    const midiNote = pitchToMidi(pitch, trackPitch)
    const name = pitchToNoteName(pitch, trackPitch)

    const parts = [`${name}  MIDI ${midiNote}`]

    const vel = note.velocity ?? 0.8
    if (vel !== 0.8) parts.push(`vel:${fmt(vel)}`)

    const prob = note.prob ?? 1
    if (prob !== 1) parts.push(`prob:${fmt(prob)}`)

    const every = note.every ?? 1
    if (every !== 1) parts.push(`every:${every}`)

    const retriggerCount = note.retriggerCount ?? 1
    if (retriggerCount !== 1) parts.push(`retrig:${retriggerCount}`)

    const arp = note.arp
    if (arp && Array.isArray(arp) && arp.length >= 2) {
        parts.push(`arp:[${arp.join(',')}]`)
    } else if (
        arp &&
        typeof arp === 'object' &&
        !Array.isArray(arp) &&
        Array.isArray(arp.intervals) &&
        arp.intervals.length >= 2
    ) {
        parts.push(`arp:[${arp.intervals.join(',')}]`)
    }

    const arpTriggerProb = note.arpTriggerProbability ?? 1
    if (arpTriggerProb !== 1) parts.push(`arpProb:${fmt(arpTriggerProb)}`)

    const euclideanFill = note.euclideanFill ?? 0
    if (euclideanFill > 0) {
        const rotation = note.euclideanRotation ?? 0
        parts.push(rotation ? `eucl:${euclideanFill}@${rotation}` : `eucl:${euclideanFill}`)
    }

    const rate = note.rate ?? 1
    if (rate !== 1) parts.push(`rate:${fmt(rate)}`)

    const pan = note.pan ?? 0
    if (pan !== 0) parts.push(`pan:${fmt(pan)}`)

    return parts.join('  ')
}

// ─── Panel helpers ──────────────────────────────────────────────────────────

export function injectUiCss() {
    if (document.getElementById('ui-styles')) return
    const link = document.createElement('link')
    link.id = 'ui-styles'
    link.rel = 'stylesheet'
    link.href = new URL('../styles.css', import.meta.url).href
    document.head.appendChild(link)
}

/**
 * View name, as a key of VIEW_DEFS (src/ui/view_manager.js).
 * @typedef {'synth' | 'edit' | 'proll' | 'song' | 'shell'} ViewName
 */
