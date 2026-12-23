// src/ui/tools_panel.js — Coordinator
//
// Thin coordinator that delegates tab rendering/binding to section modules.

import { bindTabToggles } from './components/ui_utils.js'
import BasePanel from './base_panel.js'
import PatternSection from './tools_panel/pattern_section.js'
import ExportSection from './tools_panel/export_section.js'
import MidiImportSection from './tools_panel/midi_import_section.js'
import MidiSection from './tools_panel/midi_section.js'
import CacheSection from './tools_panel/cache_section.js'

export default class ToolsPanel extends BasePanel {
    #pattern
    #export
    #import
    #midi
    #cache
    #serviceRegistry

    /**
     * @param {object} [deps]
     * @param {typeof import('../state/service_loader.js').serviceRegistry} [deps.serviceRegistry]
     */
    constructor({ serviceRegistry: sr = null } = {}) {
        super('tools-panel')
        this.#serviceRegistry = sr
        this.#pattern = new PatternSection(this)
        this.#export = new ExportSection(this)
        this.#import = new MidiImportSection(this)
        this.#midi = new MidiSection(this)
        this.#cache = new CacheSection(this)
    }

    get serviceRegistry() {
        return this.#serviceRegistry
    }

    /** The delay/repeat slider widget of the export section (not a count).
     *  @returns {import('./components/or_slider.js').OrSlider|null} */
    get wavLoopsSlider() {
        return this.#export.wavLoopsSlider
    }

    /** @returns {HTMLButtonElement|null} */
    get exportWavBtn() {
        return this.#export.wavBtn
    }

    createDOM() {
        super.createDOM()

        this.container.innerHTML = `
            <div class="ne-header">
                <span class="ne-track">Tools</span>
            </div>
            <div class="ne-tab-bar">
                <button class="ne-tab-btn active" data-ne-tab="pattern">Pattern</button>
                <button class="ne-tab-btn" data-ne-tab="export">Export</button>
                <button class="ne-tab-btn" data-ne-tab="import">Import</button>
                <button class="ne-tab-btn" data-ne-tab="midi-status">Status</button>
                <button class="ne-tab-btn" data-ne-tab="midi">MIDI</button>
                <button class="ne-tab-btn" data-ne-tab="cache">Cache</button>
            </div>
            ${this.#pattern.html()}
            ${this.#export.html()}
            ${this.#import.html()}
            ${this.#midi.htmlStatus()}
            ${this.#midi.html()}
            ${this.#cache.html()}
        `

        this.#pattern.bind()
        this.#export.bind()
        this.#import.bind()
        this.#midi.bind()
        this.#cache.bind()

        bindTabToggles(this.container)
    }

    subscribe() {}

    onDestroy() {
        this.#midi.destroy()
    }

    sync() {
        this.#midi.sync()
        if (this.isVisible) {
            this.#cache.refresh()
        }
    }

    async exportMidi() {
        return this.#export.exportMidi()
    }
}
