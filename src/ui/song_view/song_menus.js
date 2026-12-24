// src/ui/song_view/song_menus.js
// The menus of the song, by right click.

import { ENERGY_MAX } from '../../model/song_schema.js'
import { heldValueAt } from '../../patterns/automation_edit.js'
import { automationTarget, typedLevel } from '../../patterns/automation_targets.js'
import { clipEnd } from '../../patterns/song_arrange.js'
import ContextMenu from '../components/context_menu.js'
import { energyLabel } from './song_hills.js'
import { HILLS_HEIGHT, laneRows, MAX_LANE_ROWS } from './song_layout.js'

/** What a hill can be set to at once. */
const ENERGIES = [
    { label: 'Wildest', energy: ENERGY_MAX },
    { label: 'Wilder', energy: ENERGY_MAX / 2 },
    { label: 'As written', energy: 0 },
    { label: 'Calmer', energy: -ENERGY_MAX / 2 },
    { label: 'Calmest', energy: -ENERGY_MAX },
]

export default class SongMenus {
    #view
    #menu = new ContextMenu()

    /** @param {import('./song_view.js').default} view */
    constructor(view) {
        this.#view = view
    }

    hide() {
        this.#menu.hide()
    }

    #show(title, actions, { clientX, clientY }) {
        this.#menu.show(title, actions.filter(Boolean), clientX, clientY)
    }

    /** On the hills and the ruler. @param {MouseEvent} event */
    openTop(event) {
        const { gestures, song, edits, layout } = this.#view
        if (!song) return
        const clip = gestures.hillClipAt(event)
        if (clip) {
            this.#show(
                `Energy ${energyLabel(clip.energy ?? 0)}`,
                ENERGIES.map(({ label, energy }) => ({
                    label: energy ? `${label} (${energyLabel(energy)})` : label,
                    run: () => edits.setEnergy([clip], energy),
                })),
                event,
            )
            return
        }
        if (event.offsetY < HILLS_HEIGHT) return
        const measure = Math.floor(layout.measureAt(event.offsetX))
        const { loop } = this.#view
        const looped = loop && { first: Math.floor(loop.first), end: Math.ceil(loop.end) }
        const run = looped && (looped.end - looped.first === 1 ? `${looped.end}` : `${looped.first + 1}-${looped.end}`)
        this.#show(
            `Measure ${measure + 1}`,
            [
                { label: loop?.isOn ? 'Turn the loop off' : 'Turn the loop on', run: () => edits.toggleLoop() },
                loop && { label: 'Remove the loop', run: () => edits.clearLoop() },
                { label: `Insert a measure at ${measure + 1}`, run: () => edits.insertMeasure(measure) },
                {
                    label: `Delete measure ${measure + 1}`,
                    disabled: measure >= layout.songEnd,
                    run: () => edits.deleteMeasures({ first: measure, end: measure + 1 }),
                },
                looped && { label: `Repeat measures ${run}`, run: () => edits.repeatMeasures(looped) },
                looped && { label: `Delete measures ${run}`, run: () => edits.deleteMeasures(looped) },
            ],
            event,
        )
    }

    /** On the rows; the lanes open theirs from the gestures, where a right drag erases. @param {MouseEvent} event */
    openBody(event) {
        const { gestures, edits, layout, selection } = this.#view
        const line = layout.lineAt(event.offsetY)
        if (line?.kind !== 'pattern') return
        const measure = Math.floor(layout.measureAt(event.offsetX))
        const name = line.pattern?.name ?? line.id
        const clip = gestures.clipAt(event)?.clip
        if (!clip) {
            this.#show(
                name,
                [
                    {
                        label: `Add at measure ${measure + 1}`,
                        disabled: !line.pattern,
                        run: () => edits.addPattern(line.id, measure),
                    },
                ],
                event,
            )
            return
        }
        const clips = selection.has(clip) ? selection.clips : [clip]
        const isInside = measure > clip.startMeasure && measure < clipEnd(clip)
        this.#show(
            clips.length > 1 ? `${clips.length} clips` : name,
            [
                { label: 'Repeat after itself', run: () => edits.repeatClips(clips) },
                isInside && { label: `Split at measure ${measure + 1}`, run: () => edits.splitClip(clip, measure) },
                { label: 'Open the pattern', disabled: !line.pattern, run: () => this.#view.openPattern(line.id) },
                { label: 'Delete', run: () => edits.removeClips(clips) },
            ],
            event,
        )
    }

    /** @param {import('./song_layout.js').SongLine} line @param {MouseEvent} event */
    openRow(line, event) {
        const { edits, cursorMeasure, layout } = this.#view
        const lastIdx = layout.lines.filter(({ kind }) => kind === 'pattern').length - 1
        const measure = Math.floor(cursorMeasure)
        this.#show(
            line.pattern?.name ?? line.id,
            [
                {
                    label: `Add at measure ${measure + 1}`,
                    disabled: !line.pattern,
                    run: () => edits.addPattern(line.id, measure),
                },
                { label: 'Move up', disabled: line.idx === 0, run: () => edits.moveRow(line.id, line.idx - 1) },
                { label: 'Move down', disabled: line.idx === lastIdx, run: () => edits.moveRow(line.id, line.idx + 1) },
                { label: 'Delete row', run: () => edits.removeRow(line.id) },
            ],
            event,
        )
    }

    /** @param {import('./song_layout.js').SongLine} line @param {MouseEvent} event */
    openLane(line, event) {
        const { edits, song } = this.#view
        const { idx, lane } = line
        const rows = laneRows(lane)
        const change = (desc, changes) => () => edits.changeLane(idx, desc, changes)
        this.#show(
            `${automationTarget(lane.target).label} ${lane.instrument}`,
            [
                lane.bypassed
                    ? { label: 'Play the lane', run: change('Play a lane', { bypassed: undefined }) }
                    : { label: 'Bypass lane', run: change('Bypass a lane', { bypassed: true }) },
                { label: 'Move up', disabled: idx === 0, run: () => edits.moveLane(idx, -1) },
                {
                    label: 'Move down',
                    disabled: idx === song.automations.length - 1,
                    run: () => edits.moveLane(idx, 1),
                },
                { label: 'Taller', disabled: rows === MAX_LANE_ROWS, run: change('Taller lane', { rows: rows + 1 }) },
                {
                    label: 'Shorter',
                    disabled: rows === 1,
                    run: change('Shorter lane', { rows: rows > 2 ? rows - 1 : undefined }),
                },
                {
                    label: 'Clear all points',
                    disabled: lane.points.length === 0,
                    run: change('Clear a lane', { points: [] }),
                },
                { label: 'Delete lane', run: () => edits.removeLane(idx) },
                { label: 'Delete all lanes', run: () => edits.removeLane() },
            ],
            event,
        )
    }

    /** @param {import('./song_layout.js').SongLine} line @param {number} step @param {MouseEvent} event */
    openLaneStep({ idx, lane }, step, event) {
        const { edits } = this.#view
        const target = automationTarget(lane.target)
        const value = heldValueAt(lane.points, step)
        const current = value === null ? 'as the pattern' : target.format(value)
        const type = () => {
            const text = window.prompt(`${target.label} of ${lane.instrument}, now ${current} (${target.unit}):`)
            const level = text === null ? null : typedLevel(lane.target, text)
            if (level !== null) edits.setLaneStep(idx, step, level)
        }
        const { clientX, clientY } = event
        // after the browser's own contextmenu event of this click, which would close it
        setTimeout(() =>
            this.#show(
                `${target.label} ${lane.instrument}: ${current}`,
                [
                    !target.isSwitch && { label: 'Enter a value...', run: type },
                    { label: 'Erase', disabled: value === null, run: () => edits.setLaneStep(idx, step, null) },
                ],
                /** @type {MouseEvent} */ ({ clientX, clientY }),
            ),
        )
    }
}
