// The synth presets as a list to choose from: those of the instrument first.

import { soundRegistry } from '../../state/sound_registry.js'
import { detectTrackType } from '../../core/drum_taxonomy.js'
import { baseTrackName } from '../../core/tracks.js'

const labelOf = (key) => key.replaceAll('_', ' ')
const typeOf = (key) => detectTrackType(soundRegistry.generatedSounds[key]?.instrument || key)

/** @param {string} trackName @returns {string[]} keys of the presets that suit an instrument, all of them if none does */
export function presetsLike(trackName) {
    const keys = Object.keys(soundRegistry.generatedSounds).sort()
    const name = baseTrackName(trackName).toUpperCase()
    const exact = keys.filter((key) => soundRegistry.generatedSounds[key].instrument === name)
    if (exact.length > 0) return exact
    const type = detectTrackType(trackName)
    const alike = keys.filter((key) => typeOf(key) === type)
    return alike.length > 0 ? alike : keys
}

/** @param {string} trackName @returns {Array<{label: string, options: Array<{value: string, label: string}>}>} */
export function presetChoices(trackName) {
    const first = new Set(presetsLike(trackName))
    const keys = Object.keys(soundRegistry.generatedSounds).sort()
    const optionsOf = (list) => list.map((value) => ({ value, label: labelOf(value) }))
    return [
        { label: `For ${trackName}`, options: optionsOf(keys.filter((key) => first.has(key))) },
        { label: 'All the others', options: optionsOf(keys.filter((key) => !first.has(key))) },
    ].filter(({ options }) => options.length > 0)
}
