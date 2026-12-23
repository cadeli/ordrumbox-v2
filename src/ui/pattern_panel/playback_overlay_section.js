// src/ui/pattern_panel/playback_overlay_section.js
// Playhead animation, VU meter updates, RAF loop.

import { TICK, BEATS_PER_PAGE } from '../../core/constants.js'

import { appState } from '../../state/app_state.js'
import { getTracksArray } from '../../core/tracks.js'
import { color } from '../theme.js'
import { emitPageChanged } from '../../state/event_bus.js'
import { reportUserError } from '../../core/notify.js'

/** Level (percent) above which the character of a track opens its eyes. */
const AWAKE_PCT = 5

/**
 * A `.pp-vu` element carrying its cached child/index expandos (written on
 * first use).
 * @typedef {HTMLElement & {_trackIdx?: number, _fill?: HTMLElement|null, _lastPct?: number}} VuEl
 */

export default class PlaybackOverlaySection {
    /** @type {import('../pattern_panel.js').default} */
    #editor
    /** @type {number | null} */
    #rafId
    /** @type {HTMLDivElement | null} */
    #playhead
    /** @type {number} */
    #prevLoopTick
    /** @type {HTMLCanvasElement | null} */
    #waveformCanvas
    /** @type {NodeListOf<VuEl>|null} */
    #vuElCache

    /** @param {import('../pattern_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
        this.#rafId = null
        this.#playhead = null
        this.#prevLoopTick = -1
        this.#waveformCanvas = null
        this.#vuElCache = null
    }

    ensurePlayhead() {
        const editor = this.#editor
        if (!this.#playhead || !editor.container.contains(this.#playhead)) {
            if (this.#playhead) this.#playhead.remove()
            this.#playhead = document.createElement('div')
            this.#playhead.className = 'pp-playhead'
            this.#playhead.style.display = 'none'
            const header = editor.container.querySelector('.pp-header')
            if (header) {
                header.appendChild(this.#playhead)
            } else {
                editor.container.appendChild(this.#playhead)
            }
        }
    }

    hidePlayhead() {
        if (this.#playhead) this.#playhead.style.display = 'none'
    }

    resetPrevLoopTick() {
        this.#prevLoopTick = -1
    }

    startRafLoop() {
        if (this.#rafId) return
        const editor = this.#editor
        this.#waveformCanvas = editor.container?.querySelector('.pp-waveform-overlay')
        if (this.#waveformCanvas) this.#waveformCanvas.style.display = ''
        this.#vuElCache = /** @type {NodeListOf<VuEl>|null} */ (editor.container?.querySelectorAll('.pp-vu'))

        const loop = () => {
            const transport = editor.serviceRegistry.transport
            const mixer = editor.serviceRegistry.audioEngine?.mixer
            if (!transport?.isRunning || !mixer || !editor.container) {
                this.#rafId = null
                this.hidePlayhead()
                this.#resetVuAndWaveform()
                return
            }

            try {
                this.#updateVus(mixer)
                this.#updatePlayhead()
            } catch (err) {
                reportUserError('PatternPanel.overlayLoop', 'Pattern meters stopped updating', { cause: err })
            }
            this.#rafId = requestAnimationFrame(loop)
        }
        this.#rafId = requestAnimationFrame(loop)
    }

    stopRafLoop() {
        if (this.#rafId) {
            cancelAnimationFrame(this.#rafId)
            this.#rafId = null
        }
        this.#waveformCanvas = null
        this.#vuElCache = null
    }

    /** @param {import('../../audio/mixer.js').default} mixer */
    #updateVus(mixer) {
        if (appState.showVus === false) return
        if (!this.#vuElCache) {
            this.#vuElCache = /** @type {NodeListOf<VuEl>|null} */ (this.#editor.container?.querySelectorAll('.pp-vu'))
            if (!this.#vuElCache) return
        }
        const strips = mixer.strips
        const vuEls = this.#vuElCache
        const currentPattern = appState.selectedPattern
        const tracks = getTracksArray(currentPattern)
        for (let i = 0; i < vuEls.length; i++) {
            const vuEl = vuEls[i]
            let trackIdx = vuEl._trackIdx
            if (trackIdx === undefined) {
                trackIdx = vuEl._trackIdx = parseInt(vuEl.dataset.track, 10)
            }
            const track = tracks?.[trackIdx]
            const strip = track?.name ? strips[track.name] : null
            const level = strip?.getLevel ? strip.getLevel() : 0

            let fill = vuEl._fill
            if (!fill) fill = vuEl._fill = vuEl.querySelector('.pp-vu-fill')

            if (fill) {
                const roundedPct = Math.round(Math.min(level * 10, 1) * 100)
                if (vuEl._lastPct !== roundedPct) {
                    vuEl._lastPct = roundedPct
                    fill.style.height = roundedPct + '%'
                    vuEl.classList.toggle('pp-vu-awake', roundedPct > AWAKE_PCT)
                }
            }
        }
    }

    syncVusVisibility() {
        const editor = this.#editor
        if (!editor.container) return
        const hidden = appState.showVus === false
        editor.container.classList.toggle('pp-vus-hidden', hidden)

        if (hidden && this.#waveformCanvas) {
            this.#waveformCanvas.style.display = ''
        }
    }

    resetVuAndWaveform() {
        this.#resetVuAndWaveform()
    }

    #resetVuAndWaveform() {
        const editor = this.#editor
        if (!editor.container) return
        const vuEls = this.#vuElCache ?? /** @type {NodeListOf<VuEl>} */ (editor.container.querySelectorAll('.pp-vu'))
        for (const vuEl of vuEls) {
            vuEl._lastPct = 0
            const fill = /** @type {HTMLElement|null} */ (vuEl.querySelector('.pp-vu-fill'))
            if (fill) {
                fill.style.height = '0%'
                vuEl.classList.remove('pp-vu-awake')
            }
        }
        const canvas = /** @type {HTMLCanvasElement} */ (editor.container.querySelector('.pp-waveform-overlay'))
        if (canvas) {
            const ctx = canvas.getContext('2d')
            if (ctx) {
                ctx.fillStyle = color('surface-2')
                ctx.fillRect(0, 0, canvas.width, canvas.height)
            }
            canvas.style.display = 'none'
        }
    }

    #updatePlayhead() {
        const editor = this.#editor
        const transport = editor.serviceRegistry.transport
        if (!transport?.isRunning) return

        const pattern = appState.selectedPattern
        if (!pattern || !editor.container || !editor.layoutCache) return
        this.ensurePlayhead()

        const loopTick = editor.serviceRegistry.seq?.selectedPatternTick?.() ?? null
        if (loopTick === null) {
            // The song is playing other patterns than this one.
            this.hidePlayhead()
            return
        }

        if (loopTick === this.#prevLoopTick && this.#playhead.style.display !== 'none') return
        this.#prevLoopTick = loopTick

        const currentPatternBeat = Math.floor(loopTick / TICK)
        const startBeat = appState.currentPage * BEATS_PER_PAGE
        const endBeat = startBeat + BEATS_PER_PAGE

        if (currentPatternBeat < startBeat || currentPatternBeat >= endBeat) {
            const newPage = Math.floor(currentPatternBeat / BEATS_PER_PAGE)
            if (newPage !== appState.currentPage) {
                editor.serviceRegistry.cmd.setCurrentPage(newPage)
                editor.requestSync()
                emitPageChanged(editor.playbackEvents)
            }
            if (this.#playhead.style.display !== 'none') this.#playhead.style.display = 'none'
            return
        }

        const beatCache = editor.beatRectsCache[currentPatternBeat]
        if (!beatCache) {
            if (this.#playhead.style.display !== 'none') this.#playhead.style.display = 'none'
            return
        }

        // TICK is ticks per BEAT, so this is the position inside the beat
        const tickInBeat = loopTick % TICK
        const beatPhase = tickInBeat / TICK

        if (this.#playhead.style.display !== 'block') this.#playhead.style.display = 'block'
        const x = beatCache.left + beatPhase * beatCache.width

        this.#playhead.style.transform = `translate3d(${x}px, 0, 0)`
    }

    /** Clear loop element caches (called after full sync). */
    clearCaches() {
        this.#waveformCanvas = null
        this.#vuElCache = null
    }
}
