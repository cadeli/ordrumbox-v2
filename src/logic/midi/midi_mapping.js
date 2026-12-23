/**
 * How a track and its notes translate to MIDI. Shared by the file export and the
 * live output, so a pattern sounds the same on both.
 */

import { computeLfoValue } from '../../audio/math.js'
import { NOT_FOUND } from '../../core/constants.js'
import { clamp } from '../../core/numbers.js'
import { baseTrackName } from '../../core/tracks.js'

export const DRUM_CHANNEL = 9 // 0-indexed = MIDI channel 10
export const DEFAULT_MIDI_NOTE = 36 // Bass Drum 1 fallback
export const C3_MIDI_NOTE = 48 // orDrumbox pitch 0 = C3
const MIDI_CHANNEL_COUNT = 16

/**
 * @typedef {object} MidiVoice
 * @property {number} midiNote - MIDI note of pitch 0
 * @property {number} channel - 0-indexed MIDI channel
 * @property {boolean} isDrum
 * @property {number|null} program - 0-based GM program
 */

/** The nth melodic channel: the drum channel is skipped, and the list wraps. */
function melodicChannel(index) {
    const channel = index % (MIDI_CHANNEL_COUNT - 1)
    return channel < DRUM_CHANNEL ? channel : channel + 1
}

/**
 * Give every track its MIDI channel and base note: drums share channel 10,
 * each melodic track gets a channel of its own.
 *
 * @param {import('../services/instruments_manager/index.js').default} instrumentsManager
 * @param {string[]} trackNames
 * @param {Record<string, {rootMidi?: number, key?: string}>} [sounds]
 * @returns {Map<string, MidiVoice>} by track name
 */
export function assignChannels(instrumentsManager, trackNames, sounds = {}) {
    const channelMap = new Map()
    let melodicCount = 0

    for (const name of trackNames) {
        if (channelMap.has(name)) continue
        const trackName = name?.trim().toUpperCase() ?? ''
        const exact = instrumentsManager.findByName(trackName)
        const instrument = exact.id === NOT_FOUND ? instrumentsManager.findByName(baseTrackName(trackName)) : exact
        const mapping = instrument.midi[0]

        if (instrument.id === NOT_FOUND || (instrument.drum && !mapping)) {
            channelMap.set(name, { midiNote: DEFAULT_MIDI_NOTE, channel: DRUM_CHANNEL, isDrum: true, program: null })
            continue
        }

        const isDrum = instrument.drum
        const rootMidi = isDrum ? null : resolveRootMidi(name, sounds)
        channelMap.set(name, {
            midiNote: rootMidi ?? mapping?.key ?? C3_MIDI_NOTE,
            channel: isDrum ? DRUM_CHANNEL : melodicChannel(melodicCount++),
            isDrum,
            program: mapping?.program ?? null,
        })
    }
    return channelMap
}

function resolveRootMidi(trackName, sounds) {
    const upper = trackName?.trim().toUpperCase() ?? ''
    for (const sound of Object.values(sounds ?? {})) {
        if (sound.rootMidi != null && upper.includes(sound.key?.toUpperCase() ?? '')) return sound.rootMidi
    }
    return null
}

/**
 * MIDI key and velocity of a flat note, track LFOs included.
 *
 * Live, velocityLfo scales the strip gain; MIDI has no track gain, so scaling the
 * note velocity is the closest equivalent. pitchLfo adds semitones to the note.
 *
 * @param {import('../../model/flat_note.js').default} flatNote
 * @param {number} midiNote - MIDI note of pitch 0, from assignChannels()
 * @param {number} tick - tick within the pattern, drives the LFOs
 * @returns {{ noteKey: number, velocity: number }} both 0-127
 */
export function flatNoteToMidi({ note, track }, midiNote, tick) {
    let velocity = note.velocity ?? 0.8
    if (track.velocityLfo) velocity *= computeLfoValue(track.velocityLfo, tick, 0)

    let pitch = (note.pitch ?? 0) + (track.pitch ?? 0)
    if (track.pitchLfo) pitch += computeLfoValue(track.pitchLfo, tick, 0)

    return {
        noteKey: clamp(Math.round(midiNote + pitch), 0, 127),
        velocity: Math.round(clamp(velocity, 0, 1) * 127),
    }
}
