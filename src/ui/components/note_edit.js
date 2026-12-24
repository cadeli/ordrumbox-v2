// src/ui/components/note_edit.js
// Shared write path for editing a note's parameters, whichever grid the gesture
// came from (drag or Shift+Arrow). Everything that must happen the same way in
// both lives here: the command call (undoable, coalesced so a whole gesture is
// one history step), the preview, and the announcement of the note being edited
// — a drag produces no click, so the selection it needs is made here.

import { previewNote } from './note_preview.js'

/** Axis names double as note property names. */
export const AXIS_VELOCITY = 'velocity'
export const AXIS_PITCH = 'pitch'

/** What the preview, a single hit, lets hear. */
const HEARD_KEYS = [AXIS_VELOCITY, AXIS_PITCH, 'pan']

/**
 * Records the parameters that change, as one step, and previews the result.
 *
 * A no-op (the value is already there, e.g. a drag past a bound) is dropped
 * before the command layer, so it neither previews nor pollutes the history.
 *
 * @param {Object} params
 * @param {{cmd?: Object, seq?: Object}} params.registry - service registry (injected: the pattern grid has its own)
 * @param {Object} params.track - owning track
 * @param {number} params.trackIdx - track row, for the preview
 * @param {Object} params.note - the edited note
 * @param {Record<string, any>} params.updates - note property -> new value
 * @param {boolean} [params.coalesce] - whether it belongs to the gesture under way
 * @returns {boolean} whether the note was changed
 */
export function applyNoteUpdates({ registry, track, trackIdx, note, updates, coalesce = true }) {
    if (!track || !note) return false
    const changed = Object.keys(updates).filter((key) => !Object.is(note[key], updates[key]))
    if (changed.length === 0) return false
    registry?.cmd?.updateNote(track, note, updates, {
        desc: `Edit note ${changed[0]} on ${track.name ?? 'track'}`,
        coalesce,
    })
    if (changed.some((key) => HEARD_KEYS.includes(key))) previewNote(registry?.seq, trackIdx, note)
    return true
}

/**
 * The same for one parameter.
 * @param {{registry: {cmd?: Object, seq?: Object}, track: Object, trackIdx: number, note: Object, key: string, value: number}} params
 * @returns {boolean} whether the note was changed
 */
export const applyNoteEdit = ({ key, value, ...params }) => applyNoteUpdates({ ...params, updates: { [key]: value } })
