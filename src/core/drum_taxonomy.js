/**
 * The drum taxonomy: one row per instrument, saying where it sits in the stereo
 * field and which coarse type it belongs to.
 *
 * These used to be three independent vocabularies — TRACK_NAME_TO_INDEX
 * (names), DRUM_TYPES (types) and detectTrackType() (substring rules) — so
 * "CHH" was index 5 for panning but type HAT everywhere else, and nothing in
 * the code said so. Both readers now come from TRACK_KINDS.
 */

/** name → pan slot + coarse type. */
export const TRACK_KINDS = {
    KICK: { panIdx: 0, type: 'KICK' },
    SNARE: { panIdx: 1, type: 'SNARE' },
    TOM: { panIdx: 2, type: 'PERC' },
    CLAP: { panIdx: 3, type: 'CLAP' },
    COWBELL: { panIdx: 4, type: 'COWBELL' },
    CHH: { panIdx: 5, type: 'HAT' },
    OHH: { panIdx: 6, type: 'HAT' },
    CRASH: { panIdx: 7, type: 'PERC' },
}

/** pan slot → stereo position. */
const PAN_MAP = [0, 0.3, 0.5, -0.4, 0.4, -0.3, -0.2, 1]

/** Coarse types a track can belong to (everything but the melodic ones). */
export const DRUM_TYPES = new Set(['KICK', 'SNARE', 'HAT', 'CLAP', 'COWBELL', 'PERC'])

/** Track types treated as melodic (auto-generate + empty-track pruning). */
export const MELODIC_TYPES = new Set(['BASS', 'PIANO', 'ORGAN'])

/** Parts of the names of the other instruments that play notes: they are written as a piano is. */
const MELODIC_PARTS = [
    ...['PAD', 'LEAD', 'STRING', 'BRASS', 'GUITAR', 'SAX', 'PIPE', 'FLUTE', 'REED', 'HORN', 'TRUMPET'],
    ...['ENSEMBLE', 'ETHNIC', 'MELO', 'CROMAPERC', 'KEYS', 'CHORD', 'RHODES'],
]

/** name → pan slot, derived from TRACK_KINDS. */
const TRACK_NAME_TO_INDEX = Object.fromEntries(Object.entries(TRACK_KINDS).map(([name, kind]) => [name, kind.panIdx]))

/**
 * @param {number} trackTypeIdx - a TRACK_NAME_TO_INDEX slot
 * @returns {number} stereo position, 0 when the slot is unknown
 */
export function computeTrackPan(trackTypeIdx) {
    return PAN_MAP[trackTypeIdx] ?? 0
}

/**
 * Default pan of a track, from its NAME ("KICK", "OHH", …).
 *
 * @param {string} trackName - a track name, NOT a detectTrackType() result
 * @returns {number} stereo position, 0 when the name is not in the table
 */
export function getPanFromTrackName(trackName) {
    const idx = TRACK_NAME_TO_INDEX[trackName]
    return idx !== undefined ? computeTrackPan(idx) : 0
}

/**
 * Coarse type of a track. The TRACK_KINDS table answers for the canonical
 * names; anything else ("808 KICK", "SYNTH BASS") goes through the substring
 * rules below, which is why this cannot be a plain lookup. An instrument that plays
 * notes is a BASS, an ORGAN, or a PIANO for all the others.
 *
 * @param {string} name
 * @returns {string}
 */
export function detectTrackType(name) {
    const n = name.toUpperCase()
    const exact = /** @type {Record<string, {panIdx: number, type: string}>} */ (TRACK_KINDS)[n]
    if (exact) return exact.type
    if (n.includes('KICK') || n.includes('BD')) return 'KICK'
    if (n.includes('SNARE') || n.includes('SD')) return 'SNARE'
    if (n.includes('OHH') || n.includes('HAT') || n.includes('CHH')) return 'HAT'
    if (n.includes('CLAP') || n.includes('CLP') || n.includes('CP')) return 'CLAP'
    if (n.includes('BASS')) return 'BASS'
    if (n.includes('PIANO')) return 'PIANO'
    if (n.includes('COWBELL') || n.includes('COW')) return 'COWBELL'
    if (n.includes('ORGAN')) return 'ORGAN'
    if (MELODIC_PARTS.some((part) => n.includes(part))) return 'PIANO'
    if (n.includes('SYNTH') && !n.includes('EFFECT')) return 'BASS'
    return 'PERC'
}

/**
 * @param {{name?: string}} track
 * @returns {boolean} true for a track that plays notes rather than hits
 */
export function isMelodicTrack(track) {
    return MELODIC_TYPES.has(detectTrackType(track?.name))
}
Object.freeze(TRACK_KINDS)
