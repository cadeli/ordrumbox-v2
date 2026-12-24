import Engine from '../engine.js'
import { TICK, PLAYBACK_MODE } from '../../core/constants.js'
import { bufferToWav } from './wav_encoder.js'
import { logger } from '../../core/logger.js'
import { BEATS_PER_MEASURE, songLengthMeasures } from '../../model/song_schema.js'
import { silentRowTest } from '../../patterns/song_rows.js'
import { songTempo } from '../../patterns/song_playback.js'
import { getTracksArray } from '../../core/tracks.js'

const SAMPLE_RATE = 44100

/** What a song is given to ring out after its last measure, seconds. */
const TAIL_SECONDS = 6

/** Flush delays used by #renderUntilAudible, in ms, one per attempt. */
const WORKLET_FLUSH_MS = [25, 150, 400]

/** Peak amplitude under which a render counts as silent (~-100 dBFS). */
const SILENCE_PEAK = 1e-5

/**
 * True when at least one track holds a note and is not muted, i.e. when the
 * export is *expected* to produce audio. A silent render of such a pattern means
 * the worklet lost its messages; a silent render of an empty one is correct.
 * @param {Array<object>} patterns
 * @returns {boolean}
 */
function expectsAudio(patterns) {
    return patterns.some((pattern) =>
        getTracksArray(pattern).some((track) => !track.mute && Object.keys(track.notes ?? {}).length > 0),
    )
}

/** True when the buffer holds anything above the silence floor. */
function bufferHasSignal(buffer) {
    for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c)
        for (let i = 0; i < data.length; i++) {
            if (Math.abs(data[i]) > SILENCE_PEAK) return true
        }
    }
    return false
}

/** Frames up to the last one that is heard, but no fewer than `least`. @param {AudioBuffer} buffer @param {number} least */
function framesHeard(buffer, least) {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
    let end = buffer.length
    // a plain loop: a song holds millions of frames
    while (end > least && channels.every((data) => Math.abs(data[end - 1]) <= SILENCE_PEAK)) end--
    return end
}

/**
 * The patterns to render: a track that evolves as it plays does so in a copy, never in
 * the pattern of the user.
 * @template {{tracks?: any}} P @param {P[]} patterns @returns {P[]}
 */
const renderedCopies = (patterns) =>
    patterns.map((pattern) =>
        getTracksArray(pattern).some((track) => track.auto) ? structuredClone(pattern) : pattern,
    )

/**
 * The sounds and the saved mix a render uses.
 * @typedef {{sounds: Record<string, any>, generatedSounds: Record<string, any>, settings?: import('../mixer.js').MixSettings}} Sounds
 */

export default class WavExporter {
    /** Set to false by renderers that cannot make any sound (test harnesses
     *  without AudioWorklet): a silent render is then returned as is instead of
     *  being retried. */
    #expectAudio

    /** Needed to render a pattern whose tracks are regenerated while they play. */
    #getAutoGenerator

    /** @type {Sounds} */
    #soundRegistry

    /** @param {{soundRegistry: Sounds, getAutoGenerator?: () => Promise<import('../player.js').TrackGenerator>, expectAudio?: boolean}} deps */
    constructor({ soundRegistry, getAutoGenerator, expectAudio = true }) {
        this.#soundRegistry = soundRegistry
        this.#getAutoGenerator = getAutoGenerator
        this.#expectAudio = expectAudio
    }

    /**
     * Lets the audio thread drain the messages posted to it before rendering.
     * @param {number} [ms] delay, defaults to the first attempt's
     */
    async flushWorklets(ms = WORKLET_FLUSH_MS[0]) {
        await new Promise((resolve) => setTimeout(resolve, ms))
    }

    /**
     * Renders an offline export, retrying while the buffer comes back silent.
     *
     * A soft-synth note is triggered by `port.postMessage` (see
     * WorkletSynthVoice.start), and offline there is no synth node pool
     * (`Sound`: `isOffline ? null : new SynthVoicePool(...)`), so every note
     * builds its own AudioWorkletNode. An OfflineAudioContext starts rendering
     * eagerly and can render past the note's time before those messages reach the
     * processor, which yields a perfectly valid but entirely silent export — one
     * run in four with no flush at all, one in ten with the flat 25 ms this used
     * to wait.
     *
     * There is no way to await an acknowledgement: the processor is only
     * instantiated once rendering starts, so any round trip would deadlock
     * before `startRendering()`. Yielding for a macrotask is not enough either.
     * So the result is INSPECTED and rendered again with a longer flush when it
     * came out silent, each attempt on a fresh context (`startRendering()` is
     * one-shot). Sample voices are unaffected — they read an AudioBuffer
     * directly, with no message involved.
     *
     * @param {() => Promise<OfflineAudioContext>} schedule builds a fresh context
     *   with every note already scheduled, and resolves with it
     * @param {boolean} expectAudio false when the patterns are silent on purpose
     * @returns {Promise<AudioBuffer>}
     */
    async #renderUntilAudible(schedule, expectAudio) {
        const checked = expectAudio && this.#expectAudio
        const attempts = checked ? WORKLET_FLUSH_MS : WORKLET_FLUSH_MS.slice(0, 1)
        for (const flushMs of attempts) {
            const offlineCtx = await schedule()
            await this.flushWorklets(flushMs)
            const buffer = await offlineCtx.startRendering()
            if (!checked || bufferHasSignal(buffer)) return buffer
            logger.warn('WavExporter', `silent render after a ${flushMs} ms flush, rendering again`)
        }
        throw new Error(
            `the render stayed silent after ${attempts.length} attempts (flushes ${attempts.join('/')} ms) — ` +
                'this is the known Chromium offline-rendering race, not a silent pattern. Try exporting again.',
        )
    }

    /**
     * Schedules a whole render on a fresh offline context.
     * @param {object} render
     * @param {number} render.frameCount
     * @param {number} render.tickCount
     * @param {number} render.bpm
     * @param {import('../../model/pattern_schema.js').Pattern[]} render.patterns the library
     * @param {(patterns: import('../../model/pattern_schema.js').Pattern[]) => import('../../model/pattern_schema.js').Pattern[]} render.playedOf
     *   those of them that are played
     * @param {Record<string, any>} [render.playback] what the engine plays, for a song
     * @returns {Promise<OfflineAudioContext>}
     */
    async #schedule({ frameCount, tickCount, bpm, patterns, playedOf, playback = {} }) {
        const audioCtx = new OfflineAudioContext(2, frameCount, SAMPLE_RATE)
        const library = renderedCopies(patterns)
        const engine = new Engine({
            audioCtx,
            sounds: this.#soundRegistry.sounds,
            generatedSounds: this.#soundRegistry.generatedSounds,
            getSettings: () => this.#soundRegistry.settings,
            patterns: library,
            getSelectedPatternIdx: () => 0,
            getAutoGenerator: this.#getAutoGenerator,
            TICK,
            isOffline: true,
            transport: { bpm },
            getBpm: () => bpm,
            ...playback,
        })

        // start() waits for the worklets, and throws when nothing could be heard. Every
        // pattern then needs its strips: they are made per track name.
        const played = playedOf(library)
        await engine.start(played[0])
        for (const pattern of played.slice(1)) await engine.syncAllTracks(pattern)
        // the delays follow the tempo, which start() does not give to the mixer
        engine.mixer.setBpm(bpm)

        // same formula as Transport.setBpm: TICK ticks per beat
        const secondsPerTick = 60 / (bpm * TICK)
        for (let t = 0; t < tickCount; t++) await engine.playNotes(t, t * secondsPerTick)
        return audioCtx
    }

    /**
     * Renders passes of a pattern, cut at their exact length.
     * @param {import('../../model/pattern_schema.js').Pattern} pattern
     * @param {number} [loopCount]
     * @returns {Promise<Blob>}
     */
    exportPatternToWav = async (pattern, loopCount = 1) => {
        const { bpm, beatCount } = pattern
        const seconds = (beatCount * loopCount * 60) / bpm
        const render = {
            frameCount: Math.floor(SAMPLE_RATE * seconds),
            tickCount: beatCount * TICK * loopCount,
            bpm,
            patterns: [pattern],
            playedOf: (patterns) => patterns,
        }
        return bufferToWav(await this.#renderUntilAudible(() => this.#schedule(render), expectsAudio([pattern])))
    }

    /**
     * Render a song arrangement to a WAV file.
     *
     * Unlike the pattern export this runs the engine in song mode, so every clip
     * covering the current measure is layered exactly as it sounds live, and the
     * whole arrangement plays at the song's single tempo. What still sounds after the
     * last measure (a release, an echo) is kept.
     *
     * @param {import('../../model/song_schema.js').Song} song a normalized song
     * @param {object} opts
     * @param {import('../../model/pattern_schema.js').Pattern[]} opts.patterns the pattern library the clips refer to
     * @param {number} [opts.loopMeasureCount] override the arrangement length
     * @param {string} [opts.instrument] a stem: the tracks of this name alone, as long as the other stems
     * @returns {Promise<Blob>}
     */
    exportSongToWav = async (song, { patterns, loopMeasureCount, instrument }) => {
        /** @type {Map<string, { bpm?: number }>} */
        const library = new Map(patterns.filter((p) => p?.id).map((p) => [p.id, p]))
        const isRowSilent = silentRowTest(song)
        const placed = new Set((song.clips ?? []).map((clip) => clip.pattern).filter((id) => !isRowSilent(id)))
        const playedOf = (list) => list.filter((pattern) => placed.has(pattern?.id))
        const played = playedOf(patterns)
        if (played.length === 0) throw new Error('This song has no playable clip')

        const bpm = songTempo(song, library) ?? 120
        const measureCount = Math.max(1, loopMeasureCount ?? song.loopMeasureCount ?? songLengthMeasures(song))
        const beatCount = measureCount * BEATS_PER_MEASURE
        const songFrames = Math.ceil((SAMPLE_RATE * beatCount * 60) / bpm)

        const render = {
            frameCount: songFrames + SAMPLE_RATE * TAIL_SECONDS,
            tickCount: Math.ceil(beatCount * TICK),
            bpm,
            patterns,
            playedOf,
            playback: {
                getPlaybackMode: () => PLAYBACK_MODE.SONG,
                getSongs: () => [song],
                getSelectedSongIdx: () => 0,
                onlyInstrument: instrument,
            },
        }
        const isAudible = !instrument && expectsAudio(played)
        const buffer = await this.#renderUntilAudible(() => this.#schedule(render), isAudible)
        return bufferToWav(buffer, instrument ? buffer.length : framesHeard(buffer, songFrames))
    }

    /**
     * Render a song one instrument at a time, each over its whole length so that
     * they line up in another program.
     * @param {import('../../model/song_schema.js').Song} song
     * @param {{patterns: import('../../model/pattern_schema.js').Pattern[], onProgress?: (done: number, total: number) => void}} opts
     * @returns {Promise<Array<{name: string, blob: Blob}>>}
     */
    exportSongStems = async (song, { patterns, onProgress = () => {} }) => {
        const isRowSilent = silentRowTest(song)
        const placed = new Set(song.clips.map(({ pattern }) => pattern).filter((id) => !isRowSilent(id)))
        const played = patterns.filter(({ id }) => placed.has(id))
        const instruments = [...new Set(played.flatMap((pattern) => getTracksArray(pattern).map(({ name }) => name)))]
        const stems = []
        for (const [i, instrument] of instruments.entries()) {
            onProgress(i, instruments.length)
            stems.push({ name: instrument, blob: await this.exportSongToWav(song, { patterns, instrument }) })
        }
        return stems
    }
}
