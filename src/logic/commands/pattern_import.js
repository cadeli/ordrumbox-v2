import { fixPattern } from '../../patterns/fixer.js'
import { patternFromFile } from '../../patterns/file_format.js'
import { areValidNoteKeys, compactArrayToNote, isCompactFormat, NOTE_RECALCULATED } from '../../core/note_schema.js'
import { reportUserError } from '../../core/notify.js'
import { toFiniteNumber } from '../../core/numbers.js'
import { logger } from '../../core/logger.js'
import { MAX_IMPORT_TRACKS, MAX_IMPORT_NOTES } from '../../core/constants.js'

/**
 * Assigning these keys on a plain object can mutate Object.prototype or shadow
 * built-ins, so a file is never allowed to write them onto a runtime object.
 */
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** Optional track properties a file may omit without inheriting a stale value. */
const OPTIONAL_TRACK_PROPS = [
    'mono',
    'reverbType',
    'reverbAmount',
    'delayType',
    'delayTime',
    'delayDepth',
    'fxSelected',
    'saturationType',
    'saturationAmount',
    'synthSoundKey',
    'reverbOn',
    'delayOn',
    'sat',
]

/**
 * Validate a parsed JSON object as a candidate for pattern import.
 * Returns { ok: true } or { ok: false, error: string }.
 *
 * Checks:
 *  - top-level is a non-null, non-array object
 *  - tracks (if present) is an object or array
 *  - track count ≤ MAX_IMPORT_TRACKS
 *  - total note count ≤ MAX_IMPORT_NOTES
 *  - each track (if present) is a non-null object
 */
export function validatePatternJson(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
        return { ok: false, error: 'Expected a JSON object' }
    }

    const tracks = data.tracks
    if (tracks != null) {
        if (typeof tracks !== 'object') {
            return { ok: false, error: '"tracks" must be an object or array' }
        }

        const entries = Object.values(tracks)
        if (entries.length > MAX_IMPORT_TRACKS) {
            return { ok: false, error: `Too many tracks (max ${MAX_IMPORT_TRACKS})` }
        }

        let totalNotes = 0
        for (const t of entries) {
            if (!t || typeof t !== 'object' || Array.isArray(t)) {
                return { ok: false, error: 'Each track must be a JSON object' }
            }
            const notes = t.notes
            if (notes != null && typeof notes === 'object') {
                totalNotes += Array.isArray(notes) ? notes.length : Object.keys(notes).length
                if (totalNotes > MAX_IMPORT_NOTES) {
                    return { ok: false, error: `Too many notes (max ${MAX_IMPORT_NOTES})` }
                }
            }
        }
    }

    return { ok: true }
}

/**
 * Copy all properties from sourceTrack to track. Unknown properties are carried
 * through so a newer file format does not need a matching whitelist entry here.
 * Only derived/unsafe keys are excluded.
 */
function copyTrackProps(track, sourceTrack) {
    // addTrack() has named the track, apart from its homonyms
    const derivedKeys = new Set(['name', 'notes', 'noteKeys'])

    for (const [prop, value] of Object.entries(sourceTrack)) {
        if (derivedKeys.has(prop) || UNSAFE_KEYS.has(prop)) continue
        track[prop] = value
    }

    for (const prop of OPTIONAL_TRACK_PROPS) {
        if (!(prop in sourceTrack)) delete track[prop]
    }

    if (!('loopAtStep' in sourceTrack)) {
        track.loopAtStep = track.beatCount * track.stepsPerBeat
    }

    return track
}

/**
 * Copy note properties from sourceNote to note. Unknown properties (including
 * extra slots decoded from a compact `noteKeys` header) are carried through;
 * recalculated positions are always derived from the note itself.
 */
function copyNoteProps(note, sourceNote, track) {
    for (const [prop, value] of Object.entries(sourceNote)) {
        if (UNSAFE_KEYS.has(prop) || NOTE_RECALCULATED.includes(prop)) continue
        note[prop] = value
    }

    if (sourceNote.stepPercent === undefined) {
        note.stepPercent = Math.round((note.beatStep * 100) / track.stepsPerBeat)
    }

    return note
}

/** Where a note is and its pitch, 0 for what is not a number. @param {Record<string, any>} sourceNote */
function readPlace(sourceNote) {
    const place = {}
    for (const key of ['beat', 'beatStep', 'pitch']) {
        const value = Number(sourceNote[key] ?? 0)
        place[key] = Number.isFinite(value) ? value : 0
        if (place[key] !== value) {
            logger.warn('PatternImport', `Invalid ${key} replaced with 0`, sourceNote[key])
        }
    }
    return /** @type {{beat: number, beatStep: number, pitch: number}} */ (place)
}

/**
 * Import a pattern from a JSON object.
 * Pure function that returns the imported pattern — does not mutate appState.
 *
 * Imports notes from both compact (arrays with noteKeys) and object formats.
 *
 * @param {object} rawPattern - the JSON pattern to import
 * @param {string} [rawPattern.name]
 * @param {string} [rawPattern.id]
 * @param {number} [rawPattern.bpm]
 * @param {number} [rawPattern.beatCount]
 * @param {string[]|Record<string, string>} [rawPattern.tags]
 * @param {object|object[]} [rawPattern.tracks]
 * @param {Function} addPattern  - fn(name) => pattern  (creates + registers)
 * @param {Function} addTrack    - fn(pattern, name) => track
 * @param {Function} addNote     - fn(track, beat, beatStep, pitch) => note
 * @returns {import('../../model/pattern_schema.js').Pattern} the imported pattern
 */
export function importPatternFromJson(rawPattern, addPattern, addTrack, addNote) {
    // A file's pattern or a runtime one: the rename leaves the latter as it is.
    const sourcePattern = patternFromFile(rawPattern)
    const patternName = sourcePattern?.name ?? undefined
    const importedPattern = addPattern(patternName)

    importedPattern.name = patternName ?? importedPattern.name ?? ''
    // Carry the source id over. addPattern() mints one from the name, but the
    // caller (the loader) already ran fixPattern and settled on a stable id —
    // discarding it here would re-derive it from the name on every reload and
    // detach every song clip referencing this pattern after a rename.
    if (sourcePattern?.id) importedPattern.id = String(sourcePattern.id)
    // A file leaves out a value at its default: only a present, broken one is worth a warning.
    importedPattern.bpm = toFiniteNumber(sourcePattern?.bpm ?? 120, 120, 'PatternImport bpm')
    importedPattern.beatCount = toFiniteNumber(sourcePattern?.beatCount ?? 4, 4, 'PatternImport beatCount')

    // Tags circulate in two shapes: a string[] (pattern schema) and an
    // object map { style, type } (generators). Preserve the source shape —
    // `{ ...anArray }` would turn [] into {} and a list into { 0: 'a', 1: 'b' }.
    if (sourcePattern?.tags)
        importedPattern.tags = Array.isArray(sourcePattern.tags) ? [...sourcePattern.tags] : { ...sourcePattern.tags }

    if (!('description' in sourcePattern)) {
        delete importedPattern.description
    } else if (sourcePattern.description !== '') {
        importedPattern.description = sourcePattern.description
    } else {
        delete importedPattern.description
    }

    importedPattern.tracks = []

    for (const sourceTrack of Object.values(sourcePattern?.tracks ?? [])) {
        const track = addTrack(importedPattern, sourceTrack.name)
        copyTrackProps(track, sourceTrack)

        const notes = sourceTrack.notes ?? []
        const noteKeys = sourceTrack.noteKeys
        const notesAreArrays = Array.isArray(notes[0])

        // Compact notes decode positionally: known keys must stay unique and in
        // canonical order, or velocity/pitch/beat would be silently rewritten.
        if (notesAreArrays && !areValidNoteKeys(noteKeys)) {
            reportUserError('PatternImport.noteKeys', `Unreadable note data in "${sourceTrack.name}" — track skipped`, {
                cause: new Error(`invalid noteKeys: ${JSON.stringify(noteKeys)}`),
            })
            continue
        }

        const sourceNotes = isCompactFormat(sourceTrack)
            ? notes.map((values) => compactArrayToNote(values, noteKeys))
            : Object.values(notes)
        for (const sourceNote of sourceNotes) {
            const { beat, beatStep, pitch } = readPlace(sourceNote)
            copyNoteProps(addNote(track, beat, beatStep, pitch), sourceNote, track)
        }
    }

    fixPattern(importedPattern)
    return importedPattern
}
