// src/ui/song_view/song_names.js
// The frozen column of the song: a card per pattern with its switches, the name of each
// lane, and what adds one of either.

import { appState } from '../../state/app_state.js'
import { getTracksArray } from '../../core/tracks.js'
import { automationTarget, PLAYED_TARGETS } from '../../patterns/automation_targets.js'
import { songPatterns } from '../../patterns/song_playback.js'
import { silentRowTest } from '../../patterns/song_rows.js'
import { button, el, face, setOptions, setPressed } from '../mobile/mobile_dom.js'
import { laneRows, ROW_HEIGHT } from './song_layout.js'

/** How far the pointer goes before a press is a drag. */
const DRAG_START = 4

const HUE_COUNT = 10

/** What a lane goes from and to. @param {import('../../patterns/automation_targets.js').AutomationTarget} target */
const rangeLabel = (target) => (target.isSwitch ? 'off..on' : `${target.format(0)}..${target.format(1)}`)

export default class SongNames {
    #view
    #list
    #signature = ''
    #addPattern
    #addLane

    /** @param {import('./song_view.js').default} view */
    constructor(view) {
        this.#view = view
        const { shell } = view
        this.#list = el('div', { className: 'sv-names' })
        this.#addPattern = el('select', { className: 'sv-add', ariaLabel: 'New pattern' })
        this.#addLane = el('select', { className: 'sv-add', ariaLabel: 'New automation' })

        shell.listen(this.#list, 'click', (event) => this.#onClick(event))
        shell.listen(this.#list, 'contextmenu', (event) => this.#openMenu(event))
        shell.listen(this.#list, 'pointerdown', (event) => this.#onPress(event))
        shell.listen(this.#addPattern, 'change', () => {
            const { value } = this.#addPattern
            this.#addPattern.value = ''
            if (value) view.edits.addPattern(value, view.cursorMeasure)
        })
        shell.listen(this.#addLane, 'change', () => {
            const [target, instrument] = this.#addLane.value.split('\n')
            this.#addLane.value = ''
            if (target) view.edits.addLane(instrument, target)
        })
    }

    get element() {
        return this.#list
    }

    /** @param {Element} target */
    #lineOf(target) {
        const row = /** @type {HTMLElement|null} */ (target.closest('[data-line]'))
        return row && this.#view.layout.lines[Number(row.dataset.line)]
    }

    #onClick({ target }) {
        const line = this.#lineOf(target)
        if (line?.kind !== 'pattern') return
        const key = target.closest('[data-switch]')?.dataset.switch
        if (key) this.#view.edits.toggleRow(line.id, key)
        else if (line.pattern) this.#view.selectPattern(line.id)
    }

    /** @param {MouseEvent} event */
    #openMenu(event) {
        const line = this.#lineOf(/** @type {Element} */ (event.target))
        const { menus } = this.#view
        if (line?.kind === 'pattern') menus.openRow(line, event)
        if (line?.kind === 'lane') menus.openLane(line, event)
    }

    // ── Dragging: a name to its place among the rows, the foot of a lane to its height ──

    /** @param {PointerEvent} event */
    #onPress(event) {
        const target = /** @type {Element} */ (event.target)
        const line = this.#lineOf(target)
        if (event.button !== 0 || event.ctrlKey || !line || target.closest('[data-switch]')) return
        if (line.kind === 'pattern') this.#dragRow(line, event)
        if (line.kind === 'lane' && target.closest('.sv-lane-foot')) this.#dragFoot(line, event)
    }

    /** @param {import('./song_layout.js').SongLine} line @param {PointerEvent} pressed */
    #dragRow(line, pressed) {
        const row = /** @type {HTMLElement} */ (this.#list.children[line.idx])
        const rowCount = this.#view.layout.lines.filter(({ kind }) => kind === 'pattern').length
        this.#follow(pressed, {
            move: (y) => {
                row.classList.add('is-dragged')
                row.style.translate = `0 ${y}px`
            },
            drop: (y) => {
                row.classList.remove('is-dragged')
                row.style.translate = ''
                const toIdx = Math.min(rowCount - 1, Math.max(0, line.idx + Math.round(y / ROW_HEIGHT)))
                if (toIdx !== line.idx) this.#view.edits.moveRow(line.id, toIdx)
            },
        })
    }

    /** @param {import('./song_layout.js').SongLine} line @param {PointerEvent} pressed */
    #dragFoot(line, pressed) {
        const before = laneRows(line.lane)
        this.#follow(pressed, {
            move: () => {},
            drop: (y) => {
                const rows = laneRows({ rows: before + Math.round(y / ROW_HEIGHT) })
                if (rows === before) return
                this.#view.edits.changeLane(line.idx, 'Height of a lane', { rows: rows > 1 ? rows : undefined })
            },
        })
    }

    /** @param {PointerEvent} pressed @param {{move: (y: number) => void, drop: (y: number) => void}} drag */
    #follow(pressed, { move, drop }) {
        const following = new AbortController()
        const { signal } = following
        let isMoved = false
        const onMove = ({ clientY }) => {
            const y = clientY - pressed.clientY
            isMoved ||= Math.abs(y) >= DRAG_START
            if (isMoved) move(y)
        }
        const onUp = ({ clientY }) => {
            following.abort()
            if (!isMoved) return
            // the release of a drag is not a click on the name
            const swallow = new AbortController()
            window.addEventListener('click', (event) => event.stopPropagation(), {
                capture: true,
                signal: swallow.signal,
            })
            setTimeout(() => swallow.abort())
            drop(clientY - pressed.clientY)
        }
        window.addEventListener('pointermove', onMove, { signal })
        window.addEventListener('pointerup', onUp, { signal })
        window.addEventListener('pointercancel', () => following.abort(), { signal })
    }

    // ── Drawing ──

    sync() {
        const { layout, song } = this.#view
        const signature = JSON.stringify([
            song?.id,
            layout.lines.map(({ kind, id, pattern, lane }) => [
                kind,
                id,
                pattern?.name,
                lane && { ...lane, points: 0 },
            ]),
        ])
        if (signature !== this.#signature) {
            this.#signature = signature
            this.#list.replaceChildren(...layout.lines.map((line, i) => this.#rowOf(line, i)))
        }
        this.#syncSwitches()
        this.#syncChoices()
    }

    /** @param {import('./song_layout.js').SongLine} line @param {number} i */
    #rowOf(line, i) {
        const { height, idx, kind, lane } = line
        const props = { dataset: { line: String(i) }, style: `height:${height}px` }
        if (kind === 'addPattern') return el('div', props, [this.#addPattern])
        if (kind === 'addLane') return el('div', props, [this.#addLane])
        if (kind === 'lane') {
            const target = automationTarget(lane.target)
            return el('div', { ...props, className: 'sv-lane' }, [
                el('div', { className: 'sv-lane-name' }, [
                    `${target.label} `,
                    el('b', { textContent: lane.instrument }),
                    lane.bypassed ? el('span', { className: 'sv-badge', textContent: 'BYP' }) : null,
                ]),
                laneRows(lane) > 1
                    ? el('div', { className: 'sv-lane-range' }, [face(lane.instrument), rangeLabel(target)])
                    : null,
                el('span', { className: 'sv-lane-foot', title: 'Drag to change the height' }),
            ])
        }
        const name = line.pattern?.name ?? line.id
        const hue = String(idx % HUE_COUNT)
        const rowSwitch = (label, key, title) =>
            button(label, { className: 'sv-switch', dataset: { switch: key }, title, ariaLabel: `${title} ${name}` })
        return el('div', { ...props, dataset: { ...props.dataset, hue }, className: 'sv-row' }, [
            button(name, { className: 'sv-name', title: line.pattern ? name : 'No such pattern in the library' }),
            rowSwitch('M', 'mutedRows', 'Mute'),
            rowSwitch('S', 'soloRows', 'Solo'),
        ])
    }

    #syncSwitches() {
        const { layout, song } = this.#view
        if (!song) return
        const isSilent = silentRowTest(song)
        layout.lines.forEach(({ kind, id, pattern }, i) => {
            if (kind !== 'pattern') return
            const row = this.#list.children[i]
            row.classList.toggle('is-silent', isSilent(id))
            row.classList.toggle('is-missing', !pattern)
            row.classList.toggle('is-current', pattern !== null && pattern === appState.selectedPattern)
            for (const element of row.querySelectorAll('[data-switch]')) {
                const { dataset } = /** @type {HTMLElement} */ (element)
                setPressed(/** @type {HTMLElement} */ (element), song[dataset.switch]?.includes(id) ?? false)
            }
        })
    }

    #syncChoices() {
        const { song } = this.#view
        const patterns = appState.patterns.map(({ id, name }) => ({ value: id, label: name }))
        if (document.activeElement !== this.#addPattern) {
            setOptions(this.#addPattern, [{ value: '', label: '+ NEW PATTERN' }, ...patterns], '')
        }
        if (!song || document.activeElement === this.#addLane) return
        const played = songPatterns(song, appState.patterns).flatMap((pattern) => getTracksArray(pattern))
        const instruments = [...new Set(played.map(({ name }) => name))].sort()
        const taken = new Set((song.automations ?? []).map(({ instrument, target }) => `${target}\n${instrument}`))
        const groups = instruments.map((instrument) => ({
            label: instrument,
            options: PLAYED_TARGETS.map((key) => ({
                value: `${key}\n${instrument}`,
                label: `${automationTarget(key).label} ${instrument}`,
            })).filter(({ value }) => !taken.has(value)),
        }))
        setOptions(this.#addLane, [{ value: '', label: '+ NEW AUTOMATION' }, ...groups], '')
    }
}
