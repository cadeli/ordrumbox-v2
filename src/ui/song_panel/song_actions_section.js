// src/ui/song_panel/song_actions_section.js
// Song-level actions: rename, arrangement change, a pattern added from the list.

import { appState } from '../../state/app_state.js'
import { showToast } from '../../core/notify.js'
import { songMeasureAtTick } from '../../patterns/song_playback.js'
import { TICK } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'
import { playbackEvents } from '../../state/event_bus.js'

export default class SongActionsSection {
    #editor

    /** @param {import('../song_panel.js').default} editor */
    constructor(editor) {
        this.#editor = editor
    }

    onArrangementChange() {
        const editor = this.#editor
        const value = editor.arrangementSelect.value
        if (value === '') return
        this.#editor.serviceRegistry.cmd.setSelectedSongIdx(Number(value))
        // In song mode the tempo is the selected song's.
        editor.serviceRegistry.seq?.applyTempo?.()
        playbackEvents.emit(EVENTS.BPM_CHANGE)
        editor.sync()
    }

    renameSong() {
        const editor = this.#editor
        const current = editor.songName
        const input = document.createElement('input')
        input.type = 'text'
        input.className = 'sg-rename-input'
        input.value = current

        editor.songNameEl.replaceWith(input)
        input.focus()
        input.select()

        const commit = () => {
            // An empty input keeps the current name
            appState.songInfos.name = input.value.trim() || editor.songName
            editor.songNameEl.textContent = editor.songName
            input.replaceWith(editor.songNameEl)
        }

        editor.listen(input, 'blur', commit)
        editor.listen(input, 'keydown', (/** @type {KeyboardEvent} */ e) => {
            if (e.key === 'Enter') {
                e.preventDefault()
                input.blur()
            }
            if (e.key === 'Escape') {
                input.value = current
                input.blur()
            }
        })
    }

    onListContextMenu(e) {
        const editor = this.#editor
        const target = e.target instanceof Element ? e.target : null
        const itemEl = /** @type {HTMLElement | null} */ (target?.closest('.sg-item'))
        const patternId = itemEl?.dataset.pattern
        if (!target || !patternId) return
        e.preventDefault()

        const song = appState.songs?.[appState.selectedSongIdx ?? 0]
        if (!song) {
            showToast('No song to add to', 'warning')
            return
        }

        const pattern = appState.patterns?.find((p) => p.id === patternId)
        const label = pattern?.name ?? patternId
        const startMeasure = Math.floor(songMeasureAtTick(song, this.#editor.serviceRegistry.seq?.songTick, TICK))

        editor.listMenu.show(
            label,
            [
                {
                    label: `Add at measure ${startMeasure + 1}`,
                    run: () => {
                        this.#editor.serviceRegistry.cmd.addPatternAtMeasure(patternId, startMeasure)
                        showToast(`"${label}" added at measure ${startMeasure + 1}`, 'success')
                        editor.arrangement?.sync()
                    },
                },
            ],
            e.clientX,
            e.clientY,
        )
    }
}
