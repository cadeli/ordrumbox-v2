// src/ui/song_view/song_cards.js
// The keys under the song: which song, how it is arranged and exported, and the library
// that holds it.

import { appState } from '../../state/app_state.js'
import { playbackEvents } from '../../state/event_bus.js'
import { EVENTS } from '../../core/events.js'
import { logger } from '../../core/logger.js'
import { showToast } from '../../core/notify.js'
import { zipFiles } from '../../core/zip.js'
import { downloadBlob } from '../components/download.js'
import SongFiles from '../components/song_files.js'
import { button, card, el, setOptions, setPressed } from '../components/view_dom.js'

const ZOOM_STEP = 1.5

export default class SongCards {
    #view
    #files
    #songs
    /** @type {Record<string, HTMLButtonElement>} */
    #keys = {}

    /** @param {import('./song_view.js').default} view */
    constructor(view) {
        this.#view = view
        const { shell } = view
        this.#files = new SongFiles({
            serviceRegistry: shell.registry,
            listen: shell.listen.bind(shell),
            sync: () => shell.sync(),
        })
    }

    #key(label, title, run) {
        const key = button(label, { title, ariaLabel: title })
        this.#view.shell.listen(key, 'click', run)
        this.#keys[label] = key
        return key
    }

    createDOM() {
        const view = this.#view
        const { edits, shell } = view
        const files = this.#files
        this.#songs = el('select', { ariaLabel: 'Song shown' })
        shell.listen(this.#songs, 'change', () => this.#choose(Number(this.#songs.value)))
        const row = (keys) => el('div', { className: 'mb-row' }, keys)
        const measureAt = () => Math.floor(view.cursorMeasure)

        return el('div', { className: 'sv-cards' }, [
            card('Song', [
                row([this.#songs]),
                row([
                    this.#key('NEW', 'New song', () => this.#create()),
                    this.#key('DUP', 'Duplicate the song', () => this.#duplicate()),
                    this.#key('REN', 'Rename the song', () => this.#rename()),
                    this.#key('DEL', 'Delete the song', () => this.#remove()),
                ]),
            ]),
            card('Arrange', [
                row([
                    this.#key('LOOP', 'Loop on or off (Ctrl+L)', () => edits.toggleLoop()),
                    this.#key('CLEAR', 'Remove the loop', () => edits.clearLoop()),
                    this.#key('REWIND', 'Back to the start', () => view.rewind()),
                    this.#key('FOLLOW', 'The page follows the song as it plays', () => view.toggleFollow()),
                    this.#key('ZOOM -', 'Zoom out', () => view.zoomBy(1 / ZOOM_STEP)),
                    this.#key('ZOOM +', 'Zoom in', () => view.zoomBy(ZOOM_STEP)),
                    this.#key('FIT', 'The whole song across the page', () => view.fit()),
                ]),
                row([
                    this.#key('+ MEAS', 'Insert a measure at the cursor', () => edits.insertMeasure(measureAt())),
                    this.#key('- MEAS', 'Delete the measure at the cursor', () =>
                        edits.deleteMeasures({ first: measureAt(), end: measureAt() + 1 }),
                    ),
                    this.#key('SWAP', 'Swap two parts of the song', () => edits.swapParts()),
                    this.#key('BREAK', 'A break before a part', () => edits.surpriseBreak()),
                    this.#key('FINISH', 'A finish that climbs', () => edits.buildFinish()),
                    this.#key('WAV', 'Export the song as audio', () => this.#exportWav()),
                    this.#key('STEMS', 'Export one audio file per instrument', () => this.#exportStems()),
                    this.#key('MIDI', 'Export the song as MIDI', () => this.#exportMidi()),
                ]),
            ]),
            card('Library', [
                row([
                    this.#key('SAVE', 'Save the library in the browser', () => this.#save()),
                    this.#key('LOAD', 'Load a library saved in the browser', () => files.load()),
                    this.#key('DEMOS', 'Demo songs and patterns by style', () => files.openDemos()),
                ]),
                row([
                    this.#key('EXPORT', 'Export the library to a file', () => files.export()),
                    this.#key('IMPORT', 'Import a library from a file', () => files.import()),
                ]),
            ]),
        ])
    }

    sync() {
        const { song, loop, isFollowing, cursorMeasure, layout } = this.#view
        const songs = (appState.songs ?? []).map(({ name }, i) => ({
            value: String(i),
            label: name || `Song ${i + 1}`,
        }))
        setOptions(
            this.#songs,
            songs.length ? songs : [{ value: '', label: 'No song' }],
            song ? String(appState.selectedSongIdx) : '',
        )
        const keys = this.#keys
        for (const label of ['DUP', 'REN', 'DEL', '+ MEAS']) keys[label].disabled = !song
        const isEmpty = !song || song.clips.length === 0
        for (const label of ['LOOP', 'SWAP', 'BREAK', 'FINISH', 'WAV', 'STEMS', 'MIDI', 'FIT'])
            keys[label].disabled = isEmpty
        keys['- MEAS'].disabled = isEmpty || cursorMeasure >= layout.songEnd
        keys.CLEAR.disabled = !loop
        setPressed(keys.LOOP, Boolean(loop?.isOn))
        setPressed(keys.FOLLOW, isFollowing)
    }

    // ── Songs ──

    #choose(idx) {
        const { shell } = this.#view
        shell.cmd.setSelectedSongIdx(idx)
        shell.seq.applyTempo()
        void shell.seq.prepareSong()
        playbackEvents.emit(EVENTS.BPM_CHANGE)
        shell.sync()
    }

    #create() {
        const name = window.prompt('Name of the new song:', `Song ${(appState.songs?.length ?? 0) + 1}`)
        if (name === null) return
        // the tempo heard now, not the one of a song not written yet
        const bpm = this.#view.shell.seq.currentPlaybackTempo() ?? undefined
        this.#view.shell.cmd.addSong({ name, bpm })
        this.#choose(appState.selectedSongIdx)
    }

    #duplicate() {
        const { shell, song } = this.#view
        const { id: _, name, ...content } = structuredClone(song)
        shell.cmd.recordTransaction(`Duplicate "${name}"`, () => {
            shell.cmd.addSong({ name: `${name} copy` })
            shell.cmd.editSong('Copy', (copy) => Object.assign(copy, content))
        })
        this.#choose(appState.selectedSongIdx)
    }

    #rename() {
        const { shell, song } = this.#view
        const name = window.prompt('Name of the song:', song.name)?.trim()
        if (name) shell.cmd.editSong('Rename a song', (renamed) => Object.assign(renamed, { name }))
    }

    #remove() {
        this.#view.shell.cmd.removeSong(appState.selectedSongIdx)
        this.#choose(appState.selectedSongIdx)
    }

    #save() {
        const name = window.prompt('Save the library as:', appState.songInfos?.name || 'Untitled')?.trim()
        if (!name) return
        appState.songInfos.name = name
        void this.#files.save()
    }

    // ── Exports ──

    #fileName(extension) {
        return `ordrumbox-${this.#view.song.name || 'song'}.${extension}`
    }

    /** Runs an export with its key held down meanwhile. */
    async #export(label, run) {
        const key = this.#keys[label]
        key.disabled = true
        try {
            await this.#view.shell.seq.assignSongSounds()
            await run(key)
            showToast(`Song "${this.#view.song.name}" exported`, 'success')
        } catch (err) {
            logger.error('SongCards', `${label} export failed`, err)
            showToast(`${label} export failed: ${err.message}`, 'error')
        } finally {
            key.textContent = label
            this.sync()
        }
    }

    #exportWav() {
        return this.#export('WAV', async (key) => {
            key.textContent = '...'
            const exporter = await this.#view.shell.registry.getWavExporter()
            const blob = await exporter.exportSongToWav(this.#view.song, { patterns: appState.patterns })
            downloadBlob(blob, this.#fileName('wav'))
        })
    }

    #exportStems() {
        return this.#export('STEMS', async (key) => {
            const exporter = await this.#view.shell.registry.getWavExporter()
            const stems = await exporter.exportSongStems(this.#view.song, {
                patterns: appState.patterns,
                onProgress: (done, total) => {
                    key.textContent = `${done + 1}/${total}`
                },
            })
            const files = stems.map(({ name, blob }) => ({ name: `${name.replace(/[^\w -]/g, '_')}.wav`, blob }))
            downloadBlob(await zipFiles(files), this.#fileName('zip'))
        })
    }

    #exportMidi() {
        return this.#export('MIDI', async () => {
            const exporter = await this.#view.shell.registry.getMidiExporter()
            const bytes = exporter.exportSong(this.#view.song, appState.patterns)
            downloadBlob(new Blob([/** @type {BlobPart} */ (bytes)], { type: 'audio/midi' }), this.#fileName('mid'))
        })
    }
}
