import { DEFAULT_COLOR_SCHEME, MASTER_BUS_DEFAULTS, RETURNS_DEFAULTS, SESSION_DEFAULTS } from '../core/constants.js'

/**
 * One entry of soundRegistry.sounds: a loaded sample, or a synth preset. This is
 * the subset the track editor UI reads.
 * @typedef {object} SoundEntry
 * @property {string} [url]
 * @property {string} [key]
 * @property {string} [kitName]  drumkit this sample belongs to (one spelling only
 *   in the whole repo: it used to be written as `kit_name` while the UI read
 *   `kitName`, so the kit column of the sound section was empty for every real
 *   entry)
 * @property {string} [displayName]
 * @property {AudioBuffer} [buffer]
 * @property {number} [index] import order, set when added
 * @property {boolean} [isLoad] sample imported from a file
 * @property {boolean} [playStatus] playback state of the sample
 * @property {number|null} [decay]   sample envelope decay, ms
 * @property {number|null} [duration] sample length, ms
 * @property {number|null} [gainDb]   kit gain trim, dB
 * @property {number|null} [peakDb]   measured peak, dB
 * @property {number|null} [rootMidi] tuning reference key
 * @property {number|null} [tune]     fine tune, semitones
 */

class SoundRegistry {
    static DEFAULTS = {
        sounds: {},
        scales: {},
        generatedSounds: {},
        drumkitList: [],
        leds: {},
        settings: {
            loaded: false,
            sampleDirs: [],
            maxSampleDirs: 10,
            colorScheme: DEFAULT_COLOR_SCHEME,
            // Last colorScheme value observed in settings.json — the file only
            // wins at boot when it differs from this (see ResourcesLoader).
            colorSchemeFromFile: null,
            master: MASTER_BUS_DEFAULTS,
            returns: RETURNS_DEFAULTS,
            session: SESSION_DEFAULTS,
        },
    }

    constructor() {
        Object.assign(this, SoundRegistry.DEFAULTS)
        this.settings = structuredClone(SoundRegistry.DEFAULTS.settings)
    }

    reset() {
        /** @type {Record<string, SoundEntry>} */
        this.sounds = {}
        this.scales = {}
        this.generatedSounds = {}
        this.drumkitList = []
        this.leds = {}
        this.settings = structuredClone(SoundRegistry.DEFAULTS.settings)
    }
}

export const soundRegistry = new SoundRegistry()
