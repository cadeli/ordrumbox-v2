// src/audio/offline_export.js — Offline pattern render to WAV blob.

import Mixer from './mixer.js'
import Sound from './sound.js'
import NoteParams from '../patterns/note_params.js'
import { getTracksArray, hasAnySolo, shouldTrackPlay } from '../core/tracks.js'
import { logger } from '../core/logger.js'

/**
 * Render `pattern` for `loopCount` loops in an OfflineAudioContext and encode WAV.
 *
 * @param {object} deps
 * @param {BaseAudioContext} deps.audioCtx - live ctx (sampleRate source only)
 * @param {Record<string, import('../state/sound_registry.js').SoundEntry>} deps.sounds
 * @param {Record<string, object>} deps.generatedSounds
 * @param {number} deps.TICK
 * @param {(pattern: import('../model/pattern_schema.js').Pattern, loop: number) => Map<number, import('../model/flat_note.js').default[]>} deps.computeFlatNotes
 * @param {import('../model/pattern_schema.js').Pattern} pattern
 * @param {number} loopCount
 * @param {typeof OfflineAudioContext} OfflineAudioContextClass
 * @param {(buffer: AudioBuffer) => Uint8Array} bufferToWavFn
 * @returns {Promise<{blob: Uint8Array|null, fileName: string}>}
 */
export async function exportOffline(deps, pattern, loopCount, OfflineAudioContextClass, bufferToWavFn) {
    const { audioCtx, sounds, generatedSounds, TICK, computeFlatNotes } = deps
    try {
        const bpm = pattern.bpm
        const beatCount = pattern.beatCount
        const totalLoops = Math.max(1, loopCount)
        const secondsPerBeat = 60 / bpm
        const secondsPerTick = secondsPerBeat / TICK
        const patternDuration = beatCount * secondsPerBeat
        const sampleRate = audioCtx.sampleRate
        const samplesPerPattern = Math.round(patternDuration * sampleRate)
        const totalSamples = samplesPerPattern * totalLoops

        const offlineCtx = new OfflineAudioContextClass(2, totalSamples, sampleRate)

        // Build a full worklet-based mixer for the offline context. AudioWorklet
        // is supported in OfflineAudioContext, so the same code path works.
        const offlineMixer = await Mixer.create(offlineCtx)
        offlineMixer.setBpm(bpm)
        const offlineSound = new Sound(offlineCtx, offlineMixer, sounds, generatedSounds, true)

        for (const track of getTracksArray(pattern)) {
            const strip = await offlineMixer.getOrCreateStrip(track.name)
            if (strip) {
                await offlineSound.updateStripFromTrack(strip, track, 0)
            }
        }

        // Initialize and ramp transport clock for offline render
        if (offlineMixer.transportClock) {
            offlineMixer.transportClock.offset.setValueAtTime(0, 0)
            offlineMixer.transportClock.offset.linearRampToValueAtTime(
                patternDuration * totalLoops,
                patternDuration * totalLoops,
            )
            offlineMixer.transportClock.start(0)
        }

        const truePatternDuration = samplesPerPattern / sampleRate

        const anySolo = hasAnySolo(pattern.tracks)
        for (let loop = 0; loop < totalLoops; loop++) {
            const loopStartTime = loop * truePatternDuration
            const flatNotes = computeFlatNotes(pattern, loop)

            for (const [tick, notesAtTick] of flatNotes.entries()) {
                for (const flatNote of notesAtTick) {
                    const tickCountForPattern = TICK * beatCount
                    const noteTime = NoteParams.tickToTime(tick, tickCountForPattern, truePatternDuration)
                    const absoluteTime = loopStartTime + noteTime
                    NoteParams.applyNoteParams(flatNote, secondsPerTick)

                    if (shouldTrackPlay(flatNote.track, anySolo)) {
                        await offlineSound.play(flatNote, absoluteTime + flatNote.swingTime)
                    }
                }
            }
        }

        const renderedBuffer = await offlineCtx.startRendering()
        const blob = bufferToWavFn(renderedBuffer)
        return { blob, fileName: `ordrumbox-${pattern.name.replace(/\s+/g, '_')}-${totalLoops}loops.wav` }
    } catch (err) {
        logger.warn('Engine', 'exportOffline failed', err)
        return { blob: null, fileName: '' }
    }
}
