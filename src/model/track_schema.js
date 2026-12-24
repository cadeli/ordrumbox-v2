import { valueOrFallback } from '../core/logger.js'
/**
 * track_schema.js — Single source of truth for the track structure.
 *
 * ## Compact Format
 *
 * Tracks in the JSON pattern format omit properties at their default value.
 * The loader (fixer.js) restores missing properties from TRACK_DEFAULTS.
 *
 * are never serialized.
 *
 * ## Default Values
 *
 * @typedef {Object} TrackDefaults
 *
 * @property {string}  name                 - Track display name (e.g. "KICK", "SNARE"). Default: ""
 * @property {boolean} useAutoAssignSound   - Auto-assign sound by name. Default: true
 * @property {string}  sampleId              - Assigned sound URL. Default: "NOT_DEFINED"
 * @property {number}  beatCount              - Number of beats in the track. Default: 4
 * @property {number}  stepsPerBeat         - Steps per beat (subdivision). Default: 4
 * @property {number|null} loopAtStep       - Loop point in steps (null = auto). Default: null
 * @property {number}  swingResolution      - Swing grid resolution (1-8). Default: 1
 * @property {number}  swingAmount          - Swing intensity (0-1). Default: 0
 * @property {number}  velocity             - Track velocity multiplier (0-1). Default: 1
 * @property {Object|null} velocityLfo      - LFO modulating velocity. Default: null
 * @property {number}  pitch                - Track pitch offset (semitones). Default: 0
 * @property {Object|null} pitchLfo         - LFO modulating pitch. Default: null
 * @property {number}  pan                  - Stereo pan (-1=left, 0=center, 1=right). Default: 0
 * @property {Object|null} panLfo           - LFO modulating pan. Default: null
 * @property {boolean} solo                 - Solo mode. Default: false
 * @property {boolean} mute                 - Mute mode. Default: false
 * @property {boolean} auto                 - Auto mode: shows Groove/Engine, hides Var Pos/Var Prop/Prob.
 *                                            Only the visible group is read by the variation engine. Default: false
 * @property {boolean} useSoftSynth         - Use built-in synth instead of sample. Default: false
 * @property {boolean} mono                 - Mono mode. Default: false
 * @property {number}  variation            - Track variation amount (0-100). Default: 0
 * @property {number}  variation2           - Track variation 2 amount (0-100). Default: 0
 * @property {string}  filterType           - Filter type. Default: "allpass"
 * @property {Object|null} filterFreqLfo    - LFO modulating filter frequency. Default: null
 * @property {number}  filterFreq           - Filter frequency (Hz). Default: 20
 * @property {Object|null} filterQLfo       - LFO modulating filter Q. Default: null
 * @property {number}  filterQ              - Filter resonance (Q). Default: 0.707
 * @property {string}  reverbType           - Reverb algorithm. Default: "none"
 * @property {number}  reverbAmount         - Reverb wet/dry (0-1). Default: 0
 * @property {string}  delayType            - Delay algorithm. Default: "tape"
 * @property {number}  delayTime            - Delay time multiplier. Default: 1
 * @property {number}  delayDepth           - Delay wet/dry (0-1). Default: 0
 * @property {string}  fxSelected           - Selected FX slot. Default: "reverb"
 * @property {string}  saturationType       - Saturation algorithm. Default: "soft"
 * @property {number}  saturationAmount     - Saturation drive (0-1). Default: 0
 * @property {boolean} sat                  - Saturation enabled. Default: true
 * @property {boolean} reverbOn             - Reverb enabled. Default: true
 * @property {boolean} delayOn              - Delay enabled. Default: true
 * @property {number}  echoSend             - Level sent to the shared echo (0-1). Default: 0
 * @property {number}  reverbSend           - Level sent to the shared reverb (0-1). Default: 0
 * @property {number}  saturationSend       - Level sent to the shared saturation (0-1). Default: 0
 * @property {string}  synthSoundKey    - Synth preset key. Default: null
 * @property {any[]}   notes                - Note array (objects or compact arrays). Default: []
 * @property {string[]} [noteKeys]           - Compact-format header: the name carried by each
 *                                             position of a compact notes[][]. Present only
 *                                             while notes are stored compactly.
 * @property {number}  probability          - Base probability of every note on the track (0-1). Default: 1
 * @property {number}  autoPitchChance            - Per-note chance the PITCH is randomized (0-100). Default: 50
 * @property {number}  autoVelocityChance         - Per-note chance the VELOCITY is randomized (0-100). Default: 50
 * @property {number}  autoSilenceChance          - Per-note chance of a silent rest (0-100). Default: 50
 * @property {number}  autoFillChance             - Per-note chance of a fill instead of the note (0-100). Default: 50
 * @property {number}  autoGhostChance            - Per-note chance of a ghost note (0-100). Default: 50
 * @property {number}  autoRetriggerChance           - Per-note chance of retriggers (0-100). Default: 50
 * @property {number}  autoEuclideanChance           - Per-note chance of the euclidean variant (0-100). Default: 50
 * @property {number}  autoNoteProbabilityChance             - Per-note chance the note's play probability is randomized (0-100). Default: 50
 * @property {number}  autoNoteProbabilityRange       - Stretch of that draw (0-100): 100 reaches down to 0.2, 0 leaves the note alone. Default: 100
 * @property {number}  autoArpChance              - Per-note chance of an arpeggio (0-100). Default: 50
 * @property {number}  pitchRange           - Semitone span of pitch randomization (1-24). Default: 12
 * @property {boolean} pitchScaleLock      - Restrict pitch randomization to the scale. Default: false
 * @property {string}  autoVariant          - Per-loop variation id applied by auto mode ("" = none). Default: ""
 * @property {number|null} [autoHitVariation]  - Generator-picked budget for the position/velocity/pitch layer (auto mode only; written by auto_generator, not part of the defaults)
 * @property {number|null} [autoNoteVariation] - Generator-picked budget for the per-note layer (same contract as autoHitVariation)
 * @property {number}  autoDensity          - Per-loop density offset (-1-1), -1 = auto. Default: -1
 * @property {boolean} [_toolbarAuto]        - Legacy auto flag kept for patterns saved by
 *                                             older versions (read as `auto || _toolbarAuto`).
 */
/**
 * A track in a pattern (runtime object). Same shape as TrackDefaults.
 * @typedef {TrackDefaults} Track
 */
/** @type {TrackDefaults} */
export const TRACK_DEFAULTS = {
    name: '',
    useAutoAssignSound: true,
    sampleId: 'NOT_DEFINED',
    beatCount: 4,
    stepsPerBeat: 4,
    loopAtStep: null,
    swingResolution: 1,
    swingAmount: 0,
    velocity: 1,
    velocityLfo: null,
    pitch: 0,
    pitchLfo: null,
    pan: 0,
    panLfo: null,
    solo: false,
    mute: false,
    auto: false,
    useSoftSynth: false,
    mono: false,
    variation: 0,
    variation2: 0,
    probability: 1,
    autoPitchChance: 50,
    autoVelocityChance: 50,
    autoSilenceChance: 50,
    autoFillChance: 50,
    autoGhostChance: 50,
    autoRetriggerChance: 50,
    autoEuclideanChance: 50,
    autoNoteProbabilityChance: 50,
    autoNoteProbabilityRange: 100,
    autoArpChance: 50,
    pitchRange: 12,
    pitchScaleLock: false,
    autoVariant: '',
    autoDensity: -1,
    filterType: 'allpass',
    filterFreqLfo: null,
    filterFreq: 20,
    filterQLfo: null,
    filterQ: 0.707,
    reverbType: 'none',
    reverbAmount: 0,
    delayType: 'tape',
    delayTime: 1,
    delayDepth: 0,
    fxSelected: 'reverb',
    saturationType: 'soft',
    saturationAmount: 0,
    sat: true,
    reverbOn: true,
    delayOn: true,
    echoSend: 0,
    reverbSend: 0,
    saturationSend: 0,
    synthSoundKey: null,
    notes: [],
}

/**
 * Normalizes a track object by applying default values
 * for missing properties.
 * @param {Partial<TrackDefaults>} [track]
 */
export function normalizeTrack(track = {}) {
    const t = valueOrFallback(track, {}, 'TrackSchema', 'track null/undefined')
    const { notes: inputNotes, ...rest } = t
    const normalized = { ...TRACK_DEFAULTS, ...rest }
    normalized.notes = Array.isArray(inputNotes) ? [...inputNotes] : []
    return normalized
}

/**
 * Properties that are recalculated on the fly (derived).
 * Never exported or imported in the compact format.
 */
/**
 * Numeric range constraints for track properties.
 * Used by updateTrack() and MCP tools to clamp values.
 */
export const TRACK_VALUE_RANGES = {
    velocity: { min: 0, max: 1 },
    pan: { min: -1, max: 1 },
    pitch: { min: -24, max: 24 },
    beatCount: { min: 1, max: 16 },
    stepsPerBeat: { min: 1, max: 8 },
    loopAtStep: { min: 0, max: 1024 },
    swingResolution: { min: 1, max: 8 },
    swingAmount: { min: 0, max: 1 },
    filterFreq: { min: 20, max: 20000 },
    // Q range shared by the UI knobs and the LFO clamp (step_lfo.js).
    filterQ: { min: 0.707, max: 18.707 },
    reverbAmount: { min: 0, max: 1 },
    delayTime: { min: 0, max: 4 },
    delayDepth: { min: 0, max: 1 },
    saturationAmount: { min: 0, max: 1 },
    echoSend: { min: 0, max: 1 },
    reverbSend: { min: 0, max: 1 },
    saturationSend: { min: 0, max: 1 },
    variation: { min: 0, max: 100 },
    variation2: { min: 0, max: 100 },
    autoPitchChance: { min: 0, max: 100 },
    autoVelocityChance: { min: 0, max: 100 },
    autoSilenceChance: { min: 0, max: 100 },
    autoFillChance: { min: 0, max: 100 },
    autoGhostChance: { min: 0, max: 100 },
    autoRetriggerChance: { min: 0, max: 100 },
    autoEuclideanChance: { min: 0, max: 100 },
    autoNoteProbabilityChance: { min: 0, max: 100 },
    autoNoteProbabilityRange: { min: 0, max: 100 },
    autoArpChance: { min: 0, max: 100 },
    pitchRange: { min: 1, max: 24 },
    autoDensity: { min: -1, max: 1 },
}

/**
 * Clamps a track's stepsPerBeat into TRACK_VALUE_RANGES and rescales what
 * depends on it (note stepPercent/beatStep, loop point). An out-of-grid value comes
 * from imported JSON or a direct field write; deriving note positions from it
 * would produce beatStep/stepPercent values nothing else can read.
 *
 * Pure (no logging) — callers surface the change with reportUserError().
 * @param {Track} track
 * @returns {boolean} true when the track was corrected
 */
export function clampStepsPerBeat(track) {
    if (!track) return false
    const range = TRACK_VALUE_RANGES.stepsPerBeat
    const current = track.stepsPerBeat
    if (Number.isInteger(current) && current >= range.min && current <= range.max) return false

    const target = Number.isFinite(current)
        ? Math.min(Math.max(Math.round(current), range.min), range.max)
        : TRACK_DEFAULTS.stepsPerBeat
    const notes = Array.isArray(track.notes) ? track.notes : Object.values(track.notes ?? {})
    for (const note of notes) {
        // `??` would keep a legacy NaN stepPercent (old imports computed it
        // from a missing beatStep); derive from beatStep unless it is finite.
        const stepPercent = Number.isFinite(note.stepPercent)
            ? note.stepPercent
            : Math.round(((Number(note.beatStep) || 0) * 100) / (current || 4))
        note.stepPercent = stepPercent
        note.beatStep = Math.min(Math.round((stepPercent / 100) * target), target - 1)
    }
    track.stepsPerBeat = target
    if (typeof track.beatCount === 'number' && track.loopAtStep > track.beatCount * target) {
        track.loopAtStep = track.beatCount * target
    }
    return true
}
Object.freeze(TRACK_DEFAULTS)
Object.freeze(TRACK_VALUE_RANGES)
