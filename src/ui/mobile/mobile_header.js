// The header of the mobile shell: play, tempo, what plays, undo.

import { appState } from '../../state/app_state.js'
import { playbackEvents } from '../../state/event_bus.js'
import { PLAYBACK_MODE } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'
import { clamp } from '../../core/numbers.js'
import { SONG_MAX_BPM, SONG_MIN_BPM } from '../../model/song_schema.js'
import {
    onDrumkitSelectChange,
    onPatternSelectChange,
    rebuildDrumkitSelect,
    rebuildPatternSelect,
} from '../select_lists.js'
import { button, el, setOptions, setPressed } from '../components/view_dom.js'

/** A held tempo key repeats after this long, then this often, in ms. */
const REPEAT_DELAY = 350
const REPEAT_EVERY = 60

export default class MobileHeader {
    #shell
    #play
    #bpm
    #undo
    #redo
    #mode
    #pattern
    #song
    #kit
    #setup
    #repeat = 0

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
    }

    createDOM() {
        this.#play = button('▶', { className: 'mb-play', ariaLabel: 'Play or stop' })
        const slower = button('−', { className: 'mb-key', ariaLabel: 'Slower' })
        const faster = button('+', { className: 'mb-key', ariaLabel: 'Faster' })
        this.#bpm = el('output', { className: 'mb-bpm', ariaLabel: 'Tempo' })
        this.#mode = button('', { className: 'mb-key mb-mode' })
        this.#undo = button('↶', { className: 'mb-key', ariaLabel: 'Undo' })
        this.#redo = button('↷', { className: 'mb-key', ariaLabel: 'Redo' })
        this.#setup = button('⚙', { className: 'mb-key', ariaLabel: 'Setup' })
        this.#pattern = el('select', { ariaLabel: 'Pattern' })
        this.#song = el('select', { ariaLabel: 'Song' })
        this.#kit = el('select', { ariaLabel: 'Kit' })

        const shell = this.#shell
        shell.listen(this.#play, 'click', () => shell.seq.toggleStartStop())
        shell.listen(this.#undo, 'click', () => this.#step('undo'))
        shell.listen(this.#redo, 'click', () => this.#step('redo'))
        shell.listen(this.#setup, 'click', () => shell.toggleSetup())
        shell.listen(this.#mode, 'click', () => {
            const isSong = appState.playMode === PLAYBACK_MODE.SONG
            shell.cmd.setPlayMode(isSong ? PLAYBACK_MODE.PATTERN : PLAYBACK_MODE.SONG)
        })
        this.#repeatWhileHeld(slower, () => this.#changeTempo(-1))
        this.#repeatWhileHeld(faster, () => this.#changeTempo(1))
        shell.listen(this.#pattern, 'change', () =>
            onPatternSelectChange(this.#pattern, shell.cmd, {
                serviceRegistry: shell.registry,
                listen: shell.listen.bind(shell),
                sync: () => shell.sync(),
            }),
        )
        shell.listen(this.#song, 'change', () => {
            shell.cmd.setSelectedSongIdx(Number(this.#song.value))
            playbackEvents.emit(EVENTS.PATTERN_META_CHANGE)
        })
        shell.listen(this.#kit, 'change', () => onDrumkitSelectChange(this.#kit, shell.cmd))

        return el('header', { className: 'mb-header' }, [
            this.#play,
            el('div', { className: 'mb-header-rows' }, [
                el('div', { className: 'mb-row' }, [
                    slower,
                    this.#bpm,
                    faster,
                    this.#mode,
                    this.#undo,
                    this.#redo,
                    this.#setup,
                ]),
                el('div', { className: 'mb-row' }, [this.#pattern, this.#song, this.#kit]),
            ]),
        ])
    }

    sync() {
        const { isRunning, registry, seq } = this.#shell
        this.#play.textContent = isRunning ? '■' : '▶'
        this.#play.classList.toggle('running', isRunning)
        this.#bpm.textContent = String(Math.round(seq?.currentPlaybackTempo?.() ?? 120))
        const isSong = appState.playMode === PLAYBACK_MODE.SONG
        this.#mode.textContent = isSong ? 'SONG' : 'PATT'
        this.#mode.title = isSong ? 'Plays the song' : 'Plays the pattern'
        setPressed(this.#mode, isSong)
        setPressed(this.#setup, this.#shell.currentView === 'setup')
        this.#undo.disabled = !registry.history?.canUndo
        this.#redo.disabled = !registry.history?.canRedo

        const hasSong = isSong && appState.songs.length > 0
        this.#pattern.hidden = hasSong
        this.#song.hidden = !hasSong
        if (hasSong) {
            const songs = appState.songs.map(({ name }, i) => ({ value: String(i), label: name ?? `Song ${i + 1}` }))
            setOptions(this.#song, songs, String(appState.selectedSongIdx))
        }
        // an open list must not be rebuilt under the finger
        if (document.activeElement !== this.#pattern) rebuildPatternSelect(this.#pattern)
        if (document.activeElement !== this.#kit) rebuildDrumkitSelect(this.#kit)
    }

    /** @param {'undo'|'redo'} way */
    #step(way) {
        const { registry, seq } = this.#shell
        registry.history?.[way]()
        // the tempo may be part of what came back
        seq.applyTempo()
    }

    #changeTempo(way) {
        const { seq } = this.#shell
        const bpm = clamp(Math.round(seq.currentPlaybackTempo() ?? 120) + way, SONG_MIN_BPM, SONG_MAX_BPM)
        seq.setTempo(bpm)
        this.#bpm.textContent = String(bpm)
        playbackEvents.emit(EVENTS.BPM_CHANGE, bpm)
    }

    /** Once per tap, again and again while held: the click that ends a hold does not count. */
    #repeatWhileHeld(key, action) {
        let hasRepeated = false
        const stop = () => {
            clearTimeout(this.#repeat)
            clearInterval(this.#repeat)
        }
        this.#shell.listen(key, 'pointerdown', () => {
            stop()
            hasRepeated = false
            this.#repeat = window.setTimeout(() => {
                hasRepeated = true
                this.#repeat = window.setInterval(action, REPEAT_EVERY)
            }, REPEAT_DELAY)
        })
        for (const type of ['pointerup', 'pointercancel', 'pointerleave']) this.#shell.listen(key, type, stop)
        this.#shell.listen(key, 'click', () => {
            if (!hasRepeated) action()
            hasRepeated = false
        })
    }
}
