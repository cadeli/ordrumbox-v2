// src/ui/mobile/mobile_shell.js
// The interface: a header to play, one view at a time, tabs under the thumb. A wide screen has
// the same views, laid out for it, plus the grids of the pattern and of the song.

import BasePanel from '../base_panel.js'
import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { playbackEvents, emitStructureChanged } from '../../state/event_bus.js'
import { isMobileViewport } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'
import { isTrackListFull } from '../../core/tracks.js'
import BreedView from './breed_view.js'
import CircleView from './circle_view.js'
import DjView from './dj_view.js'
import MixerView from './mixer_view.js'
import MobileHeader from './mobile_header.js'
import PadsView from './pads_view.js'
import PanelView from './panel_view.js'
import SetupView from './setup_view.js'
import SoundView from './sound_view.js'
import SongView from '../song_view/song_view.js'
import Spectrum from './spectrum.js'
import { button, el, selectedTrack, setPressed } from '../components/view_dom.js'

/**
 * What a view is to the shell. `createDOM()` is called once, `sync()` whenever the model
 * changed while it shows, `enter()` when it takes the screen, `frame()` at each frame while the app plays, `leave()` when
 * another view takes its place.
 * @typedef {{createDOM: () => HTMLElement, sync: () => void, enter?: () => void, frame?: () => void, leave?: () => void}} MobileView
 */

const TABS = [
    { id: 'dj', label: 'DJ', icon: '🎧', View: DjView },
    { id: 'circle', label: 'Beat', icon: '◎', View: CircleView },
    { id: 'pads', label: 'Pads', icon: '▦', View: PadsView },
    { id: 'mixer', label: 'Mix', icon: '🎚', View: MixerView },
    { id: 'sound', label: 'Sound', icon: '♪', View: SoundView },
    { id: 'breed', label: 'Breed', icon: '♥', View: BreedView },
]
/** What a wide screen has besides. */
const WIDE_TABS = [
    { id: 'grid', label: 'Pattern', icon: '▤' },
    { id: 'song', label: 'Song', icon: '▥' },
]

/** Everything after which a view may show something else. */
const MODEL_EVENTS = [
    EVENTS.PATTERN_CHANGE,
    EVENTS.PATTERN_STRUCTURE_CHANGE,
    EVENTS.PATTERN_META_CHANGE,
    EVENTS.SELECTED_PATTERN_CHANGE,
    EVENTS.NOTE_CHANGE,
    EVENTS.TRACK_SELECT,
    EVENTS.TRACK_PARAM_CHANGE,
    EVENTS.DRUMKIT_CHANGE,
    EVENTS.HISTORY_CHANGE,
    EVENTS.PLAY_MODE_CHANGE,
    EVENTS.BPM_CHANGE,
    EVENTS.MASTER_VOLUME_CHANGE,
    EVENTS.PLAYBACK_START,
    EVENTS.PLAYBACK_STOP,
]

const HOME = 'dj'
/** Opened from the header: it has no tab. */
const SETUP = 'setup'

export default class MobileShell extends BasePanel {
    #registry
    #header
    #spectrum
    /** @type {Map<string, MobileView>} */
    #views
    /** @type {Map<string, HTMLElement>} */
    #pages = new Map()
    /** @type {Map<string, HTMLButtonElement>} */
    #tabs = new Map()
    #current = HOME
    #beforeSetup = HOME
    #syncRaf = 0
    #frameRaf = 0

    /**
     * @param {object} deps
     * @param {import('../../state/service_loader.js').ServiceRegistry} deps.serviceRegistry
     * @param {import('./panel_view.js').HostedPanel} deps.gridPanel the grid of the pattern
     */
    constructor({ serviceRegistry, gridPanel }) {
        super('mobile-shell')
        this.#registry = serviceRegistry
        this.#header = new MobileHeader(this)
        this.#spectrum = new Spectrum(() => serviceRegistry.audioEngine?.getAnalyserData?.())
        this.#views = new Map(TABS.map(({ id, View }) => /** @type {[string, MobileView]} */ ([id, new View(this)])))
        this.#views.set(SETUP, new SetupView(this))
        this.#views.set('grid', new PanelView(this, gridPanel))
        this.#views.set('song', new SongView(this))
    }

    get registry() {
        return this.#registry
    }

    get cmd() {
        return this.#registry.cmd
    }

    get seq() {
        return this.#registry.seq
    }

    get isRunning() {
        return Boolean(this.#registry.transport?.isRunning)
    }

    get currentView() {
        return this.#current
    }

    createDOM() {
        const tabBar = el('nav', { className: 'mb-tabs' })
        for (const { id, label, icon } of [...TABS, ...WIDE_TABS]) {
            const tab = button('', { className: 'mb-tab', dataset: { tab: id } })
            tab.append(el('span', { className: 'mb-tab-icon', textContent: icon, aria: { hidden: true } }), label)
            this.#tabs.set(id, tab)
            tabBar.append(tab)
        }
        const main = el('main', { className: 'mb-main' })
        for (const [id, view] of this.#views) {
            const page = view.createDOM()
            page.classList.add('mb-view', `mb-${id}`)
            page.hidden = true
            this.#pages.set(id, page)
            main.append(page)
        }
        this.container = el('div', { id: this.id }, [
            this.#header.createDOM(),
            main,
            this.#spectrum.createDOM(),
            tabBar,
        ])
        document.body.append(this.container)

        this.listen(tabBar, 'click', (event) => {
            const tab = /** @type {HTMLElement} */ (event.target).closest('.mb-tab')
            if (tab) this.open(/** @type {HTMLElement} */ (tab).dataset.tab)
        })
        // the slots left free by the tracks are the same list in several views
        this.listen(this.container, 'change', ({ target }) => {
            const select = /** @type {HTMLSelectElement} */ (target)
            if (!select.classList.contains('mb-add')) return
            const type = select.value
            select.value = ''
            void this.addTrack(type)
        })
        // a held control must not open the menu of the browser, nor select text
        this.listen(this.container, 'contextmenu', (event) => event.preventDefault())
        this.listen(window, 'resize', () => this.#fit())
        this.open(this.#current)
        this.#fit()
    }

    onDestroy() {
        cancelAnimationFrame(this.#syncRaf)
        cancelAnimationFrame(this.#frameRaf)
        this.#syncRaf = 0
        this.#frameRaf = 0
        this.container?.remove()
    }

    subscribe() {
        for (const event of MODEL_EVENTS) this.sub(playbackEvents, event, () => this.refresh())
    }

    /** Shows one view. @param {string} id */
    open(id) {
        if (!this.#views.has(id)) return
        if (id !== this.#current) this.#views.get(this.#current)?.leave?.()
        this.#current = id
        for (const [name, page] of this.#pages) page.hidden = name !== id
        for (const [name, tab] of this.#tabs) setPressed(tab, name === id)
        this.container.dataset.view = id
        this.#views.get(id).enter?.()
        this.sync()
    }

    /** Opens the setup, or goes back to the view it was opened from. */
    toggleSetup() {
        if (this.#current === SETUP) {
            this.open(this.#beforeSetup)
            return
        }
        this.#beforeSetup = this.#current
        this.open(SETUP)
    }

    /** A narrow screen has no room for the grids. */
    #fit() {
        const isWide = !isMobileViewport()
        for (const { id } of WIDE_TABS) this.#tabs.get(id).hidden = !isWide
        if (!isWide && WIDE_TABS.some(({ id }) => id === this.#current)) this.open(HOME)
        this.#spectrum.resize()
        this.refresh()
    }

    /** Brings the shell up to date with the model, once per frame however much changed. */
    refresh() {
        if (this.#syncRaf) return
        this.#syncRaf = requestAnimationFrame(() => {
            this.#syncRaf = 0
            this.sync()
        })
    }

    sync() {
        if (!this.container) return
        this.#header.sync()
        this.#views.get(this.#current).sync()
        this.#watch()
    }

    /** Chooses the track every view works on. @param {number} trackIdx */
    selectTrack(trackIdx) {
        const track = selectedTrack().tracks[trackIdx]
        if (track) playbackEvents.emit(EVENTS.TRACK_SELECT, { track, trackIdx })
    }

    /** Adds a track with the sound it gets, in one undo step, and chooses it. @param {string} type */
    async addTrack(type) {
        const { pattern, cmd, registry } = this
        if (!type || !pattern) return
        const autoAssign = await registry.getAutoAssign()
        if (isTrackListFull(pattern)) return
        const track = cmd.recordTransaction(`Add ${type}`, () => {
            const added = cmd.addTrack(pattern, type)
            autoAssign.autoAssignTrackSounds(added)
            return added
        })
        emitStructureChanged([track])
        playbackEvents.emit(EVENTS.TRACK_SELECT, { track, trackIdx: pattern.tracks.indexOf(track) })
    }

    /** Sound level of a track right now, 0 to 1. @param {string} trackName */
    levelOf(trackName) {
        return this.#registry.audioEngine?.mixer?.strips?.[trackName]?.getLevel?.() ?? 0
    }

    /** The master settings as they are saved. */
    get master() {
        return soundRegistry.settings.master
    }

    /** Runs the animation while the app plays, then until the spectrum has fallen. */
    #watch() {
        if (this.#frameRaf) return
        const step = () => {
            this.#frameRaf = 0
            if (!this.container?.isConnected) return
            this.#views.get(this.#current).frame?.()
            const isFalling = this.#spectrum.draw(this.isRunning)
            if (this.isRunning || isFalling) this.#frameRaf = requestAnimationFrame(step)
        }
        this.#frameRaf = requestAnimationFrame(step)
    }

    /** @returns {import('../../model/pattern_schema.js').Pattern|undefined} */
    get pattern() {
        return appState.selectedPattern
    }
}
