// src/logic/midi/midi_out.js — Real-time MIDI note output for playback and previews.

import { TICK } from '../../core/constants.js'
import { getHeldSteps } from '../../core/notes.js'
import { getTracksArray } from '../../core/tracks.js'
import { assignChannels, flatNoteToMidi } from './midi_mapping.js'

/** @typedef {import('../../audio/player.js').MidiSink} MidiSink */

/**
 * Sends the notes the player sounds to the selected MIDI output.
 * @implements {MidiSink}
 */
export default class MidiOut {
    #audioCtx
    #getMidiManager
    #getSounds
    #instrumentsManager
    /** Track names -> channel map: the lookup runs dozens of regexes per track. */
    #channelMaps = new Map()

    /**
     * @param {object} deps
     * @param {BaseAudioContext} deps.audioCtx
     * @param {() => any} deps.getMidiManager - read at every note: MIDI is enabled
     *   by the user, usually long after the audio engine was built
     * @param {() => Record<string, any>} deps.getSounds
     * @param {import('../services/instruments_manager/index.js').default} deps.instrumentsManager
     */
    constructor({ audioCtx, getMidiManager, getSounds, instrumentsManager }) {
        this.#audioCtx = audioCtx
        this.#getMidiManager = getMidiManager
        this.#getSounds = getSounds
        this.#instrumentsManager = instrumentsManager
    }

    /** Forget the channel assignments (tracks or sounds changed). */
    invalidateCache() {
        this.#channelMaps.clear()
    }

    /**
     * No-op while MIDI is not enabled or has no output.
     * @param {import('../../model/flat_note.js').default} flatNote
     * @param {{tracks?: object|object[]}} pattern - the pattern the note belongs to
     * @param {number} atTime - AudioContext time the note sounds at, swing included
     * @param {number} secondsPerTick - duration of a sequencer tick, for the note's length
     */
    sendNote(flatNote, pattern, atTime, secondsPerTick) {
        const midi = this.#getMidiManager()
        if (!midi?.isReady || !midi.selectedOutputId) return

        const { channel, midiNote } = this.#channelMapOf(pattern).get(flatNote.track.name)
        const { noteKey, velocity } = flatNoteToMidi(flatNote, midiNote, flatNote.tick)
        // a Note On with velocity 0 is a Note Off
        if (velocity === 0) return

        const startTime = performance.now() + (atTime - this.#audioCtx.currentTime) * 1000
        midi.sendNoteOn(channel, noteKey, velocity, startTime)
        const heldTicks = (getHeldSteps(flatNote.note) * TICK) / (flatNote.track.stepsPerBeat || 4)
        midi.sendNoteOff(channel, noteKey, startTime + heldTicks * secondsPerTick * 1000)
    }

    /** Silences every note, on every channel. */
    stop() {
        this.#getMidiManager()?.sendAllNotesOff()
    }

    /** Built from every track, muted ones included, so a mute never moves a channel. */
    #channelMapOf(pattern) {
        const names = getTracksArray(pattern).map((track) => track.name)
        const cacheKey = names.join('\n')
        let channelMap = this.#channelMaps.get(cacheKey)
        if (!channelMap) {
            channelMap = assignChannels(this.#instrumentsManager, names, this.#getSounds())
            this.#channelMaps.set(cacheKey, channelMap)
        }
        return channelMap
    }
}
