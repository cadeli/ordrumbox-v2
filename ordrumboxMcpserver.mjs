import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Exporter } from './src/patterns/exporter.js'
import { libraryFromFile, libraryToFile } from './src/patterns/file_format.js'

import Commander from './src/logic/commands/commander.js'
import { appState } from './src/state/app_state.js'
import Analyzer from './src/audio/analyzer.js'
import InstrumentsManager from './src/logic/services/instruments_manager/index.js'
import { WAVE_TYPES } from './src/audio/fx_values.js'

import { clamp } from './src/core/numbers.js'
import { getTracksArray } from './src/core/tracks.js'
import { normalizeColorScheme } from './src/core/constants.js'
import { PATTERN_DEFAULTS } from './src/model/pattern_schema.js'
import { normalizeTrack, TRACK_VALUE_RANGES } from './src/model/track_schema.js'
import { compactArrayToNote, normalizeNote, NOTE_VALUE_RANGES } from './src/core/note_schema.js'
import { songLengthMeasures } from './src/model/song_schema.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const KITS_DIR = resolve(__dirname, 'assets/kits')

/**
 * Data directory the server reads library.json from and writes patterns to.
 * Resolved on every access so ORDRUMBOX_MCP_DATA_DIR can redirect the whole
 * write path (tests point it at a temp dir instead of the repo data).
 */
function dataDir() {
    return resolve(__dirname, process.env.ORDRUMBOX_MCP_DATA_DIR || 'assets/data')
}

function songIndexPath() {
    return resolve(dataDir(), 'library.json')
}

function patternsOutputDir() {
    return resolve(dataDir(), 'patterns')
}

// Format patterns with notes on single line
function formatPatternsWithNotesOnLine(patterns) {
    return JSON.stringify(patterns, null, 2) + '\n'
}

/**
 * library.json is `{ info, patterns, songs }` in current releases (older files
 * were a bare pattern array) — same `json.patterns ?? json` rule as loadSong().
 * `songs` is the arrangement list; a file without one simply has no
 * arrangement yet.
 */
function songPatternsOf(doc) {
    return Array.isArray(doc) ? doc : (doc.patterns ?? [])
}

function songArrangementsOf(doc) {
    return Array.isArray(doc) ? [] : Array.isArray(doc.songs) ? doc.songs : []
}

async function readSongIndex() {
    const data = await readFile(songIndexPath(), 'utf-8')
    let doc
    try {
        doc = JSON.parse(data)
    } catch (e) {
        throw new Error(`Corrupt library.json: ${e.message}`, { cause: e })
    }
    const runtime = libraryFromFile(doc)
    return { doc, patterns: songPatternsOf(runtime), songs: songArrangementsOf(runtime) }
}

/** Replaces a file in one step: a crash or a reader never meets half a file. */
async function writeFileAtomic(filePath, content) {
    const tmpPath = `${filePath}.tmp`
    await writeFile(tmpPath, content, 'utf8')
    await rename(tmpPath, filePath)
}

async function writeSongIndex(doc, patterns, songs) {
    const header = Array.isArray(doc) ? {} : doc
    await writeFileAtomic(songIndexPath(), formatPatternsWithNotesOnLine(libraryToFile({ ...header, patterns, songs })))
}

// --- Utility functions ---

/** Letters and digits of any alphabet, the rest as `_`. Empty for a name that has none. */
function sanitizePatternFileName(name) {
    return String(name ?? '')
        .normalize('NFC')
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, '_')
        .replace(/^_|_$/g, '')
}

function getPatternFilePath(pattern) {
    // the id for a pattern of the app whose name gives no file name, like "!!!"
    const fileName = sanitizePatternFileName(pattern.name) || sanitizePatternFileName(pattern.id)
    return resolve(patternsOutputDir(), `${fileName}.json`)
}

/** Pattern names are matched without regard to case, as in the app. */
function isSameName(a, b) {
    const fold = (name) =>
        String(name ?? '')
            .trim()
            .toUpperCase()
    return fold(a) === fold(b)
}

function resolveKitSamplePath(samplePath) {
    const normalizedSamplePath = String(samplePath).trim().replaceAll('\\', '/').replace(/^\/+/, '')
    const absolutePath = resolve(KITS_DIR, normalizedSamplePath)

    if (!absolutePath.startsWith(KITS_DIR)) {
        throw new Error(`Invalid sample path: ${samplePath}`)
    }
    return {
        absolutePath,
        relativePath: relative(KITS_DIR, absolutePath).replaceAll('\\', '/'),
    }
}

async function listSampleFiles(dirPath, baseDir = dirPath) {
    const entries = await readdir(dirPath, { withFileTypes: true })
    const files = []

    for (const entry of entries) {
        const absolutePath = resolve(dirPath, entry.name)
        if (entry.isDirectory()) {
            files.push(...(await listSampleFiles(absolutePath, baseDir)))
            continue
        }

        if (!entry.isFile() || !/\.wav$/i.test(entry.name)) {
            continue
        }

        const relativePath = absolutePath.slice(baseDir.length + 1).replaceAll('\\', '/')

        files.push(relativePath)
    }

    return files.sort((a, b) => a.localeCompare(b))
}

async function savePatternToDisk(pattern) {
    const exportedPattern = Exporter.export(pattern)
    const filePath = getPatternFilePath(pattern)
    await mkdir(patternsOutputDir(), { recursive: true })
    await writeFileAtomic(filePath, `${JSON.stringify(exportedPattern, null, 2)}\n`)
    return filePath
}

export function normalizePattern(source) {
    const pattern = { ...PATTERN_DEFAULTS, ...source }
    delete pattern.loopPointBeat
    delete pattern.loopPointStep
    pattern.tracks = getTracksArray(source).map((t) => {
        const track = normalizeTrack(t)
        delete track.loopPointBeat
        delete track.loopPointStep
        track.notes = (t.notes ?? []).map((n) => {
            const decoded = Array.isArray(n) ? compactArrayToNote(n, t.noteKeys) : { ...n }
            return { ...normalizeNote(decoded) }
        })
        return track
    })
    return pattern
}

function findPatternByName(patternName) {
    return appState.patterns.find((pattern) => isSameName(pattern?.name, patternName))
}

// --- Pattern / arrangement state shared by the tools ---------------------------

/** True once every pattern of library.json has been imported into appState. */
let libraryLoaded = false
/** Set when importing gave an id-less pattern one, so the file must be patched. */
let libraryIdsRepaired = false

/**
 * Reset the library cache so the next tool call re-imports library.json.
 * Tests point ORDRUMBOX_MCP_DATA_DIR at a fresh temp dir per case, so the
 * flags from a previous run must not leak into the next one.
 */
export function resetLibraryCache() {
    libraryLoaded = false
    libraryIdsRepaired = false
}

/**
 * Import the whole pattern library of library.json into appState.
 *
 * Arrangements store clips as pattern **ids**, so a tool that takes a pattern
 * *name* has to be able to resolve it. The MCP server is a short-lived process:
 * the library is imported once, then kept in sync by the tools that write.
 */
async function ensureLibraryLoaded() {
    if (libraryLoaded) return
    const { patterns } = await readSongIndex()
    const cmd = new Commander()
    for (const source of patterns) {
        const name = String(source?.name ?? '').trim()
        if (!name || findPatternByName(name)) continue
        const imported = cmd.importPatternFromJson(source)
        if (!source?.id && imported?.id) libraryIdsRepaired = true
    }
    libraryLoaded = true
}

/**
 * Write the in-memory state back to library.json.
 *
 * `patterns` is only rewritten when the library import had to mint missing ids;
 * otherwise the file keeps its own (compact) entries and only `songs` changes.
 */
async function saveSongIndex(songs, patterns) {
    const { doc, patterns: filePatterns } = await readSongIndex()
    await writeSongIndex(doc, patterns ?? filePatterns, songs)
}

/**
 * Index of the arrangement a tool must act on: a name (case-insensitive), an
 * index, or nothing at all for the selected one.
 * @param {any} songRef
 * @returns {number} -1 when no arrangement matches
 */
function arrangementIndexOf(songRef) {
    const songs = appState.songs ?? []
    if (songRef === undefined || songRef === null || songRef === '') {
        return appState.selectedSongIdx ?? 0
    }
    if (Number.isInteger(songRef)) return songRef
    const needle = String(songRef).trim().toUpperCase()
    return songs.findIndex(
        (song) =>
            String(song?.name ?? '')
                .trim()
                .toUpperCase() === needle,
    )
}

/**
 * Load library.json's arrangements into appState and select the targeted one.
 *
 * Cloned rather than validated: library.json is written by the app and already
 * normalized on load, so a tool must round-trip it byte-for-byte except for
 * what it deliberately changes.
 *
 * @param {any} songRef arrangement name or index
 * @returns {number} index of the selected arrangement, -1 when there is none
 */
async function selectArrangement(songRef) {
    await ensureLibraryLoaded()
    const { songs } = await readSongIndex()
    appState.songs = structuredClone(songs)
    const index = arrangementIndexOf(songRef)
    new Commander().setSelectedSongIdx(index < 0 ? 0 : index)
    return index
}

/** Arrangement as the tools report it: clips resolved back to pattern names. */
function arrangementToJson(song, index) {
    const nameById = new Map(appState.patterns.map((pattern) => [pattern?.id, pattern?.name ?? pattern?.id]))
    return {
        index,
        id: song.id,
        name: song.name,
        description: song.description ?? '',
        bpm: song.bpm,
        loopMeasureCount: song.loopMeasureCount ?? null,
        measureCount: songLengthMeasures(song),
        clips: (song.clips ?? []).map((clip) => ({
            pattern: clip.pattern,
            patternName: nameById.get(clip.pattern) ?? null,
            startMeasure: clip.startMeasure,
            measureCount: clip.measureCount,
        })),
    }
}

function getTrackFromType(pattern, type) {
    return getTracksArray(pattern).find((track) => track.name === type) ?? null
}

function isNoteAt(track, beat, beatStep) {
    return Object.values(track.notes).filter((n) => n.beatStep === beatStep && n.beat === beat)
}

/**
 * Convert an absolute step number to `{ beat, beatStep }` on the track grid.
 * Exported for tests — this is the conversion addNotesToPattern applies.
 */
export function stepToBeat(step, stepsPerBeat) {
    const absoluteStep = Number(step)
    return { beat: Math.floor(absoluteStep / stepsPerBeat), beatStep: absoluteStep % stepsPerBeat }
}

export function ensureTrack(cmd, pattern, trackName, stepsPerBeat = 4, loopAtStep = null) {
    const normalizedTrackName = String(trackName).trim().toUpperCase()
    let track = getTrackFromType(pattern, normalizedTrackName)
    if (!track) {
        track = cmd.addTrack(pattern, normalizedTrackName, stepsPerBeat)
        if (loopAtStep !== null) {
            track.loopAtStep = loopAtStep
        }
        // Default loopAtStep = beatCount * stepsPerBeat
    }
    return track
}

export function ensurePatternHasEnoughBeats(cmd, pattern, noteBeat) {
    const requiredBeats = Number(noteBeat) + 1
    if (Number.isNaN(requiredBeats) || requiredBeats < 1) {
        throw new Error(`Invalid beat value: ${noteBeat}`)
    }
    if (requiredBeats > pattern.beatCount) {
        cmd.setPatternBeatCount(pattern, Math.ceil(requiredBeats / 4) * 4)
    }
}

/**
 * The note properties a tool was given, as numbers within NOTE_VALUE_RANGES. Read before
 * anything is changed, so that a refused call leaves the pattern as it was.
 * @param {Record<string, any>} source
 * @returns {Record<string, any>} only the properties present in `source`
 */
function readNoteValues(source) {
    const values = {}
    for (const [key, { min, max }] of Object.entries(NOTE_VALUE_RANGES)) {
        if (source[key] === undefined || source[key] === null) continue
        const value = Number(source[key])
        if (!Number.isFinite(value)) throw new Error(`Invalid ${key} value: ${source[key]}`)
        values[key] = clamp(value, min, max)
    }
    // null is a value here: it turns the arpeggio off
    if (source.arp !== undefined) values.arp = source.arp
    return values
}

export function upsertNoteOnTrack(cmd, track, noteInput) {
    const beat = Number(noteInput.beat)
    const beatStep = Number(noteInput.beatStep ?? noteInput.step)

    if (!Number.isInteger(beat) || beat < 0) throw new Error(`Invalid beat value: ${noteInput.beat}`)
    if (!Number.isInteger(beatStep) || beatStep < 0) throw new Error(`Invalid step value: ${beatStep}`)
    const values = readNoteValues(noteInput)

    const existingNote = isNoteAt(track, beat, beatStep)[0]
    const note = existingNote ?? cmd.addNote(track, beat, beatStep, values.pitch ?? 0)
    if (noteInput.name !== undefined) note.name = noteInput.name
    Object.assign(note, values)

    return existingNote ? 'updated' : 'created'
}

/**
 * The pattern a tool must edit: already in memory, else imported from library.json.
 * @param {string} patternName
 * @returns {Promise<any|null>}
 */
async function loadPatternFromJson(patternName) {
    let pattern = findPatternByName(patternName)
    if (!pattern) {
        const { patterns } = await readSongIndex()
        const sourcePattern = patterns.find((p) => isSameName(p.name, patternName))
        if (sourcePattern) {
            const cmd = new Commander()
            pattern = cmd.importPatternFromJson(sourcePattern)
        }
    }
    return pattern
}

/** Replace a pattern's entry in library.json, leaving the rest of the file alone. */
async function updatePatternInIndex(pattern) {
    const { doc, patterns, songs } = await readSongIndex()
    const idx = patterns.findIndex((p) => p.name === pattern.name)
    if (idx >= 0) {
        patterns[idx] = Exporter.export(pattern)
    }
    await writeSongIndex(doc, patterns, songs)
}

/** Append a pattern to library.json and write it back, arrangements untouched. */
async function addPatternToIndex(pattern) {
    const { doc, patterns, songs } = await readSongIndex()
    patterns.push(Exporter.export(pattern))
    await writeSongIndex(doc, patterns, songs)
}

// --- Tool catalog (importable by tests — stdio wiring only when run as main) ---

const num = (key, description) => {
    const range = TRACK_VALUE_RANGES[key]
    return range
        ? { type: 'number', minimum: range.min, maximum: range.max, description }
        : { type: 'number', description }
}
const int = (key, description) => ({ ...num(key, description), type: 'integer' })
const bool = (description) => ({ type: 'boolean', description })
/** Every arpeggio shape the note model accepts. */
const ARP_SCHEMA = {
    type: ['string', 'array', 'object', 'null'],
    description:
        'Arpeggio: "0,4,7", [0, 4, 7], a mode ("up", "down", "updown", "random") or { intervals, mode }; null disables',
    items: { type: 'number' },
    properties: {
        intervals: { type: 'array', items: { type: 'number' } },
        mode: { type: 'string', enum: ['up', 'down', 'updown', 'random'] },
    },
}
const lfo = (description) => ({
    type: ['object', 'null'],
    description,
    properties: {
        type: { type: 'string', enum: WAVE_TYPES },
        freq: { type: 'number', description: 'Cycles per 4 beats (capped at 2)' },
        min: { type: 'number', description: 'Modulation floor' },
        max: { type: 'number', description: 'Modulation ceiling' },
        phase: { type: 'number', description: 'Phase offset (0-1)' },
    },
})

export const tools = [
    {
        name: 'createNewPattern',
        description: 'Creates a new empty pattern',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string', minLength: 1 },
            },
            required: ['patternName'],
        },
    },
    {
        name: 'addNotesToPattern',
        description:
            'Adds multiple notes to a pattern using absolute step numbers. Converts step to beat/beatStep internally.',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string', description: 'Name of the pattern' },
                notes: {
                    type: 'array',
                    description: 'Array of notes to add',
                    items: {
                        type: 'object',
                        properties: {
                            trackName: { type: 'string', description: 'Instrument name (e.g., KICK, SNARE)' },
                            step: { type: 'integer', minimum: 0, description: 'Absolute step number (0-based)' },
                            velocity: { type: 'number', minimum: 0, maximum: 1, default: 0.8 },
                            pan: { type: 'number', minimum: -1, maximum: 1, default: 0 },
                            pitch: { type: 'number', default: 0 },
                            every: {
                                type: 'integer',
                                minimum: 1,
                                maximum: 16,
                                description: 'Play every N-th loop',
                            },
                            pos: {
                                type: 'integer',
                                minimum: 0,
                                maximum: 15,
                                description: 'Phase offset for trigger frequency',
                            },
                            prob: { type: 'number', minimum: 0, maximum: 1, default: 1 },
                            arpTriggerProbability: { type: 'number', minimum: 0, maximum: 1, default: 1 },
                            retriggerCount: {
                                type: 'integer',
                                minimum: 1,
                                maximum: 16,
                                description: 'Number of retriggers (1-16)',
                            },
                            rate: {
                                type: 'integer',
                                minimum: 1,
                                maximum: 16,
                                description: 'Retrigger step spacing (1-16)',
                            },
                            arp: ARP_SCHEMA,
                            euclideanFill: {
                                type: 'integer',
                                minimum: 0,
                                maximum: 16,
                                description: 'Euclidean pulses (0-16, 0=disabled)',
                            },
                            euclideanRotation: {
                                type: 'integer',
                                minimum: 0,
                                maximum: 15,
                                description: 'Euclidean phase rotation in steps (0-15)',
                            },
                            lengthSteps: {
                                type: 'number',
                                minimum: 0.25,
                                maximum: 1024,
                                default: 1,
                                description: 'How long a synth note is held, in steps of its track',
                            },
                        },
                        required: ['trackName', 'step'],
                    },
                },
            },
            required: ['patternName', 'notes'],
        },
    },
    {
        name: 'updateTrack',
        description: 'Updates or creates a track with global properties and per-note overrides',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string' },
                trackName: { type: 'string' },
                updates: {
                    type: 'object',
                    description:
                        'Track-level properties to set. Numeric ranges come from TRACK_VALUE_RANGES (the app clamps out-of-range values). See MCP_TOOLS.md for details.',
                    properties: {
                        velocity: num('velocity', 'Global track velocity'),
                        pan: num('pan', 'Stereo pan'),
                        pitch: num('pitch', 'Pitch offset in semitones'),
                        mute: bool('Mute the track'),
                        solo: bool('Solo the track'),
                        auto: bool('Auto (generator) mode'),
                        useSoftSynth: bool('Use software synthesis instead of samples'),
                        mono: bool('Mono mode (cut previous note on same track)'),
                        useAutoAssignSound: bool('Auto-assign the sound matching the track name'),
                        sampleId: { type: 'string', description: 'Assigned sound URL/id' },
                        synthSoundKey: {
                            type: ['string', 'null'],
                            description: 'Synth preset key (e.g. "BASS1"); null unlinks',
                        },
                        filterType: {
                            type: 'string',
                            enum: ['lowpass', 'highpass', 'bandpass', 'notch', 'allpass'],
                            description: 'Filter type',
                        },
                        filterFreq: num('filterFreq', 'Filter cutoff frequency in Hz'),
                        filterQ: num('filterQ', 'Filter resonance / Q factor'),
                        reverbType: {
                            type: 'string',
                            enum: ['none', 'room', 'hall', 'plate', 'spring', 'gated'],
                            description: 'Reverb preset',
                        },
                        reverbAmount: num('reverbAmount', 'Reverb wet/dry mix'),
                        reverbOn: bool('Reverb enabled'),
                        delayType: {
                            type: 'string',
                            enum: ['none', 'slap', 'tape', 'pingpong'],
                            description: 'Delay type',
                        },
                        delayTime: num('delayTime', 'Delay time (beat multiplier, e.g. 1 = one beat)'),
                        delayDepth: num('delayDepth', 'Delay wet/dry mix'),
                        delayOn: bool('Delay enabled'),
                        echoSend: num('echoSend', 'Level sent to the shared echo'),
                        reverbSend: num('reverbSend', 'Level sent to the shared reverb'),
                        saturationSend: num('saturationSend', 'Level sent to the shared saturation'),
                        saturationType: {
                            type: 'string',
                            enum: ['soft', 'hard', 'tape'],
                            description: 'Saturation / distortion type',
                        },
                        saturationAmount: num('saturationAmount', 'Saturation drive'),
                        sat: bool('Saturation enabled'),
                        fxSelected: {
                            type: 'string',
                            description: 'FX slot selected in the track editor (default "reverb")',
                        },
                        loopAtStep: int('loopAtStep', 'Loop point (absolute step index)'),
                        stepsPerBeat: int('stepsPerBeat', 'Steps per beat (subdivision)'),
                        beatCount: int('beatCount', 'Number of beats for this track'),
                        swingResolution: int('swingResolution', 'Swing grid resolution (1-8)'),
                        swingAmount: num('swingAmount', 'Swing intensity'),
                        variation: num('variation', 'Track variation (randomization budget 0-100)'),
                        variation2: num('variation2', 'Second variation pass (budget 0-100)'),
                        probability: {
                            type: 'number',
                            minimum: 0,
                            maximum: 1,
                            description: 'Generation probability',
                        },
                        ...Object.fromEntries(
                            [
                                'autoPitchChance',
                                'autoVelocityChance',
                                'autoSilenceChance',
                                'autoFillChance',
                                'autoGhostChance',
                                'autoRetriggerChance',
                                'autoEuclideanChance',
                                'autoNoteProbabilityChance',
                                'autoArpChance',
                            ].map((key) => [key, num(key, 'Generation weight (%)')]),
                        ),
                        autoNoteProbabilityRange: num(
                            'autoNoteProbabilityRange',
                            'Stretch of the note-probability draw (0-100, 0 leaves the note alone)',
                        ),
                        pitchRange: int('pitchRange', 'Generation pitch range (semitones)'),
                        pitchScaleLock: bool('Lock generated pitches to the scale'),
                        autoVariant: {
                            type: 'string',
                            enum: ['', 'basic', 'fill', 'roll', 'sparse', 'dense'],
                            description: 'Auto-generate variant',
                        },
                        autoDensity: num('autoDensity', 'Auto-generate density (-1 = auto)'),
                        velocityLfo: lfo('LFO modulating velocity'),
                        pitchLfo: lfo('LFO modulating pitch'),
                        panLfo: lfo('LFO modulating pan'),
                        filterFreqLfo: lfo('LFO modulating filter cutoff'),
                        filterQLfo: lfo('LFO modulating filter Q'),
                    },
                },
                noteUpdates: {
                    type: 'object',
                    description: 'Note-level properties to apply to all notes in the track',
                    properties: {
                        every: { type: 'number', minimum: 1, maximum: 16 },
                        pos: { type: 'number', minimum: 0, maximum: 15 },
                        prob: { type: 'number', minimum: 0, maximum: 1 },
                        arpTriggerProbability: { type: 'number', minimum: 0, maximum: 1 },
                        retriggerCount: { type: 'number', minimum: 1, maximum: 16 },
                        rate: { type: 'number', minimum: 1, maximum: 16 },
                        arp: ARP_SCHEMA,
                        euclideanFill: { type: 'integer', minimum: 0, maximum: 16 },
                        euclideanRotation: { type: 'integer', minimum: 0, maximum: 15 },
                        lengthSteps: { type: 'number', minimum: 0.25, maximum: 1024 },
                        velocity: { type: 'number', minimum: 0, maximum: 1 },
                        pan: { type: 'number', minimum: -1, maximum: 1 },
                        pitch: { type: 'number' },
                    },
                },
            },
            required: ['patternName', 'trackName', 'updates'],
        },
    },
    {
        name: 'savePatternToJson',
        description: 'Saves a pattern to a JSON file',
        inputSchema: {
            type: 'object',
            properties: { patternName: { type: 'string' } },
            required: ['patternName'],
        },
    },

    {
        name: 'listAllInstrumentsNames',
        description: 'Returns the list of all instrument IDs from InstrumentsManager (valid track names for MCP)',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'listPatterns',
        description: 'Returns the list of all patterns from library.json',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'loadPattern',
        description: 'Loads a pattern by name and returns its full data',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string', minLength: 1 },
            },
            required: ['patternName'],
        },
    },
    {
        name: 'listKitSamples',
        description: 'Lists all WAV samples in the kits directory',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'analyzeSamples',
        description: 'Audio analysis on a list of samples',
        inputSchema: {
            type: 'object',
            properties: {
                samples: { type: 'array', items: { type: 'string' } },
            },
            required: ['samples'],
        },
    },
    {
        name: 'setPatternBpm',
        description: 'Sets the BPM (tempo) of a pattern',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string' },
                bpm: { type: 'number', minimum: 20, maximum: 300 },
            },
            required: ['patternName', 'bpm'],
        },
    },
    {
        name: 'setPatternTags',
        description: 'Sets tags (categories/genre) for a pattern',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string' },
                tags: { type: 'array', items: { type: 'string' } },
            },
            required: ['patternName', 'tags'],
        },
    },
    {
        name: 'setPatternBeatCount',
        description: 'Sets the number of beats for a pattern',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string' },
                beatCount: { type: 'integer', minimum: 1, maximum: 16 },
            },
            required: ['patternName', 'beatCount'],
        },
    },
    {
        name: 'setPatternDescription',
        description: 'Sets the description text for a pattern',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string' },
                description: { type: 'string' },
            },
            required: ['patternName', 'description'],
        },
    },

    {
        name: 'listArrangements',
        description: 'Returns the arrangements (songs) of library.json with their clips, resolved to pattern names',
        inputSchema: { type: 'object', properties: {} },
    },
    {
        name: 'createArrangement',
        description:
            'Creates an arrangement (song) and optionally fills it with clips. Measures are 0-based; a clip lasts as long as its pattern unless "measureCount" says otherwise.',
        inputSchema: {
            type: 'object',
            properties: {
                name: { type: 'string', minLength: 1, description: 'Arrangement name' },
                description: { type: 'string', description: 'Free text description' },
                bpm: { type: 'number', minimum: 20, maximum: 300, description: 'Tempo of the whole arrangement' },
                loopMeasureCount: {
                    type: 'integer',
                    minimum: 0,
                    description: 'Loop length in measures (0 = the whole arrangement loops)',
                },
                clips: {
                    type: 'array',
                    description: 'Clips to place right after creation',
                    items: {
                        type: 'object',
                        properties: {
                            patternName: { type: 'string', description: 'Pattern name (or id) to place' },
                            startMeasure: { type: 'integer', minimum: 0, description: '0-based measure (default 0)' },
                            measureCount: { type: 'number', minimum: 0, description: 'Clip length in measures' },
                        },
                        required: ['patternName'],
                    },
                },
            },
            required: ['name'],
        },
    },
    {
        name: 'addPatternToArrangement',
        description:
            'Places a pattern in an arrangement at a given measure. Clips may overlap, and the same pattern can be placed several times.',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string', description: 'Pattern name (or id) to place' },
                startMeasure: { type: 'integer', minimum: 0, description: '0-based measure (default 0)' },
                measureCount: { type: 'number', minimum: 0, description: 'Clip length (default: the pattern length)' },
                arrangement: {
                    type: ['string', 'integer'],
                    description: 'Arrangement name or index (default: the selected one)',
                },
            },
            required: ['patternName'],
        },
    },
    {
        name: 'removePatternFromArrangement',
        description:
            'Removes clips from an arrangement: every clip starting at "startMeasure", every clip of "patternName", or both.',
        inputSchema: {
            type: 'object',
            properties: {
                startMeasure: {
                    type: 'integer',
                    minimum: 0,
                    description: 'Remove every clip starting at this measure',
                },
                patternName: { type: 'string', description: 'Remove every clip using this pattern (name or id)' },
                arrangement: {
                    type: ['string', 'integer'],
                    description: 'Arrangement name or index (default: the selected one)',
                },
            },
        },
    },
    {
        name: 'selectPattern',
        description:
            'Selects the current pattern of the MCP session (in-memory). Give a patternName (case-insensitive) or an index; with neither, returns the current selection.',
        inputSchema: {
            type: 'object',
            properties: {
                patternName: { type: 'string', description: 'Pattern name to select (case-insensitive)' },
                index: { type: 'integer', minimum: 0, description: 'Pattern index to select' },
            },
        },
    },
    {
        name: 'setColorScheme',
        description:
            'Sets the UI color scheme in settings.json: 1 = phosphor, 2 = amber terminal, 3 = electric blue, 4 = cartoon (default). Any other value falls back to 4. Applied by the app on the next boot.',
        inputSchema: {
            type: 'object',
            properties: {
                scheme: {
                    type: 'integer',
                    description: 'Color scheme id: 1, 2, 3 or 4 — anything else falls back to 4',
                },
            },
            required: ['scheme'],
        },
    },
]

let lastToolCall = Promise.resolve()

/**
 * Runs the tool calls one at a time. A client may send several at once, and each one
 * reads library.json, changes it and writes it back: interleaved, they would erase
 * each other's changes.
 */
export function handleToolCall(toolName, args, onError) {
    const result = lastToolCall.then(() => runTool(toolName, args, onError))
    // one failure must not block the calls behind it
    lastToolCall = result.then(
        () => {},
        () => {},
    )
    return result
}

/** The pattern a tool must edit; throws when it does not exist. @param {string} patternName */
async function findPattern(patternName) {
    const pattern = await loadPatternFromJson(patternName)
    if (!pattern) throw new Error(`Pattern '${patternName}' not found.`)
    return pattern
}

/** Writes an edited pattern to its own file and to library.json. @returns {Promise<string>} the file */
async function savePattern(pattern) {
    const filePath = await savePatternToDisk(pattern)
    await updatePatternInIndex(pattern)
    return filePath
}

/** @param {string} patternName @param {(pattern: any) => void} edit */
async function editPattern(patternName, edit) {
    const pattern = await findPattern(patternName)
    edit(pattern)
    return { pattern, filePath: await savePattern(pattern) }
}

/** The index of the arrangement a tool must edit; throws when it does not exist. */
async function findArrangement(arrangement) {
    const index = await selectArrangement(arrangement)
    if (index < 0 || !appState.songs?.[index]) {
        throw new Error(`Arrangement "${arrangement ?? index}" not found`)
    }
    return index
}

/** One function per tool of the catalog: takes its arguments, returns what the client gets as JSON. */
const TOOL_HANDLERS = {
    async createNewPattern({ patternName }) {
        if (!patternName) throw new Error('patternName is required')

        const name = String(patternName).trim()
        const fileName = sanitizePatternFileName(name)
        if (!fileName) throw new Error('patternName needs at least one letter or digit')

        await ensureLibraryLoaded()
        const holder = appState.patterns.find((p) => sanitizePatternFileName(p?.name) === fileName)
        if (holder) throw new Error(`Pattern name already used by "${holder.name}"`)

        const cmd = new Commander()
        const pattern = cmd.addPattern(name)
        const filePath = await savePatternToDisk(pattern)

        await addPatternToIndex(pattern)

        return { message: 'Pattern created', pattern, filePath }
    },

    async addNotesToPattern({ patternName, notes: notesArg }) {
        let notes
        try {
            notes = typeof notesArg === 'string' ? JSON.parse(notesArg) : notesArg
        } catch (e) {
            throw new Error(`Invalid JSON in 'notes' argument: ${e.message}`, { cause: e })
        }

        const pattern = await findPattern(patternName)

        const cmd = new Commander()
        const stepsPerBeat = pattern.stepsPerBeat || 4

        const noteInputs = notes.map((n) => {
            const { beat, beatStep } = stepToBeat(n.step, stepsPerBeat)
            if (!(beat >= 0)) throw new Error(`Invalid step value: ${n.step}`)
            return {
                trackName: String(n.trackName).trim().toUpperCase(),
                beat,
                beatStep,
                velocity: 0.8,
                pan: 0,
                pitch: 0,
                ...readNoteValues(n),
            }
        })

        let cNotes = 0
        let uNotes = 0
        for (const noteInput of noteInputs) {
            const track = ensureTrack(cmd, pattern, noteInput.trackName, stepsPerBeat)
            ensurePatternHasEnoughBeats(cmd, pattern, noteInput.beat)
            if (upsertNoteOnTrack(cmd, track, noteInput) === 'created') cNotes++
            else uNotes++
        }

        const filePath = await savePattern(pattern)

        return { message: 'Notes added', cNotes, uNotes, filePath }
    },

    async updateTrack({ patternName, trackName, updates, noteUpdates }) {
        const pattern = await findPattern(patternName)

        const noteValues = readNoteValues(noteUpdates ?? {})

        const instrumentsManager = new InstrumentsManager()
        const searchName = updates.auto === false && updates.instId ? updates.instId : trackName
        const inst = instrumentsManager.findInstrumentFromFileName(String(searchName).trim().toUpperCase())
        const normalizedTrackName = String(inst.id).trim().toUpperCase()

        const cmd = new Commander()
        let track = getTrackFromType(pattern, normalizedTrackName)
        let action = 'updated'

        if (!track) {
            track = cmd.addTrack(pattern, normalizedTrackName)
            action = 'added'
        }

        if (!track) throw new Error(`Could not create track: ${normalizedTrackName}`)

        cmd.updateTrack(track, updates, { desc: 'MCP updateTrack' })

        const notesUpdated = Object.keys(noteValues).length > 0 ? track.notes.length : 0
        for (const note of track.notes) Object.assign(note, noteValues)

        const filePath = await savePattern(pattern)

        return {
            message: `Track ${action} successfully`,
            action,
            trackName: track.name,
            notesUpdated,
            filePath,
        }
    },

    async savePatternToJson({ patternName }) {
        const pattern = await findPattern(patternName)
        const filePath = await savePatternToDisk(pattern)
        return { message: 'Saved', filePath }
    },

    async listAllInstrumentsNames() {
        const instruments = InstrumentsManager.DATA?.instruments ?? []
        const ids = instruments.map((i) => i.id).sort()
        const instrumentsList = instruments.map((i) => ({
            id: i.id,
            name: i.name?.syn ? i.name.syn[0] : i.id,
            drum: i.drum,
            pan: i.pan,
        }))
        return {
            instrumentNames: ids,
            count: ids.length,
            instruments: instrumentsList,
        }
    },

    async listPatterns() {
        try {
            const { patterns } = await readSongIndex()
            const patternNames = patterns.map((p) => p.name).sort()
            return { patterns: patternNames, count: patternNames.length }
        } catch (err) {
            return { error: err.message }
        }
    },

    async loadPattern({ patternName }) {
        try {
            const { patterns } = await readSongIndex()
            const source = patterns.find((p) => isSameName(p.name, patternName))
            if (!source) {
                return { error: `Pattern not found: ${patternName}` }
            }
            // Normalize through the model so compact / default-omitted data
            // comes back complete — read-only, app state untouched.
            return normalizePattern(source)
        } catch (err) {
            return { error: err.message }
        }
    },

    async listKitSamples() {
        const samples = await listSampleFiles(KITS_DIR)
        return { count: samples.length, samples }
    },

    async analyzeSamples({ samples }) {
        const analyzer = new Analyzer()
        const results = []
        for (const s of samples) {
            try {
                const { absolutePath, relativePath } = resolveKitSamplePath(s)
                const buf = await readFile(absolutePath)
                results.push({ samplePath: relativePath, analysis: analyzer.analyzeWavBuffer(buf) })
            } catch (e) {
                results.push({ samplePath: s, error: e.message })
            }
        }
        return { results }
    },

    async setPatternBpm({ patternName, bpm }) {
        const { pattern, filePath } = await editPattern(patternName, (edited) => {
            new Commander().setPatternBpm(edited, Number(bpm))
        })

        return {
            message: 'BPM updated',
            patternName: pattern.name,
            bpm: pattern.bpm,
            filePath,
        }
    },

    async setPatternTags({ patternName, tags }) {
        const { pattern, filePath } = await editPattern(patternName, (edited) => {
            edited.tags = Array.isArray(tags) ? tags : []
        })

        return {
            message: 'Tags updated',
            patternName: pattern.name,
            tags: pattern.tags,
            filePath,
        }
    },

    async setPatternBeatCount({ patternName, beatCount }) {
        const { pattern, filePath } = await editPattern(patternName, (edited) => {
            new Commander().setPatternBeatCount(edited, Number(beatCount))
        })

        return {
            message: 'Number of beats updated',
            patternName: pattern.name,
            beatCount: pattern.beatCount,
            filePath,
        }
    },

    async setPatternDescription({ patternName, description }) {
        const { pattern, filePath } = await editPattern(patternName, (edited) => {
            edited.description = String(description ?? '')
        })

        return {
            message: 'Description updated',
            patternName: pattern.name,
            description: pattern.description,
            filePath,
        }
    },

    async listArrangements() {
        await ensureLibraryLoaded()
        const { songs } = await readSongIndex()
        appState.songs = structuredClone(songs)
        const arrangements = appState.songs.map((song, index) => arrangementToJson(song, index))
        return {
            arrangements,
            count: arrangements.length,
            selectedIdx: appState.selectedSongIdx ?? 0,
        }
    },

    async createArrangement({ name, description, bpm, loopMeasureCount, clips }) {
        if (!name) throw new Error('name is required')

        await ensureLibraryLoaded()
        const { songs } = await readSongIndex()
        appState.songs = structuredClone(songs)

        const cmd = new Commander()
        const song = cmd.addSong({ name, description, bpm, loopMeasureCount })
        if (!song) throw new Error(`Could not create arrangement "${name}"`)

        const placed = []
        const skipped = []
        for (const clip of Array.isArray(clips) ? clips : []) {
            const added = cmd.addPatternAtMeasure(clip?.patternName, clip?.startMeasure ?? 0, {
                measureCount: clip?.measureCount,
            })
            if (added) placed.push(added)
            else skipped.push({ patternName: clip?.patternName, startMeasure: clip?.startMeasure ?? 0 })
        }

        await saveSongIndex(appState.songs, libraryIdsRepaired ? appState.patterns : undefined)

        return {
            message: 'Arrangement created',
            arrangement: arrangementToJson(song, appState.songs.length - 1),
            placedClips: placed.length,
            skippedClips: skipped,
        }
    },

    async addPatternToArrangement({ patternName, startMeasure = 0, measureCount, arrangement }) {
        if (!patternName) throw new Error('patternName is required')

        const index = await findArrangement(arrangement)

        const cmd = new Commander()
        const clip = cmd.addPatternAtMeasure(patternName, startMeasure, { measureCount, songIdx: index })
        if (!clip) throw new Error(`Could not place "${patternName}" — is that pattern name known?`)

        await saveSongIndex(appState.songs, libraryIdsRepaired ? appState.patterns : undefined)

        return {
            message: 'Pattern placed in the arrangement',
            arrangement: arrangementToJson(appState.songs[index], index),
            clip,
        }
    },

    async removePatternFromArrangement({ startMeasure, patternName, arrangement }) {
        if (startMeasure === undefined && !patternName) {
            throw new Error('Provide "startMeasure", "patternName", or both')
        }

        const index = await findArrangement(arrangement)

        const cmd = new Commander()
        let removed = []
        if (startMeasure !== undefined) {
            removed = removed.concat(cmd.removePatternAtMeasure(startMeasure, { songIdx: index }))
        }
        if (patternName) {
            removed = removed.concat(cmd.removePatternClips(patternName, { songIdx: index }))
        }
        if (removed.length === 0) throw new Error('No matching clip to remove')

        await saveSongIndex(appState.songs)

        return {
            message: `${removed.length} clip(s) removed`,
            arrangement: arrangementToJson(appState.songs[index], index),
            removed,
        }
    },

    async selectPattern({ patternName, index }) {
        await ensureLibraryLoaded()
        const count = appState.patterns.length

        let target
        if (patternName !== undefined && patternName !== null && patternName !== '') {
            target = appState.patterns.findIndex((pattern) => isSameName(pattern?.name, patternName))
            if (target < 0) throw new Error(`Pattern not found: ${patternName}`)
        } else if (index !== undefined && index !== null) {
            target = Number(index)
            if (!Number.isInteger(target) || target < 0 || target >= count) {
                throw new Error(`Invalid pattern index: ${index}`)
            }
        } else {
            target = appState.selectedPatternIdx
        }

        // Direct write, not Commander.setSelectedPatternIdx: that command drives
        // seq/flatNotes/auto-assign, which do not exist behind this read-only
        // library shadow — it would fail and roll the switch back.
        appState.selectedPatternIdx = target
        const pattern = appState.selectedPattern
        if (!pattern) throw new Error('No pattern selected')
        return {
            index: target,
            name: pattern.name,
            bpm: pattern.bpm,
            beatCount: pattern.beatCount,
            tracks: getTracksArray(pattern).length,
        }
    },

    async setColorScheme({ scheme }) {
        if (scheme === undefined || scheme === null) throw new Error('scheme is required')

        const value = normalizeColorScheme(scheme)
        const filePath = resolve(dataDir(), 'settings.json')

        let raw = null
        try {
            raw = await readFile(filePath, 'utf8')
        } catch (e) {
            if (e?.code !== 'ENOENT') throw new Error(`Cannot read ${filePath}: ${e.message}`, { cause: e })
        }
        let settings = {}
        if (raw !== null) {
            try {
                settings = JSON.parse(raw)
            } catch (e) {
                throw new Error(`Invalid JSON in ${filePath}: ${e.message}`, { cause: e })
            }
            if (!settings || typeof settings !== 'object' || Array.isArray(settings)) settings = {}
        }

        const previous = normalizeColorScheme(settings.colorScheme)
        settings.colorScheme = value
        await writeFileAtomic(filePath, `${JSON.stringify(settings, null, 4)}\n`)

        return {
            message: `Color scheme set to ${value} (applied at the next app boot)`,
            scheme: value,
            previous,
            filePath,
        }
    },
}

async function runTool(toolName, args, onError) {
    try {
        if (!Object.hasOwn(TOOL_HANDLERS, toolName)) throw new Error(`Unknown tool: ${toolName}`)
        const result = await TOOL_HANDLERS[toolName](args)
        return { content: [{ type: 'text', text: JSON.stringify(result) }] }
    } catch (error) {
        if (onError) onError(error)

        return {
            isError: true,
            content: [
                {
                    type: 'text',
                    text: JSON.stringify(
                        {
                            status: 'error',
                            tool: toolName,
                            message: error.message,
                        },
                        null,
                        2,
                    ),
                },
            ],
        }
    }
}

// --- Stdio wiring (only when spawned as `node ordrumboxMcpserver.mjs`) ---

const isMain = Boolean(process.argv[1] && resolve(process.argv[1]) === __filename)

if (isMain) {
    // Log to stderr to preserve the JSON-RPC stream on stdout
    const mcpLogger = new console.Console({
        stdout: process.stderr,
        stderr: process.stderr,
    })
    console.log = (...logArgs) => mcpLogger.log(...logArgs)
    console.warn = (...warnArgs) => mcpLogger.warn(...warnArgs)
    console.error = (...errorArgs) => mcpLogger.error(...errorArgs)

    const server = new Server(
        {
            name: 'ordrumbox-mcp-server',
            version: '1.1.0',
        },
        {
            capabilities: { tools: {} },
        },
    )

    server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }))
    server.setRequestHandler(CallToolRequestSchema, async (request) => {
        const toolName = request.params.name
        // Log stack traces to stderr (JSON-RPC owns stdout)
        return handleToolCall(toolName, request.params.arguments ?? {}, (error) =>
            console.error(`ERROR in ${toolName}:`, error.stack),
        )
    })

    const transport = new StdioServerTransport()
    await server.connect(transport)
}
