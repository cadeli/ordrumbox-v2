import { PLAYBACK_MODE } from '../core/constants.js'
import Sound from './sound.js'
import { resolveSelectedPatternIdxGetter } from './selected_pattern_idx.js'
import FlatNote from '../model/flat_note.js'
import NoteParams from '../patterns/note_params.js'
import { playbackEvents } from '../state/event_bus.js'
import { logger, valueOrFallback } from '../core/logger.js'
import { getTracksArray, hasAnySolo, shouldTrackPlay } from '../core/tracks.js'
import { EVENTS } from '../core/events.js'
import { BEATS_PER_MEASURE } from '../model/song_schema.js'
import { resolveSongSources, songTempo, tickToSongMeasures } from '../patterns/song_playback.js'
import { automationPositionAt, songAutomation } from '../patterns/song_automation.js'
import { atEnergy } from '../patterns/song_energy.js'
import LiveMoves from '../patterns/live_moves.js'
import { pushStepLfo } from './step_lfo.js'

/**
 * Rewrites a track in auto mode before it plays; logic/ provides it.
 * @typedef {object} TrackGenerator
 * @property {(loop: number, pattern: object, track: object) => any} changeTrack
 */

/**
 * Where the notes that sound are also sent. The MIDI output implements it; the
 * audio layer knows nothing of MIDI.
 * @typedef {object} MidiSink
 * @property {(flatNote: import('../model/flat_note.js').default, pattern: {tracks?: object|object[]}, atTime: number, secondsPerTick: number) => void} sendNote
 * @property {() => void} invalidateCache - the tracks or the sounds changed
 * @property {() => void} stop - silence every note
 */

export default class Player {
    static TAG = 'Player'

    #lastFlatNotesMap = null
    #lastFlatNotesLoop = -1
    #trackIdxMap = null
    #trackIdxMapRef = null
    #trackIdxMapCount = -1
    #patternsById = null
    #songMeasure = 0
    /** Fill, break and stutters played by hand over the notes. */
    liveMoves = new LiveMoves()

    /**
     * Drop every playback-derived cache. Called by Engine.invalidateCache()
     * after state mutations (pattern switch, track add/remove/paste, history
     * undo/redo) so the next tick recomputes from fresh state.
     */
    invalidateCache() {
        this.#lastFlatNotesMap = null
        this.#lastFlatNotesLoop = -1
        this.#trackIdxMap = null
        this.#trackIdxMapRef = null
        this.#trackIdxMapCount = -1
        this.#patternsById = null
    }

    /**
     * Injection bag for the player. Every key is optional: offline/test
     * constructors provide a subset and the fallbacks above fill the rest.
     * @param {{
     *   audioCtx?: AudioContext|OfflineAudioContext,
     *   mixer?: import('./mixer.js').default,
     *   sounds?: Record<string, import('./sound.js').SoundEntry>,
     *   generatedSounds?: Record<string, any>,
     *   patterns?: import('../model/pattern_schema.js').Pattern[],
     *   getSelectedPatternIdx?: () => number,
     *   computeFlatNotes?: (pattern: import('../model/pattern_schema.js').Pattern, loop: number) => Map<number, import('../model/flat_note.js').default[]>|void,
     *   getAutoGenerator?: () => Promise<TrackGenerator>,
     *   getFlatNotes?: (loop: number) => Map<number, import('../model/flat_note.js').default[]>,
     *   getFlatNotesForPattern?: (pattern: import('../model/pattern_schema.js').Pattern, loop: number, drawnInstruments?: Set<string>) => Map<number, import('../model/flat_note.js').default[]>,
     *   getPlaybackMode?: () => string,
     *   getSong?: () => import('../model/song_schema.js').Song|null,
     *   TICK?: number,
     *   isOffline?: boolean,
     *   transport?: any,
     *   resourcesLoader?: any,
     *   getBpm?: (() => number)|null,
     *   midiOut?: MidiSink|null,
     *   onlyInstrument?: string|null,
     * }} config - `onlyInstrument`: the tracks of that name alone, for a stem of a song
     */
    constructor(config) {
        this.audioCtx = config.audioCtx
        this.mixer = config.mixer
        this.sounds = config.sounds
        this.generatedSounds = valueOrFallback(config.generatedSounds, {}, 'Player', 'generatedSounds fallback')
        this.patterns = config.patterns
        this.getSelectedPatternIdx = resolveSelectedPatternIdxGetter(config)
        this.computeFlatNotes = config.computeFlatNotes
        this.getAutoGenerator = config.getAutoGenerator
        this.getFlatNotes = config.getFlatNotes
        this.getFlatNotesForPattern = config.getFlatNotesForPattern ?? null
        this.getPlaybackMode = config.getPlaybackMode ?? (() => PLAYBACK_MODE.PATTERN)
        this.getSong = config.getSong ?? (() => null)
        this.TICK = config.TICK
        // read at every note: the tempo can change while a pattern plays
        this.getBpm = config.getBpm ?? (() => config.transport?.bpm ?? 120)
        this.isOffline = !!config.isOffline
        this.midiOut = config.midiOut ?? null
        this.onlyInstrument = config.onlyInstrument ?? null
        this.sound = new Sound(
            config.audioCtx,
            config.mixer,
            this.sounds,
            this.generatedSounds,
            this.isOffline,
            config.transport,
            config.resourcesLoader,
            config.getBpm,
        )
        this.loop = 0
        this.lastDisplayBeats = 0
    }

    #handleLoopStart = async (selectedPattern, loop = this.loop) => {
        this.#lastFlatNotesLoop = -1

        const tracks = selectedPattern.tracks
        const trackKeys = Object.keys(tracks)

        const promises = []
        for (let i = 0; i < trackKeys.length; i++) {
            const track = tracks[trackKeys[i]]
            if (track.auto === true) {
                promises.push(
                    (async () => {
                        const autoGen = await this.getAutoGenerator()
                        return autoGen.changeTrack(loop, selectedPattern, track)
                    })(),
                )
            }
        }
        await Promise.all(promises)

        this.computeFlatNotes(selectedPattern, loop)
    }

    /** The pattern library indexed by stable id, for clip resolution. */
    get patternsById() {
        if (this.#patternsById === null) {
            this.#patternsById = new Map()
            for (const pattern of this.patterns ?? []) {
                if (pattern?.id) this.#patternsById.set(pattern.id, pattern)
            }
        }
        return this.#patternsById
    }

    /**
     * Song mode only when the mode switch is on the song AND a song is actually
     * selected.
     */
    get isSongMode() {
        return this.getPlaybackMode() === PLAYBACK_MODE.SONG && this.getSong() != null
    }

    /** Where the transport sits in the arrangement, in measures (fractional). */
    get currentSongMeasure() {
        return this.#songMeasure
    }

    /** The song's own tempo, or null outside song mode. */
    getSongTempo = () => (this.isSongMode ? songTempo(this.getSong(), this.patternsById) : null)

    #songMeasureOf = (tick) => {
        const tickPerMeasure = this.TICK * BEATS_PER_MEASURE
        // Measured from the clip under the playhead, so it stays unwrapped and
        // the UI does not jump back to 0 when the arrangement loops.
        const source = resolveSongSources(this.getSong(), this.patternsById, tick, this.TICK)[0]
        if (!source) return tickToSongMeasures(tick, tickPerMeasure)
        return source.clip.startMeasure + (tick - source.clip.startMeasure * tickPerMeasure) / tickPerMeasure
    }

    playNotes = async (tick, atTime) => {
        try {
            if (this.isSongMode) return await this.#playSongNotes(tick, atTime)
            this.sound.automateStrips(null, 0, atTime)

            const selectedPattern = this.patterns[this.getSelectedPatternIdx()]
            const tickCountForPattern = this.TICK * (selectedPattern.beatCount ?? 4)
            const loopStep = tick % tickCountForPattern
            this.liveMoves.advance(tick, tickCountForPattern)

            if (loopStep === 0) {
                await this.#handleLoopStart(selectedPattern)
                // #handleLoopStart awaits (dynamic import + auto-generate): the
                // user may have switched pattern in the meantime. Playing on
                // with notes resolved against the NEW pattern while trackIdxMap
                // still described the old one emitted another pattern's notes.
                if (this.patterns[this.getSelectedPatternIdx()] !== selectedPattern) return
            }

            // Use cached flatNotes map when loop hasn't changed
            let flatNotesMap
            if (this.#lastFlatNotesLoop === this.loop && this.#lastFlatNotesMap !== null) {
                flatNotesMap = this.#lastFlatNotesMap
            } else {
                flatNotesMap = this.getFlatNotes(this.loop)
                this.#lastFlatNotesLoop = this.loop
                this.#lastFlatNotesMap = flatNotesMap
            }

            if (loopStep === tickCountForPattern - 1) {
                this.loop++
            }

            if (!(flatNotesMap instanceof Map)) return

            const notesToPlay = this.liveMoves.shape(
                flatNotesMap.get(this.liveMoves.heardTick(tick) % tickCountForPattern) ?? [],
                tick,
                getTracksArray(selectedPattern),
            )
            if (notesToPlay.length === 0) return

            const secondsPerTick = this.#secondsPerTick()
            const sound = this.sound

            // Cache trackIdxMap: rebuild when the tracks container changes OR
            // when its size changes in place (splice keeps the same array ref,
            // so a ref-only check mapped NOTE_TRIGGER to stale row indices).
            const tracks = selectedPattern.tracks
            const trackCount = Array.isArray(tracks) ? tracks.length : Object.keys(tracks).length
            if (this.#trackIdxMapRef !== tracks || this.#trackIdxMapCount !== trackCount) {
                const trackKeys = Object.keys(tracks)
                this.#trackIdxMap = new Map(trackKeys.map((k, i) => [tracks[k], i]))
                this.#trackIdxMapRef = tracks
                this.#trackIdxMapCount = trackCount
            }
            const trackIdxMap = this.#trackIdxMap

            // Trigger all notes at the same tick concurrently
            const promises = []
            const anySolo = hasAnySolo(selectedPattern.tracks)
            for (let i = 0; i < notesToPlay.length; i++) {
                const flatNote = notesToPlay[i]
                if (shouldTrackPlay(flatNote.track, anySolo)) {
                    NoteParams.applyNoteParams(flatNote, secondsPerTick)
                    promises.push(sound.play(flatNote, atTime + flatNote.swingTime))
                    this.midiOut?.sendNote(flatNote, selectedPattern, atTime + flatNote.swingTime, secondsPerTick)
                    playbackEvents.emit(EVENTS.NOTE_TRIGGER, {
                        trackIdx: trackIdxMap.get(flatNote.track) ?? -1,
                        beat: flatNote.note.beat,
                        beatStep: flatNote.note.beatStep,
                    })
                }
            }
            await Promise.all(promises)
        } catch (e) {
            logger.error('Player', e)
        }
    }

    /** Duration of one sequencer tick at the current tempo. @returns {number} */
    #secondsPerTick() {
        return 60 / (this.getBpm() * this.TICK)
    }

    /**
     * Sound every clip covering the current measure, at the same time.
     *
     * A gap is silent but still publishes the position, so the UI playhead
     * keeps moving across empty measures of the arrangement.
     */
    #playSongNotes = async (tick, atTime) => {
        const song = this.getSong()
        const sources = resolveSongSources(song, this.patternsById, tick, this.TICK)
        this.liveMoves.advance(tick, this.TICK * BEATS_PER_MEASURE)
        const heardTick = this.liveMoves.heardTick(tick)
        this.#songMeasure = this.#songMeasureOf(tick)
        // Before the gap below: a lane goes on over an empty measure, on the tails still heard
        const automation = songAutomation(song)
        const position = automation ? automationPositionAt(song, tick) : 0
        this.sound.automateStrips(automation, position, atTime)
        const heardSources =
            heardTick === tick ? sources : resolveSongSources(song, this.patternsById, heardTick, this.TICK)
        if (sources.length === 0 && heardSources.length === 0) return

        const secondsPerTick = this.#secondsPerTick()
        const sound = this.sound
        const visiblePattern = this.patterns[this.getSelectedPatternIdx()]
        const promises = []

        for (const source of sources) {
            const { pattern, localStep, loop, patternTicks } = source

            // Tracks in `auto` regenerate their content at a cycle boundary.
            // Keyed on the source's own loop, not the transport's.
            if (localStep === 0) {
                await this.#handleLoopStart(pattern, loop)
            }

            await pushStepLfo(this.mixer, pattern, loop * patternTicks + localStep, atTime, this.TICK, {
                bpm: this.getBpm(),
                stripTrack: automation ? (track) => automation.stripTrack(track, position) : undefined,
            })
            // keep this.loop advancing so pattern mode resumes coherently
            if (localStep === patternTicks - 1) this.loop++
        }

        for (const { pattern, clip, localStep, loop } of heardSources) {
            if (!this.getFlatNotesForPattern) continue
            const flatNotesMap = this.getFlatNotesForPattern(pattern, loop, automation?.drawnInstruments)
            if (!(flatNotesMap instanceof Map)) continue

            const patternTracks = getTracksArray(pattern)
            const written = atEnergy(flatNotesMap, pattern, clip.energy).get(localStep) ?? []
            const notesToPlay = this.liveMoves.shape(written, tick, patternTracks)
            if (notesToPlay.length === 0) continue

            // a SongSource only types its pattern as {object}
            const tracks = /** @type {{tracks: object}} */ (pattern).tracks
            const trackIdxMap = this.#trackIndexMap(tracks)
            const anySolo = hasAnySolo(tracks)
            // Only the pattern the user is looking at drives the grid playhead;
            // the others are heard but must not repaint another pattern's cells.
            const isVisible = pattern === visiblePattern

            for (let i = 0; i < notesToPlay.length; i++) {
                const { track } = notesToPlay[i]
                if (this.onlyInstrument && track.name !== this.onlyInstrument) continue
                const isPlayed = automation
                    ? !automation.isSilent(track, patternTracks, position)
                    : shouldTrackPlay(track, anySolo)
                if (!isPlayed) continue
                const flatNote = automation ? automation.drawNote(notesToPlay[i], position) : notesToPlay[i]
                if (!flatNote) continue
                NoteParams.applyNoteParams(flatNote, secondsPerTick, automation?.noteTrack(track, position))
                promises.push(sound.play(flatNote, atTime + flatNote.swingTime))
                this.midiOut?.sendNote(flatNote, pattern, atTime + flatNote.swingTime, secondsPerTick)
                if (isVisible) {
                    playbackEvents.emit(EVENTS.NOTE_TRIGGER, {
                        trackIdx: trackIdxMap.get(flatNote.track) ?? -1,
                        beat: flatNote.note.beat,
                        beatStep: flatNote.note.beatStep,
                    })
                }
            }
        }

        await Promise.all(promises)
    }

    /** Row index of every track of `pattern`, for NOTE_TRIGGER payloads. */
    #trackIndexMap = (tracks) => {
        const trackCount = Array.isArray(tracks) ? tracks.length : Object.keys(tracks).length
        if (this.#trackIdxMapRef !== tracks || this.#trackIdxMapCount !== trackCount) {
            const trackKeys = Object.keys(tracks)
            this.#trackIdxMap = new Map(trackKeys.map((k, i) => [tracks[k], i]))
            this.#trackIdxMapRef = tracks
            this.#trackIdxMapCount = trackCount
        }
        return this.#trackIdxMap
    }

    simpleBeep = async (trackIdx, note = null) => {
        if (this.audioCtx == null) return
        const pat = this.patterns[this.getSelectedPatternIdx()]
        if (!pat) return
        const tracks = getTracksArray(pat)
        const track = typeof trackIdx === 'number' ? tracks[trackIdx] : pat.tracks?.[trackIdx]
        if (!track) return

        const previewNote = {
            name: 'N_' + (track.name ?? trackIdx) + '_preview',
            sampleId: track.sampleId,
            beatStep: note?.beatStep ?? 0,
            stepPercent: 0,
            beat: note?.beat ?? 0,
            velocity: note?.velocity ?? track.velocity ?? 0.8,
            pan: note?.pan ?? track.pan ?? 0,
            // applyNoteParams adds the track's own pitch
            pitch: note?.pitch ?? 0,
            arp: note?.arp ?? null,
            every: note?.every ?? 1,
            pos: 0,
            prob: 1,
            arpTriggerProbability: 1,
            retriggerCount: note?.retriggerCount ?? 1,
            rate: note?.rate ?? 1,
            euclideanFill: note?.euclideanFill ?? 0,
            euclideanRotation: note?.euclideanRotation ?? 0,
        }
        const flatNote = new FlatNote(0, track, previewNote)
        const secondsPerTick = this.#secondsPerTick()
        NoteParams.applyNoteParams(flatNote, secondsPerTick)
        this.midiOut?.sendNote(flatNote, pat, this.audioCtx.currentTime, secondsPerTick)
        await this.sound.play(flatNote, this.audioCtx.currentTime)
        logger.info(
            'Player',
            'Play :' + track.name + '=' + (this.sounds[track.sampleId]?.url ?? track.synthSoundKey ?? 'synth'),
        )
    }

    /** Replaces the reference (no merge) — see Engine.setGeneratedSounds. */
    setGeneratedSounds = (generatedSounds) => {
        this.generatedSounds = generatedSounds
        this.sound.generatedSounds = generatedSounds
    }
}
