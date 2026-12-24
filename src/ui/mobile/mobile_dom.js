// Small DOM helpers shared by the mobile views.

import { characterOf } from '../components/character.js'
import { TRACK_COUNT } from '../../core/constants.js'
import { TRACK_KINDS } from '../../core/drum_taxonomy.js'
import { getTracksArray, shownTrackIdxs } from '../../core/tracks.js'
import { appState } from '../../state/app_state.js'

/** Track colors of cartoon.css, given in turn. */
const HUE_COUNT = 10

/**
 * @param {string} tag
 * @param {Record<string, any>} [props] DOM properties; `dataset` and `aria` are maps
 * @param {Array<Node|string|null>} [children]
 * @returns {any} the element
 */
export function el(tag, { dataset = {}, aria = {}, ...props } = {}, children = []) {
    const element = document.createElement(tag)
    Object.assign(element, props)
    Object.assign(element.dataset, dataset)
    for (const [name, value] of Object.entries(aria)) element.setAttribute(`aria-${name}`, String(value))
    element.append(...children.filter((child) => child !== null))
    return element
}

/** @param {string} label @param {Record<string, any>} [props] @returns {HTMLButtonElement} */
export const button = (label, props = {}) => el('button', { type: 'button', textContent: label, ...props })

/** @param {string} title @param {Array<Node|null>} children @param {string} [className] */
export const card = (title, children, className = '') =>
    el('section', { className: `mb-card ${className}`.trim() }, [el('h2', { textContent: title }), ...children])

/** The face of an instrument. @param {string} trackName */
export const face = (trackName) =>
    el('span', { className: 'mb-face', dataset: { character: characterOf(trackName) }, aria: { hidden: true } }, [
        el('i'),
    ])

/** The color a track has in every view. @param {number} trackIdx */
export const hueOf = (trackIdx) => String(trackIdx % HUE_COUNT)

/** @returns {{track: import('../../model/track_schema.js').Track|null, trackIdx: number, tracks: Array<any>}} */
export function selectedTrack() {
    const tracks = getTracksArray(appState.selectedPattern ?? {})
    const wantedIdx = Math.min(appState.selectedTrackIdx ?? 0, Math.max(0, tracks.length - 1))
    const shown = shownTrackIdxs(tracks, wantedIdx)
    const trackIdx = shown.includes(wantedIdx) ? wantedIdx : (shown[0] ?? 0)
    return { track: tracks[trackIdx] ?? null, trackIdx, tracks }
}

/**
 * What the views lay out: the tracks shown with their place in the pattern, then `null`
 * for each slot still free.
 * @returns {Array<{track: any, trackIdx: number}|null>}
 */
export function trackSlots() {
    const { tracks, trackIdx: selectedIdx } = selectedTrack()
    const slots = shownTrackIdxs(tracks, selectedIdx).map((trackIdx) => ({ track: tracks[trackIdx], trackIdx }))
    return [...slots, ...Array(Math.max(0, TRACK_COUNT - slots.length)).fill(null)]
}

/** Tells whether slots must be laid out again. @param {Array<{track: any, trackIdx: number}|null>} slots */
export const slotsSignature = (slots) => JSON.stringify(slots.map((slot) => slot && [slot.track.name, slot.trackIdx]))

export const INSTRUMENTS = [...Object.keys(TRACK_KINDS), 'BASS', 'PIANO', 'ORGAN', 'PERC']

/** The list of instruments that adds a track. @param {string} [className] */
export function addTrackSelect(className = '') {
    const select = el('select', { className: `mb-add ${className}`.trim(), ariaLabel: 'Add a track' })
    setOptions(select, [{ value: '', label: '+' }, ...INSTRUMENTS.map((value) => ({ value, label: value }))], '')
    return select
}

/** Fills a select, keeping it as it is when it already says the same. */
export function setOptions(select, options, current) {
    const signature = JSON.stringify(options)
    if (select._signature !== signature) {
        select._signature = signature
        const optionOf = ({ value, label }) => new Option(label, value)
        select.replaceChildren(
            ...options.map((entry) =>
                entry.options ? el('optgroup', { label: entry.label }, entry.options.map(optionOf)) : optionOf(entry),
            ),
        )
    }
    select.value = current
}

/** @param {number} value 0 to 1 */
export const percent = (value) => String(Math.round(value * 100))

/** @param {number} value -1 (left) to 1 (right) */
export const panText = (value) =>
    Math.abs(value) < 0.005 ? 'C' : `${value < 0 ? 'L' : 'R'}${percent(Math.abs(value))}`

/** Marks a two-state button. @param {HTMLElement} element @param {boolean} isOn */
export function setPressed(element, isOn) {
    element.classList.toggle('active', isOn)
    element.setAttribute('aria-pressed', String(isOn))
}
