import { appState } from '../state/app_state.js'
import { playbackEvents } from '../state/event_bus.js'
import { getTracksArray } from '../core/tracks.js'
import BasePanel from './base_panel.js'
import NoteGauge from './components/note_gauge.js'
import RollSelection from './piano_roll/roll_selection.js'
import NoteInputSection from './piano_roll/note_input_section.js'
import ViewportSection from './piano_roll/viewport_section.js'
import RenderSection from './piano_roll/render_section.js'
import MenuSection from './piano_roll/menu_section.js'
import PlaybackSection from './piano_roll/playback_section.js'
import PianoRollDrag from './piano_roll/piano_roll_drag.js'
import { EVENTS } from '../core/events.js'
import { BEATS_PER_PAGE } from '../core/constants.js'

export default class PianoRollPanel extends BasePanel {
    #track
    #selectedTrackIdx
    #resizeObserver
    #boundOnKeyDown
    #boundOnWheel
    #selection = new RollSelection()
    #input
    #viewport
    #render
    #menu
    #playback
    #gauge
    #drag
    #serviceRegistry

    /**
     * @param {object} [deps]  Optional dependency overrides (DI).
     * @param {typeof import('../state/app_state.js').appState} [deps.appState]
     * @param {typeof import('../state/service_loader.js').serviceRegistry} [deps.serviceRegistry]
     * @param {typeof import('../state/event_bus.js').playbackEvents} [deps.playbackEvents]
     */
    constructor(deps = {}) {
        super('piano-roll-panel')
        this.#serviceRegistry = deps.serviceRegistry
        this.#track = null
        this.#selectedTrackIdx = -1
        this.#resizeObserver = null
        this.#input = new NoteInputSection(this)
        this.#viewport = new ViewportSection(this)
        this.#render = new RenderSection(this)
        this.#menu = new MenuSection(this)
        this.#playback = new PlaybackSection(this)
        this.#gauge = new NoteGauge(() => this.container, {
            // the piano roll replaces every note element on each repaint, so the
            // anchor is resolved again for every edit
            resolveAnchor: (note) => {
                const idx = this.#track?.notes?.indexOf(note) ?? -1
                return idx < 0 ? null : this.container?.querySelector(`.pp-pr-note[data-note="${idx}"]`)
            },
        })
        this.#drag = new PianoRollDrag(this)
    }

    get serviceRegistry() {
        return this.#serviceRegistry
    }

    createDOM() {
        super.createDOM()
        this.container.classList.add('workspace-panel')
        this.container.style.display = 'none'
        this.container.innerHTML = `
            <div class="ne-header">
                <span class="ne-track">Piano Roll<span id="pp-pr-track-name"></span></span>
                <span id="pp-pr-page-nav" style="margin-left:auto;display:flex;align-items:center;gap:4px">
                    <button id="pp-pr-prev" class="pp-pr-page-btn" title="Previous page (←)">◀</button>
                    <span id="pp-pr-page-info"></span>
                    <button id="pp-pr-next" class="pp-pr-page-btn" title="Next page (→)">▶</button>
                </span>
            </div>
            <div class="pp-piano-roll" id="pp-piano-roll">
                <div class="pp-piano-scroll" id="pp-piano-scroll">
                    <div class="pp-piano-keys" id="pp-piano-keys"></div>
                    <div class="pp-piano-grid" id="pp-piano-grid"></div>
                </div>
            </div>
        `
    }

    subscribe() {
        this.sub(playbackEvents, EVENTS.NOTE_CHANGE, () => this.syncNotes())
        this.sub(playbackEvents, EVENTS.TRACK_PARAM_CHANGE, () => this.syncNotes())
        this.sub(playbackEvents, EVENTS.PATTERN_STRUCTURE_CHANGE, () => {
            this.#resolveTrack()
            this.#render.invalidateAll()
            this.sync()
        })
        this.sub(playbackEvents, EVENTS.TRACK_SELECT, (data) => {
            if (!data) return
            const trackChanged = data.track !== this.#track || data.trackIdx !== this.#selectedTrackIdx
            this.#track = data.track
            this.#selectedTrackIdx = data.trackIdx
            if (this.isVisible && trackChanged) {
                this.#render.requestCenter()
                this.#render.invalidateAll()
                this.sync()
            }
        })
        this.sub(playbackEvents, EVENTS.PATTERN_META_CHANGE, () => {
            if (!this.isVisible) return
            this.#viewport.clampPage()
            this.#render.invalidateAll()
            this.sync()
        })
        this.sub(playbackEvents, EVENTS.PLAYBACK_START, () => this.#playback.start())
        this.sub(playbackEvents, EVENTS.PLAYBACK_STOP, () => {
            this.#playback.stop()
            this.#playback.hidePlayhead()
            this.#playback.resetPrevLoopTick()
        })
        this.listen(this.container, 'mousedown', (e) => this.#drag.onMouseDown(/** @type {MouseEvent} */ (e)))
        this.listen(this.container, 'click', (e) => {
            // A note drag ends over the note it started on, and clicking an
            // already selected note deletes it: that click is not a click.
            if (this.#drag.consumeClick()) return
            this.#input.onClick(/** @type {MouseEvent} */ (e))
        })
        this.listen(this.container, 'contextmenu', (e) => this.#menu.onContextMenu(/** @type {MouseEvent} */ (e)))
        this.#resizeObserver = new ResizeObserver(() => this.#viewport.onResize())
        this.#boundOnKeyDown = (e) => this.#input.onKeyDown(e)
        this.#boundOnWheel = (e) => this.#viewport.onWheel(e)
        this.listen(this.container?.querySelector('#pp-pr-prev'), 'click', () => this.#viewport.prevPage())
        this.listen(this.container?.querySelector('#pp-pr-next'), 'click', () => this.#viewport.nextPage())
    }

    #resolveTrack() {
        const pattern = appState.selectedPattern
        const idx = appState.selectedTrackIdx
        const track = getTracksArray(pattern)?.[idx]
        if (track) {
            this.#track = track
            this.#selectedTrackIdx = idx
        }
    }

    show() {
        this.#render.requestCenter()
        this.#render.invalidateAll()
        this.clearSelection()
        this.#resolveTrack()
        this.container.style.display = 'flex'
        this.sync()
        if (this.#track) {
            playbackEvents.emit(EVENTS.TRACK_SELECT, { track: this.#track, trackIdx: this.#selectedTrackIdx })
        }
        const scrollEl = this.container.querySelector('#pp-piano-scroll')
        if (scrollEl && this.#resizeObserver) {
            this.#resizeObserver.disconnect()
            this.#resizeObserver.observe(scrollEl)
        }
        // Visibility-scoped, not panel-scoped: rebound on every show() and
        // released by hide()/onDestroy(), so they keep manual add/remove.
        document.addEventListener('keydown', this.#boundOnKeyDown)
        this.container?.addEventListener('wheel', this.#boundOnWheel, { passive: false })
        if (this.#serviceRegistry.transport?.isRunning) this.#playback.start()
    }

    hide() {
        super.hide()
        this.#resizeObserver?.disconnect()
        this.#playback.stop()
        this.#playback.hidePlayhead()
        this.#playback.clearIllumination()
        this.#gauge.hide()
        this.#drag.cancel()
        this.clearSelection()
        this.#menu.hide()
        document.removeEventListener('keydown', this.#boundOnKeyDown)
        this.container?.removeEventListener('wheel', this.#boundOnWheel)
    }

    onDestroy() {
        this.#resizeObserver?.disconnect()
        this.#playback.stop()
        this.#menu.hide()
        this.#gauge.hide()
        this.#drag.cancel()
        if (this.#boundOnKeyDown) document.removeEventListener('keydown', this.#boundOnKeyDown)
    }

    sync() {
        this.#render.sync()
    }

    pageInfo() {
        const track = this.#track
        const pattern = appState.selectedPattern
        const stepsPerBeat = track?.stepsPerBeat ?? 4
        const beatCount = pattern?.beatCount ?? 4
        const totalSteps = beatCount * stepsPerBeat
        const pageStartStep = appState.currentPage * BEATS_PER_PAGE * stepsPerBeat
        const pageEndStep = Math.min(pageStartStep + BEATS_PER_PAGE * stepsPerBeat, totalSteps)
        return {
            stepsPerBeat,
            beatCount,
            totalSteps,
            pageStartStep,
            pageEndStep,
            visibleSteps: pageEndStep - pageStartStep,
        }
    }

    applySelection() {
        if (!this.container) return
        this.container.querySelectorAll('.pp-pr-note.selected').forEach((el) => el.classList.remove('selected'))
        if (!this.#selection.note) return
        const idx = (this.#track?.notes ?? []).indexOf(this.#selection.note)
        if (idx < 0) return
        this.container.querySelector(`.pp-pr-note[data-note="${idx}"]`)?.classList.add('selected')
    }

    clearSelection() {
        this.#selection.clear()
        playbackEvents.emit(EVENTS.NOTE_SELECT, null)
    }

    // ─── Public API ───────────────────────────────────────────────────────
    /** What is selected in the roll; changed through its own operations. */
    get selection() {
        return this.#selection
    }

    get track() {
        return this.#track
    }

    /**
     * Index of the track being edited: a mirror of appState.selectedTrackIdx, but
     * -1 while no pattern/track is loaded.
     * @returns {number}
     */
    get selectedTrackIdx() {
        return this.#selectedTrackIdx
    }

    get viewport() {
        return this.#viewport
    }

    get render() {
        return this.#render
    }

    get playback() {
        return this.#playback
    }

    get gauge() {
        return this.#gauge
    }

    syncNotes() {
        this.#render.syncNotes()
    }
}
