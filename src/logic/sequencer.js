import { getTracksArray } from '../core/tracks.js'
import Engine from '../audio/engine.js'
import MidiOut from './midi/midi_out.js'
import { instrumentsManager } from './services/instruments_manager/index.js'
import StallDetector from '../audio/stall_detector.js'
import Transport from './transport/transport.js'
import { TICK, PLAYBACK_MODE } from '../core/constants.js'
import { measureToTick, resolveSongSources, songPatterns, songTempo } from '../patterns/song_playback.js'
import { songLengthMeasures } from '../model/song_schema.js'
import { appState } from '../state/app_state.js'
import { playbackEvents } from '../state/event_bus.js'
import { soundRegistry } from '../state/sound_registry.js'
import { logger } from '../core/logger.js'
import { reportUserError, showToast } from '../core/notify.js'
import { EVENTS } from '../core/events.js'

/**
 * The stretch of the song played over and over, in measures with their fraction.
 * @typedef {{first: number, end: number, isOn: boolean}} SongLoop
 */

export default class Sequencer {
    static TAG = 'Sequencer'

    #stallDetector
    #starting
    #pendingStop
    /** Measure the arrangement cursor is on; the song ruler sets it. */
    #songCursorMeasure = 0
    /** @type {SongLoop|null} */
    #songLoop = null
    /** The song that loop is on: choosing another one leaves it behind. */
    #loopedSong = null
    /** Whether the transport was last anchored in song mode. */
    #anchoredSongMode = false

    /**
     * @param {{serviceRegistry?: typeof import('../state/service_loader.js').serviceRegistry, appState?: typeof import('../state/app_state.js').appState, soundRegistry?: typeof import('../state/sound_registry.js').soundRegistry, playbackEvents?: typeof import('../state/event_bus.js').playbackEvents}} [options]
     */
    constructor(options = {}) {
        this.serviceRegistry = options.serviceRegistry
        this.appState = options.appState ?? appState
        this.soundRegistry = options.soundRegistry ?? soundRegistry
        this.playbackEvents = options.playbackEvents ?? playbackEvents
        this.#starting = false
        this.#pendingStop = false

        this.ensureTransport()
    }

    get isRunning() {
        return this.serviceRegistry.transport?.isRunning ?? false
    }
    get tick() {
        return this.serviceRegistry.transport?.tick ?? 0
    }
    /** The mode switch is on the song, and there is one to play. The visible view is irrelevant. */
    get isSongMode() {
        return this.appState.playMode === PLAYBACK_MODE.SONG && this.#selectedSong != null
    }
    get #selectedSong() {
        return this.appState.songs?.[this.appState.selectedSongIdx ?? 0] ?? null
    }
    get #patternsById() {
        return new Map((this.appState.patterns ?? []).filter((p) => p?.id).map((p) => [p.id, p]))
    }
    /** Transport tick inside the arrangement: the cursor's while the transport counts pattern ticks. */
    get songTick() {
        return this.isSongMode ? this.tick : measureToTick(this.#songCursorMeasure, TICK)
    }
    /** @returns {number} measure the arrangement cursor is on */
    get songCursorMeasure() {
        return this.#songCursorMeasure
    }

    /** @returns {void} */
    ensureTransport = () => {
        if (!this.serviceRegistry.transport) {
            this.serviceRegistry.transport = new Transport(this.serviceRegistry.audioCtx, {
                getMidiManager: () => this.serviceRegistry.midiManager,
            })
            this.serviceRegistry.transport.onSchedule = (tick, time) => {
                // The promise is deliberately NOT handed back: Transport only
                // catches synchronous throws, so an async failure has to be
                // handled right here to be reported to the user instead of
                // floating unhandled. Returning it would double-log.
                const result = this.serviceRegistry.audioEngine?.playNotes(tick, time)
                if (result && typeof result.catch === 'function') {
                    result.catch((err) => {
                        logger.error('Sequencer', 'playNotes failed', err)
                        reportUserError('Sequencer.playNotes', 'Playback tick failed — audio may drop out', {
                            cause: err,
                        })
                    })
                }
            }
            this.serviceRegistry.transport.jumpFrom = this.#loopSong
        } else if (!this.serviceRegistry.transport.audioCtx) {
            this.serviceRegistry.transport.audioCtx = this.serviceRegistry.audioCtx
        }
    }

    ensureAudioEngine = () => {
        if (this.serviceRegistry.audioEngine) return
        this.serviceRegistry.audioEngine = new Engine({
            audioCtx: this.serviceRegistry.audioCtx,
            midiOut: new MidiOut({
                audioCtx: this.serviceRegistry.audioCtx,
                getMidiManager: () => this.serviceRegistry.midiManager,
                getSounds: () => this.soundRegistry.sounds,
                instrumentsManager,
            }),
            transport: this.serviceRegistry.transport,
            resourcesLoader: this.serviceRegistry.resourcesLoader,
            getBpm: () => this.serviceRegistry.transport?.bpm ?? 120,
            sounds: this.soundRegistry.sounds,
            generatedSounds: this.serviceRegistry.synthBreeder?.playedPresets ?? this.soundRegistry.generatedSounds,
            patterns: this.appState.patterns,
            getSelectedPatternIdx: () => this.appState.selectedPatternIdx,
            getPlaybackMode: () => this.appState.playMode,
            getSongs: () => this.appState.songs ?? [],
            getSelectedSongIdx: () => this.appState.selectedSongIdx ?? 0,
            getAutoGenerator: () => this.serviceRegistry.getAutoGenerator(),
            getSettings: () => this.soundRegistry.settings,
            TICK,
        })
        this.playbackEvents.on(EVENTS.PATTERN_CHANGE, (changedTracks) => {
            if (this.serviceRegistry.audioEngine) {
                this.serviceRegistry.audioEngine.invalidateCache()
                const selectedPattern = this.appState.selectedPattern
                if (changedTracks?.length) {
                    for (const track of changedTracks) {
                        this.serviceRegistry.audioEngine.syncTrack(track)
                    }
                } else {
                    this.serviceRegistry.audioEngine.syncAllTracks(selectedPattern)
                }
            }
        })
        this.playbackEvents.on(EVENTS.SELECTED_PATTERN_CHANGE, () => {
            if (this.serviceRegistry.audioEngine) {
                this.serviceRegistry.audioEngine.invalidateCache()
                const selectedPattern = this.appState.selectedPattern
                if (selectedPattern) {
                    this.serviceRegistry.audioEngine.syncAllTracks(selectedPattern)
                    this.serviceRegistry.seq?.setBpm(selectedPattern.bpm)
                }
                // The song plays on while the user looks at another pattern.
                if (this.serviceRegistry.transport?.isRunning && !this.isSongMode) {
                    this.serviceRegistry.transport.tick = 0
                    this.serviceRegistry.transport.nextStepTime = this.serviceRegistry.audioCtx.currentTime
                }
            }
        })
        this.playbackEvents.on(EVENTS.PLAY_MODE_CHANGE, () => {
            this.syncPlaybackMode()
        })
        this.playbackEvents.on(EVENTS.NOTE_CHANGE, () => {
            if (this.serviceRegistry.audioEngine) {
                this.serviceRegistry.audioEngine.invalidateCache()
            }
        })
        this.playbackEvents.on(EVENTS.TRACK_PARAM_CHANGE, (track) => {
            if (this.serviceRegistry.audioEngine) {
                this.serviceRegistry.audioEngine.invalidateCache()
                this.serviceRegistry.audioEngine.syncTrack(track)
            }
        })
    }

    playSilentBuffer = () => {
        this.serviceRegistry.audioEngine?.playSilentBuffer()
    }

    start = async () => {
        if (this.#starting) {
            // If stop() was requested while start() was in-flight, honor it.
            this.#pendingStop = true
            return
        }
        this.#pendingStop = false
        this.#starting = true
        try {
            await this.#startInner()
            // If the user clicked stop while we were starting, honor it now.
            if (this.#pendingStop) {
                this.#pendingStop = false
                this.stop()
            }
        } catch (error) {
            logger.error('Sequencer', 'Sequencer::start: unexpected error', error)
        } finally {
            this.#starting = false
        }
    }

    #startInner = async () => {
        try {
            await this.serviceRegistry.resourcesLoader.ensureResourcesLoaded()
            this.playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
        } catch (error) {
            logger.error('Sequencer', 'Sequencer::start: Failed to load resources', error)
            showToast('Failed to load audio resources', 'error')
            return
        }

        const selectedPattern = this.appState.selectedPattern
        if (!selectedPattern) {
            logger.warn('Sequencer', 'Sequencer::start: No selected pattern')
            showToast('No pattern selected', 'warning')
            return
        }

        // Ensure transport has the current audioCtx (created in toggleStartStop)
        if (!this.serviceRegistry.audioCtx) {
            logger.warn('Sequencer', 'Sequencer::start: No audioCtx available')
            showToast('Audio not available', 'error')
            return
        }
        this.ensureTransport()
        // The tempo belongs to the play mode: the arrangement runs at its own bpm,
        // a pattern loops at the pattern's. Offline export deliberately keeps the
        // pattern's own bpm so a render never depends on the mode switch.
        const bpm = this.currentPlaybackTempo() ?? selectedPattern.bpm
        this.serviceRegistry.transport.setBpm(bpm)
        this.#anchoredSongMode = this.isSongMode
        const autoAssign = await this.serviceRegistry.getAutoAssign()
        // A song sounds every pattern its clips reference, not only the selected
        // one. In pattern mode the selected pattern is the one that gets its
        // tracks assigned; here the others would keep sampleId 'NOT_DEFINED'
        // and play nothing at all.
        for (const pattern of this.patternsToPlay(selectedPattern)) {
            await autoAssign.autoAssignSounds(pattern)
        }
        this.serviceRegistry.flatNotes.applyFlatNotes(selectedPattern)

        this.ensureAudioEngine()
        // The auto-assign above mutates track.sampleId in place, on the very
        // track objects the flat-note and playback caches hold: their
        // ref/version keys would still see them as unchanged, so the caches
        // must be dropped explicitly or the pre-assignment sound keeps playing.
        this.serviceRegistry.audioEngine.invalidateCache()
        await this.serviceRegistry.audioEngine.start(selectedPattern)
        // The strips derive their delay times from the bpm, so they must follow
        // the tempo the transport was just given.
        this.serviceRegistry.audioEngine.setBpm(bpm)
        this.serviceRegistry.transport.start()
        // An arrangement plays from the cursor the user aimed with the ruler. A
        // pattern has no measures, so it always starts from its own zero: a song
        // measure would land mid-pattern.
        this.#applySongCursor()
        // the mode may have been switched while the sounds were loading
        this.syncPlaybackMode()
        this.#stallDetector = new StallDetector({
            audioCtx: this.serviceRegistry.audioCtx,
            transport: this.serviceRegistry.transport,
        })
        this.#stallDetector.start()
        this.playbackEvents.emit(EVENTS.PLAYBACK_START)
    }

    stop = () => {
        this.#stallDetector?.stop()
        this.#stallDetector = null
        this.serviceRegistry.transport?.stop()
        this.playbackEvents.emit(EVENTS.PLAYBACK_STOP)
        if (this.serviceRegistry.audioEngine) {
            this.serviceRegistry.audioEngine.stop()
        }
    }

    toggleStartStop = () => {
        // Trigger lazy AudioContext creation synchronously inside the user
        // gesture handler so that resume() is allowed by the browser.
        if (!this.serviceRegistry.audioCtx) {
            try {
                this.serviceRegistry.audioCtx = this.serviceRegistry.resourcesLoader.audioCtx
            } catch (err) {
                logger.error('Sequencer', 'Sequencer::toggleStartStop: Failed to create AudioContext', err)
                showToast('Audio initialization failed', 'error')
                return
            }
        }

        // Resume audio context on user interaction (spacebar/click)
        if (this.serviceRegistry.audioCtx && this.serviceRegistry.audioCtx.state === 'suspended') {
            this.serviceRegistry.audioCtx.resume().catch((err) => {
                logger.error('Sequencer', 'Sequencer::toggleStartStop: Failed to resume AudioContext', err)
            })
        }

        if (this.isRunning === false) {
            this.start()
        } else {
            this.stop()
        }
    }

    /**
     * Aim the arrangement cursor at a measure — the DAW gesture of clicking the
     * ruler to move the playhead.
     *
     * The cursor is what the next play starts from; while the song already plays
     * it is also jumped to at once, so playback follows the click. A pattern
     * playing plays on.
     *
     * @param {number} measure 0-based measure
     */
    setSongCursor = (measure) => {
        this.#songCursorMeasure = Math.max(0, Math.floor(Number(measure) || 0))
        this.#applySongCursor()
    }

    get songLoop() {
        return this.#loopedSong === this.#selectedSong ? this.#songLoop : null
    }

    /**
     * Set the stretch of the song that plays over and over: a way to listen, not
     * part of the song. The song playing elsewhere goes into it when it gets there.
     * @param {SongLoop|null} loop
     */
    setSongLoop = (loop) => {
        this.#songLoop = loop && loop.end > loop.first ? { ...loop } : null
        this.#loopedSong = this.#selectedSong
    }

    /** From the end of the loop back to its start. @param {number} tick @returns {number} */
    #loopSong = (tick) => {
        // Runs at every tick
        const loop = this.songLoop
        if (!loop?.isOn || !this.isSongMode) return tick
        const first = measureToTick(loop.first, TICK)
        const end = measureToTick(loop.end, TICK)
        const total = measureToTick(songLengthMeasures(this.#selectedSong), TICK)
        // the song may be on a later round, and a loop up to its end meets its start
        const position = total > 0 ? (tick - 1) % total : tick - 1
        return position + 1 === end ? first : tick
    }

    /**
     * Put the running transport on the cursor.
     *
     * Re-anchored on the audio clock, so the measure jumped to sounds right away
     * instead of after whatever the scheduler had already queued.
     * @returns {boolean} false when no song is playing, so nothing is aimed
     */
    #applySongCursor = () => {
        const transport = this.serviceRegistry.transport
        if (!transport?.isRunning || !this.isSongMode) return false
        transport.tick = measureToTick(this.#songCursorMeasure, TICK)
        transport.nextStepTime = this.serviceRegistry.audioCtx?.currentTime ?? 0
        this.serviceRegistry.audioEngine?.invalidateCache()
        return true
    }

    /**
     * Patterns that need sounds assigned before the transport runs: the selected
     * one in pattern mode, the whole arrangement in song mode.
     * @param {import('../model/pattern_schema.js').Pattern} selectedPattern
     * @returns {import('../model/pattern_schema.js').Pattern[]}
     */
    patternsToPlay = (selectedPattern) => {
        if (!this.isSongMode) return [selectedPattern]
        const patterns = songPatterns(this.#selectedSong, this.appState.patterns)
        return patterns.length ? patterns : [selectedPattern]
    }

    /** Tempo of the arrangement when a song is selected and being played. */
    currentSongTempo = () => {
        const song = this.#selectedSong
        return song ? songTempo(song, this.#patternsById) : null
    }

    #songSources = () => resolveSongSources(this.#selectedSong, this.#patternsById, this.tick, TICK)

    /**
     * Where the playhead is inside the selected pattern, in ticks: null while
     * the song plays other patterns than this one.
     * @returns {number|null}
     */
    selectedPatternTick = () => {
        const pattern = this.appState.selectedPattern
        if (!pattern) return null
        if (!this.isSongMode) return this.tick % (TICK * (pattern.beatCount ?? 4))
        return this.#songSources().find((source) => source.pattern === pattern)?.localStep ?? null
    }

    /**
     * The pattern the song is playing now, the selected one first when it is
     * among them.
     * @returns {number} its index, -1 when no song plays or on an empty measure
     */
    heardSongPatternIdx = () => {
        if (!this.isRunning || !this.isSongMode) return -1
        const heard = this.#songSources().map((source) => source.pattern)
        const pattern = heard.find((p) => p === this.appState.selectedPattern) ?? heard[0]
        return this.appState.patterns.indexOf(pattern)
    }

    /**
     * The tempo of the play mode: the arrangement's own bpm in song mode, the
     * selected pattern's in pattern mode, whatever view is open.
     * @returns {number|null}
     */
    currentPlaybackTempo = () => {
        const patternBpm = this.appState.selectedPattern?.bpm ?? null
        if (!this.isSongMode) return patternBpm
        return this.currentSongTempo() ?? patternBpm
    }

    /**
     * Re-anchor the transport when the playback mode (pattern vs song) changes:
     * a switch between the two modes mid-playback must start the new mode from
     * its own start (the cursor for a song), not continue a stale tick count.
     */
    syncPlaybackMode = () => {
        const transport = this.serviceRegistry.transport
        if (!transport?.isRunning) return
        const songMode = this.isSongMode
        if (songMode === this.#anchoredSongMode) return
        this.#anchoredSongMode = songMode
        transport.tick = 0
        transport.nextStepTime = this.serviceRegistry.audioCtx.currentTime
        this.applyTempo()
        this.serviceRegistry.audioEngine?.invalidateCache()
        if (songMode) {
            this.#applySongCursor()
            void this.prepareSong()
        }
    }

    /** Gives the tracks of the song the sounds they miss: one never played has none to export. */
    assignSongSounds = async () => {
        const autoAssign = await this.serviceRegistry.getAutoAssign()
        for (const pattern of songPatterns(this.#selectedSong, this.appState.patterns)) {
            await autoAssign.autoAssignSounds(pattern)
        }
    }

    /**
     * Give the song's patterns what start() gives them, when the song takes over
     * from a pattern already playing, or gets one more as it plays: a sound per
     * track, and its strip.
     */
    prepareSong = async () => {
        if (!this.isRunning || !this.isSongMode) return
        try {
            const autoAssign = await this.serviceRegistry.getAutoAssign()
            for (const pattern of this.patternsToPlay(this.appState.selectedPattern)) {
                await autoAssign.autoAssignSounds(pattern)
                await this.serviceRegistry.audioEngine?.syncAllTracks(pattern)
            }
            this.serviceRegistry.audioEngine?.invalidateCache()
        } catch (error) {
            logger.error('Sequencer', 'Sequencer::prepareSong failed', error)
            showToast('Failed to prepare the song', 'error')
        }
    }

    /** Run the transport and the strips at the tempo of the play mode. */
    applyTempo = () => {
        const bpm = this.currentPlaybackTempo()
        if (bpm == null) return
        this.serviceRegistry.transport?.setBpm(bpm)
        this.serviceRegistry.audioEngine?.setBpm(bpm)
    }

    /** Set the selected pattern's bpm; a song playing keeps its own tempo. */
    setBpm = (bpm) => {
        const selectedPattern = this.appState.selectedPattern
        if (selectedPattern) selectedPattern.bpm = bpm
        this.applyTempo()
    }

    /** The tempo keys: the tempo of what the mode switch chose, as one undo step while a key is held. */
    setTempo = (bpm) => {
        const { cmd } = this.serviceRegistry
        const pattern = this.appState.selectedPattern
        if (this.isSongMode) cmd.editSong('Set song tempo', (song) => (song.bpm = bpm), { coalesce: true })
        else if (pattern) cmd.setPatternBpm(pattern, bpm, { coalesce: true })
        this.applyTempo()
    }

    /** Plays one note of a track at once, the track's own sound when none is given. */
    simpleBeep = async (trackIdx, note = null) => {
        if (!(await this.#wakeAudio())) return
        this.ensureTransport()
        this.ensureAudioEngine()
        const pattern = this.appState.selectedPattern
        const track = getTracksArray(pattern)[trackIdx]
        if (!track || !(await this.#ensureSound(track))) return
        await this.serviceRegistry.audioEngine?.simpleBeep(trackIdx, note)
    }

    /** Makes the audio context if there is none yet, and gets it running. @returns {Promise<boolean>} whether there is one */
    async #wakeAudio() {
        const { serviceRegistry } = this
        serviceRegistry.audioCtx ??= serviceRegistry.resourcesLoader?.audioCtx ?? null
        try {
            if (!serviceRegistry.audioCtx && typeof window !== 'undefined') {
                const win = /** @type {Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext }} */ (
                    window
                )
                serviceRegistry.audioCtx = new (win.AudioContext ?? win.webkitAudioContext)()
            }
            if (serviceRegistry.audioCtx?.state === 'suspended') await serviceRegistry.audioCtx.resume()
        } catch (err) {
            // the browser may refuse until the user touches the page: the next note tries again
            logger.warn('Sequencer', 'audio could not be woken', err)
        }
        return Boolean(serviceRegistry.audioCtx)
    }

    /** Gives a sound to a track that has none. @returns {Promise<boolean>} false when the sounds could not be loaded */
    async #ensureSound(track) {
        const hasSample = track.sampleId && track.sampleId !== 'NOT_DEFINED'
        if (hasSample || track.useSoftSynth) return true
        try {
            await this.serviceRegistry.resourcesLoader.ensureResourcesLoaded()
        } catch (e) {
            logger.error('Sequencer', 'simpleBeep: resources not loaded', e)
            return false
        }
        const autoAssign = await this.serviceRegistry.getAutoAssign()
        autoAssign.autoAssignTrackSounds(track)
        return true
    }
}
