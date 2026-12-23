/**
 * former_keys.js — Names that stored data carried before they were given the name the
 * files use. Read in two places: the IndexedDB migration that renames them for good, and
 * `file_format.js`, for a song exported under the old names.
 */

/** Former track key → current key. */
export const FORMER_TRACK_KEYS = Object.freeze({
    prob_pitch: 'autoPitchChance',
    prob_velocity: 'autoVelocityChance',
    prob_silence: 'autoSilenceChance',
    prob_fill: 'autoFillChance',
    prob_ghost: 'autoGhostChance',
    prob_retrig: 'autoRetriggerChance',
    prob_euclid: 'autoEuclideanChance',
    prob_note: 'autoNoteProbabilityChance',
    prob_note_depth: 'autoNoteProbabilityRange',
    prob_arp: 'autoArpChance',
    pitch_range: 'pitchRange',
    pitch_scale_lock: 'pitchScaleLock',
    auto_variant: 'autoVariant',
    auto_density: 'autoDensity',
    auto_variation: 'autoHitVariation',
    auto_variation2: 'autoNoteVariation',
})

/** Former kit sample key → current key. */
export const FORMER_SAMPLE_KEYS = Object.freeze({ display_name: 'displayName' })

const FORMER_KEYS = { ...FORMER_TRACK_KEYS, ...FORMER_SAMPLE_KEYS }

/**
 * A copy of a stored record with every former key renamed, at any depth. A current key
 * that is already there wins.
 * @param {any} value
 * @returns {any}
 */
export function renameFormerKeys(value) {
    if (Array.isArray(value)) return value.map(renameFormerKeys)
    // plain records only: a buffer or a date is kept as it is
    if (Object.prototype.toString.call(value) !== '[object Object]') return value
    return Object.fromEntries(
        Object.entries(value)
            .filter(([key]) => !(FORMER_KEYS[key] in value))
            .map(([key, item]) => [FORMER_KEYS[key] ?? key, renameFormerKeys(item)]),
    )
}
