import { playbackEvents } from '../state/event_bus.js'

import { OrTab } from './components/or_tab.js'
import BasePanel from './base_panel.js'
import { EVENTS } from '../core/events.js'
import { NOTE_DEFAULTS } from '../core/note_schema.js'

import NoteSyncSection, { TAB_DEFS, loadScales } from './note_editor/note_sync_section.js'

export default class NoteEditor extends BasePanel {
    #externalContainer
    #note
    #track
    #beat
    #beatStep
    #tab
    #sync
    #serviceRegistry

    constructor({ serviceRegistry: sr = null } = {}) {
        super('ne-panel')
        this.#serviceRegistry = sr
        this.#externalContainer = null
        this.#note = null
        this.#track = null
        this.#beat = 0
        this.#beatStep = 0
        this.#tab = new OrTab({
            tabs: TAB_DEFS,
            defaultTab: 'triggers',
            onChange: () => this.sync(),
        })
        this.#sync = new NoteSyncSection(this)
    }

    get serviceRegistry() {
        return this.#serviceRegistry
    }
    get note() {
        return this.#note
    }
    get track() {
        return this.#track
    }
    get beat() {
        return this.#beat
    }
    get beatStep() {
        return this.#beatStep
    }
    get knobs() {
        return this.#sync.knobs
    }
    get tab() {
        return this.#tab
    }
    get externalContainer() {
        return this.#externalContainer
    }

    setContainer(el) {
        this.#externalContainer = el
        this.container = el
    }

    init() {
        this.beginInit()
        this.injectCSS()
        if (!this.#externalContainer) {
            this.createDOM()
            this.sync()
        } else {
            this.container.style.display = 'none'
        }
        this.subscribe()
    }

    onDestroy() {
        this.#sync.destroyControls()
    }

    createDOM() {
        if (this.#externalContainer) {
            this.container = this.#externalContainer
            return
        }
        super.createDOM()
    }

    subscribe() {
        this.sub(playbackEvents, EVENTS.NOTE_SELECT, (data) => {
            if (!data) return
            if (data.note) {
                if (this.isVisible) this.show(data)
            } else {
                this.#track = data.track
                this.#beat = data.beat
                this.#beatStep = data.beatStep
                this.#note = null
                if (this.isVisible) this.sync()
            }
        })
    }

    get isVisible() {
        if (this.#externalContainer) {
            return this.container.style.display !== 'none'
        }
        return super.isVisible
    }

    /**
     * Edit another note; its scales are loaded before it is drawn.
     * @param {{track: import('../model/track_schema.js').Track, note: import('../core/note_schema.js').Note, beat?: number, beatStep?: number}} data
     */
    async #setNote({ track, note, beat = 0, beatStep = 0 }) {
        this.#track = track
        this.#note = note
        this.#beat = beat
        this.#beatStep = beatStep
        await loadScales()
    }

    async show(data) {
        await this.#setNote(data)
        super.show()
    }

    async showInline(data) {
        await this.#setNote(data)
        this.container.style.display = 'block'
        this.sync()
    }

    async showDefaultNoteInline(data) {
        await this.#setNote({ ...data, note: { ...NOTE_DEFAULTS } })
        this.container.style.display = 'block'
        this.sync()
    }

    sync() {
        this.#sync.sync()
    }

    hide() {
        if (this.#externalContainer) {
            this.container.style.display = 'none'
        } else {
            super.hide()
        }
        this.#sync.destroyControls()
        this.#note = null
        this.#track = null
    }
}
