// src/ui/tools_panel/midi_import_section.js — Tools "Import" tab (MIDI file import).

import { showToast } from '../../core/notify.js'
import { logger } from '../../core/logger.js'

export default class MidiImportSection {
    #panel

    /** @param {import('../tools_panel.js').default} panel */
    constructor(panel) {
        this.#panel = panel
    }

    html() {
        return `
            <div class="ne-tab-panel ne-tab-panel-hidden" data-tab-panel="import">
                <div class="ne-row">
                    <button class="ne-btn" id="tp-import-midi" title="Import a Standard MIDI File (.mid) into a new pattern">Import MIDI</button>
                    <input type="file" id="tp-import-midi-file" class="hidden-file-input" accept=".mid,.midi">
                </div>
            </div>
        `
    }

    bind() {
        const root = this.#panel.container
        const importMidiFile = /** @type {HTMLInputElement} */ (root.querySelector('#tp-import-midi-file'))
        root.querySelector('#tp-import-midi').addEventListener('click', () => importMidiFile.click())
        importMidiFile.addEventListener('change', (e) => this.onImportMidiFile(e))
    }

    /** @param {Event} e */
    async onImportMidiFile(e) {
        const file = /** @type {HTMLInputElement} */ (e.target).files?.[0]
        if (!file) return

        try {
            const result = await this.#panel.serviceRegistry.midiImportService.importFile(file)
            if (result?.warning) {
                showToast(result.warning, 'warning')
            } else if (result?.message) {
                showToast(result.message, 'success')
            }
        } catch (err) {
            logger.error('ToolsPanel', 'MIDI Import failed', err)
            showToast('MIDI Import failed: ' + err.message, 'error')
        }
        ;/** @type {HTMLInputElement} */ (e.target).value = ''
    }
}
