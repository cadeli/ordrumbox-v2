// src/ui/song_view/song_edits.js
// What the Song view does to the song, each in one undo step.

import { appState } from '../../state/app_state.js'
import { showToast } from '../../core/notify.js'
import { clamp } from '../../core/numbers.js'
import { songContentMeasures } from '../../model/song_schema.js'
import { lineStroke, paintSteps } from '../../patterns/automation_edit.js'
import { automationTarget } from '../../patterns/automation_targets.js'
import {
    clipEnd,
    deleteMeasures,
    insertMeasures,
    repeatMeasures,
    splitClip,
    changedClip,
} from '../../patterns/song_arrange.js'
import { moveRow, songRows, toggleRow } from '../../patterns/song_rows.js'
import { buildFinish, surpriseBreak, swapParts } from '../../patterns/song_shake.js'

/**
 * @typedef {import('../../model/song_schema.js').SongClip} SongClip
 * @typedef {import('../../model/automation_schema.js').AutomationLane} AutomationLane
 */

const measuresLabel = ({ first, end }) => (end - first === 1 ? `measure ${end}` : `measures ${first + 1}-${end}`)

const plural = (clips) => (clips.length === 1 ? 'clip' : `${clips.length} clips`)

/** Length of what is selected, in whole measures. @param {SongClip[]} clips */
function extentOf(clips) {
    const first = Math.min(...clips.map(({ startMeasure }) => startMeasure))
    return { first, end: Math.ceil(Math.max(...clips.map(clipEnd))) }
}

/** The lanes with one of them changed: always a new list, see cmd.editSong(). */
const withLane = (song, idx, changes) => song.automations.map((lane, i) => (i === idx ? { ...lane, ...changes } : lane))

export default class SongEdits {
    #view

    /** @param {import('./song_view.js').default} view */
    constructor(view) {
        this.#view = view
    }

    get #cmd() {
        return this.#view.shell.cmd
    }

    /** @template T @param {string} desc @param {(song: import('../../model/song_schema.js').Song) => T} edit @returns {T} */
    #edit(desc, edit) {
        return this.#cmd.editSong(desc, edit)
    }

    // ── Clips ──

    /** @param {string} patternId @param {number} measure */
    addPattern(patternId, measure) {
        const clip = this.#cmd.addPatternAtMeasure(patternId, Math.floor(measure))
        if (!clip) return
        this.#view.selection.select([clip])
        // a pattern the song did not play yet may have no sound
        void this.#view.shell.seq.prepareSong()
    }

    /** @param {SongClip[]} clips @param {number} by measures */
    moveClips(clips, by) {
        if (clips.length === 0) return
        const shift = Math.max(by, -extentOf(clips).first)
        this.#edit(`Move ${plural(clips)}`, () => {
            for (const clip of clips) clip.startMeasure += shift
        })
    }

    /** @param {SongClip} clip @param {number} measureCount */
    stretchClip(clip, measureCount) {
        this.#edit('Change the length of a clip', () => {
            clip.measureCount = measureCount
        })
    }

    /** @param {SongClip[]} clips @param {number} energy */
    setEnergy(clips, energy) {
        this.#edit(`Energy of ${plural(clips)}`, () => {
            for (const clip of clips) {
                if (energy) clip.energy = energy
                else delete clip.energy
            }
        })
    }

    /** @param {SongClip[]} clips */
    removeClips(clips) {
        if (clips.length === 0) return
        this.#edit(`Delete ${plural(clips)}`, (song) => {
            song.clips = song.clips.filter((clip) => !clips.includes(clip))
        })
    }

    /** The clips again, right after them. @param {SongClip[]} clips */
    repeatClips(clips) {
        if (clips.length === 0) return
        const { first, end } = extentOf(clips)
        this.#addCopies(`Repeat ${plural(clips)}`, clips, end - first)
    }

    /** @param {number} measure */
    paste(measure) {
        const { copied } = this.#view.selection
        if (copied.length > 0) this.#addCopies(`Paste ${plural(copied)}`, copied, Math.floor(measure))
    }

    #addCopies(desc, clips, shift) {
        const ids = new Set(appState.patterns.map(({ id }) => id))
        const copies = clips
            .filter(({ pattern }) => ids.has(pattern))
            .map((clip) => changedClip(clip, { startMeasure: clip.startMeasure + shift }))
        this.#edit(desc, (song) => {
            song.clips = [...song.clips, ...copies]
        })
        this.#view.selection.select(copies)
        void this.#view.shell.seq.prepareSong()
    }

    /** @param {SongClip} clip @param {number} measure */
    splitClip(clip, measure) {
        this.#edit(`Split a clip at measure ${measure + 1}`, (song) => splitClip(song, clip, measure))
    }

    // ── Measures ──

    /** @param {number} at */
    insertMeasure(at) {
        this.#edit(`Insert a measure at ${at + 1}`, (song) => insertMeasures(song, at))
    }

    /** @param {{first: number, end: number}} measures */
    deleteMeasures(measures) {
        this.#edit(`Delete ${measuresLabel(measures)}`, (song) => deleteMeasures(song, measures))
    }

    /** @param {{first: number, end: number}} measures */
    repeatMeasures(measures) {
        this.#edit(`Repeat ${measuresLabel(measures)}`, (song) => repeatMeasures(song, measures))
    }

    swapParts() {
        const parts = this.#edit('Swap two parts', swapParts)
        showToast(
            parts
                ? `Swapped ${measuresLabel(parts[0])} and ${measuresLabel(parts[1])}`
                : 'The song needs two different parts to swap',
            'info',
        )
    }

    surpriseBreak() {
        const measures = this.#edit('Add a break', surpriseBreak)
        showToast(measures ? `A break at ${measuresLabel(measures)}` : 'No room left for a break', 'info')
    }

    buildFinish() {
        const measures = this.#edit('A bigger finish', buildFinish)
        showToast(
            measures ? `A bigger finish over ${measuresLabel(measures)}` : 'The finish is as big as it gets',
            'info',
        )
    }

    // ── Rows ──

    /** @param {string} patternId @param {import('../../patterns/song_rows.js').RowSwitch} key */
    toggleRow(patternId, key) {
        this.#edit(key === 'soloRows' ? 'Solo a row' : 'Mute a row', (song) => toggleRow(song, patternId, key))
    }

    /** @param {string} patternId @param {number} toIdx */
    moveRow(patternId, toIdx) {
        this.#edit('Move a row', (song) => {
            const lastIdx = songRows(song, appState.patterns).length - 1
            moveRow(song, appState.patterns, patternId, clamp(toIdx, 0, lastIdx))
        })
    }

    /** @param {string} patternId */
    removeRow(patternId) {
        this.#cmd.removePatternClips(patternId)
    }

    // ── Lanes ──

    /** @param {string} instrument @param {string} target */
    addLane(instrument, target) {
        // a level needs two rows to be drawn by hand
        const rows = automationTarget(target).isSwitch ? {} : { rows: 2 }
        this.#edit(`Automate ${instrument}`, (song) => {
            song.automations = [...(song.automations ?? []), { instrument, target, ...rows, points: [] }]
        })
    }

    /** @param {number} idx @param {string} desc @param {Partial<AutomationLane>} changes */
    changeLane(idx, desc, changes) {
        this.#edit(desc, (song) => {
            song.automations = withLane(song, idx, changes)
        })
    }

    /** @param {number} idx @param {number} step @param {number|null} value null erases it */
    setLaneStep(idx, step, value) {
        const { points } = this.#view.song.automations[idx]
        const stroke = value === null ? () => null : lineStroke(step, value, step, value)
        this.changeLane(idx, value === null ? 'Erase a step' : 'Set a step', {
            points: paintSteps(points, step, step, stroke),
        })
    }

    /** @param {number} idx @param {number} by */
    moveLane(idx, by) {
        this.#edit('Move a lane', (song) => {
            const lanes = [...song.automations]
            const [lane] = lanes.splice(idx, 1)
            lanes.splice(idx + by, 0, lane)
            song.automations = lanes
        })
    }

    /** @param {number} [idx] every lane without it */
    removeLane(idx) {
        this.#edit(idx === undefined ? 'Delete all lanes' : 'Delete a lane', (song) => {
            const lanes = idx === undefined ? [] : song.automations.filter((_, i) => i !== idx)
            if (lanes.length > 0) song.automations = lanes
            else delete song.automations
        })
    }

    // ── Loop: a way to listen, not part of the song ──

    /** @param {number} first @param {number} end */
    setLoop(first, end) {
        this.#view.shell.seq.setSongLoop({ first: Math.min(first, end), end: Math.max(first, end), isOn: true })
        this.#view.sync()
    }

    clearLoop() {
        this.#view.shell.seq.setSongLoop(null)
        this.#view.sync()
    }

    /** On or off; the first time, over the clips selected, else over four measures from the cursor. */
    toggleLoop() {
        const { seq } = this.#view.shell
        const loop = seq.songLoop
        if (loop) {
            seq.setSongLoop({ ...loop, isOn: !loop.isOn })
            this.#view.sync()
            return
        }
        const { clips } = this.#view.selection
        const { cursorMeasure, song } = this.#view
        if (!song) return
        const end = Math.max(1, Math.ceil(songContentMeasures(song)))
        const from = Math.min(Math.floor(cursorMeasure), end - 1)
        const measures = clips.length > 0 ? extentOf(clips) : { first: from, end: Math.min(from + 4, end) }
        this.setLoop(measures.first, measures.end)
    }
}
