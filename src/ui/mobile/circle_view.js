// The beat as a wheel: one turn is one page of the pattern. The chosen track is the wide
// ring, whose steps are tapped; the others turn inside, and a tap on one chooses it.

import { appState } from '../../state/app_state.js'
import { emitNotesChanged, emitTrackChanged } from '../../state/event_bus.js'
import { BEATS_PER_PAGE, TICK } from '../../core/constants.js'
import { notesAtStep, stepToBeat } from '../../core/notes.js'
import { getTrackLoopAtStep, isTrackListFull } from '../../core/tracks.js'
import { applyNoteEdit } from '../components/note_edit.js'
import { OrKnob } from '../components/or_knob.js'
import { pitchToNoteName } from '../components/ui_utils.js'
import { nextPage, pageCountFor, prevPage } from '../page_nav.js'
import { addTrackSelect, button, el, face, hueOf, selectedTrack, setPressed } from '../components/view_dom.js'
import TrackChips from './track_chips.js'

/** Geometry of the wheel, in units of its 400 × 400 view box. */
const CENTER = 200
const OUTER = 194
const INNER = 128
const NOTE_RADIUS = (OUTER + INNER) / 2
const OTHERS_FROM = 122
const HUB = 52
const MAX_RING_WIDTH = 16

/** The point at `turn` (0 to 1, clockwise from the top) and `radius`. */
const at = (turn, radius) => {
    const angle = turn * 2 * Math.PI
    return [CENTER + radius * Math.sin(angle), CENTER - radius * Math.cos(angle)]
}
const point = (turn, radius) =>
    at(turn, radius)
        .map((v) => v.toFixed(2))
        .join(' ')

/** Outline of a slice of a ring, from one turn to another. */
function slicePath(from, to, inner, outer) {
    const isLarge = to - from > 0.5 ? 1 : 0
    return `M${point(from, outer)}A${outer} ${outer} 0 ${isLarge} 1 ${point(to, outer)}L${point(to, inner)}A${inner} ${inner} 0 ${isLarge} 0 ${point(from, inner)}Z`
}

export default class CircleView {
    #shell
    #chips
    #wheel
    #svg
    #notes
    #playhead = null
    #hub
    #page
    #pager
    #trackBar
    #noteBar
    #noteName
    #velocity
    #pitch
    #mute
    #evolve
    #add
    /** The note whose knobs show. @type {{track: import('../../model/track_schema.js').Track, note: any}|null} */
    #picked = null
    #turn = -1
    /** The step the keyboard is on, of those of a turn. */
    #focusedStep = 0

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
        this.#chips = new TrackChips(shell)
    }

    createDOM() {
        const shell = this.#shell
        this.#add = addTrackSelect()
        this.#svg = el('div', { className: 'mb-wheel-svg' })
        this.#notes = el('div', { className: 'mb-wheel-notes', aria: { hidden: true } })
        this.#hub = button('', { className: 'mb-hub', ariaLabel: 'Hear this track' })
        this.#wheel = el('div', { className: 'mb-wheel' }, [this.#svg, this.#notes, this.#hub])

        const previous = button('◀', { className: 'mb-key', ariaLabel: 'Previous beats' })
        const next = button('▶', { className: 'mb-key', ariaLabel: 'Next beats' })
        this.#page = el('output', {})
        this.#pager = el('div', { className: 'mb-pager' }, [previous, this.#page, next])

        this.#mute = button('Mute', { className: 'mb-key' })
        this.#evolve = button('↻ Evolve', { className: 'mb-key' })
        const dice = button('🎲 New line', { className: 'mb-key' })
        const clear = button('Clear', { className: 'mb-key' })
        this.#trackBar = el('div', { className: 'mb-bar' }, [dice, this.#evolve, this.#mute, clear])

        this.#velocity = new OrKnob({
            ...{ key: 'mb-note-velocity', label: 'Vel', min: 0, max: 1, step: 0.01, value: 1 },
            onChange: (value) => this.#editNote('velocity', value),
        })
        this.#pitch = new OrKnob({
            ...{ key: 'mb-note-pitch', label: 'Pitch', min: -24, max: 24, step: 1, value: 0 },
            onChange: (value) => this.#editNote('pitch', value),
        })
        this.#noteName = el('b', {})
        const remove = button('Delete', { className: 'mb-key' })
        const done = button('Done', { className: 'mb-key' })
        this.#noteBar = el('div', { className: 'mb-bar' }, [
            this.#noteName,
            this.#velocity.createElement(),
            this.#pitch.createElement(),
            remove,
            done,
        ])

        shell.listen(this.#svg, 'click', (event) => this.#onWheel(event))
        shell.listen(this.#svg, 'keydown', (event) => this.#onKeyDown(event))
        shell.listen(this.#hub, 'pointerdown', () => void shell.seq.simpleBeep(selectedTrack().trackIdx))
        shell.listen(previous, 'click', () => prevPage(shell.cmd))
        shell.listen(next, 'click', () => nextPage(shell.cmd))
        shell.listen(remove, 'click', () => this.#deletePicked())
        shell.listen(done, 'click', () => this.#pick(null))
        shell.listen(dice, 'click', () =>
            this.#onTrack((track) => {
                shell.cmd.randomizeTrack(track, shell.pattern)
                emitNotesChanged(track)
            }),
        )
        shell.listen(clear, 'click', () =>
            this.#onTrack((track) => {
                shell.cmd.cleanTrack(track)
                emitNotesChanged(track)
            }),
        )
        shell.listen(this.#mute, 'click', () =>
            this.#onTrack((track) => {
                shell.cmd.updateTrack(track, { mute: !track.mute }, { desc: `Mute ${track.name}` })
                emitTrackChanged(track)
            }),
        )
        shell.listen(this.#evolve, 'click', () =>
            this.#onTrack((track) => {
                const auto = !(track.auto || track._toolbarAuto)
                shell.cmd.recordTransaction(`Evolve ${track.name}`, () => {
                    track._toolbarAuto = auto
                    shell.cmd.updateTrack(track, { auto })
                })
                emitTrackChanged(track)
            }),
        )

        return el('div', {}, [
            this.#chips.createDOM([this.#add]),
            this.#wheel,
            this.#pager,
            this.#trackBar,
            this.#noteBar,
        ])
    }

    leave() {
        this.#picked = null
    }

    /** The beats one turn shows. */
    #turnBeats() {
        const startBeat = appState.currentPage * BEATS_PER_PAGE
        const beatCount = Math.max(1, (this.#shell.pattern?.beatCount ?? BEATS_PER_PAGE) - startBeat)
        return { startBeat, beatCount: Math.min(BEATS_PER_PAGE, beatCount) }
    }

    /**
     * The steps of a track one turn shows, each with the notes it plays. Past its loop
     * point a track repeats itself: those steps show, and edit, the ones they repeat.
     */
    #stepsOf(track) {
        const { startBeat, beatCount } = this.#turnBeats()
        const stepsPerBeat = track.stepsPerBeat ?? 4
        const loop = Math.max(1, getTrackLoopAtStep(track))
        return Array.from({ length: beatCount * stepsPerBeat }, (_, i) => {
            const step = startBeat * stepsPerBeat + i
            const source = step % loop
            const { beat, beatStep } = stepToBeat(source, stepsPerBeat)
            return { beat, beatStep, isRepeat: step !== source, notes: notesAtStep(track, beat, beatStep) }
        })
    }

    sync() {
        const { track, trackIdx, tracks } = selectedTrack()
        const pattern = this.#shell.pattern
        this.#chips.sync()
        this.#add.hidden = isTrackListFull(pattern)
        this.#wheel.hidden = !track
        if (this.#picked && (this.#picked.track !== track || !track.notes.includes(this.#picked.note))) {
            this.#picked = null
        }
        this.#trackBar.hidden = !track || Boolean(this.#picked)
        this.#noteBar.hidden = !this.#picked
        if (!track) return

        this.#wheel.dataset.hue = hueOf(trackIdx)
        this.#wheel.classList.toggle('is-muted', Boolean(track.mute))
        this.#drawWheel(track, trackIdx, tracks)

        const pageCount = pageCountFor(pattern)
        this.#pager.hidden = pageCount < 2
        this.#page.textContent = `${appState.currentPage + 1} / ${pageCount}`
        this.#hub.replaceChildren(face(track.name))
        setPressed(this.#mute, Boolean(track.mute))
        setPressed(this.#evolve, Boolean(track.auto || track._toolbarAuto))

        if (this.#picked) {
            const { note } = this.#picked
            this.#noteName.textContent = pitchToNoteName(note.pitch ?? 0, track.pitch ?? 0)
            if (!this.#velocity.isAdjusting) this.#velocity.setValue(note.velocity ?? 1)
            if (!this.#pitch.isAdjusting) this.#pitch.setValue(note.pitch ?? 0)
        }
    }

    #drawWheel(track, trackIdx, tracks) {
        const steps = this.#stepsOf(track)
        const stepsPerBeat = track.stepsPerBeat ?? 4
        const isFocused = this.#svg.contains(document.activeElement)
        this.#focusedStep = Math.min(this.#focusedStep, steps.length - 1)
        const slices = steps.map(({ notes, isRepeat }, i) => {
            const names = ['mb-step']
            if (Math.floor(i / stepsPerBeat) % 2) names.push('is-odd')
            if (i % stepsPerBeat === 0) names.push('is-beat')
            if (isRepeat) names.push('is-repeat')
            if (notes.length > 0) names.push('is-filled')
            if (this.#picked && notes.includes(this.#picked.note)) names.push('is-picked')
            const path = slicePath(i / steps.length, (i + 1) / steps.length, INNER, OUTER)
            return `<path class="${names.join(' ')}" data-step="${i}" d="${path}" role="button" tabindex="${i === this.#focusedStep ? 0 : -1}" aria-pressed="${notes.length > 0}" aria-label="Step ${i + 1}"/>`
        })

        // a track silent on this turn has no ring: the others are easier to read
        const others = tracks
            .map((other, i) => ({ other, i, otherSteps: this.#stepsOf(other) }))
            .filter(({ i, otherSteps }) => i !== trackIdx && otherSteps.some(({ notes }) => notes.length > 0))
        const width = Math.min(MAX_RING_WIDTH, (OTHERS_FROM - HUB) / Math.max(1, others.length))
        const rings = others.map(({ other, i, otherSteps }, n) => {
            const radius = OTHERS_FROM - (n + 0.5) * width
            const dots = otherSteps
                .map(({ notes }, step) => {
                    if (notes.length === 0) return ''
                    const [cx, cy] = at((step + 0.5) / otherSteps.length, radius)
                    return `<circle class="mb-dot" cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${(width * 0.38).toFixed(2)}"/>`
                })
                .join('')
            return `<g class="mb-ring${other.mute ? ' is-muted' : ''}" data-hue="${hueOf(i)}" data-ring="${i}">
                <circle class="mb-ring-rail" cx="${CENTER}" cy="${CENTER}" r="${radius.toFixed(2)}" stroke-width="${(width - 1).toFixed(2)}"/>${dots}</g>`
        })
        this.#svg.innerHTML = `<svg viewBox="0 0 400 400" role="group">
            ${rings.join('')}${slices.join('')}
            <g class="mb-playhead" visibility="hidden"><line x1="200" y1="${CENTER - HUB}" x2="200" y2="${CENTER - OUTER}"/></g>
        </svg>`
        this.#svg.firstElementChild.setAttribute('aria-label', `Steps of ${track.name}`)
        if (isFocused) this.#focusStep(this.#focusedStep)
        this.#playhead = this.#svg.querySelector('.mb-playhead')
        this.#turn = -1

        const size = Math.min(15, 190 / steps.length)
        this.#notes.replaceChildren(
            ...steps.flatMap(({ notes, isRepeat }, i) => {
                if (notes.length === 0) return []
                const [x, y] = at((i + 0.5) / steps.length, NOTE_RADIUS)
                const mark = face(track.name)
                mark.classList.toggle('is-repeat', isRepeat)
                const loudness = 0.62 + 0.38 * Math.max(...notes.map((note) => note.velocity ?? 1))
                mark.style.cssText = `left:${x / 4}%;top:${y / 4}%;width:${(size * loudness).toFixed(2)}%`
                return [mark]
            }),
        )
        this.frame()
    }

    frame() {
        if (!this.#playhead) return
        const tick = this.#shell.isRunning ? this.#shell.seq.selectedPatternTick() : null
        const { startBeat, beatCount } = this.#turnBeats()
        const turn = tick === null ? -1 : (tick / TICK - startBeat) / beatCount
        const isShown = turn >= 0 && turn < 1
        if (turn === this.#turn) return
        this.#turn = turn
        this.#playhead.setAttribute('visibility', isShown ? 'visible' : 'hidden')
        if (isShown) this.#playhead.setAttribute('transform', `rotate(${(turn * 360).toFixed(2)} ${CENTER} ${CENTER})`)
    }

    #onWheel({ target }) {
        const slice = target.closest('[data-step]')
        if (slice) {
            this.#focusedStep = Number(slice.dataset.step)
            return this.#onStep(this.#focusedStep)
        }
        const ring = target.closest('[data-ring]')
        if (ring) this.#shell.selectTrack(Number(ring.dataset.ring))
    }

    #focusStep(step) {
        const slices = this.#svg.querySelectorAll('[data-step]')
        this.#focusedStep = (step + slices.length) % slices.length
        for (const [i, slice] of slices.entries()) slice.setAttribute('tabindex', i === this.#focusedStep ? '0' : '-1')
        slices[this.#focusedStep].focus()
    }

    /** The arrows go round the wheel, Enter does what a tap does, Delete empties the step. */
    #onKeyDown(event) {
        const slice = event.target.closest('[data-step]')
        if (!slice || event.ctrlKey || event.metaKey || event.altKey) return
        const step = Number(slice.dataset.step)
        this.#focusedStep = step
        const actions = {
            ArrowRight: () => this.#focusStep(step + 1),
            ArrowDown: () => this.#focusStep(step + 1),
            ArrowLeft: () => this.#focusStep(step - 1),
            ArrowUp: () => this.#focusStep(step - 1),
            Enter: () => this.#onStep(step),
            Delete: () => this.#emptyStep(step),
            Backspace: () => this.#emptyStep(step),
        }
        if (!actions[event.key]) return
        event.preventDefault()
        event.stopPropagation()
        actions[event.key]()
    }

    #emptyStep(index) {
        const { track } = selectedTrack()
        const notes = (track && this.#stepsOf(track)[index]?.notes) ?? []
        if (notes.length === 0) return
        const { cmd } = this.#shell
        cmd.recordTransaction(`Delete step on ${track.name}`, () =>
            notes.forEach((note) => cmd.deleteNote(track, note)),
        )
        emitNotesChanged(track)
    }

    /** An empty step gets a note, a note is picked, and the picked one goes. */
    #onStep(index) {
        const { track } = selectedTrack()
        const step = track && this.#stepsOf(track)[index]
        if (!step) return
        if (step.notes.length === 0) {
            const note = this.#shell.cmd.addNote(track, step.beat, step.beatStep)
            emitNotesChanged(track)
            this.#hear(note)
        } else if (this.#picked && step.notes.includes(this.#picked.note)) {
            this.#deletePicked()
        } else {
            this.#pick({ track, note: step.notes[0] })
            this.#hear(step.notes[0])
        }
    }

    #hear(note) {
        // while the beat plays, the note is heard in its place
        if (note && !this.#shell.isRunning) void this.#shell.seq.simpleBeep(selectedTrack().trackIdx, note)
    }

    #pick(picked) {
        this.#picked = picked
        this.sync()
    }

    #editNote(key, value) {
        if (!this.#picked) return
        const { track, note } = this.#picked
        const { trackIdx } = selectedTrack()
        if (applyNoteEdit({ registry: this.#shell.registry, track, trackIdx, note, key, value }))
            emitNotesChanged(track)
    }

    #deletePicked() {
        if (!this.#picked) return
        const { track, note } = this.#picked
        this.#picked = null
        this.#shell.cmd.deleteNote(track, note)
        emitNotesChanged(track)
    }

    #onTrack(action) {
        const { track } = selectedTrack()
        if (track) action(track)
    }
}
