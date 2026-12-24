// src/ui/song_view/song_selection.js
// The clips selected in the song, and those copied. A clip is known by its object,
// which an undo gives back.

/** @typedef {import('../../model/song_schema.js').SongClip} SongClip */

export default class SongSelection {
    /** @type {Set<SongClip>} */
    #clips = new Set()
    /** @type {SongClip[]} */
    #copied = []

    get clips() {
        return [...this.#clips]
    }

    get size() {
        return this.#clips.size
    }

    get copied() {
        return this.#copied
    }

    /** @param {SongClip} clip */
    has(clip) {
        return this.#clips.has(clip)
    }

    /** @param {Iterable<SongClip>} clips */
    select(clips) {
        this.#clips = new Set(clips)
    }

    /** @param {SongClip} clip */
    toggle(clip) {
        if (!this.#clips.delete(clip)) this.#clips.add(clip)
    }

    /** Lets go of the clips the song no longer has. @param {SongClip[]} clips */
    keepOnly(clips) {
        this.#clips = new Set(clips.filter((clip) => this.#clips.has(clip)))
    }

    /** Copies the clips selected, from the first one on. */
    copy() {
        if (this.size === 0) return
        const first = Math.min(...this.clips.map(({ startMeasure }) => startMeasure))
        this.#copied = this.clips.map((clip) => ({ ...clip, startMeasure: clip.startMeasure - first }))
    }
}
