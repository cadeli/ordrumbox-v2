import { detectTrackType } from '../../core/drum_taxonomy.js'

/**
 * The character of an instrument in the Cartoon scheme: a silhouette its notes
 * take in the grid, and the face beside its track. Port of `character.rs` of
 * the Rust app; the shapes are the files of `src/ui/characters/`, applied by
 * `cartoon.css` from the `data-character` attribute.
 */

/** Parts of a name that tell the characters of one type apart, first match wins. */
const BY_NAME = [
    { character: 'dome', type: 'HAT', parts: ['OHH', 'OPEN'] },
    { character: 'star', type: 'PERC', parts: ['CRASH', 'RIDE', 'CYM', 'SPLASH', 'CHINA'] },
    { character: 'drum', type: 'PERC', parts: ['TOM', 'CONGA', 'BONGO', 'TIMBALE'] },
    { character: 'horn', type: 'PERC', parts: ['BRASS', 'TRUMPET', 'HORN', 'SAX', 'PIPE', 'FLUTE'] },
    { character: 'keys', type: 'PERC', parts: ['PAD', 'STRING', 'KEYS', 'GUITAR', 'CHORD', 'EPIANO'] },
]

const BY_TYPE = {
    KICK: 'disc',
    SNARE: 'burst',
    HAT: 'triangle',
    CLAP: 'flower',
    COWBELL: 'bell',
    BASS: 'pill',
    PIANO: 'keys',
    ORGAN: 'keys',
    PERC: 'hexagon',
}

/**
 * @param {string} trackName
 * @returns {string} name of a shape of `src/ui/characters/`
 */
export function characterOf(trackName) {
    const name = String(trackName ?? '').toUpperCase()
    const type = detectTrackType(name)
    const named = BY_NAME.find((row) => row.type === type && row.parts.some((part) => name.includes(part)))
    return named?.character ?? BY_TYPE[type]
}
