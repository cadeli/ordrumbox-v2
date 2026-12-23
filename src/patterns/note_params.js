import { TICK } from '../core/constants.js'
import { semiToneToPitch } from '../core/notes.js'
import Defaults from './defaults.js'
import { logger } from '../core/logger.js'

export default class NoteParams {
    static TAG = 'NoteParams'

    /**
     * Delay applied to the off-beat notes of a swung group.
     *
     * `resolution` is the track's swingResolution (1-8), i.e. the grid the notes
     * are grouped on: the note at `beatStep % resolution === 1` is the one that
     * gets pushed late. 1 = straight (nothing is ever off-beat), 2 = every other
     * step, 4 = every fourth. It used to be hardcoded to 2, which made the knob
     * (editable in the track editor, persisted, undoable) do nothing.
     *
     * @param {{beatStep?: number}} note
     * @param {number} secondsPerTick  Sequencer tick duration (a beat is TICK of them)
     * @param {number} resolution  Swing grid (track.swingResolution)
     * @param {number} depth  Track swing intensity, 0-1: 1 delays by a whole beat,
     *   0.33 by a triplet
     * @returns {number} seconds to add to the note time
     */
    static computeSwingTime(note, secondsPerTick, resolution, depth) {
        const grid = Math.max(1, Math.floor(Number(resolution) || 1))
        if (grid === 1) return 0
        if (Math.floor(note.beatStep % grid) !== 1) return 0
        return depth * secondsPerTick * TICK
    }

    static computePan(flatNote, track = flatNote.track) {
        const notePan = Defaults.getNoteProp(flatNote.note, 'pan')
        const trackPan = Defaults.getTrackProp(track, 'pan')
        const n = parseFloat(String(notePan))
        const t = parseFloat(String(trackPan))
        if (!Number.isFinite(n) || !Number.isFinite(t)) {
            logger.warn('NoteParams', 'NaN pan value', { notePan, trackPan })
            return 0
        }
        const pan = (n + t) / 2
        return Math.floor(pan * 100) / 100
    }

    static computePitch(flatNote) {
        const notePitch = Defaults.getNoteProp(flatNote.note, 'pitch')
        const trackPitch = Defaults.getTrackProp(flatNote.track, 'pitch')
        // not rounded: two decimals of a frequency ratio are up to 32 cents
        return semiToneToPitch(notePitch + trackPitch)
    }

    /**
     * @param {import('../model/flat_note.js').default} flatNote
     * @param {number} secondsPerTick
     * @param {import('../model/track_schema.js').Track} [track] - the track as a song's automation has it
     */
    static applyNoteParams(flatNote, secondsPerTick, track = flatNote.track) {
        flatNote.pan = this.computePan(flatNote, track)
        flatNote.fpitch = this.computePitch(flatNote)
        flatNote.swingTime = this.computeSwingTime(
            flatNote.note,
            secondsPerTick,
            track.swingResolution,
            track.swingAmount,
        )
    }

    static tickToTime(tick, tickCountForPattern, patternDuration) {
        return (tick / tickCountForPattern) * patternDuration
    }
}
