import { appState } from '../../state/app_state.js'
import { reportUserError } from '../../core/notify.js'
import {
    measuresForPattern,
    ensurePatternId,
    normalizeSong,
    songContentMeasures,
    uniqueId,
} from '../../model/song_schema.js'
import { clamp } from '../../core/numbers.js'
import { captureState, restoreState } from './state_snapshot.js'

/**
 * @typedef {object} SongClipOptions
 * @property {number} [measureCount]    clip duration in measures (defaults to the pattern's own length)
 * @property {number} [songIdx] song to apply to (defaults to the selected one)
 */

/**
 * @typedef {object} SongSpec
 * @property {string}  [name]
 * @property {string}  [description]
 * @property {number}  [bpm]        clamped to SONG_MIN_BPM..SONG_MAX_BPM
 * @property {number}  [loopMeasureCount]   starting loop length; every later clip edit
 *                                  moves it onto the last occupied measure
 */

/**
 * @typedef {import('../../model/song_schema.js').Song} Song
 * @typedef {import('../../model/song_schema.js').SongClip} SongClip
 * @typedef {import('../../model/pattern_schema.js').Pattern} Pattern
 * @typedef {{ song: Song, index: number }} SongAt
 */

/**
 * Song commands — sub-module of the Commander (see CommanderHost in ./commander.js).
 *
 * A song (an arrangement) is an ordered list of clips placing patterns on the measure timeline
 * (see src/model/song_schema.js for the persisted format).
 *
 * Two layers:
 *  - `addSongClip` / `removeSongClips` are the primitives, they take a raw clip
 *    and clip indices;
 *  - `addPatternAtMeasure` / `repeatPatternAtMeasure` / `removePatternAtMeasure` /
 *    `removePatternClips` are the API callers should use: they resolve a
 *    pattern by name or id, derive the clip duration from it, and report what
 *    they could not do instead of failing silently.
 *
 * Clips reference a pattern by its **stable id**, never by index or name, so
 * every high-level command resolves the caller's reference first.
 *
 * Every clip edit also moves the arrangement's loop onto the last measure it
 * occupies (#followContent), so the grid and the playback loop never show or play
 * measures nothing is placed on — and never miss a clip that was just added past
 * the old loop.
 *
 * Songs themselves are created by `addSong` (empty by design: its
 * clips are placed afterwards, so none can reference a pattern that is gone)
 * and are selected through `setSelectedSongIdx`.
 */
export default class SongCommands {
    #host

    /** @param {import('./commander.js').CommanderHost} host */
    constructor(host) {
        this.#host = host
    }

    /** The song a command applies to, or null when there is none. */
    /** @param {number} [songIdx] @returns {SongAt|null} */
    #song(songIdx) {
        const index = songIdx ?? appState.selectedSongIdx ?? 0
        const song = appState.songs?.[index]
        return song ? { song, index } : null
    }

    /** The song to modify, or a user-visible report when there is none. */
    /** @param {number} [songIdx] @returns {SongAt|null} */
    #requireSong(songIdx) {
        const found = this.#song(songIdx)
        if (!found) {
            reportUserError('SongCommands.noSong', 'No arrangement to edit — create a song first', {
                once: false,
                cause: new Error(`SongCommands: no song at index ${songIdx ?? appState.selectedSongIdx ?? 0}`),
            })
        }
        return found
    }

    /**
     * Resolve a library pattern from an id or a name (case-insensitive, trimmed).
     * @param {string|number} ref
     * @returns {Pattern|null}
     */
    #patternByRef(ref) {
        const needle = String(ref ?? '').trim()
        if (!needle) return null
        const patternById = appState.patterns.find((pattern) => pattern?.id === needle)
        if (patternById) return patternById
        const upper = needle.toUpperCase()
        return (
            appState.patterns.find(
                (pattern) =>
                    String(pattern?.name ?? '')
                        .trim()
                        .toUpperCase() === upper,
            ) ?? null
        )
    }

    /** Ids already used by the library, so a repaired id cannot collide. */
    /** @returns {Set<string>} */
    #takenIds() {
        return new Set(appState.patterns.map((pattern) => pattern?.id).filter(Boolean))
    }

    /**
     * Point the loop at the last measure the arrangement occupies.
     *
     * `loopMeasureCount` is both the grid width and what the player loops over, so a loop
     * left at its old value draws measures nothing occupies any more, and a clip
     * added past it would never sound at all. Every clip edit therefore moves the
     * loop onto the content: a `loopMeasureCount` written by a song file is honoured when
     * it loads, but it stops being a promise once the arrangement is edited.
     *
     * @param {Song} song
     * @returns {number} the loop length now in force, 0 when nothing is placed
     */
    #followContent(song) {
        const measures = songContentMeasures(song)
        this.#setLoop(song, measures)
        return measures
    }

    /**
     * Set the loop length, or drop the field when there is none: an arrangement
     * with no clip has no loop, and a stored 0 would be meaningless.
     * @param {Song} song
     * @param {number|null|undefined} measures
     */
    #setLoop(song, measures) {
        if (measures == null || !(measures > 0)) delete song.loopMeasureCount
        else song.loopMeasureCount = measures
    }

    /**
     * Place a pattern on the measure timeline of a song. One undo step.
     * @param {SongClip} clip
     * @param {number} [songIdx] defaults to the selected song
     */
    addSongClip(clip, songIdx) {
        const found = this.#song(songIdx)
        if (!found || !clip?.pattern) return false
        const { song, index } = found
        const added = {
            pattern: String(clip.pattern),
            startMeasure: Math.max(0, Math.floor(Number(clip.startMeasure) || 0)),
            measureCount: Number(clip.measureCount) > 0 ? Number(clip.measureCount) : 1,
        }
        const loopBefore = song.loopMeasureCount
        song.clips.push(added)
        const loopAfter = this.#followContent(song)
        this.#host.persist()
        this.#host.record({
            desc: `Add "${added.pattern}" at measure ${added.startMeasure + 1}`,
            params: { pattern: added.pattern, startMeasure: added.startMeasure, song: index },
            execute: () => {
                // Push the same object: undo finds it with lastIndexOf(added),
                // so a copy here would make every redo a no-op.
                song.clips.push(added)
                this.#setLoop(song, loopAfter)
                this.#host.persist()
            },
            undo: () => {
                const i = song.clips.lastIndexOf(added)
                if (i >= 0) song.clips.splice(i, 1)
                this.#setLoop(song, loopBefore)
                this.#host.persist()
            },
        })
        return true
    }

    /**
     * Remove clips by index. Indices are taken as one batch so a row delete is a
     * single undo step instead of one per clip.
     * @param {number[]} indices
     * @param {number} [songIdx] defaults to the selected song
     */
    /** @param {number[]} indices @param {number} [songIdx] */
    removeSongClips(indices, songIdx) {
        const found = this.#song(songIdx)
        if (!found) return false
        const { song, index } = found
        // Highest first, so the earlier removals cannot shift the later ones.
        const targets = [...new Set(indices)]
            .filter((i) => Number.isInteger(i) && i >= 0 && i < song.clips.length)
            .sort((a, b) => b - a)
        if (targets.length === 0) return false
        // Keep each clip's original slot: re-appending them on undo would
        // reorder the arrangement (removing a and c from [a,b,c] then undoing
        // by pushing them back yields [b,a,c]).
        const removed = targets.map((i) => ({ clip: song.clips[i], index: i }))
        const loopBefore = song.loopMeasureCount
        for (const i of targets) song.clips.splice(i, 1)
        const loopAfter = this.#followContent(song)
        this.#host.persist()
        this.#host.record({
            desc: removed.length === 1 ? `Remove clip "${removed[0].clip.pattern}"` : `Remove ${removed.length} clips`,
            params: { patterns: removed.map((r) => r.clip.pattern), song: index },
            execute: () => {
                const positions = removed
                    .map((r) => song.clips.indexOf(r.clip))
                    .filter((i) => i >= 0)
                    .sort((a, b) => b - a)
                for (const i of positions) song.clips.splice(i, 1)
                this.#setLoop(song, loopAfter)
                this.#host.persist()
            },
            undo: () => {
                // ascending, each back into its original slot — the same
                // object, since execute() re-finds it with indexOf(r.clip):
                // a copy would make every later redo a no-op.
                for (const { clip, index: at } of [...removed].sort((a, b) => a.index - b.index)) {
                    song.clips.splice(Math.min(at, song.clips.length), 0, clip)
                }
                this.#setLoop(song, loopBefore)
                this.#host.persist()
            },
        })
        return true
    }

    /**
     * Change a song in one undo step: `edit` is given the song and may replace its
     * clips, its lanes and its rows. The loop follows what the clips became. An edit
     * that changes nothing leaves no step.
     *
     * Lanes must be replaced, never changed in place: the player caches them by
     * identity (see patterns/song_automation.js).
     *
     * @template T
     * @param {string} desc
     * @param {(song: Song) => T} edit
     * @returns {T|null} what `edit` returned, null without a song
     */
    editSong(desc, edit, { coalesce = false } = {}) {
        const found = this.#requireSong()
        if (!found) return null
        const { song } = found
        const before = captureState(song)
        const textBefore = JSON.stringify(song)
        const endBefore = songContentMeasures(song)
        const result = edit(song)
        if (songContentMeasures(song) !== endBefore) this.#followContent(song)
        if (JSON.stringify(song) === textBefore) {
            restoreState(before)
            return result
        }
        const after = captureState(song)
        const restore = (snapshot) => {
            restoreState(snapshot)
            this.#host.persist()
        }
        this.#host.persist()
        this.#host.record({
            desc,
            coalesceKey: coalesce ? `song:${this.#host.coalesceId(song)}:${desc}` : undefined,
            params: { song: song.name },
            execute: () => restore(after),
            undo: () => restore(before),
        })
        return result
    }

    // ── high-level placement API ────────────────────────────────────────────────

    /**
     * Place a pattern in the arrangement, at `startMeasure` (0-based measure).
     *
     * `patternRef` is a pattern id or name — the name is what the library and
     * the UI show, the id is what a clip stores. The clip lasts as long as the
     * pattern itself unless `measureCount` says otherwise.
     *
     * @param {string|number} patternRef pattern id or name
     * @param {number} [startMeasure] 0-based measure (default 0)
     * @param {SongClipOptions} [options]
     * @returns {SongClip|null} the clip added
     */
    addPatternAtMeasure(patternRef, startMeasure = 0, { measureCount, songIdx } = {}) {
        const found = this.#requireSong(songIdx)
        if (!found) return null
        const pattern = this.#patternByRef(patternRef)
        if (!pattern) {
            reportUserError(
                'SongCommands.addPatternAtMeasure.unknownPattern',
                `No pattern named "${String(patternRef ?? '').trim()}" in the library`,
                { cause: new Error(`addPatternAtMeasure: unknown pattern "${patternRef}"`) },
            )
            return null
        }
        // A clip stores an id, and an id-less pattern would be dropped by
        // normalizeSong() on the next load: repair it rather than write a
        // dangling clip.
        const patternId = ensurePatternId(pattern, this.#takenIds())
        const requested = Number(measureCount)
        const duration = Number.isFinite(requested) && requested > 0 ? requested : measuresForPattern(pattern)
        const added = this.addSongClip({ pattern: patternId, startMeasure, measureCount: duration }, songIdx)
        return added ? found.song.clips[found.song.clips.length - 1] : null
    }

    /**
     * Repeat the clip starting at `startMeasure` right after itself, with the same
     * duration — the DAW "clone to the right" gesture.
     *
     * @param {number} startMeasure measure of the clip to repeat
     * @param {SongClipOptions} [options]
     * @returns {SongClip|null} the new clip
     */
    repeatPatternAtMeasure(startMeasure, { songIdx } = {}) {
        const found = this.#song(songIdx)
        if (!found) {
            this.#requireSong(songIdx)
            return null
        }
        const clip = found.song.clips.find((entry) => entry?.startMeasure === startMeasure)
        if (!clip) {
            reportUserError(
                'SongCommands.repeatPatternAtMeasure.noClip',
                `No clip at measure ${Number(startMeasure) + 1}`,
                {
                    cause: new Error(`repeatPatternAtMeasure: no clip at measure ${startMeasure}`),
                },
            )
            return null
        }
        return this.addPatternAtMeasure(clip.pattern, clip.startMeasure + clip.measureCount, {
            measureCount: clip.measureCount,
            songIdx,
        })
    }

    // ── high-level removal API ──────────────────────────────────────────────────

    /**
     * Remove every clip starting at `startMeasure` (one undo step).
     *
     * @param {number} startMeasure 0-based measure
     * @param {object} [options]
     * @param {number} [options.songIdx]
     * @returns {SongClip[]} the clips removed (empty when there was nothing to remove)
     */
    removePatternAtMeasure(startMeasure, { songIdx } = {}) {
        const found = this.#requireSong(songIdx)
        if (!found) return []
        const { song } = found
        const indices = song.clips
            .map((clip, i) => (clip?.startMeasure === startMeasure ? i : -1))
            .filter((i) => i >= 0)
        if (indices.length === 0) {
            reportUserError(
                'SongCommands.removePatternAtMeasure.noClip',
                `No clip at measure ${Number(startMeasure) + 1}`,
                {
                    cause: new Error(`removePatternAtMeasure: no clip at measure ${startMeasure}`),
                },
            )
            return []
        }
        const removed = indices.map((i) => song.clips[i])
        this.removeSongClips(indices, songIdx)
        return removed
    }

    /**
     * Remove every clip using a pattern, wherever it sits (one undo step, so a
     * whole row disappears as a single gesture).
     *
     * Takes a name or an id; an id the library no longer knows is accepted on
     * purpose, so an orphaned row left by a deleted pattern can be cleaned up.
     *
     * @param {string|number} patternRef pattern id or name
     * @param {object} [options]
     * @param {number} [options.songIdx]
     * @returns {SongClip[]} the clips removed (empty when there was nothing to remove)
     */
    removePatternClips(patternRef, { songIdx } = {}) {
        const found = this.#requireSong(songIdx)
        if (!found) return []
        const patternId = this.#patternByRef(patternRef)?.id ?? String(patternRef ?? '').trim()
        if (!patternId) {
            reportUserError('SongCommands.removePatternClips.noPattern', 'No pattern given to remove', {
                cause: new Error('removePatternClips: empty reference'),
            })
            return []
        }
        const { song } = found
        const indices = song.clips.map((clip, i) => (clip?.pattern === patternId ? i : -1)).filter((i) => i >= 0)
        if (indices.length === 0) return []
        const removed = indices.map((i) => song.clips[i])
        this.removeSongClips(indices, songIdx)
        return removed
    }

    // ── arrangement CRUD ────────────────────────────────────────────────────────

    /**
     * Create an empty arrangement and select it.
     *
     * Empty on purpose: clips reference patterns by id and are dropped by
     * normalizeSong() when that id is unknown, so a caller places them with
     * addPatternAtMeasure() right after. One undo step.
     *
     * @param {SongSpec} [spec]
     * @returns {Song|null} the new arrangement
     */
    addSong(spec = {}) {
        const name = String(spec.name ?? '').trim() || 'Untitled'
        const taken = new Set((appState.songs ?? []).map((song) => song?.id).filter(Boolean))
        // No clips can be valid yet, so the known-id set is empty on purpose.
        const { ok, song, error } = normalizeSong({ ...spec, name }, new Set())
        if (!ok || !song) {
            reportUserError('SongCommands.addSong.invalid', 'Could not create that arrangement', {
                cause: new Error(`addSong: ${error ?? 'invalid spec'}`),
            })
            return null
        }
        // Two arrangements may carry the same name, their ids must not:
        // normalizeSongs() de-dupes on load, which would rename ours on every
        // save/reload round-trip.
        song.id = uniqueId(song.id, taken)
        if (!appState.songs) appState.songs = []
        appState.songs.push(song)
        const songIdx = appState.songs.length - 1
        const previousIdx = appState.selectedSongIdx ?? 0
        appState.selectedSongIdx = songIdx
        this.#host.persist()
        this.#host.record({
            desc: `Add arrangement "${song.name}"`,
            params: { song: song.name, index: songIdx },
            execute: () => {
                if (!appState.songs.includes(song)) {
                    appState.songs.splice(Math.min(songIdx, appState.songs.length), 0, song)
                    appState.selectedSongIdx = Math.min(songIdx, appState.songs.length - 1)
                }
                this.#host.persist()
            },
            undo: () => {
                const i = appState.songs.indexOf(song)
                if (i >= 0) appState.songs.splice(i, 1)
                appState.selectedSongIdx = clamp(previousIdx, 0, Math.max(0, appState.songs.length - 1))
                this.#host.persist()
            },
        })
        return song
    }

    /**
     * Delete an arrangement (defaults to the selected one). One undo step.
     *
     * @param {number} [songIdx]
     * @returns {boolean} true when an arrangement was removed
     */
    /** @param {number} songIdx */
    removeSong(songIdx) {
        const index = Number.isInteger(songIdx) ? songIdx : (appState.selectedSongIdx ?? 0)
        const song = appState.songs?.[index]
        if (!song) return false
        const previousIdx = appState.selectedSongIdx ?? 0
        appState.songs.splice(index, 1)
        this.#selectClamped(previousIdx)
        this.#host.persist()
        const selectAgain = (selectedIdx) => {
            this.#selectClamped(selectedIdx)
            this.#host.persist()
        }
        this.#host.record({
            desc: `Remove arrangement "${song.name}"`,
            params: { song: song.name, index },
            execute: () => {
                const i = appState.songs.indexOf(song)
                if (i >= 0) appState.songs.splice(i, 1)
                selectAgain(previousIdx)
            },
            undo: () => {
                const i = appState.songs.indexOf(song)
                if (i >= 0) appState.songs.splice(i, 1)
                appState.songs.splice(Math.min(index, appState.songs.length), 0, song)
                selectAgain(index)
            },
        })
        return true
    }

    /** Point the selection at an existing arrangement, clamped to the list. */
    /** @param {number} songIdx */
    #selectClamped(songIdx) {
        appState.selectedSongIdx = clamp(
            Math.trunc(Number(songIdx)) || 0,
            0,
            Math.max(0, (appState.songs?.length ?? 1) - 1),
        )
    }

    /**
     * Select the arrangement the song view works on.
     *
     * Selection is not undoable — like the pattern and track selection, the
     * cursor position is not part of what an undo step restores.
     *
     * @param {number} songIdx
     * @returns {number} the index actually selected
     */
    /** @param {number} songIdx */
    setSelectedSongIdx(songIdx) {
        this.#selectClamped(songIdx)
        return appState.selectedSongIdx
    }
}
