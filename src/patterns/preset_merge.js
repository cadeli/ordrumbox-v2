import { FORMER_PRESETS } from './former_presets.js'

/** A short fingerprint of a preset as it was shipped (FNV-1a of its JSON). @param {unknown} preset */
export function presetFingerprint(preset) {
    const text = JSON.stringify(preset) ?? ''
    let hash = 0x811c9dc5
    for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0
    return hash.toString(36)
}

/**
 * The presets shipped now, and the user's own over them. A stored preset that is still
 * as a former release shipped it was never touched, so it takes its new sound.
 * @template T
 * @param {Record<string, T>} shipped
 * @param {Record<string, T>|null|undefined} stored
 * @returns {Record<string, T>}
 */
export function mergePresets(shipped, stored) {
    const own = Object.entries(stored ?? {}).filter(
        ([key, preset]) => !(key in shipped) || !FORMER_PRESETS[key]?.split(' ').includes(presetFingerprint(preset)),
    )
    return { ...shipped, ...Object.fromEntries(own) }
}
