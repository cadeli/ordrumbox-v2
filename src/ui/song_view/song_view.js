// src/ui/song_view/song_view.js
// The song on a computer, as the Rust app has it: a row per pattern, its clips along the
// measures, the hills of their energy over the ruler, the automation lanes under them.

import { appState } from '../../state/app_state.js'
import { TICK } from '../../core/constants.js'
import { isTextEntry } from '../../core/text_entry.js'
import { songMeasureAtTick, songTempo } from '../../patterns/song_playback.js'
import { button, el } from '../components/view_dom.js'
import SongCards from './song_cards.js'
import SongDrawing from './song_drawing.js'
import SongEdits from './song_edits.js'
import SongGestures from './song_gestures.js'
import { energyLabel, hillsOf } from './song_hills.js'
import SongLayout from './song_layout.js'
import SongMenus from './song_menus.js'
import SongNames from './song_names.js'
import SongSelection from './song_selection.js'

/** Pixels of the wheel that make a zoom twice as wide. */
const ZOOM_WHEEL = 300

export default class SongView {
    layout = new SongLayout()
    selection = new SongSelection()
    #shell
    #edits
    #menus
    #drawing
    #cards
    #names
    #gestures
    #isFollowing = true
    /** The clips heard now: their hills have their eyes open. */
    #playing = new Set()
    #shownClips = []
    #hills = []
    #raf = 0
    /** @type {AbortController|null} keys are only listened to while the view shows */
    #entered = null
    #title
    #energy
    #top
    #body
    #scroll
    #playhead
    #bar
    #thumb
    #empty
    #description

    /** @param {import('../mobile/mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
        this.#edits = new SongEdits(this)
        this.#menus = new SongMenus(this)
        this.#drawing = new SongDrawing(this)
        this.#cards = new SongCards(this)
    }

    // ── What the parts of the view read ──

    get shell() {
        return this.#shell
    }
    get edits() {
        return this.#edits
    }
    get menus() {
        return this.#menus
    }
    get gestures() {
        return this.#gestures
    }
    /** @returns {import('../../model/song_schema.js').Song|null} */
    get song() {
        return appState.songs?.[appState.selectedSongIdx ?? 0] ?? null
    }
    get isFollowing() {
        return this.#isFollowing
    }
    get playing() {
        return this.#playing
    }
    get hovered() {
        return this.#gestures.hovered
    }
    get lasso() {
        return this.#gestures.preview.lasso
    }
    get loop() {
        return this.#gestures.preview.loop ?? this.#shell.seq.songLoop
    }
    /** The clips as they are shown: as a drag would leave them. */
    get shownClips() {
        return this.#shownClips
    }
    get hills() {
        return this.#hills
    }

    /** The points of a lane as a drag would leave them. @param {import('./song_layout.js').SongLine} line */
    pointsOf({ idx, lane }) {
        const { lane: painted } = this.#gestures.preview
        return painted?.idx === idx ? painted.points : lane.points
    }

    /** @param {string} id */
    patternOf(id) {
        return appState.patterns.find((pattern) => pattern.id === id) ?? null
    }

    get #isPlayingSong() {
        return this.#shell.isRunning && this.#shell.seq.isSongMode
    }

    /** Where the song is, in measures: as it plays, else where it will start from. */
    get cursorMeasure() {
        const { seq } = this.#shell
        return this.#isPlayingSong ? songMeasureAtTick(this.song, seq.songTick, TICK) : seq.songCursorMeasure
    }

    // ── DOM ──

    createDOM() {
        this.#title = el('div', { className: 'sv-title' })
        this.#energy = el('div', { className: 'sv-energy' })
        this.#top = el('canvas', { className: 'sv-top', ariaLabel: 'Energy and measures' })
        this.#body = el('canvas', { className: 'sv-body', ariaLabel: 'Clips and automation', tabIndex: 0 })
        this.#gestures = new SongGestures(this, this.#top, this.#body)
        this.#names = new SongNames(this)
        this.#scroll = el('div', { className: 'sv-scroll' }, [this.#names.element, this.#body])
        this.#playhead = el('div', { className: 'sv-playhead' }, [el('i')])
        this.#empty = el('p', { className: 'sv-empty' })
        this.#thumb = button('', { className: 'sv-thumb', ariaLabel: 'Measures shown: drag, or drag an end to zoom' })
        this.#bar = el('div', { className: 'sv-bar' }, [this.#thumb])
        this.#description = el('input', {
            type: 'text',
            className: 'sv-description',
            placeholder: '(click to describe the song)',
            ariaLabel: 'Description of the song',
        })

        const shell = this.#shell
        shell.listen(this.#top, 'contextmenu', (event) => this.#menus.openTop(event))
        shell.listen(this.#body, 'contextmenu', (event) => this.#menus.openBody(event))
        shell.listen(this.#thumb, 'pointerdown', (event) => this.#dragThumb(event))
        shell.listen(this.#description, 'change', () => {
            const description = this.#description.value.trim()
            shell.cmd.editSong('Describe the song', (song) => Object.assign(song, { description }))
        })
        shell.listen(this.#description, 'keydown', ({ key }) => {
            if (key === 'Enter') this.#description.blur()
        })

        const grid = el('div', { className: 'sv-grid' }, [
            this.#energy,
            this.#top,
            this.#scroll,
            el('div', { className: 'sv-playhead-room' }, [this.#playhead]),
            this.#empty,
            this.#bar,
        ])
        shell.listen(grid, 'wheel', (event) => this.#onWheel(event), { passive: false })
        new ResizeObserver(() => this.sync()).observe(grid)
        return el('section', { className: 'sv' }, [
            this.#title,
            grid,
            el('label', { className: 'sv-described' }, [el('b', { textContent: 'Description' }), this.#description]),
            this.#cards.createDOM(),
        ])
    }

    enter() {
        this.#entered?.abort()
        this.#entered = new AbortController()
        // before the keys of the app, some of which are the same (Ctrl+D)
        window.addEventListener('keydown', (event) => this.#onKey(event), {
            capture: true,
            signal: this.#entered.signal,
        })
    }

    leave() {
        this.#entered?.abort()
        this.#entered = null
        this.#menus.hide()
        if (this.#gestures.isDragging) this.#gestures.cancel()
    }

    // ── Up to date ──

    sync() {
        const width = this.#top.clientWidth
        // hidden, it has no width to be laid out in
        if (!width) return
        const { song, layout } = this
        layout.width = width
        layout.update(song, appState.patterns)
        this.selection.keepOnly(song?.clips ?? [])
        this.#syncTitle()
        if (document.activeElement !== this.#description) this.#description.value = song?.description ?? ''
        this.#description.disabled = !song
        this.#empty.textContent = song ? 'No clips yet: + NEW PATTERN adds one.' : 'No song: NEW makes one.'
        this.#empty.hidden = Boolean(song?.clips.length)
        this.#names.sync()
        this.redraw()
    }

    #syncTitle() {
        const { song } = this
        if (!song) {
            this.#title.replaceChildren('Song')
            return
        }
        const count = Math.ceil(this.layout.songEnd)
        const patternsById = new Map(appState.patterns.map((pattern) => [pattern.id, pattern]))
        const bpm = Math.round(songTempo(song, patternsById) ?? 120)
        this.#title.replaceChildren(
            'Song ',
            el('b', { textContent: song.name }),
            ` ${count} measure${count === 1 ? '' : 's'}`,
            ` plays at ${bpm} BPM`,
        )
    }

    /** Draws again, once per frame however much changed. */
    redraw() {
        if (this.#raf) return
        this.#raf = requestAnimationFrame(() => {
            this.#raf = 0
            if (!this.#top.clientWidth) return
            this.#place()
            this.#drawing.drawTop(this.#top)
            this.#drawing.drawBody(this.#body)
            this.#syncEnergy()
            this.#syncThumb()
            this.#cards.sync()
            this.placePlayhead()
        })
    }

    /** Where the clips and the hills are, as a drag would leave them. */
    #place() {
        const { clips: moved } = this.#gestures.preview
        this.#shownClips = (this.song?.clips ?? []).map((clip) => ({
            clip,
            startMeasure: clip.startMeasure,
            measureCount: clip.measureCount,
            energy: clip.energy ?? 0,
            ...moved?.get(clip),
        }))
        this.#hills = hillsOf(this.layout, this.#shownClips, appState.patterns)
    }

    /** The energy of the hill held, or under the pointer. */
    #syncEnergy() {
        const clip = this.hovered?.hill
        const shown = clip && this.#shownClips.find((other) => other.clip === clip)
        this.#energy.replaceChildren(
            el('b', { textContent: 'Energy' }),
            el('span', { textContent: shown ? energyLabel(shown.energy) : 'Pull the hills' }),
        )
    }

    frame() {
        const playing = this.#clipsPlaying()
        const hasChanged = playing.size !== this.#playing.size || [...playing].some((clip) => !this.#playing.has(clip))
        if (hasChanged) {
            this.#playing = playing
            this.redraw()
        }
        if (this.#isFollowing && this.#isPlayingSong && !this.#gestures.isDragging) this.#follow()
        this.placePlayhead()
    }

    #clipsPlaying() {
        if (!this.#isPlayingSong || !this.song) return new Set()
        const measure = this.cursorMeasure
        return new Set(
            this.song.clips.filter(
                ({ startMeasure, measureCount }) => measure >= startMeasure && measure < startMeasure + measureCount,
            ),
        )
    }

    /** Turns the page once the song has left it. */
    #follow() {
        const { layout } = this
        const x = layout.xOf(this.cursorMeasure)
        if (x >= 0 && x < layout.width) return
        layout.scrollTo(Math.floor(this.cursorMeasure))
        this.redraw()
    }

    placePlayhead() {
        const x = this.layout.xOf(this.cursorMeasure)
        this.#playhead.hidden = !this.song || x < -1 || x > this.layout.width
        this.#playhead.style.translate = `${x}px 0`
    }

    // ── Moving about ──

    rewind() {
        this.#shell.seq.setSongCursor(0)
        this.layout.scrollTo(0)
        this.redraw()
    }

    toggleFollow() {
        this.#isFollowing = !this.#isFollowing
        this.redraw()
    }

    /** @param {number} factor @param {number} [x] what is there stays there; the middle by default */
    zoomBy(factor, x = this.layout.width / 2) {
        this.layout.zoomTo(this.layout.measureWidth * factor, x)
        this.redraw()
    }

    fit() {
        this.layout.fit()
        this.redraw()
    }

    /** The wheel goes along the song, with Shift through its rows; it zooms with Ctrl or a pinch. @param {WheelEvent} event */
    #onWheel(event) {
        const { layout } = this
        const { deltaX, deltaY, shiftKey, ctrlKey, metaKey } = event
        event.preventDefault()
        if (ctrlKey || metaKey) {
            const x = event.clientX - this.#top.getBoundingClientRect().left
            this.zoomBy(2 ** (-deltaY / ZOOM_WHEEL), Math.max(0, x))
            return
        }
        const isOnNames = /** @type {Element} */ (event.target).closest('.sv-names')
        if (shiftKey || isOnNames) {
            // some browsers give the wheel sideways with Shift
            this.#scroll.scrollTop += deltaY || deltaX
            return
        }
        const along = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY
        layout.scrollTo(layout.first + along / layout.measureWidth)
        this.redraw()
    }

    #syncThumb() {
        const { first, span, total } = this.layout
        this.#thumb.style.left = `${(first / total) * 100}%`
        this.#thumb.style.width = `${Math.min(1, span / total) * 100}%`
    }

    /** The thumb goes along the song; held by an end, it zooms. @param {PointerEvent} pressed */
    #dragThumb(pressed) {
        const { layout } = this
        const { left, right } = this.#thumb.getBoundingClientRect()
        const { width } = this.#bar.getBoundingClientRect()
        const { first, span, total } = layout
        const end = Math.min(first + span, total)
        const grip = Math.min(12, (right - left) / 3)
        const isLeft = pressed.clientX < left + grip
        const isRight = pressed.clientX > right - grip
        const following = new AbortController()
        const { signal } = following
        const onMove = ({ clientX }) => {
            const by = ((clientX - pressed.clientX) / width) * total
            if (!isLeft && !isRight) layout.scrollTo(first + by)
            else {
                const shown = Math.max(0.5, isLeft ? end - Math.max(0, first + by) : span + by)
                layout.zoomTo(layout.width / shown)
                layout.scrollTo(isLeft ? end - layout.span : first)
            }
            this.redraw()
        }
        window.addEventListener('pointermove', onMove, { signal })
        for (const type of ['pointerup', 'pointercancel']) {
            window.addEventListener(type, () => following.abort(), { signal })
        }
    }

    // ── Patterns ──

    /** @param {string} id */
    selectPattern(id) {
        const idx = appState.patterns.findIndex((pattern) => pattern.id === id)
        if (idx >= 0) void this.#shell.cmd.setSelectedPatternIdx(idx)
        this.#shell.refresh()
    }

    /** Shows the pattern in its grid. @param {string} id */
    openPattern(id) {
        if (!this.patternOf(id)) return
        this.selectPattern(id)
        this.#shell.open('grid')
    }

    /** The row above or under the one of the pattern chosen. @param {number} by */
    #stepRow(by) {
        const rows = this.layout.lines.filter(({ kind, pattern }) => kind === 'pattern' && pattern)
        const idx = rows.findIndex(({ pattern }) => pattern === appState.selectedPattern)
        const row = rows[idx < 0 ? 0 : idx + by]
        if (row) this.selectPattern(row.id)
    }

    // ── Keys ──

    /** @param {KeyboardEvent} event */
    #onKey(event) {
        const target = /** @type {HTMLElement} */ (event.target)
        const isInAWindow = target.closest?.('[role="menu"], [role="dialog"], .sg-modal-overlay')
        if (!this.song || isTextEntry(target) || target.tagName === 'SELECT' || isInAWindow) return
        const run = this.#actionOf(event)
        if (!run) return
        event.preventDefault()
        event.stopImmediatePropagation()
        run()
    }

    /** @param {KeyboardEvent} event @returns {(() => void)|null} */
    #actionOf({ key, ctrlKey, metaKey, altKey, shiftKey }) {
        const { edits, selection, song } = this
        const { seq } = this.#shell
        if (ctrlKey || metaKey) {
            const cut = () => {
                selection.copy()
                edits.removeClips(selection.clips)
            }
            const withClips = {
                d: () => edits.repeatClips(selection.clips),
                c: () => selection.copy(),
                x: cut,
            }
            const always = {
                a: () => {
                    selection.select(song.clips)
                    this.redraw()
                },
                v: () => edits.paste(this.cursorMeasure),
                l: () => edits.toggleLoop(),
            }
            const letter = key.toLowerCase()
            if (letter in withClips) return selection.size > 0 ? withClips[letter] : letter === 'd' ? () => {} : null
            return (!shiftKey && always[letter]) || null
        }
        const sideways = { ArrowLeft: -1, ArrowRight: 1 }[key]
        if (sideways && altKey) return () => edits.moveClips(selection.clips, sideways)
        if (altKey) return null
        if (sideways) {
            return () => {
                seq.setSongCursor(Math.max(0, Math.floor(this.cursorMeasure) + sideways))
                this.#show(seq.songCursorMeasure)
            }
        }
        if (key === 'ArrowUp' || key === 'ArrowDown') return () => this.#stepRow(key === 'ArrowUp' ? -1 : 1)
        if (key === 'Delete' || key === 'Backspace') return () => edits.removeClips(selection.clips)
        if (key === 'Escape') return () => this.#letGo()
        return null
    }

    #letGo() {
        if (this.#gestures.isDragging) this.#gestures.cancel()
        else this.selection.select([])
        this.#menus.hide()
        this.redraw()
    }

    /** Brings a measure on the page. @param {number} measure */
    #show(measure) {
        const { layout } = this
        if (measure < layout.first) layout.scrollTo(measure)
        else if (measure > layout.first + layout.span - 1) layout.scrollTo(measure + 1 - layout.span)
        this.redraw()
    }
}
