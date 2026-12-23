// src/audio/step_lfo.js — Per-step LFO modulation push to mixer strips.

import { computeTrackLfoValues } from './lfo_engine.js'
import { clamp } from '../core/numbers.js'
import { getTracksArray } from '../core/tracks.js'

const LFO_SMOOTHING = 0.005

/**
 * Apply per-step LFO values onto mixer strips for tracks that have LFOs.
 * Hot path (called every tick) — classic for-loop is deliberate.
 *
 * @param {import('./mixer.js').default} mixer
 * @param {import('../model/pattern_schema.js').Pattern} pattern
 * @param {number} tick
 * @param {number} atTime - AudioContext time
 * @param {number} TICK
 * @param {object} [song] - what a song that plays the pattern changes
 * @param {number} [song.bpm] - its tempo
 * @param {(track: import('../model/track_schema.js').Track) => import('../model/track_schema.js').Track} [song.stripTrack] - its automation
 */
export async function pushStepLfo(mixer, pattern, tick, atTime, TICK, { bpm = pattern?.bpm, stripTrack } = {}) {
    if (!pattern?.tracks) return
    const tickCount = TICK * pattern.beatCount
    const tracks = getTracksArray(pattern)

    for (let i = 0; i < tracks.length; i++) {
        const track = stripTrack ? stripTrack(tracks[i]) : tracks[i]
        const hasLfo =
            track.velocityLfo != null ||
            track.panLfo != null ||
            track.pitchLfo != null ||
            track.filterFreqLfo != null ||
            track.filterQLfo != null
        if (!hasLfo) continue

        let strip = mixer.strips[track.name]
        if (!strip?.stripNode) {
            strip = await mixer.getOrCreateStrip(track.name)
            if (!strip?.stripNode) continue
        }

        const lfoValues = computeTrackLfoValues(track, tick, tickCount, bpm)

        if (track.velocityLfo) {
            const finalVelo = clamp(lfoValues.velocity, 0, 2)
            strip.output.gain.setTargetAtTime(finalVelo, atTime, LFO_SMOOTHING)
        }

        if (track.panLfo) {
            const basePan = track.pan ?? 0
            const finalPan = clamp(basePan + lfoValues.pan, -1, 1)
            strip.pan.pan.setTargetAtTime(finalPan, atTime, LFO_SMOOTHING)
        }

        if (track.filterFreqLfo) {
            const baseFreq = track.filterFreq ?? 20
            const finalFreq = clamp(baseFreq + lfoValues.filterFreq, 20, 20000)
            strip.stripNode.parameters.get('cutoff')?.setTargetAtTime(finalFreq, atTime, LFO_SMOOTHING)
        }

        if (track.filterQLfo) {
            const baseQ = track.filterQ ?? 0.707
            const finalQ = clamp(baseQ + lfoValues.filterQ, 0.707, 18.707)
            strip.stripNode.parameters.get('q')?.setTargetAtTime(finalQ, atTime, LFO_SMOOTHING)
        }
    }
}
