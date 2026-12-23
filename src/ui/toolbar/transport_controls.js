// src/ui/toolbar/transport_controls.js
// Transport section: start/stop, pattern/song mode switch, BPM toggle/slider, beats select.

import { playbackEvents, emitPageChanged } from '../../state/event_bus.js'
import { appState } from '../../state/app_state.js'
import { MAX_BEATS, isMobileViewport, PLAYBACK_MODE } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'
import { Lifecycle } from '../../core/lifecycle.js'

const BPM_MIN = 20
const BPM_MAX = 250

/** The two sides of the mode switch, in order. */
const MODES = [
    { mode: PLAYBACK_MODE.PATTERN, label: 'Patt', title: 'Play loops the selected pattern' },
    { mode: PLAYBACK_MODE.SONG, label: 'Song', title: 'Play runs the whole song' },
]

export default class TransportControls {
    /** Owns every listener bound through #life — released by destroy(). */
    #life = new Lifecycle()
    #toolbar

    /** @param {import('../toolbar.js').default} toolbar */
    constructor(toolbar) {
        this.#toolbar = toolbar
    }
    /** @type {HTMLButtonElement} */
    #startBtn
    /** @type {HTMLButtonElement} */
    #bpmToggle
    /** @type {HTMLDivElement} */
    #bpmPanel
    /** @type {HTMLInputElement} */
    #bpmSlider
    /** @type {HTMLSpanElement} */
    #bpmValue
    /** @type {HTMLSelectElement} */
    #beatsSelect
    /** @type {HTMLDivElement} */
    #modeRow
    #bpmOverride = null

    get startBtn() {
        return this.#startBtn
    }

    get bpmToggle() {
        return this.#bpmToggle
    }

    get bpmPanel() {
        return this.#bpmPanel
    }

    get bpmSlider() {
        return this.#bpmSlider
    }

    get bpmValue() {
        return this.#bpmValue
    }

    get beatsSelect() {
        return this.#beatsSelect
    }

    /** Releases every DOM listener bound through listen(). */
    destroy() {
        this.#life.destroy()
    }

    createDOM() {
        this.#startBtn = document.createElement('button')
        this.#startBtn.className = 'tb-start'
        this.#startBtn.textContent = '▶'
        this.#startBtn.title = 'Start / Stop'

        const modeWrap = document.createElement('div')
        modeWrap.className = 'tb-group tb-mode-group'
        const modeLabel = document.createElement('span')
        modeLabel.className = 'tb-label'
        modeLabel.textContent = 'Play mode'
        this.#modeRow = document.createElement('div')
        this.#modeRow.className = 'tb-mode-row'
        this.#modeRow.setAttribute('role', 'group')
        this.#modeRow.setAttribute('aria-label', 'Play mode')
        this.#modeRow.append(
            ...MODES.map(({ mode, label, title }) => {
                const btn = document.createElement('button')
                btn.className = 'tb-mode-btn'
                btn.dataset.mode = mode
                btn.textContent = label
                btn.title = title
                return btn
            }),
        )
        modeWrap.append(modeLabel, this.#modeRow)

        const bpmWrap = document.createElement('div')
        bpmWrap.className = 'tb-group'

        const bpmLabel = document.createElement('span')
        bpmLabel.className = 'tb-label'
        bpmLabel.textContent = 'BPM'

        this.#bpmToggle = document.createElement('button')
        this.#bpmToggle.className = 'tb-bpm-toggle'
        this.#bpmToggle.textContent = '120'
        bpmWrap.appendChild(bpmLabel)
        bpmWrap.appendChild(this.#bpmToggle)

        this.#bpmPanel = document.createElement('div')
        this.#bpmPanel.className = 'tb-bpm-panel'
        this.#bpmSlider = document.createElement('input')
        this.#bpmSlider.type = 'range'
        this.#bpmSlider.min = String(BPM_MIN)
        this.#bpmSlider.max = String(BPM_MAX)
        this.#bpmSlider.step = '1'
        this.#bpmValue = document.createElement('span')
        this.#bpmValue.className = 'tb-bpm-val'
        this.#bpmPanel.appendChild(this.#bpmSlider)
        this.#bpmPanel.appendChild(this.#bpmValue)
        bpmWrap.appendChild(this.#bpmPanel)

        const beatsWrap = document.createElement('div')
        beatsWrap.className = 'tb-group tb-beats-group'
        const beatsLabel = document.createElement('span')
        beatsLabel.className = 'tb-label'
        beatsLabel.textContent = 'Beats'
        this.#beatsSelect = document.createElement('select')
        for (let i = 1; i <= MAX_BEATS; i++) {
            const opt = document.createElement('option')
            opt.value = String(i)
            opt.textContent = String(i)
            this.#beatsSelect.appendChild(opt)
        }
        beatsWrap.appendChild(beatsLabel)
        beatsWrap.appendChild(this.#beatsSelect)

        return { startBtn: this.#startBtn, modeWrap, bpmWrap, beatsWrap }
    }

    /**
     * Renders the transport: run state, BPM (one pending slider override wins
     * over the pattern value) and the beat count.
     * @param {{isRunning: boolean, playMode: string, bpm: number, beatCount: number}} data
     */
    sync(data) {
        const bpm = this.#bpmOverride ?? data.bpm
        this.#bpmOverride = null

        this.#startBtn.textContent = data.isRunning ? '■' : '▶'
        this.#startBtn.classList.toggle('running', data.isRunning)
        this.#startBtn.title =
            data.playMode === PLAYBACK_MODE.SONG ? 'Start / Stop the song' : 'Start / Stop the pattern'
        for (const btn of this.#modeRow.querySelectorAll('button')) {
            const isOn = btn.dataset.mode === data.playMode
            btn.classList.toggle('active', isOn)
            btn.setAttribute('aria-pressed', String(isOn))
        }
        this.#bpmSlider.value = String(bpm)
        this.#bpmValue.textContent = String(bpm)
        this.#bpmToggle.textContent = String(bpm)
        this.#beatsSelect.value = String(data.beatCount)
    }

    bindEvents() {
        // Fresh signal if this is a re-init cycle after destroy().
        this.#life.reset()

        this.#life.listen(this.#startBtn, 'click', () => {
            this.#toolbar.serviceRegistry.seq.toggleStartStop()
        })

        this.#life.listen(this.#modeRow, 'click', (e) => {
            const btn = /** @type {HTMLElement|null} */ (/** @type {Element} */ (e.target).closest('.tb-mode-btn'))
            if (btn) this.#chooseMode(btn.dataset.mode)
        })

        this.#life.listen(this.#bpmToggle, 'click', () => {
            this.#bpmPanel.classList.toggle('open')
        })

        this.#life.listen(this.#bpmSlider, 'input', () => {
            const bpm = parseInt(this.#bpmSlider.value, 10)
            this.#bpmValue.textContent = String(bpm)
            this.#bpmToggle.textContent = String(bpm)
            this.#bpmOverride = bpm
            this.#toolbar.serviceRegistry.seq?.setTempo(bpm)
            playbackEvents.emit(EVENTS.BPM_CHANGE, bpm)
        })

        this.#life.listen(this.#beatsSelect, 'change', () => {
            const val = parseInt(this.#beatsSelect.value, 10)
            if (isNaN(val)) return
            const pattern = appState.selectedPattern
            if (!pattern) return
            this.#toolbar.serviceRegistry.cmd.setPatternBeatCount(pattern, val)
            this.#toolbar.serviceRegistry.cmd.resetPage()
            emitPageChanged()
        })
    }

    /**
     * Chooses what plays, and shows the view of that mode: the Song view, or the
     * grid in its place. Another view stays open; the mobile layout has no Song view.
     * @param {string} mode
     */
    #chooseMode(mode) {
        this.#toolbar.serviceRegistry.cmd.setPlayMode(mode)
        if (isMobileViewport()) return
        if (mode === PLAYBACK_MODE.SONG) playbackEvents.emit(EVENTS.SONG_TOGGLE)
        else if (appState.currentView === 'song') playbackEvents.emit(EVENTS.EDIT_TOGGLE)
    }
}
