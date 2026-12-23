/**
 * The colour of a control in the Cartoon scheme, told by the words of its
 * label: the same label has the same colour everywhere. Port of
 * `theme/family.rs` and `theme/cartoon.rs` of the Rust app.
 */

/** Families in order of priority: the first one with a word of the label wins. */
const FAMILIES = [
    // How much of a sound or a send
    {
        hue: 'orange',
        words: 'volume vol gain mix output makeup pre velocity vel velo sub duck amount accent echo reverb rev level send depth s',
    },
    // Filters and EQ
    { hue: 'yellow', words: 'cutoff f q filter tone low mid high eq damp cut slope env' },
    // Envelopes, delays, rates
    {
        hue: 'blue',
        words: 'attack decay release length time delay a d r fade hold shift rate freq sync beats',
    },
    { hue: 'green', words: 'pitch tune transpose oct octave octaves semi cent glide detune range key fm ring' },
    // The stereo field and the room
    { hue: 'cyan', words: 'pan width spread split size spring' },
    // Distortion, dynamics, chance
    {
        hue: 'pink',
        words: 'drive bias crush clip thresh threshold ratio knee feedback probability prob cycle',
    },
].map(({ hue, words }) => ({ hue, words: new Set(words.split(' ')) }))

const HUES = ['red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'pink']

/**
 * @param {string} label
 * @returns {string} one of HUES
 */
export function controlHue(label) {
    const text = String(label ?? '')
    const words = text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
    const family = FAMILIES.find((candidate) => words.some((word) => candidate.words.has(word)))
    if (family) return family.hue
    const sum = [...text].reduce((total, char) => (total * 31 + char.charCodeAt(0)) % 65521, 0)
    return HUES[sum % HUES.length]
}
