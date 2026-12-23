import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { MIDI_MAX_BEATS, MIDI_MAX_PATTERNS, NOT_FOUND } from '../../core/constants.js'
import { parseMidi, findAllNotes, extractProgramChanges, midiVelocityToNormalized } from '../midi/midi_parser.js'
import { C3_MIDI_NOTE, DRUM_CHANNEL } from '../midi/midi_mapping.js'
import { SONG_MIN_BPM, SONG_MAX_BPM } from '../../model/song_schema.js'
import { clamp } from '../../core/numbers.js'
import { stepToBeat } from '../../core/notes.js'
import { instrumentsManager, GM_DRUM_NAMES } from './instruments_manager/index.js'
import { logger } from '../../core/logger.js'

/** Instrument of a drum key, or of a program, that no instrument claims. */
const FALLBACK_DRUM = 'PERC'
const FALLBACK_MELODIC = 'MELO'

const DEFAULT_PPQN = 96

/** Steps per beat a track can be imported with, the usual grid first. */
const DEFAULT_GRID = 4
const FINE_GRID = 8

/**
 * A note of the file, with the pitch it gets on its track.
 * @typedef {{ absTick: number, velocity: number, pitch: number }} ImportedNote
 */

/**
 * Notes of one track on its grid, over the whole file.
 * @typedef {{ trackName: string, stepsPerBeat: number, notes: { step: number, pitch: number, velocity: number }[] }} ImportedTrack
 */

export default class MidiImportService {
    #registry

    /**
     * @param {object} deps
     * @param {typeof import('../../state/service_loader.js').serviceRegistry} deps.registry
     */
    constructor({ registry }) {
        this.#registry = registry
    }
    /**
     * Import a MIDI file and create patterns from it.
     * @param {File} file - MIDI file from input element
     * @returns {Promise<{trackCount: number, patternCount: number, warning?: string, message?: string}>}
     */
    async importFile(file) {
        logger.debug('MidiImport', `parsing "${file.name}" (${file.size} bytes)`)
        const midiData = parseMidi(new Uint8Array(await file.arrayBuffer()))
        const { tempo, division } = midiData.header

        const notes = findAllNotes(midiData)
        if (notes.length === 0) {
            logger.warn('MidiImport', 'no Note On events found')
            return { trackCount: 0, patternCount: 0, warning: 'No MIDI notes found in file' }
        }

        const ppqn = division || DEFAULT_PPQN
        const tracks = [...groupByInstrument(notes, extractProgramChanges(midiData))].map(([trackName, trackNotes]) =>
            quantizeTrack(trackName, trackNotes, ppqn),
        )
        for (const { trackName, stepsPerBeat, notes: trackNotes } of tracks) {
            logger.info('MidiImport', `${trackName}: ${trackNotes.length} notes, ${stepsPerBeat} steps per beat`)
        }

        const baseName = file.name.replace(/\.midi?$/i, '')
        const bpm = tempo ? clamp(Math.round(60_000_000 / tempo), SONG_MIN_BPM, SONG_MAX_BPM) : 120
        const patternCount = this.#createPatterns(tracks, baseName, bpm)

        await this.#registry.cmd.setSelectedPatternIdx(appState.patterns.length - 1)
        this.#registry.audioEngine?.invalidateCache()

        const message =
            `MIDI imported: ${tracks.length} track(s)` + (patternCount > 1 ? ` into ${patternCount} patterns` : '')
        const droppedCount = tracks
            .flatMap(({ stepsPerBeat, notes: trackNotes }) => trackNotes.map(({ step }) => step / stepsPerBeat))
            .filter((beat) => beat >= MIDI_MAX_PATTERNS * MIDI_MAX_BEATS).length

        return {
            trackCount: tracks.length,
            patternCount,
            message,
            ...(droppedCount > 0 && {
                warning: `${message}. The file is too long: ${droppedCount} note(s) after beat ${MIDI_MAX_PATTERNS * MIDI_MAX_BEATS} left out`,
            }),
        }
    }

    /**
     * @param {ImportedTrack[]} tracks
     * @param {string} baseName
     * @param {number} bpm
     * @returns {number} how many patterns were created
     */
    #createPatterns(tracks, baseName, bpm) {
        const cmd = this.#registry.cmd
        const lastBeat = tracks
            .flatMap(({ stepsPerBeat, notes }) => notes.map(({ step }) => Math.floor(step / stepsPerBeat)))
            .reduce((max, beat) => Math.max(max, beat), 0)
        const patternCount = Math.min(MIDI_MAX_PATTERNS, Math.floor(lastBeat / MIDI_MAX_BEATS) + 1)

        // The whole import is ONE undoable history entry (not one per note).
        cmd.recordTransaction('Import MIDI file', () => {
            for (let p = 0; p < patternCount; p++) {
                const suffix = patternCount > 1 ? ` ${p + 1}/${patternCount}` : ''
                const pattern = cmd.addPattern(`${baseName}${suffix}`)
                pattern.beatCount = MIDI_MAX_BEATS
                pattern.bpm = bpm

                for (const { trackName, stepsPerBeat, notes } of tracks) {
                    const track = cmd.addTrack(pattern, trackName, stepsPerBeat)
                    const firstStep = p * MIDI_MAX_BEATS * stepsPerBeat
                    const endStep = firstStep + MIDI_MAX_BEATS * stepsPerBeat

                    for (const { step, pitch, velocity } of notes) {
                        if (step < firstStep || step >= endStep) continue
                        const { beat, beatStep } = stepToBeat(step - firstStep, stepsPerBeat)
                        cmd.addNote(track, beat, beatStep, pitch).velocity = midiVelocityToNormalized(velocity)
                    }
                }
            }
        })

        return patternCount
    }
}

/**
 * Gather the notes by the instrument that plays them, whatever their channel or
 * drum key: a pattern has one track per instrument.
 *
 * @param {ReturnType<typeof findAllNotes>} notes
 * @param {Map<number, number>} channelPrograms
 * @returns {Map<string, ImportedNote[]>} by track name
 */
function groupByInstrument(notes, channelPrograms) {
    /** @type {Map<string, ImportedNote[]>} */
    const tracks = new Map()
    /** @type {Map<string, { trackName: string, rootMidi: number }>} */
    const voices = new Map()

    for (const { channel, note, absTick, velocity } of notes) {
        const isDrum = channel === DRUM_CHANNEL
        const source = isDrum ? `key ${note}` : `channel ${channel}`
        if (!voices.has(source)) {
            const trackName = isDrum ? drumInstrumentId(note) : melodicInstrumentId(channelPrograms.get(channel) ?? 0)
            voices.set(source, { trackName, rootMidi: isDrum ? note : resolveRootMidi(trackName) })
        }
        const { trackName, rootMidi } = voices.get(source)
        if (!tracks.has(trackName)) tracks.set(trackName, [])
        tracks.get(trackName).push({ absTick, velocity, pitch: note - rootMidi })
    }
    return tracks
}

/** @param {number} noteKey */
function drumInstrumentId(noteKey) {
    const { id } = instrumentsManager.findInstrumentFromMidi(DRUM_CHANNEL, noteKey)
    if (id !== NOT_FOUND) return id
    const gmName = GM_DRUM_NAMES[noteKey]
    const byName = gmName ? instrumentsManager.findInstrumentFromFileName(gmName).id : NOT_FOUND
    return byName !== NOT_FOUND ? byName : FALLBACK_DRUM
}

/** @param {number} program */
function melodicInstrumentId(program) {
    const { id } = instrumentsManager.findInstrumentFromMidiProgram(program)
    return id !== NOT_FOUND ? id : FALLBACK_MELODIC
}

/** MIDI note of pitch 0: the root of the sample when it has one, else C3. */
function resolveRootMidi(trackName) {
    const upper = trackName.toUpperCase()
    const sound = Object.values(soundRegistry.sounds ?? {}).find(
        ({ rootMidi, key }) => rootMidi != null && upper.includes(key?.toUpperCase() ?? ''),
    )
    return sound?.rootMidi ?? C3_MIDI_NOTE
}

/**
 * Put notes on the usual grid, or on the finer one when it tells apart notes
 * the usual one would merge (32nd notes, rolls).
 *
 * @param {string} trackName
 * @param {ImportedNote[]} trackNotes
 * @param {number} ppqn
 * @returns {ImportedTrack}
 */
function quantizeTrack(trackName, trackNotes, ppqn) {
    const usual = placeOnGrid(trackNotes, ppqn, DEFAULT_GRID)
    const fine = placeOnGrid(trackNotes, ppqn, FINE_GRID)
    return fine.length > usual.length
        ? { trackName, stepsPerBeat: FINE_GRID, notes: fine }
        : { trackName, stepsPerBeat: DEFAULT_GRID, notes: usual }
}

/** One note per step and pitch, the loudest: the same sound twice at once is only louder. */
function placeOnGrid(trackNotes, ppqn, stepsPerBeat) {
    const cells = new Map()
    for (const { absTick, pitch, velocity } of trackNotes) {
        const step = Math.round((absTick * stepsPerBeat) / ppqn)
        const cell = `${step}:${pitch}`
        if (velocity > (cells.get(cell)?.velocity ?? 0)) cells.set(cell, { step, pitch, velocity })
    }
    return [...cells.values()].sort((a, b) => a.step - b.step || a.pitch - b.pitch)
}
