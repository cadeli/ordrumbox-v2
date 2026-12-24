// src/ui/components/song_files.js
// The library kept, given and taken back: its songs and its patterns, saved in the
// browser or as a file. Shared by the Song screens.

import { appState } from '../../state/app_state.js'
import { emitStructureChanged } from '../../state/event_bus.js'
import { showToast } from '../../core/notify.js'
import DemoDialog from './demo_dialog.js'
import { downloadJson } from './download.js'
import { escapeHtml } from './ui_utils.js'

const songName = () => appState.songInfos?.name || 'Untitled'

export default class SongFiles {
    #host

    /** @param {import('./demo_dialog.js').DemoHost} host the screen its dialogs open from */
    constructor(host) {
        this.#host = host
    }

    async save() {
        try {
            await this.#host.serviceRegistry.songService.save(songName())
            showToast(`Song "${songName()}" saved`, 'success')
        } catch (err) {
            showToast('Save failed: ' + err.message, 'error')
        }
    }

    /**
     * Puts a library in place of the current one, and says how it went.
     * @param {string} done @param {(songService: any) => Promise<void>} replace
     */
    async #open(done, replace) {
        try {
            await replace(this.#host.serviceRegistry.songService)
            emitStructureChanged()
            this.#host.sync()
            showToast(`Song "${songName()}" ${done}`, 'success')
        } catch (err) {
            showToast('Load failed: ' + err.message, 'error')
        }
    }

    async load() {
        try {
            const keys = await this.#host.serviceRegistry.songService.listKeys()
            if (!keys.length) {
                showToast('No saved songs found', 'warning')
                return
            }

            const overlay = document.createElement('div')
            overlay.className = 'sg-modal-overlay'
            overlay.innerHTML = `
                <div class="sg-modal">
                    <div class="sg-modal-title">Load Song</div>
                    <select class="sg-modal-select" id="sg-load-select">
                        ${keys.map((k) => `<option value="${escapeHtml(k)}">${escapeHtml(k)}</option>`).join('')}
                    </select>
                    <div class="sg-modal-actions">
                        <button class="ne-btn" id="sg-load-ok">Load</button>
                        <button class="ne-btn" id="sg-load-cancel">Cancel</button>
                    </div>
                </div>
            `
            document.body.appendChild(overlay)

            const close = () => overlay.remove()
            this.#host.listen(overlay.querySelector('#sg-load-cancel'), 'click', close)
            this.#host.listen(overlay, 'click', (e) => {
                if (e.target === overlay) close()
            })

            this.#host.listen(overlay.querySelector('#sg-load-ok'), 'click', async () => {
                const choice = /** @type {HTMLSelectElement} */ (overlay.querySelector('#sg-load-select')).value
                close()

                await this.#open('loaded', async (songService) => {
                    const data = await songService.load(choice)
                    if (!data) throw new Error('no such song')
                    await songService.applyToAppState(data, choice)
                })
            })
        } catch (err) {
            showToast('Load failed: ' + err.message, 'error')
        }
    }

    openDemos() {
        return new DemoDialog(this.#host).open()
    }

    export() {
        const { data, filename } = this.#host.serviceRegistry.songService.exportToFile(songName())
        downloadJson(data, filename)
        showToast(`Song "${songName()}" exported`, 'success')
    }

    import() {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = '.odbox,.json'
        this.#host.listen(input, 'change', async () => {
            const file = input.files?.[0]
            if (!file) return

            await this.#open('imported', async (songService) => {
                const data = songService.parseImportedFile(await file.text())
                if (!data) throw new Error('invalid song file')
                await songService.applyToAppState(data, file.name.replace(/\.\w+$/, ''))
            })
        })
        input.click()
    }
}
