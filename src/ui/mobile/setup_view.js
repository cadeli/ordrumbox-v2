// The setup of the app: what comes in from outside (MIDI files, sounds, MIDI devices), and the
// data kept in the browser.

import { clearAllCache } from '../../cache/idb_cache.js'
import { APP_VERSION } from '../../core/constants.js'
import DeferredSave from '../../core/deferred_save.js'
import { EVENTS } from '../../core/events.js'
import { logger } from '../../core/logger.js'
import { showToast } from '../../core/notify.js'
import { playbackEvents } from '../../state/event_bus.js'
import SongFiles from '../components/song_files.js'
import { button, card, el, setOptions, setPressed } from '../components/view_dom.js'

const REPOSITORY = 'https://github.com/cadeli/ordrumbox-v2'
const RESET_QUESTION =
    'Delete ALL your data: patterns, songs, kits, samples, synth sounds and settings? This cannot be undone.'

export default class SetupView {
    #shell
    #status
    #enable
    #output
    #clock
    #files
    /** The MIDI manager listened to: it only exists once MIDI was asked for. */
    #midi = null

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
        this.#files = new SongFiles({
            serviceRegistry: shell.registry,
            listen: shell.listen.bind(shell),
            sync: () => shell.sync(),
        })
    }

    createDOM() {
        const shell = this.#shell
        this.#status = el('p', { role: 'status' })
        this.#enable = button('', { className: 'mb-key' })
        this.#output = el('select', { ariaLabel: 'MIDI output' })
        this.#clock = button('Follow its clock', { className: 'mb-key' })
        shell.listen(this.#enable, 'click', () => void this.#toggleMidi())
        shell.listen(this.#output, 'change', () => this.#midi?.setSelectedOutput(this.#output.value))
        shell.listen(this.#clock, 'click', () => this.#midi?.toggleExternalSync())

        const reset = button('Delete everything', { className: 'mb-key' })
        shell.listen(reset, 'click', () => void this.#reset())
        const saveCopy = button('Save a copy', { className: 'mb-key' })
        shell.listen(saveCopy, 'click', () => this.#files.export())
        const openCopy = button('Open a copy…', { className: 'mb-key' })
        shell.listen(openCopy, 'click', () => this.#files.import())

        const canPickFolder = 'webkitdirectory' in HTMLInputElement.prototype
        const isSound = { multiple: true, accept: 'audio/*,.wav,.flac,.mp3,.aac' }
        return el('div', {}, [
            card('Import', [
                el('div', { className: 'mb-row mb-row-wrap' }, [
                    this.#filePicker('MIDI file', { accept: '.mid,.midi' }, ([file]) => this.#importMidi(file)),
                    this.#filePicker('Sounds', isSound, (files) => this.#importSounds(files)),
                    canPickFolder
                        ? this.#filePicker('Folder of sounds', { webkitdirectory: true }, (files) =>
                              this.#importSounds(files),
                          )
                        : null,
                ]),
                el('p', { textContent: 'A MIDI file becomes a new pattern. Sounds become a new kit.' }),
            ]),
            card('MIDI device', [
                this.#status,
                el('div', { className: 'mb-row mb-row-wrap' }, [this.#enable, this.#output, this.#clock]),
            ]),
            card('Your data', [
                el('p', {
                    textContent:
                        'Your work is kept in this browser only. A copy is a file with your patterns and songs.',
                }),
                el('div', { className: 'mb-row mb-row-wrap' }, [saveCopy, openCopy, reset]),
            ]),
            card('About', [
                el('p', { textContent: `orDrumbox ${APP_VERSION}, MIT licence` }),
                el('p', { textContent: 'Font: Maple Mono (SIL OFL 1.1)' }),
                el('p', {}, [
                    el('a', { href: REPOSITORY, target: '_blank', rel: 'noopener', textContent: 'Source code' }),
                ]),
            ]),
        ])
    }

    sync() {
        this.#follow(this.#shell.registry.midiManager ?? null)
        const midi = this.#midi
        const isReady = Boolean(midi?.isReady)
        this.#status.textContent = this.#statusText(midi)
        this.#enable.textContent = isReady ? 'Disconnect' : 'Connect'
        this.#output.disabled = !isReady || midi.outputs.length === 0
        const outputs = isReady ? midi.outputs.map(({ id, name }) => ({ value: id, label: name || 'Unnamed' })) : []
        setOptions(
            this.#output,
            outputs.length ? outputs : [{ value: '', label: 'No output' }],
            outputs.length ? midi.selectedOutputId : '',
        )
        this.#clock.disabled = !isReady
        setPressed(this.#clock, Boolean(isReady && midi.externalSyncEnabled))
    }

    #statusText(midi) {
        if (!midi) return 'Play the drums from MIDI pads (channel 10), or have the tracks play a machine.'
        if (!midi.isSupported()) return 'This browser has no MIDI.'
        if (!midi.isReady) return 'Not connected.'
        const names = midi.inputs.map(({ name }) => name || 'Unnamed')
        return names.length ? `Listening to ${names.join(', ')}` : 'Connected, no MIDI input found.'
    }

    /** Shows what becomes of a device while the view is open. */
    #follow(midi) {
        if (midi === this.#midi) return
        this.#midi = midi
        if (midi) this.#shell.listen(midi, 'statusChange', () => this.#shell.refresh())
    }

    async #toggleMidi() {
        const midi = await this.#shell.registry.getMidiManager()
        if (midi.isReady) midi.disable()
        else if (!(await midi.init())) showToast('MIDI is not available', 'warning')
        this.sync()
    }

    /**
     * A key that opens the file dialog.
     * @param {string} label
     * @param {Partial<HTMLInputElement>} props
     * @param {(files: File[]) => Promise<void>} onFiles
     */
    #filePicker(label, props, onFiles) {
        const input = el('input', { type: 'file', hidden: true, ariaLabel: label, ...props })
        const key = button(`${label}…`, { className: 'mb-key' })
        this.#shell.listen(key, 'click', () => input.click())
        this.#shell.listen(input, 'change', async () => {
            const files = [...(input.files ?? [])]
            input.value = ''
            if (files.length === 0) return
            key.disabled = true
            try {
                await onFiles(files)
            } catch (err) {
                logger.error('SetupView', `${label} import failed`, err)
                showToast(`Import failed: ${err.message}`, 'error')
            } finally {
                key.disabled = false
            }
        })
        return el('span', {}, [key, input])
    }

    async #importMidi(file) {
        const { warning, message } = (await this.#shell.registry.midiImportService.importFile(file)) ?? {}
        if (warning || message) showToast(warning ?? message, warning ? 'warning' : 'success')
    }

    async #importSounds(files) {
        const { audioImportService, audioEngine } = this.#shell.registry
        const { kitName, fileCount, skipped, warning } = await audioImportService.importDirectory(files)
        if (warning) {
            showToast(warning, 'warning')
            return
        }
        const assigned = await audioImportService.autoAssignSounds()
        if (assigned?.warning) showToast(assigned.warning, 'warning')
        audioEngine?.invalidateCache()
        playbackEvents.emit(EVENTS.PATTERN_CHANGE)
        const left = skipped.length ? `, not read: ${skipped.join(', ')}` : ''
        showToast(`${fileCount} sounds in the kit "${kitName}"${left}`, skipped.length ? 'warning' : 'success')
    }

    async #reset() {
        if (!window.confirm(RESET_QUESTION)) return
        // a save that waits would bring back what is deleted
        DeferredSave.cancelAll()
        try {
            await clearAllCache()
        } catch (err) {
            logger.error('SetupView', 'Reset failed', err)
            showToast('Your data could not be deleted', 'error')
            return
        }
        window.location.reload()
    }
}
