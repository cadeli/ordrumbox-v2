/**
 * MidiExporter — exports an orDrumbox pattern to Standard MIDI File (SMF) format.
 *
 * Format: SMF Type 1 (multi-track)
 *   - Track 0  : tempo + time signature meta events
 *   - Track 1+ : one MIDI track per instrument
 *
 * The exporter uses recomputeFlatNotes() — the real pattern engine —
 * so all features are faithfully reflected: track loops, every/Phase,
 * retrigger, arpeggio, and euclidean fill.
 *
 * Channels, keys, velocities and track LFOs come from midi_mapping.js, shared with
 * the live MIDI output. Filter LFOs and panLfo have no MIDI equivalent.
 *
 * Timing bridge
 * ─────────────
 *   Engine TICK = 32 ticks/beat
 *   MIDI  PPQN = 96 ticks/beat
 *   Ratio = 96 / 32 = 3  →  midi_tick = engine_tick * 3
 */

import InstrumentsManager from '../services/instruments_manager/index.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { recomputeFlatNotes, computeTickCountForPattern } from '../../patterns/pattern_engine.js'
import { TICK } from '../../core/constants.js'
import { getHeldSteps } from '../../core/notes.js'
import { getTracksArray, hasAnySolo, shouldTrackPlay } from '../../core/tracks.js'
import { songLengthMeasures } from '../../model/song_schema.js'
import { automationPositionAt, songAutomation } from '../../patterns/song_automation.js'
import { atEnergy } from '../../patterns/song_energy.js'
import { measureToTick, resolveSongSources, songPatterns, songTempo } from '../../patterns/song_playback.js'
import { assignChannels, flatNoteToMidi } from './midi_mapping.js'

// ─── Constants ───────────────────────────────────────────────────────────────

/** Exported so the tests measure the same PPQN the exporter writes. */
export const PPQN = 96
const TICKS_PER_BEAT = PPQN // 96 MIDI ticks per beat (quarter note)
const MIDI_RATIO = TICKS_PER_BEAT / TICK // 3 midi ticks per engine tick

// ─── Low-level binary helpers ─────────────────────────────────────────────────

function uint32BE(v) {
    return [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff]
}
function uint16BE(v) {
    return [(v >>> 8) & 0xff, v & 0xff]
}

export function encodeVLQ(value) {
    if (value < 0) throw new RangeError('VLQ value must be >= 0')
    const bytes = [value & 0x7f]
    value >>>= 7
    while (value > 0) {
        bytes.unshift((value & 0x7f) | 0x80)
        value >>>= 7
    }
    return bytes
}

function midiEvent(delta, data) {
    return [...encodeVLQ(delta), ...data]
}
function metaEvent(delta, type, data) {
    return midiEvent(delta, [0xff, type, ...encodeVLQ(data.length), ...data])
}
function buildMTrk(eventBytes) {
    const body = [...eventBytes, ...midiEvent(0, [0xff, 0x2f, 0x00])]
    return [0x4d, 0x54, 0x72, 0x6b, ...uint32BE(body.length), ...body]
}

// ─── SMF header ───────────────────────────────────────────────────────────────

function buildMThd(trackCount) {
    return [0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06, ...uint16BE(1), ...uint16BE(trackCount), ...uint16BE(PPQN)]
}

// ─── Tempo track ──────────────────────────────────────────────────────────────

function buildTempoTrack(bpm) {
    const us = Math.round(60_000_000 / bpm)
    return buildMTrk([
        ...metaEvent(0, 0x58, [0x04, 0x02, 0x18, 0x08]),
        ...metaEvent(0, 0x51, [(us >>> 16) & 0xff, (us >>> 8) & 0xff, us & 0xff]),
        ...metaEvent(
            0,
            0x03,
            Array.from('orDrumbox Pattern', (c) => c.charCodeAt(0)),
        ),
    ])
}

// ─── Engine-driven instrument track builder ───────────────────────────────────

/**
 * Build one MTrk chunk from pre-computed engine events.
 *
 * @param {string}   trackName
 * @param {number}   midiNote    base MIDI note for this track
 * @param {number}   channel     0-indexed MIDI channel
 * @param {{ absMidiTick: number, noteKey: number, velocity: number, lengthTicks: number }[]} events
 */
function buildInstrumentTrackFromEvents(trackName, midiNote, channel, events, program = null) {
    if (events.length === 0) return buildMTrk([])

    events.sort((a, b) => a.absMidiTick - b.absMidiTick || a.noteKey - b.noteKey)

    // Expand into Note On + Note Off pairs. A note ends at the latest when its key
    // is struck again: its Note Off would cut the new note.
    const raw = []
    const onsetsByKey = new Map()
    for (const { noteKey, absMidiTick } of events) {
        if (!onsetsByKey.has(noteKey)) onsetsByKey.set(noteKey, [])
        onsetsByKey.get(noteKey).push(absMidiTick)
    }
    for (const ev of events) {
        const end = ev.absMidiTick + ev.lengthTicks
        const restrike = onsetsByKey.get(ev.noteKey).find((tick) => tick > ev.absMidiTick) ?? end
        raw.push({ tick: ev.absMidiTick, type: 'on', noteKey: ev.noteKey, velocity: ev.velocity })
        raw.push({ tick: Math.min(end, restrike), type: 'off', noteKey: ev.noteKey })
    }
    raw.sort((a, b) => a.tick - b.tick || (a.type === 'off' ? -1 : 1))

    const nameBytes = Array.from(trackName ?? 'TRACK', (c) => c.charCodeAt(0))
    const evBytes = [...metaEvent(0, 0x03, nameBytes)]

    if (program != null && program >= 0 && program <= 127) {
        evBytes.push(...midiEvent(0, [0xc0 | (channel & 0x0f), program]))
    }

    const statusOn = 0x90 | (channel & 0x0f)
    const statusOff = 0x80 | (channel & 0x0f)
    let cursor = 0
    for (const ev of raw) {
        const delta = ev.tick - cursor
        cursor = ev.tick
        if (ev.type === 'on') {
            evBytes.push(...midiEvent(delta, [statusOn, ev.noteKey, ev.velocity]))
        } else {
            evBytes.push(...midiEvent(delta, [statusOff, ev.noteKey, 0]))
        }
    }
    return buildMTrk(evBytes)
}

// ─── Main exporter class ──────────────────────────────────────────────────────

export default class MidiExporter {
    constructor(instrumentsManager) {
        this.instrumentsManager = instrumentsManager ?? new InstrumentsManager()
    }

    /**
     * Export a pattern to a MIDI Uint8Array (SMF Type 1).
     *
     * Uses the real pattern engine for every loop iteration so that
     * every, retrigger, arpeggio and loop expansion are all respected.
     *
     * @param {Partial<import('../../model/pattern_schema.js').Pattern>} pattern
     * @param {{ loops?: number }} [options]
     * @returns {Uint8Array}
     */
    export(pattern, { loops = 1 } = {}) {
        if (!pattern) throw new Error('MidiExporter.export: pattern is required')

        const bpm = pattern.bpm ?? 120
        const beatCount = pattern.beatCount ?? 4
        const tracks = /** @type {Array<{name: string}>} */ (pattern.tracks ?? [])
        const tickCountForPattern = computeTickCountForPattern(beatCount, TICK)

        const anySolo = hasAnySolo(tracks)
        const trackData = this.#trackDataOf(tracks.filter((t) => shouldTrackPlay(t, anySolo)).map((t) => t.name))

        // Run engine for each loop iteration
        for (let loop = 0; loop < loops; loop++) {
            const flatMap = recomputeFlatNotes(pattern, loop)
            const loopMidiOffset = loop * tickCountForPattern * MIDI_RATIO

            for (const [engineTick, flatNotes] of flatMap) {
                const absMidiTick = engineTick * MIDI_RATIO + loopMidiOffset

                for (const fn of flatNotes) this.#addNote(trackData, fn, absMidiTick, engineTick)
            }
        }
        return this.#fileOf(trackData, bpm)
    }

    /**
     * Export a song, as long as it is, to a MIDI Uint8Array: its clips at their energy,
     * without its silent rows, with what its automation does to the notes. MIDI has no
     * equivalent for the lanes that set a strip.
     *
     * @param {import('../../model/song_schema.js').Song} song
     * @param {import('../../model/pattern_schema.js').Pattern[]} patterns
     * @returns {Uint8Array}
     */
    exportSong(song, patterns) {
        const patternsById = new Map(patterns.map((pattern) => [pattern.id, pattern]))
        const names = songPatterns(song, patterns).flatMap((pattern) => getTracksArray(pattern).map(({ name }) => name))
        const trackData = this.#trackDataOf([...new Set(names)])
        const automation = songAutomation(song)
        const passes = new Map()
        const passOf = (pattern, loop) => {
            const key = `${pattern.id}\n${loop}`
            if (!passes.has(key)) {
                passes.set(key, recomputeFlatNotes(pattern, loop, TICK, automation?.drawnInstruments))
            }
            return passes.get(key)
        }

        const tickCount = measureToTick(songLengthMeasures(song), TICK)
        for (let tick = 0; tick < tickCount; tick++) {
            const position = automation ? automationPositionAt(song, tick) : 0
            for (const { pattern, clip, loop, localStep } of resolveSongSources(song, patternsById, tick, TICK)) {
                const tracks = getTracksArray(pattern)
                const anySolo = hasAnySolo(tracks)
                const isPlayed = ({ track }) =>
                    automation ? !automation.isSilent(track, tracks, position) : shouldTrackPlay(track, anySolo)
                const notes = atEnergy(passOf(pattern, loop), pattern, clip.energy).get(localStep) ?? []
                for (const flatNote of notes.filter(isPlayed)) {
                    const drawn = automation ? automation.drawNote(flatNote, position) : flatNote
                    if (drawn) this.#addNote(trackData, drawn, tick * MIDI_RATIO, localStep)
                }
            }
        }
        return this.#fileOf(trackData, songTempo(song, patternsById) ?? 120)
    }

    /** Where the notes of each instrument go: its channel, its key, its events. @param {string[]} names */
    #trackDataOf(names) {
        const channelMap = assignChannels(this.instrumentsManager, names, soundRegistry.sounds)
        return new Map(
            names.map((name) => {
                const { midiNote, channel, program } = channelMap.get(name)
                return [name, { midiNote, channel, program, events: [] }]
            }),
        )
    }

    #addNote(trackData, flatNote, absMidiTick, engineTick) {
        const data = trackData.get(flatNote.track.name)
        if (!data) return
        const lengthTicks = (getHeldSteps(flatNote.note) * TICKS_PER_BEAT) / (flatNote.track.stepsPerBeat || 4)
        data.events.push({
            absMidiTick,
            lengthTicks: Math.max(1, Math.round(lengthTicks)),
            ...flatNoteToMidi(flatNote, data.midiNote, engineTick),
        })
    }

    #fileOf(trackData, bpm) {
        const trackChunks = []
        for (const [name, td] of trackData) {
            if (td.events.length === 0) continue
            trackChunks.push(buildInstrumentTrackFromEvents(name, td.midiNote, td.channel, td.events, td.program))
        }

        const trackCount = 1 + trackChunks.length
        const allBytes = [...buildMThd(trackCount), ...buildTempoTrack(bpm)]
        for (const chunk of trackChunks) allBytes.push(...chunk)
        return new Uint8Array(allBytes)
    }

    /** Same as export(), as a file content. */
    exportBlob(pattern, options = {}) {
        const bytes = this.export(pattern, options)
        return new Blob([/** @type {BlobPart} */ (bytes)], { type: 'audio/midi' })
    }
}
