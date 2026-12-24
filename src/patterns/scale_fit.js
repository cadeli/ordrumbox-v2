// The scale a generated pattern is in, and the pitches brought back into it.

import { soundRegistry } from '../state/sound_registry.js'

const OCTAVE = 12
/** What a pattern with no scale of its own is generated in. */
const DEFAULT_SCALE = 'natural minor'
/** Halfway between two tones a note goes down, but these: a minor third or seventh becomes the major one. */
const RAISED_DEGREES = new Set([3, 10])

/**
 * Tonal centre and scale of a pattern, as the generators left them.
 * @param {{_autoGenKeyOffset?: number, _autoGenScale?: string}|null} [pattern]
 * @returns {{key: number, scale: string}}
 */
export const tonalityOf = (pattern) => ({
    key: pattern?._autoGenKeyOffset ?? 0,
    scale: pattern?._autoGenScale ?? DEFAULT_SCALE,
})

/**
 * What brings a pitch to the nearest tone of a scale.
 * @param {{key?: number, scale: string|null}} tonality
 * @returns {((pitch: number) => number)|null} null when there is no such scale
 */
export function scaleFitter({ key = 0, scale }) {
    const steps = soundRegistry.scales[scale]?.scaleSteps
    if (!steps?.length) return null
    const tones = new Set(steps.map((step) => step % OCTAVE))
    const degreeOf = (pitch) => (((pitch - key) % OCTAVE) + OCTAVE) % OCTAVE
    return (pitch) => {
        const way = RAISED_DEGREES.has(degreeOf(pitch)) ? 1 : -1
        for (let distance = 0; distance < OCTAVE; distance++) {
            for (const fitted of [pitch + way * distance, pitch - way * distance]) {
                if (tones.has(degreeOf(fitted))) return fitted
            }
        }
        return pitch
    }
}
