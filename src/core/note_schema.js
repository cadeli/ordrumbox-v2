/**
 * note_schema.js — Single source of truth for note structure.
 *
 * Defines the ordered list of note properties and their default values.
 * Used by the compact format exporter/importer to encode notes as arrays
 * instead of objects, reducing JSON size by ~40%.
 *
 * ## Compact Format Spec
 *
 * Each track has a `noteKeys` array listing the property names used in that track.
 * Each note is encoded as an array where index i corresponds to noteKeys[i].
 * Properties at their default value are omitted from the end of the array.
 *
 * Example:
 *   noteKeys: ["velocity", "beat", "beatStep", "pitch"]
 *   notes: [
 *     [0.4],                        → velocity=0.4 (rest at defaults)
 *     [0.9, 1],                     → velocity=0.9, beat=1
 *     [0.35, 1, 2],                 → velocity=0.35, beat=1, beatStep=2
 *     [0.35, 2, 2, -3]              → velocity=0.35, beat=2, beatStep=2, pitch=-3
 *   ]
 *
 * ## Format Detection
 *
 * Detection: if `noteKeys` is present on the track → compact format.
 */

/**
 * Ordered list of note properties for the compact array format.
 * Order matters: index in this array = index in the note array.
 *
 * @typedef {string} NoteKey
 */
const NOTE_KEY_ORDER = [
    'velocity',
    'beat',
    'beatStep',
    'pitch',
    'pan',
    'every',
    'prob',
    'rate',
    'retriggerCount',
    'arp',
    'arpTriggerProbability',
    'euclideanFill',
    'euclideanRotation',
    'pos',
    // Per-note arpeggio overrides kept for the files that carry them. Not playback data
    // (NOTE_DEFAULTS holds undefined), but they must survive the compact
    // encoding — leaving them out silently reverted every arpeggio on reload.
    '_arpScale',
    '_arpType',
    'lengthSteps',
]

/**
 * Default values for note properties.
 * Properties at these values are omitted from the compact format.
 *
 * @typedef {Object} NoteDefaults
 * @property {number} velocity              - Playback volume (0-1). Default: 0.8
 * @property {number} beat                  - Beat index within the track (0-based; a measure
 *                                          is 4 beats). Default: 0
 * @property {number} beatStep              - Step index within the beat (0-based,
 *                                          0..stepsPerBeat-1). Default: 0
 * @property {number} pitch                 - Pitch offset in semitones. Default: 0 (no transposition)
 * @property {number} pan                   - Stereo pan (-1=left, 0=center, 1=right). Default: 0
 * @property {number} every                 - Fire once every N passes of the pattern
 *                                          (1 = every pass, 2 = every other pass…). NOT
 *                                          "every N steps": notes live on whole grid
 *                                          steps, this counts pattern cycles — see
 *                                          isTriggered(pos, every, loop). Default: 1
 * @property {number} prob                  - Trigger probability (0-1). Default: 1 (certain)
 * @property {number} rate                  - Ghost/retrigger spacing CODE, decoded by
 *                                          getStepSpacing (`<8` -> value/8,
 *                                          `>=8` -> value-7 steps). Bigger = WIDER, and
 *                                          1 is the tightest setting, not "normal".
 *                                          Default: 1
 * @property {number} retriggerCount          - Number of hits: initial trigger plus its repeats
 *                                          (1 = the note alone). With arp, the number of arp
 *                                          notes. Default: 1
 * @property {any[]|string|Object|null} arp - Arpeggio: interval array (e.g. [0, 4, 7]),
 *                                          numeric string "0,4,7", mode keyword
 *                                          ("up"/"down"/"updown"/"random"), or
 *                                          {intervals, mode?}. Default: null (disabled)
 * @property {number} arpTriggerProbability - Probability of arpeggio trigger (0-1). Default: 1
 * @property {number} euclideanFill         - Euclidean pulses k over the span to the next note, base note included (0-16, 0=disabled). Default: 0 (disabled)
 * @property {number} euclideanRotation     - Phase offset of the euclidean pattern in steps (0-15). Default: 0
 * @property {string|undefined} [_arpScale] - arpeggio scale override (kept for the files that carry it)
 * @property {string|undefined} [_arpType]   - arpeggio direction override (kept for the files that carry it)
 * @property {number} lengthSteps           - How long the note is held, in steps of its track (fractions
 *                                          allowed): a synth note is released and a MIDI note
 *                                          ends there; a sample plays to its own end. Read it
 *                                          with getHeldSteps(). Default: 1
 * @property {number} pos                   - Phase offset inside the `every` cycle: the
 *                                          note fires on the pass where
 *                                          (pass + pos) % every === 0, so pos shifts
 *                                          which pass fires first. Not sub-step
 *                                          micro-timing. Default: 0
 */
/**
 * A note in a track (runtime object). Same shape as NoteDefaults.
 * @typedef {NoteDefaults} Note
 */
/** @type {NoteDefaults} */
export const NOTE_DEFAULTS = {
    velocity: 0.8,
    beat: 0,
    beatStep: 0,
    pitch: 0,
    pan: 0,
    every: 1,
    prob: 1,
    rate: 1,
    retriggerCount: 1,
    arp: null,
    arpTriggerProbability: 1,
    euclideanFill: 0,
    euclideanRotation: 0,
    pos: 0,
    /** @type {string|undefined} arpeggio scale override (kept for the files that carry it) */
    _arpScale: undefined,
    /** @type {string|undefined} arpeggio direction override (kept for the files that carry it) */
    _arpType: undefined,
    lengthSteps: 1,
}

/**
 * Numeric range constraints for note properties (a pitch has none).
 * Used by the MCP tools to clamp values.
 */
export const NOTE_VALUE_RANGES = {
    velocity: { min: 0, max: 1 },
    pan: { min: -1, max: 1 },
    pitch: { min: -Infinity, max: Infinity },
    every: { min: 1, max: 16 },
    pos: { min: 0, max: 15 },
    prob: { min: 0, max: 1 },
    arpTriggerProbability: { min: 0, max: 1 },
    retriggerCount: { min: 1, max: 16 },
    rate: { min: 1, max: 16 },
    euclideanFill: { min: 0, max: 16 },
    euclideanRotation: { min: 0, max: 15 },
    lengthSteps: { min: 0.25, max: 1024 },
}

/**
 * Properties that are recalculated on the fly (derived).
 * Never exported or imported in the compact format.
 */
export const NOTE_RECALCULATED = ['stepPercent']

/**
 * Position keys used for step calculation.
 * Included in the compact format when non-default.
 */
export const NOTE_POSITION_KEYS = new Set(['beat', 'beatStep'])

const NOTE_ROUND_2D = new Set(['velocity', 'pan', 'prob', 'rate', 'lengthSteps'])
const KNOWN_NOTE_KEYS = new Set(NOTE_KEY_ORDER)
const UNSAFE_NOTE_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Convert a note object to a compact array using the given key order.
 * Omits trailing default values (keeps all values up to and including
 * the last non-default value).
 *
 * @param {any} note - The note object
 * @param {string[]} keys - The key order to use
 * @returns {any[]} Compact note array
 */
export function noteToObjectCompact(note, keys = NOTE_KEY_ORDER) {
    let lastIndex = -1
    for (let i = 0; i < keys.length; i++) {
        const key = keys[i]
        const val = /** @type {Record<string, unknown>} */ (note)[key]
        const defaultVal = /** @type {Record<string, unknown>} */ (NOTE_DEFAULTS)[key]
        if (val !== undefined && val !== defaultVal) {
            lastIndex = i
        }
    }
    if (lastIndex === -1) return []
    const arr = []
    for (let i = 0; i <= lastIndex; i++) {
        const val =
            /** @type {Record<string, unknown>} */ (note)[keys[i]] ??
            /** @type {Record<string, unknown>} */ (NOTE_DEFAULTS)[keys[i]]
        arr.push(NOTE_ROUND_2D.has(keys[i]) ? Math.round(Number(val) * 100) / 100 : val)
    }
    return arr
}

/**
 * Convert a compact array back to a note object using the given key order.
 * Missing values are filled with defaults.
 *
 * @param {any[]} arr - Compact note array
 * @param {string[]} keys - The key order to use
 * @returns {Object} Note object with all properties
 */
export function compactArrayToNote(arr, keys = NOTE_KEY_ORDER) {
    const note = /** @type {Record<string, unknown>} */ ({})
    for (let i = 0; i < arr.length && i < keys.length; i++) {
        note[keys[i]] = arr[i]
    }
    return note
}

/**
 * Determine which keys are actually used in a set of notes.
 * Known keys come first in NOTE_KEY_ORDER, then any extra keys a newer file
 * format may carry (sorted, so the encoding stays deterministic).
 *
 * @param {any[]} notes - Array of note objects
 * @returns {string[]} Used keys in optimal order
 */
export function detectUsedKeys(notes) {
    const used = new Set()
    const extra = new Set()
    for (const note of notes) {
        for (const key of Object.keys(note)) {
            if (KNOWN_NOTE_KEYS.has(key) || NOTE_RECALCULATED.includes(key) || UNSAFE_NOTE_KEYS.has(key)) continue
            if (note[key] !== undefined) extra.add(key)
        }
        for (const key of NOTE_KEY_ORDER) {
            if (
                key in note &&
                /** @type {Record<string, unknown>} */ (note)[key] !==
                    /** @type {Record<string, unknown>} */ (NOTE_DEFAULTS)[key]
            ) {
                used.add(key)
            }
        }
    }
    return [...NOTE_KEY_ORDER.filter((key) => used.has(key)), ...[...extra].sort()]
}

/**
 * Check if a track uses compact array format (notes as arrays with noteKeys header).
 *
 * @param {any} track - The track object
 * @returns {boolean} True if notes are arrays (compact format)
 */
export function isCompactFormat(track) {
    return (
        Array.isArray(track.noteKeys) &&
        track.notes?.length > 0 &&
        Array.isArray(track.notes[0]) &&
        areValidNoteKeys(track.noteKeys)
    )
}

/**
 * A compact track decodes positionally: noteKeys[i] names notes[][i]. Known
 * keys must therefore be unique and in NOTE_KEY_ORDER, or a slot would be
 * written onto the wrong property. Unknown keys are safe: each value is read
 * into the note under its own name and carried through as extra data.
 * @param {unknown} keys
 * @returns {boolean}
 */
export function areValidNoteKeys(keys) {
    if (!Array.isArray(keys)) return false
    const seen = new Set()
    let lastKnown = -1
    for (const key of keys) {
        if (typeof key !== 'string' || seen.has(key) || UNSAFE_NOTE_KEYS.has(key)) return false
        seen.add(key)
        const pos = NOTE_KEY_ORDER.indexOf(key)
        if (pos < 0) continue
        if (pos <= lastKnown) return false
        lastKnown = pos
    }
    return true
}

/**
 * Normalize a note object by applying default values for missing properties.
 * Single source of truth for note normalization.
 *
 * @param {any} note - The note object to normalize
 * @returns {Object} Normalized note with all properties
 */
export function normalizeNote(note) {
    if (!note) return { ...NOTE_DEFAULTS }
    return {
        velocity: note.velocity ?? NOTE_DEFAULTS.velocity,
        beat: note.beat ?? NOTE_DEFAULTS.beat,
        beatStep: note.beatStep ?? NOTE_DEFAULTS.beatStep,
        pitch: note.pitch ?? NOTE_DEFAULTS.pitch,
        pan: note.pan ?? NOTE_DEFAULTS.pan,
        every: note.every ?? NOTE_DEFAULTS.every,
        prob: note.prob ?? NOTE_DEFAULTS.prob,
        rate: note.rate ?? NOTE_DEFAULTS.rate,
        retriggerCount: note.retriggerCount ?? NOTE_DEFAULTS.retriggerCount,
        arp: note.arp ?? NOTE_DEFAULTS.arp,
        arpTriggerProbability: note.arpTriggerProbability ?? NOTE_DEFAULTS.arpTriggerProbability,
        euclideanFill: note.euclideanFill ?? NOTE_DEFAULTS.euclideanFill,
        euclideanRotation: note.euclideanRotation ?? NOTE_DEFAULTS.euclideanRotation,
        pos: note.pos ?? NOTE_DEFAULTS.pos,
        lengthSteps: note.lengthSteps ?? NOTE_DEFAULTS.lengthSteps,
        ...note,
    }
}
Object.freeze(NOTE_DEFAULTS)
Object.freeze(NOTE_VALUE_RANGES)
