// src/ui/song_view/song_gestures.js
// The mouse on the song. A drag shows what it would do, and does it on release, in one
// undo step: until then the song is as it was.

import { clamp } from '../../core/numbers.js'
import { BEATS_PER_MEASURE, measuresForPattern } from '../../model/song_schema.js'
import {
    heldValueAt,
    LANE_STEPS_PER_MEASURE,
    lineStroke,
    paintSteps,
    segmentAt,
} from '../../patterns/automation_edit.js'
import { automationTarget, isOn } from '../../patterns/automation_targets.js'
import { hillAt, pulledEnergy } from './song_hills.js'
import { HILLS_HEIGHT, ROW_INSET } from './song_layout.js'

/** How far the pointer goes before a press is a drag. */
const DRAG_START = 4
/** From this close, the pointer takes a loop's end, a clip's edge or a lane's line. */
const GRAB = 6

/**
 * What a drag shows meanwhile.
 * @typedef {object} SongPreview
 * @property {Map<any, {startMeasure?: number, measureCount?: number, energy?: number}>} [clips]
 * @property {{idx: number, points: any[]}} [lane]
 * @property {{left: number, right: number, top: number, bottom: number}} [lasso]
 * @property {{first: number, end: number, isOn: boolean}} [loop]
 */

/**
 * @typedef {object} Drag
 * @property {(event: PointerEvent, delta: {x: number, y: number}) => SongPreview} move
 * @property {() => void} drop
 * @property {() => void} [click] released where it was pressed
 */

export default class SongGestures {
    #view
    #top
    #body
    /** @type {SongPreview} */
    #preview = {}
    /** @type {{clip?: any, hill?: any}|null} */
    #hovered = null
    /** @type {AbortController|null} what follows the pointer during a drag */
    #following = null

    /**
     * @param {import('./song_view.js').default} view
     * @param {HTMLCanvasElement} top the hills and the ruler
     * @param {HTMLCanvasElement} body the rows and the lanes
     */
    constructor(view, top, body) {
        this.#view = view
        this.#top = top
        this.#body = body
        const { shell } = view
        shell.listen(top, 'pointerdown', (event) => this.#pressTop(event))
        shell.listen(top, 'pointermove', (event) => this.#hoverTop(event))
        shell.listen(body, 'pointerdown', (event) => this.#pressBody(event))
        shell.listen(body, 'pointermove', (event) => this.#hoverBody(event))
        shell.listen(body, 'dblclick', (event) => this.#doubleClick(event))
        for (const canvas of [top, body]) shell.listen(canvas, 'pointerleave', () => this.#hover(null))
    }

    get preview() {
        return this.#preview
    }

    get hovered() {
        return this.#hovered
    }

    get isDragging() {
        return this.#following !== null
    }

    /** Gives the drag up, the song staying as it was. */
    cancel() {
        this.#following?.abort()
        this.#following = null
        this.#preview = {}
        this.#view.redraw()
    }

    // ── Where the pointer is ──

    /** The clip there; `isEdge` on its right side, which changes its length. @param {MouseEvent} event */
    clipAt(event) {
        const { offsetX: x, offsetY: y } = event
        const { layout, song } = this.#view
        const line = layout.lineAt(y)
        if (line?.kind !== 'pattern') return null
        const measure = layout.measureAt(x)
        const clip = [...song.clips]
            .reverse()
            .find(
                ({ pattern, startMeasure, measureCount }) =>
                    pattern === line.id && measure >= startMeasure && measure < startMeasure + measureCount,
            )
        if (!clip) return null
        const right = layout.xOf(clip.startMeasure + clip.measureCount)
        const isWide = clip.measureCount * layout.measureWidth > 3 * GRAB
        return { clip, isEdge: isWide && x > right - GRAB - 2 }
    }

    /** The clip whose hill is there. @param {MouseEvent} event */
    hillClipAt({ offsetX, offsetY }) {
        return offsetY < HILLS_HEIGHT ? (hillAt(this.#view.hills, offsetX, HILLS_HEIGHT - offsetY)?.clip ?? null) : null
    }

    #loopEndAt(x) {
        const { loop, layout } = this.#view
        if (!loop) return null
        const near = ['first', 'end']
            .map((key) => ({ key, distance: Math.abs(layout.xOf(loop[key]) - x) }))
            .sort((a, b) => a.distance - b.distance)[0]
        return near.distance <= GRAB ? near.key : null
    }

    /** @param {MouseEvent} event @returns {number} step of a lane */
    stepAt({ offsetX }) {
        const { layout } = this.#view
        const lastStep = Math.max(1, Math.ceil(layout.songEnd) * LANE_STEPS_PER_MEASURE) - 1
        return clamp(Math.floor(layout.measureAt(offsetX) * LANE_STEPS_PER_MEASURE), 0, lastStep)
    }

    // ── What the pointer is over ──

    #hover(spot) {
        const isSame = this.#hovered?.clip === spot?.clip && this.#hovered?.hill === spot?.hill
        if (isSame) return
        this.#hovered = spot
        this.#view.redraw()
    }

    /** @param {PointerEvent} event */
    #hoverTop(event) {
        if (this.isDragging) return
        const hill = this.hillClipAt(event)
        this.#hover(hill && { hill })
        const isOnEnd = event.offsetY >= HILLS_HEIGHT && this.#loopEndAt(event.offsetX)
        this.#top.style.cursor = hill ? 'ns-resize' : isOnEnd ? 'ew-resize' : 'pointer'
    }

    /** @param {PointerEvent} event */
    #hoverBody(event) {
        if (this.isDragging) return
        const spot = this.clipAt(event)
        this.#hover(spot)
        const isLane = this.#view.layout.lineAt(event.offsetY)?.kind === 'lane'
        this.#body.style.cursor = spot ? (spot.isEdge ? 'ew-resize' : 'grab') : isLane ? 'crosshair' : 'default'
    }

    // ── Presses ──

    /** @param {PointerEvent} event */
    #pressTop(event) {
        const { song, edits, layout, shell } = this.#view
        if (event.button !== 0 || event.ctrlKey || !song) return
        const hill = this.hillClipAt(event)
        if (hill) {
            this.#drag(event, this.#pullHill(hill, event))
            return
        }
        if (event.offsetY < HILLS_HEIGHT) return
        const loopEnd = this.#loopEndAt(event.offsetX)
        if (event.shiftKey) {
            edits.setLoop(Math.floor(this.#view.cursorMeasure), layout.snappedAt(event.offsetX))
            return
        }
        this.#drag(event, {
            move: (_, { x }) => ({ loop: this.#pulledLoop(loopEnd, event.offsetX, x) }),
            drop: () => {
                const { first, end } = this.#preview.loop
                if (first !== end) edits.setLoop(first, end)
            },
            click: () => {
                shell.seq.setSongCursor(layout.measureAt(event.offsetX))
                this.#view.placePlayhead()
            },
        })
    }

    /** @param {string|null} loopEnd the end held, null to draw a new loop */
    #pulledLoop(loopEnd, from, by) {
        const { layout, loop } = this.#view
        const to = layout.snappedAt(from + by)
        const fixed = loopEnd ? loop[loopEnd === 'first' ? 'end' : 'first'] : layout.snappedAt(from)
        return { first: Math.min(fixed, to), end: Math.max(fixed, to), isOn: true }
    }

    /** Every clip selected goes with the one held. @returns {Drag} */
    #pullHill(clip, event) {
        const { edits, selection, song, patternOf } = this.#view
        const clips = selection.has(clip) ? song.clips.filter((other) => selection.has(other)) : [clip]
        const energyAt = (y) => pulledEnergy(patternOf(clip.pattern), clip.energy ?? 0, -y)
        return {
            move: (_, { y }) => ({ clips: new Map(clips.map((other) => [other, { energy: energyAt(y) }])) }),
            drop: () => edits.setEnergy(clips, this.#preview.clips.get(clip).energy),
            click: () => this.#pick(clip, event.shiftKey),
        }
    }

    #pick(clip, isToggle) {
        const { selection } = this.#view
        if (isToggle) selection.toggle(clip)
        else selection.select([clip])
        this.#view.redraw()
    }

    /** @param {PointerEvent} event */
    #pressBody(event) {
        const { layout, song } = this.#view
        const isErasing = event.button === 2 || (event.button === 0 && event.ctrlKey)
        if (!song || (event.button !== 0 && !isErasing)) return
        const line = layout.lineAt(event.offsetY)
        if (line?.kind === 'lane') {
            this.#drag(event, isErasing ? this.#erase(line, event) : this.#paint(line, event))
            return
        }
        if (isErasing) return
        const spot = this.clipAt(event)
        if (!spot) this.#drag(event, this.#lasso(event))
        else if (spot.isEdge) this.#drag(event, this.#stretch(spot.clip, event))
        else this.#drag(event, this.#carry(spot.clip, event))
    }

    /** @returns {Drag} */
    #carry(clip, event) {
        const { edits, layout, selection, song } = this.#view
        const isAlone = !selection.has(clip)
        const clips = isAlone ? [clip] : song.clips.filter((other) => selection.has(other))
        const first = Math.min(...clips.map(({ startMeasure }) => startMeasure))
        let by = 0
        return {
            move: (_, { x }) => {
                by = Math.max(-first, Math.round(x / layout.measureWidth))
                return { clips: new Map(clips.map((c) => [c, { startMeasure: c.startMeasure + by }])) }
            },
            drop: () => {
                if (isAlone) selection.select([clip])
                edits.moveClips(clips, by)
            },
            click: () => this.#pick(clip, event.shiftKey),
        }
    }

    /** By whole passes of the pattern; by beats with Shift. @returns {Drag} */
    #stretch(clip, event) {
        const { edits, layout, patternOf } = this.#view
        const pass = measuresForPattern(patternOf(clip.pattern))
        const offset = clip.offsetMeasures ?? 0
        const lengthAt = (length, isFine) => {
            if (isFine) return Math.max(1, Math.round(length * BEATS_PER_MEASURE)) / BEATS_PER_MEASURE
            const passes = Math.round((length + offset) / pass)
            return Math.max(passes, Math.floor(offset / pass) + 1) * pass - offset
        }
        return {
            move: (moved, { x }) => {
                const measureCount = lengthAt(clip.measureCount + x / layout.measureWidth, moved.shiftKey)
                return { clips: new Map([[clip, { measureCount }]]) }
            },
            drop: () => edits.stretchClip(clip, this.#preview.clips.get(clip).measureCount),
            click: () => this.#pick(clip, event.shiftKey),
        }
    }

    /** @returns {Drag} */
    #lasso(event) {
        const { selection, layout } = this.#view
        const { offsetX: fromX, offsetY: fromY } = event
        const kept = event.shiftKey ? selection.clips : []
        return {
            move: (_, { x, y }) => {
                const lasso = {
                    left: Math.min(fromX, fromX + x),
                    right: Math.max(fromX, fromX + x),
                    top: Math.min(fromY, fromY + y),
                    bottom: Math.max(fromY, fromY + y),
                }
                const rows = layout.lines.filter(
                    ({ kind, top, height }) => kind === 'pattern' && top < lasso.bottom && top + height > lasso.top,
                )
                const ids = new Set(rows.map(({ id }) => id))
                const [first, end] = [layout.measureAt(lasso.left), layout.measureAt(lasso.right)]
                const caught = this.#view.song.clips.filter(
                    ({ pattern, startMeasure, measureCount }) =>
                        ids.has(pattern) && startMeasure < end && startMeasure + measureCount > first,
                )
                selection.select([...kept, ...caught])
                return { lasso }
            },
            drop: () => {},
            click: () => {
                if (!event.shiftKey) selection.select([])
            },
        }
    }

    // ── Painting a lane ──

    #levelAt({ top, height }, y) {
        return clamp(1 - (y - top - 1) / (height - ROW_INSET - 2), 0, 1)
    }

    /** The stretch painted between two steps, as fine as the zoom. Shift: to the step. */
    #stretchOf(from, to, isFine) {
        const grain = isFine ? 1 : this.#view.layout.snap * LANE_STEPS_PER_MEASURE
        const low = Math.floor(Math.min(from, to) / grain) * grain
        return { low, high: Math.floor(Math.max(from, to) / grain) * grain + grain - 1 }
    }

    /** @returns {Drag} */
    #paint(line, event) {
        const { edits, layout } = this.#view
        const { points, target } = line.lane
        const desc = `Automate ${line.lane.instrument}`
        const from = this.stepAt(event)
        const held = heldValueAt(points, from)
        const pressed = this.#levelAt(line, event.offsetY)
        const painted = (newPoints) => ({ lane: { idx: line.idx, points: newPoints } })
        const drop = () => edits.changeLane(line.idx, desc, { points: this.#preview.lane.points })
        const isDrawn = held !== null && Math.abs(held - pressed) * line.height <= GRAB

        if (automationTarget(target).isSwitch) {
            // the first step says what the others become: the contrary of what it was
            const value = held !== null && isOn(held) ? 0 : 1
            const fill = (to, isFine) => {
                const { low, high } = this.#stretchOf(from, to, isFine)
                return painted(paintSteps(points, low, high, () => value))
            }
            return {
                move: (moved) => fill(this.#stepOfDrag(moved), moved.shiftKey),
                drop,
                click: () => {
                    this.#preview = fill(from, event.shiftKey)
                    drop()
                },
            }
        }
        if (isDrawn) {
            // held by its line: the whole stretch goes up and down
            const stepCount = Math.ceil(layout.songEnd) * LANE_STEPS_PER_MEASURE
            const { first, last } = segmentAt(points, from, stepCount)
            return {
                move: (_, { y }) => {
                    const value = clamp(held - y / (line.height - ROW_INSET - 2), 0, 1)
                    return painted(paintSteps(points, first, last, () => value))
                },
                drop,
            }
        }
        return {
            move: (moved, { y }) => {
                const to = this.#stepOfDrag(moved)
                const { low, high } = this.#stretchOf(from, to, moved.shiftKey)
                const level = this.#levelAt(line, event.offsetY + y)
                // drawn from the press to the pointer, held level past its ends
                const drawn = lineStroke(from, pressed, to, level)
                const [min, max] = [Math.min(from, to), Math.max(from, to)]
                return painted(paintSteps(points, low, high, (step) => drawn(clamp(step, min, max))))
            },
            drop,
            click: () => {
                const { low, high } = this.#stretchOf(from, from, event.shiftKey)
                this.#preview = painted(paintSteps(points, low, high, () => pressed))
                drop()
            },
        }
    }

    /** @returns {Drag} */
    #erase(line, event) {
        const { edits, menus } = this.#view
        const { points } = line.lane
        const from = this.stepAt(event)
        return {
            move: (moved) => {
                const { low, high } = this.#stretchOf(from, this.#stepOfDrag(moved), moved.shiftKey)
                return { lane: { idx: line.idx, points: paintSteps(points, low, high, () => null) } }
            },
            drop: () => edits.changeLane(line.idx, 'Erase automation', { points: this.#preview.lane.points }),
            click: () => menus.openLaneStep(line, from, event),
        }
    }

    /** During a drag the pointer may be off the canvas. @param {PointerEvent} event */
    #stepOfDrag(event) {
        const offsetX = event.clientX - this.#body.getBoundingClientRect().left
        return this.stepAt(/** @type {any} */ ({ offsetX }))
    }

    // ── Drags ──

    /** @param {PointerEvent} pressed @param {Drag} drag */
    #drag(pressed, drag) {
        this.#following?.abort()
        const following = new AbortController()
        this.#following = following
        const { signal } = following
        let isMoved = false
        const deltaOf = (event) => ({ x: event.clientX - pressed.clientX, y: event.clientY - pressed.clientY })
        const finish = (done) => {
            following.abort()
            this.#following = null
            done?.()
            this.#preview = {}
            this.#view.redraw()
        }
        const onMove = (event) => {
            const delta = deltaOf(event)
            isMoved ||= Math.hypot(delta.x, delta.y) >= DRAG_START
            if (!isMoved) return
            this.#preview = drag.move(event, delta)
            this.#view.redraw()
        }
        window.addEventListener('pointermove', onMove, { signal })
        window.addEventListener('pointerup', () => finish(isMoved ? drag.drop : drag.click), { signal })
        window.addEventListener('pointercancel', () => finish(), { signal })
    }

    /** @param {MouseEvent} event */
    #doubleClick(event) {
        const { edits, layout } = this.#view
        const line = layout.lineAt(event.offsetY)
        if (line?.kind !== 'pattern') return
        const spot = this.clipAt(event)
        if (spot) this.#view.openPattern(line.id)
        else if (line.pattern) edits.addPattern(line.id, layout.measureAt(event.offsetX))
    }
}
