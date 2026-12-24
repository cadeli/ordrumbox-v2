// The settings of the note picked on the wheel, a few at a time: how it sounds, when it
// plays, its repeats, its euclidean hits and its arpeggio.

import { emitNotesChanged } from '../../state/event_bus.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { NOTE_DEFAULTS, NOTE_VALUE_RANGES } from '../../core/note_schema.js'
import { getStepSpacing } from '../../core/notes.js'
import { arpShape, scaleIntervals, scaleNameOf } from '../../patterns/arp_shape.js'
import { tonalityOf } from '../../patterns/scale_fit.js'
import { applyNoteUpdates } from '../components/note_edit.js'
import { OrKnob } from '../components/or_knob.js'
import { pitchToNoteName } from '../components/ui_utils.js'
import { button, el, panText, percent, selectedTrack, setOptions, setPressed } from '../components/view_dom.js'

const asPercent = (v) => `${percent(v)}%`
/** Spacing of the repeats, in steps: eighths of a step, then whole ones. */
const spacingText = (rate) => (rate < 8 ? `${rate}/8 st` : `${getStepSpacing(rate)} st`)

const HITS = { key: 'retriggerCount', label: 'Hits' }
const RATE = { key: 'rate', label: 'Rate', format: spacingText }
const CHANCE = { key: 'arpTriggerProbability', label: 'Prob', step: 0.01, format: asPercent }

/** `id` tells apart two knobs of the same setting. */
const TABS = [
    {
        id: 'note',
        label: 'Note',
        knobs: [
            { key: 'velocity', label: 'Vel', step: 0.01 },
            { key: 'pitch', label: 'Pitch', min: -24, max: 24 },
            { key: 'pan', label: 'Pan', step: 0.01, format: panText },
            { key: 'lengthSteps', label: 'Length', max: 64, step: 0.25, scale: 'log' },
        ],
    },
    {
        id: 'trig',
        label: 'Trig',
        knobs: [
            { key: 'prob', label: 'Prob', step: 0.01, format: asPercent },
            { key: 'every', label: 'Cycle', format: (v) => `1/${v}` },
            { key: 'pos', label: 'Shift' },
        ],
    },
    { id: 'retrig', label: 'Retrig', knobs: [HITS, RATE, CHANCE] },
    {
        id: 'eucl',
        label: 'Eucl',
        knobs: [
            { key: 'euclideanFill', label: 'Pulses' },
            { key: 'euclideanRotation', label: 'Rotate' },
            { ...CHANCE, id: 'eucl-prob' },
        ],
    },
    {
        id: 'arp',
        label: 'Arp',
        knobs: [
            { ...HITS, id: 'arp-hits' },
            { ...RATE, id: 'arp-rate' },
        ],
    },
]
/** The setting that puts the marker on a tab; that of `note` always says something. */
const IS_SET = {
    note: () => false,
    trig: ({ prob, every }) => (prob ?? 1) < 1 || (every ?? 1) > 1,
    retrig: ({ retriggerCount }) => (retriggerCount ?? 1) > 1,
    eucl: ({ euclideanFill }) => (euclideanFill ?? 0) > 0,
    arp: ({ arp }) => arpShape(arp) !== null,
}

const OFF = 'off'
const DIRECTIONS = [
    { value: OFF, label: 'Off' },
    { value: 'up', label: 'Up' },
    { value: 'down', label: 'Down' },
    { value: 'updown', label: 'Up & down' },
    { value: 'random', label: 'Random' },
]
/** What an arpeggio starts with. One hit would play its first tone only. */
const FIRST_ARP = { tones: 3, retriggerCount: 4, rate: 8 }
const MAX_TONES = 12

/** @typedef {{track: import('../../model/track_schema.js').Track, note: any}} PickedNote */

export default class NoteCard {
    #shell
    #onDelete
    #onDone
    #card
    #name
    #tab = TABS[0].id
    /** @type {Map<string, HTMLButtonElement>} */
    #tabs = new Map()
    /** @type {Map<string, HTMLElement>} */
    #rows = new Map()
    /** @type {Array<{key: string, knob: OrKnob}>} */
    #knobs = []
    #direction
    #scale
    #tones
    /** What only an arpeggio that is on has. @type {HTMLElement[]} */
    #arpOnly = []
    /** @type {PickedNote|null} */
    #picked = null

    /**
     * @param {import('./mobile_shell.js').default} shell
     * @param {{onDelete: () => void, onDone: () => void}} actions
     */
    constructor(shell, { onDelete, onDone }) {
        this.#shell = shell
        this.#onDelete = onDelete
        this.#onDone = onDone
    }

    createDOM() {
        const shell = this.#shell
        this.#name = el('b', {})
        for (const { id, label, knobs } of TABS) {
            this.#tabs.set(id, button(label, { className: 'mb-key', dataset: { noteTab: id } }))
            const row = knobs.map((config) => this.#knob(config))
            this.#rows.set(id, el('div', { className: 'mb-row', dataset: { noteRow: id } }, row))
        }
        const done = button('✓', { className: 'mb-key', ariaLabel: 'Done' })
        const remove = button('Delete', { className: 'mb-key' })
        this.#rows.get('note').append(remove)
        this.#createArp(this.#rows.get('arp'))

        const tabBar = el('div', { className: 'mb-row mb-note-tabs' }, [this.#name, ...this.#tabs.values(), done])
        shell.listen(tabBar, 'click', ({ target }) => {
            const tab = target.closest('[data-note-tab]')
            if (tab) this.#open(tab.dataset.noteTab)
        })
        shell.listen(remove, 'click', this.#onDelete)
        shell.listen(done, 'click', this.#onDone)
        this.#card = el('div', { className: 'mb-note' }, [tabBar, ...this.#rows.values()])
        this.#open(this.#tab)
        return this.#card
    }

    #knob({ key, id = key, ...config }) {
        const { min, max } = NOTE_VALUE_RANGES[key]
        const knob = new OrKnob({
            ...{ min, max, step: 1, value: NOTE_DEFAULTS[key] },
            ...config,
            key: `mb-note-${id}`,
            // Shift turns a knob by tenths of a step, which a count does not have
            onChange: (value) => this.#edit({ [key]: knob.step === 1 ? Math.round(value) : value }),
        })
        this.#knobs.push({ key, knob })
        return knob.createElement()
    }

    /** @param {HTMLElement} row */
    #createArp(row) {
        this.#direction = el('select', { ariaLabel: 'Arpeggio' })
        setOptions(this.#direction, DIRECTIONS, OFF)
        this.#scale = el('select', { ariaLabel: 'Scale of the arpeggio' })
        this.#tones = new OrKnob({
            ...{ key: 'mb-note-arp-tones', label: 'Tones', min: 1, max: MAX_TONES, step: 1, value: FIRST_ARP.tones },
            onChange: (value) => this.#setTones(this.#scale.value, Math.round(value), { coalesce: true }),
        })
        const tones = this.#tones.createElement()
        this.#arpOnly = [this.#scale, tones, .../** @type {any} */ (row.children)]
        row.prepend(el('div', { className: 'mb-note-arp' }, [this.#direction, this.#scale]), tones)
        this.#shell.listen(this.#direction, 'change', () => this.#setDirection(this.#direction.value))
        this.#shell.listen(this.#scale, 'change', () =>
            this.#setTones(this.#scale.value, this.#tones.getValue(), { coalesce: false }),
        )
    }

    /** @param {string} id */
    #open(id) {
        this.#tab = id
        for (const [name, tab] of this.#tabs) setPressed(tab, name === id)
        for (const [name, row] of this.#rows) row.hidden = name !== id
    }

    /** @param {PickedNote|null} picked */
    sync(picked) {
        this.#picked = picked
        this.#card.hidden = !picked
        if (!picked) return
        const { track, note } = picked
        this.#name.textContent = pitchToNoteName(note.pitch ?? 0, track.pitch ?? 0)
        for (const { key, knob } of this.#knobs) {
            if (!knob.isAdjusting) knob.setValue(note[key] ?? NOTE_DEFAULTS[key])
        }
        for (const [id, tab] of this.#tabs) tab.classList.toggle('is-set', IS_SET[id](note))
        this.#syncArp(note)
    }

    #syncArp(note) {
        const shape = arpShape(note.arp)
        this.#direction.value = shape?.mode ?? OFF
        for (const element of this.#arpOnly) element.hidden = !shape
        if (!shape) return
        const { scales } = soundRegistry
        const scale = scaleNameOf(shape.intervals, scales, [note._arpScale, this.#patternScale])
        const names = Object.keys(scales).map((value) => ({ value, label: value }))
        setOptions(this.#scale, scale ? names : [{ value: '', label: 'Own tones' }, ...names], scale)
        if (!this.#tones.isAdjusting) this.#tones.setValue(shape.intervals.length)
    }

    get #patternScale() {
        return tonalityOf(this.#shell.pattern).scale
    }

    /** @param {string} mode */
    #setDirection(mode) {
        if (!this.#picked) return
        const { note } = this.#picked
        if (mode === OFF) return this.#edit({ arp: null }, { coalesce: false })
        const shape = arpShape(note.arp)
        if (shape) {
            return this.#edit({ arp: { intervals: shape.intervals, mode }, _arpType: mode }, { coalesce: false })
        }
        const scale = this.#patternScale
        const intervals = scaleIntervals(soundRegistry.scales[scale]?.scaleSteps, FIRST_ARP.tones)
        const { retriggerCount, rate } = FIRST_ARP
        const repeats = (note.retriggerCount ?? 1) > 1 ? {} : { retriggerCount, rate }
        this.#edit({ arp: { intervals, mode }, _arpType: mode, _arpScale: scale, ...repeats }, { coalesce: false })
    }

    /** @param {string} name '' for tones that are of no scale: that of the pattern replaces them */
    #setTones(name, count, options) {
        const shape = arpShape(this.#picked?.note.arp)
        if (!shape) return
        const scale = name || this.#patternScale
        const intervals = scaleIntervals(soundRegistry.scales[scale]?.scaleSteps, count)
        this.#edit({ arp: { intervals, mode: shape.mode }, _arpScale: scale }, options)
    }

    /** @param {Record<string, any>} updates @param {{coalesce?: boolean}} [options] */
    #edit(updates, options) {
        if (!this.#picked) return
        const { track, note } = this.#picked
        const { registry } = this.#shell
        const { trackIdx } = selectedTrack()
        if (applyNoteUpdates({ registry, track, trackIdx, note, updates, ...options })) emitNotesChanged(track)
    }
}
