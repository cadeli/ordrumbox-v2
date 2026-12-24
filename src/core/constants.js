import { isCompactDevice } from './device.js'

export const NOT_FOUND = 'NOT_FOUND'

// ── App version (bump to invalidate IndexedDB cache) ───────────────
export const APP_VERSION = '2.0.1'

/**
 * Revision of the shipped kits (kits.json and assets/kits/). Bump it when they
 * change: browsers then drop their cached copy at the next boot instead of
 * keeping it until it expires, and the user's patterns and imported kits stay.
 */
export const ASSETS_REVISION = 1

/**
 * Revision of the shipped synth presets. Bump it when they change, and list the ones
 * they replace in `src/patterns/former_presets.js`: the presets the user never touched
 * then take their new sound at the next boot.
 */
export const PRESETS_REVISION = 2

// ── Timing constants ───────────────────────────────────────────────
export const TICK = 32

// ── Audio / Synthesis ──────────────────────────────────────────────
export const C3_FREQ = 130.8127826502993
export const MIN_GAIN_VALUE = 0.001
export const MIN_NOTE_RATIO = 0.0001

// ── Settings defaults ───────────────────────────────────────────────
/**
 * Master bus defaults. Single source of truth: SoundRegistry seeds
 * `settings.master` from it, and ResourcesLoader uses it as the merge
 * baseline when hydrating persisted settings (mixer.js only maps values,
 * it never invents them).
 */
export const MASTER_BUS_DEFAULTS = Object.freeze({
    volume: 1,
    preGain: 0,
    lowcut: 35,
    hicut: 18500,
    compBypass: false,
    threshold: -18,
    ratio: 8,
    attack: 0.002,
    release: 0.08,
    knee: 3,
    makeup: 8,
})

/**
 * Settings of the effects every track shares through its sends: a tape echo, a
 * spring reverb (both as in the Rust app) and a saturation. `echoBeats` follows
 * the tempo, `echoWow` is in seconds.
 */
export const RETURNS_DEFAULTS = Object.freeze({
    echoBeats: 0.75,
    echoFeedback: 0.55,
    echoTone: 0.35,
    echoWow: 0.0015,
    echoReverb: 0.25,
    echoLevel: 1,
    reverbRoom: 0.8,
    reverbDamping: 0.4,
    reverbSpring: 0.6,
    reverbLevel: 1,
    satType: 'soft',
    satDrive: 0.5,
    satLevel: 1,
})

/** Playback modes: loop the selected pattern, or follow a song arrangement. */
export const PLAYBACK_MODE = Object.freeze({ PATTERN: 'pattern', SONG: 'song' })

/**
 * Persisted UI session snapshot defaults (also the loader's merge baseline).
 *
 * The keys mirror the appState fields they carry. Snapshots written before the
 * `…Num` → `…Idx` rename are still read: see restoreSession() in
 * src/loader/resources_loader.js.
 */
export const SESSION_DEFAULTS = Object.freeze({
    selectedDrumkitIdx: 0,
    selectedPatternIdx: 0,
    selectedTrackIdx: 0,
    currentView: 'edit',
    playMode: 'pattern',
})

// ── Timing / Ramp (setTargetAtTime) ────────────────────────────────
export const RAMP_TIME = 0.02
export const PITCH_RAMP_TIME = 0.001
export const GAIN_ATTACK_RAMP = 0.005
export const RELEASE_TIME = 0.05
export const STOP_BUFFER = 0.015
export const STOP_EXTRA_BUFFER = 0.02
// ── UI / Display ───────────────────────────────────────────────────
export const BEATS_PER_PAGE = 4
export const MAX_BEATS = 16
/** Tracks of a pattern: the channels of the mixing desk. Older patterns may hold more. */
export const TRACK_COUNT = 8

/** Number of UI color schemes (`:root[data-scheme="N"]` overrides in styles.css). */
export const COLOR_SCHEME_COUNT = 4
/** Cartoon, as in the Rust app (`:root[data-scheme='4']`, src/ui/cartoon.css). */
export const DEFAULT_COLOR_SCHEME = 4
/** The default before Cartoon: what a browser stored without the user choosing it. */
export const FORMER_DEFAULT_COLOR_SCHEME = 1

/**
 * Whitelist a color scheme id: only integers 1..COLOR_SCHEME_COUNT survive,
 * anything else falls back to the default one. The same rule feeds
 * loadSettings() when reading settings.json, applyColorScheme() when tagging
 * the document and the MCP `setColorScheme` tool, so the three always agree.
 * @param {unknown} value
 * @returns {number}
 */
export function normalizeColorScheme(value) {
    const n = Number(value)
    return Number.isInteger(n) && n >= 1 && n <= COLOR_SCHEME_COUNT ? n : DEFAULT_COLOR_SCHEME
}

// ── Import limits ──────────────────────────────────────────────────
export const MAX_IMPORT_TRACKS = 64
export const MAX_IMPORT_NOTES = 10_000

// ── MIDI import ────────────────────────────────────────────────────
export const MIDI_MAX_BEATS = 32
export const MIDI_MAX_PATTERNS = 16

// ── Mobile breakpoint thresholds ───────────────────────────────────
const MOBILE_MAX_WIDTH = 768
const MOBILE_MAX_HEIGHT = 480

/**
 * True when the app must use its compact (mobile) layout.
 * Union of two signals:
 *  - device class from the user agent (phones AND tablets, whatever the
 *    window size — large tablets used to slip through the size check)
 *  - viewport size (a narrow desktop window keeps the compact layout so
 *    the CSS never breaks — same criterion the CSS `.is-compact` class uses)
 */
/** @returns {boolean} */
export function isMobileViewport() {
    if (typeof window === 'undefined') return false
    return isCompactDevice() || window.innerWidth <= MOBILE_MAX_WIDTH || window.innerHeight <= MOBILE_MAX_HEIGHT
}

/**
 * True when the address asks for the former desktop panels (`?ui=classic`): the complete
 * synth editor, the piano roll, the kits, the imports and exports.
 * @returns {boolean}
 */
export const isClassicUi = () => new URLSearchParams(globalThis.location?.search ?? '').get('ui') === 'classic'

/**
 * True when the shell of `ui/mobile/` is the interface: always, except on a wide screen
 * that asked for the former panels.
 * @returns {boolean}
 */
export const usesShell = () => isMobileViewport() || !isClassicUi()
