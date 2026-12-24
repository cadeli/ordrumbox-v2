/**
 * The automatic mix: a level, a place and effects for every track of a pattern, from
 * what each one plays, how loud its sound really is, and the style.
 */
import { clamp } from '../core/numbers.js'
import { detectTrackType } from '../core/drum_taxonomy.js'

/**
 * Where a track sits in the mix: `db` its loudness against the kick, `pan` how far from
 * the center, then what it sends to each shared effect.
 * @typedef {{db: number, pan: number, echo: number, reverb: number, saturation: number}} Place
 */

/** @type {Record<string, Place>} */
const PLACE_BY_TYPE = {
    KICK: { db: 0, pan: 0, echo: 0, reverb: 0, saturation: 0.15 },
    SNARE: { db: -2, pan: 0, echo: 0, reverb: 0.16, saturation: 0.1 },
    CLAP: { db: -5, pan: 0.1, echo: 0.05, reverb: 0.24, saturation: 0 },
    HAT: { db: -11, pan: 0.25, echo: 0, reverb: 0.05, saturation: 0 },
    COWBELL: { db: -12, pan: 0.35, echo: 0.12, reverb: 0.12, saturation: 0 },
    PERC: { db: -9, pan: 0.4, echo: 0.1, reverb: 0.2, saturation: 0 },
    BASS: { db: -3, pan: 0, echo: 0, reverb: 0, saturation: 0.18 },
    PIANO: { db: -8, pan: 0.15, echo: 0.16, reverb: 0.26, saturation: 0 },
    ORGAN: { db: -10, pan: 0.2, echo: 0.1, reverb: 0.24, saturation: 0 },
}

/** What a style makes of the effects, and which instruments it brings forward, in dB. */
const STYLES = {
    techno: { echo: 1.3, reverb: 0.8, saturation: 1.5, forward: { KICK: 1 } },
    house: { echo: 1, reverb: 1, saturation: 1, forward: { HAT: 1 } },
    drumandbass: { echo: 0.8, reverb: 0.8, saturation: 1.4, forward: { BASS: 2, SNARE: 1 } },
    hiphop: { echo: 0.6, reverb: 0.7, saturation: 1.3, forward: { SNARE: 1, BASS: 1 } },
    rock: { echo: 0.3, reverb: 1.1, saturation: 1.6, forward: { SNARE: 2 } },
    funk: { echo: 0.4, reverb: 0.7, saturation: 1, forward: { BASS: 2, HAT: 1 } },
    disco: { echo: 0.7, reverb: 1.2, saturation: 0.8, forward: { BASS: 1, HAT: 1 } },
    reggae: { echo: 2.6, reverb: 1.4, saturation: 0.8, forward: { BASS: 3 } },
}
const PLAIN_STYLE = { echo: 1, reverb: 1, saturation: 1, forward: {} }

/** The track whose level is the highest is left this much room. */
const TOP_LEVEL = 0.95
/** The leading track never goes under this one to let a feeble sound catch up with it. */
const MIN_LEAD_LEVEL = 0.6
const MIN_LEVEL = 0.12
/** A sound that could not be measured is taken for this loud. */
const USUAL_LOUDNESS = 0.2
const MIN_LOUDNESS = 0.02

const rounded = (value) => Math.round(value * 100) / 100

/**
 * @param {Array<{name: string}>} tracks
 * @param {object} [options]
 * @param {string|null} [options.genre]
 * @param {(track: any) => number|undefined} [options.loudnessOf] level (RMS) of the loudest
 *   moment of a track's sound, played at full velocity
 * @returns {Array<{velocity: number, pan: number, echoSend: number, reverbSend: number, saturationSend: number}>}
 *   what each track is set to, in their order
 */
export function autoMix(tracks, { genre = null, loudnessOf = () => undefined } = {}) {
    const style = STYLES[genre] ?? PLAIN_STYLE
    /** Tracks of one type take turns left and right. */
    const seen = {}
    /** The first instrument placed aside goes right, the next one left, and so on. */
    let asideCount = 0
    const placed = tracks.map((track) => {
        const type = detectTrackType(track.name)
        const place = PLACE_BY_TYPE[type] ?? PLACE_BY_TYPE.PERC
        const nth = (seen[type] = (seen[type] ?? 0) + 1)
        const wanted = 10 ** ((place.db + (style.forward[type] ?? 0) - (nth - 1)) / 20)
        const loudness = Math.max(MIN_LOUDNESS, loudnessOf(track) || USUAL_LOUDNESS)
        // two kicks or two basses stay in the middle: the low end has no side
        const side = place.pan === 0 ? 0 : asideCount++ % 2 === 0 ? 1 : -1
        return { place, wanted, level: wanted / loudness, pan: side * Math.min(0.7, place.pan + (nth - 1) * 0.1) }
    })
    const highest = Math.max(...placed.map(({ level }) => level), Number.MIN_VALUE)
    const lead = placed.reduce((best, track) => (best && best.wanted >= track.wanted ? best : track), null)
    const gain = Math.max(TOP_LEVEL / highest, MIN_LEAD_LEVEL / (lead?.level ?? highest))
    return placed.map(({ place, level, pan }) => ({
        velocity: rounded(clamp(level * gain, MIN_LEVEL, 1)),
        pan: rounded(pan),
        echoSend: rounded(clamp(place.echo * style.echo, 0, 1)),
        reverbSend: rounded(clamp(place.reverb * style.reverb, 0, 1)),
        saturationSend: rounded(clamp(place.saturation * style.saturation, 0, 1)),
    }))
}

/** Loudest 50 ms of a sample, as an RMS level. @param {{sampleRate: number, getChannelData: (n: number) => Float32Array}} buffer */
export function sampleLoudness(buffer) {
    const samples = buffer.getChannelData(0)
    const size = Math.max(1, Math.round(buffer.sampleRate * 0.05))
    let loudest = 0
    // a plain loop: a sample holds hundreds of thousands of values
    for (let start = 0; start < samples.length; start += size) {
        const end = Math.min(samples.length, start + size)
        let power = 0
        for (let i = start; i < end; i++) power += samples[i] * samples[i]
        loudest = Math.max(loudest, power / size)
    }
    return Math.sqrt(loudest)
}
