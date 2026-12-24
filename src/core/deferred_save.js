/**
 * A save that waits for the changes to pause, so that a drag is written once.
 * What still waits is written by `flushAll()` when the page goes away.
 */
export default class DeferredSave {
    /** @type {Set<DeferredSave>} */
    static #waiting = new Set()

    /** Writes now everything that waits. */
    static flushAll() {
        for (const save of [...DeferredSave.#waiting]) save.flush()
    }

    /** Forgets everything that waits. */
    static cancelAll() {
        for (const save of [...DeferredSave.#waiting]) save.cancel()
    }

    #save
    #delayMs
    /** @type {ReturnType<typeof setTimeout>|undefined} */
    #timer

    /** @param {() => unknown} save reports its own failures @param {number} delayMs */
    constructor(save, delayMs) {
        this.#save = save
        this.#delayMs = delayMs
    }

    /** Saves once nothing was scheduled for the delay. */
    schedule() {
        this.cancel()
        DeferredSave.#waiting.add(this)
        this.#timer = setTimeout(() => this.flush(), this.#delayMs)
    }

    cancel() {
        clearTimeout(this.#timer)
        DeferredSave.#waiting.delete(this)
    }

    /** Saves now, when a save waits. */
    flush() {
        if (!DeferredSave.#waiting.has(this)) return
        this.cancel()
        void this.#save()
    }
}
