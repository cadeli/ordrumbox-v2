// src/logic/commands/state_snapshot.js
// Snapshots of the model for undo/redo. A snapshot remembers the objects themselves
// along with their content, and restoring writes that content back into the SAME
// objects. The other history entries (and the UI selection) hold references to the
// notes, tracks and patterns: restoring copies would leave them acting on objects
// that are no longer part of the song.

/**
 * @typedef {object} Snapshot
 * @property {any} ref the object, or the value itself when it is not a container
 * @property {any[]} [items] content of an array
 * @property {Map<string, any>} [entries] content of a plain object
 */

/** Change counters: they only ever go up, or the caches keyed on them would go stale. */
const UNTRACKED_KEYS = new Set(['_revision'])

const isPlainObject = (value) =>
    value !== null && typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))

/** @param {any} value @returns {Snapshot} */
export function captureState(value) {
    // a frozen container is a shared default: its content cannot change
    if (Object.isFrozen(value)) return { ref: value }
    if (Array.isArray(value)) return { ref: value, items: value.map(captureState) }
    if (!isPlainObject(value)) return { ref: value }
    const keys = Object.keys(value).filter((key) => !UNTRACKED_KEYS.has(key))
    return { ref: value, entries: new Map(keys.map((key) => [key, captureState(value[key])])) }
}

/** @param {Snapshot} snapshot @returns {any} the captured object, with its captured content */
export function restoreState({ ref, items, entries }) {
    if (items) {
        ref.splice(0, ref.length, ...items.map(restoreState))
    } else if (entries) {
        for (const key of Object.keys(ref)) {
            if (!entries.has(key) && !UNTRACKED_KEYS.has(key)) delete ref[key]
        }
        for (const [key, entry] of entries) ref[key] = restoreState(entry)
    }
    return ref
}

/** @param {Snapshot} a @param {Snapshot} b @returns {boolean} true when nothing changed between the two */
export function isSameState(a, b) {
    if (!Object.is(a.ref, b.ref)) return false
    if (a.items) return a.items.length === b.items?.length && a.items.every((item, i) => isSameState(item, b.items[i]))
    if (!a.entries) return true
    return (
        a.entries.size === b.entries?.size &&
        [...a.entries].every(([key, entry]) => b.entries.has(key) && isSameState(entry, b.entries.get(key)))
    )
}

/**
 * Snapshots of some properties of an object.
 * @param {object} target @param {string[]} keys @returns {Map<string, Snapshot>}
 */
export const captureKeys = (target, keys) => new Map(keys.map((key) => [key, captureState(target[key])]))

/** @param {object} target @param {Map<string, Snapshot>} snapshots */
export function restoreKeys(target, snapshots) {
    for (const [key, snapshot] of snapshots) target[key] = restoreState(snapshot)
}
