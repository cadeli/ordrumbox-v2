// The settings of a track that a knob shows: their range, and how they read.

import { toFiniteNumber } from '../../core/numbers.js'
import { TRACK_VALUE_RANGES } from '../../model/track_schema.js'

// ── Format helpers ────────────────────────────────────────────────────

const fmtFreq = (v) => {
    const hz = Math.round(toFiniteNumber(v, 20, 'filterFreq'))
    return hz >= 1000 ? (hz / 1000).toFixed(1) + 'k' : hz + 'Hz'
}

const fmtPitch = (v) => {
    const n = Math.round(v)
    return (n >= 0 ? '+' : '') + String(Math.abs(n)).padStart(2, '0')
}

/** @param {string} key @param {number} v @returns {string|number} */
export const fmtVal = (key, v) => {
    if (key === 'filterFreq') return fmtFreq(v)
    if (key === 'filterQ') return v.toFixed(2)
    if (key === 'pitch') return fmtPitch(v)
    return v
}

/**
 * Fills min/max from the model's TRACK_VALUE_RANGES (single source of truth
 * with updateTrack's clamp) whenever the key has a range there. UI-only knobs
 * without a model range (decay, probability) keep their own literals.
 */
const withRange = (props) =>
    props.map((p) => {
        const r = TRACK_VALUE_RANGES[p.key]
        return r ? { ...p, min: r.min, max: r.max } : p
    })

// ── Knob bar definitions ──────────────────────────────────────────────

export const KNOB_PROPS = withRange([
    { key: 'velocity', label: 'Vel', step: 0.01, lfoKey: 'velocityLfo' },
    { key: 'pan', label: 'Pan', step: 0.01, lfoKey: 'panLfo' },
    { key: 'pitch', label: 'Pitch', step: 1, lfoKey: 'pitchLfo' },
    // Log scale: most of the arc covers 20–500 ms where the ear is sensitive,
    // instead of spending 90% of the travel above 1 s. min is 20 (not 0)
    // because SampleVoice floors the decay at 20 ms — and log10(0) is -Inf.
    // decay lives in the sound registry (not the track) → no model range.
    { key: 'decay', label: 'Decay', min: 20, max: 5000, step: 10, scale: 'log' },
])
