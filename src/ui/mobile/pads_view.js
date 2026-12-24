// One pad per track, to play by hand, with its mute and solo keys.

import { playbackEvents, emitTrackChanged } from '../../state/event_bus.js'
import { EVENTS } from '../../core/events.js'
import { hasAnySolo, shouldTrackPlay } from '../../core/tracks.js'
import {
    addTrackSelect,
    button,
    el,
    face,
    hueOf,
    selectedTrack,
    setPressed,
    slotsSignature,
    trackSlots,
} from '../components/view_dom.js'

/** Above this level a track is heard, and its face awake. */
const AWAKE_LEVEL = 0.01
const HIT_MS = 130

export default class PadsView {
    #shell
    #grid
    #reset
    #signature = ''
    /** @type {ReturnType<typeof trackSlots>} */
    #slots = []

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
    }

    createDOM() {
        const shell = this.#shell
        this.#grid = el('div', { className: 'mb-pad-grid' })
        this.#reset = button('Everyone plays', { className: 'mb-key' })

        shell.listen(this.#grid, 'pointerdown', (event) => {
            const pad = /** @type {HTMLElement|null} */ (event.target.closest('.mb-pad'))
            if (!pad) return
            const trackIdx = Number(pad.dataset.track)
            void shell.seq.simpleBeep(trackIdx)
            this.#hit(pad)
            shell.selectTrack(trackIdx)
        })
        // a pad has the focus of a keyboard too
        shell.listen(this.#grid, 'keydown', (event) => {
            const { key, target, repeat } = /** @type {KeyboardEvent} */ (event)
            const pad = /** @type {HTMLElement} */ (target).closest('.mb-pad')
            if (!pad || repeat || key !== 'Enter') return
            void shell.seq.simpleBeep(Number(/** @type {HTMLElement} */ (pad).dataset.track))
        })
        shell.listen(this.#grid, 'click', (event) => {
            const key = /** @type {HTMLElement|null} */ (event.target.closest('[data-switch]'))
            if (key) this.#toggle(Number(key.dataset.track), key.dataset.switch)
        })
        shell.listen(this.#reset, 'click', () => this.#unmuteAll())
        shell.sub(playbackEvents, EVENTS.NOTE_TRIGGER, (data) => this.#onNote(data))
        return el('div', {}, [this.#grid, this.#reset])
    }

    sync() {
        const { tracks, trackIdx } = selectedTrack()
        this.#slots = trackSlots()
        const signature = slotsSignature(this.#slots)
        if (signature !== this.#signature) {
            this.#signature = signature
            this.#grid.replaceChildren(
                ...this.#slots.map((slot) =>
                    slot ? this.#cell(slot.track, slot.trackIdx) : addTrackSelect('mb-free'),
                ),
            )
        }
        const anySolo = hasAnySolo(tracks)
        ;[...this.#grid.children].forEach((cell, i) => {
            if (!this.#slots[i]) return
            const { track, trackIdx: place } = this.#slots[i]
            cell.classList.toggle('is-muted', !shouldTrackPlay(track, anySolo))
            cell.classList.toggle('is-selected', place === trackIdx)
            setPressed(cell.querySelector('[data-switch="mute"]'), Boolean(track.mute))
            setPressed(cell.querySelector('[data-switch="solo"]'), Boolean(track.solo))
        })
        this.#reset.disabled = !tracks.some(({ mute, solo }) => mute || solo)
    }

    frame() {
        ;[...this.#grid.children].forEach((cell, i) => {
            const slot = this.#slots[i]
            const level = this.#shell.isRunning && slot ? this.#shell.levelOf(slot.track.name) : 0
            cell.classList.toggle('is-awake', level > AWAKE_LEVEL)
        })
    }

    #cell({ name }, i) {
        const dataset = { track: String(i) }
        const pad = button('', { className: 'mb-pad', dataset, ariaLabel: `Play ${name}` })
        pad.append(face(name), el('span', { textContent: name }))
        const key = (label, what) =>
            button(label, { className: 'mb-key', dataset: { ...dataset, switch: what }, ariaLabel: `${what} ${name}` })
        return el('div', { className: 'mb-pad-cell', dataset: { hue: hueOf(i) } }, [
            pad,
            el('div', { className: 'mb-pad-keys' }, [key('Mute', 'mute'), key('Solo', 'solo')]),
        ])
    }

    /** @param {HTMLElement} pad */
    #hit(pad) {
        pad.classList.add('is-hit')
        setTimeout(() => pad.classList.remove('is-hit'), HIT_MS)
    }

    /** @param {{trackIdx?: number}} [data] */
    #onNote({ trackIdx } = {}) {
        if (this.#shell.currentView !== 'pads') return
        const pad = this.#grid.querySelector(`.mb-pad[data-track="${trackIdx}"]`)
        if (pad) this.#hit(pad)
    }

    /** @param {number} trackIdx @param {string} what 'mute' or 'solo' */
    #toggle(trackIdx, what) {
        const track = selectedTrack().tracks[trackIdx]
        if (!track) return
        this.#shell.cmd.updateTrack(track, { [what]: !track[what] }, { desc: `${what} ${track.name}` })
        emitTrackChanged(track)
    }

    #unmuteAll() {
        const changed = selectedTrack().tracks.filter(({ mute, solo }) => mute || solo)
        const { cmd } = this.#shell
        cmd.recordTransaction('Everyone plays', () => {
            for (const track of changed) cmd.updateTrack(track, { mute: false, solo: false })
        })
        playbackEvents.batch(() => changed.forEach((track) => emitTrackChanged(track)))
    }
}
