import { clamp } from '../../core/numbers.js'
import { getTracksArray } from '../../core/tracks.js'
import { appState } from '../../state/app_state.js'
import { logger } from '../../core/logger.js'
import { reportUserError } from '../../core/notify.js'
import { TRACK_DEFAULTS, TRACK_VALUE_RANGES } from '../../model/track_schema.js'
import NoteCommands from './note_commands.js'
import TrackCommands from './track_commands.js'
import PatternCommands from './pattern_commands.js'
import SongCommands from './song_commands.js'
import SelectionCommands from './selection_commands.js'
import { captureKeys, captureState, isSameState, restoreKeys, restoreState } from './state_snapshot.js'

/**
 * Host contract consumed by the command sub-modules in ./*_commands.js.
 * Each sub-module class receives the Commander instance as `host` and may
 * only reach the outside world through these members.
 *
 * @typedef {Object} CommanderHost
 * @property {(command: object) => void} record - record a reversible command
 * @property {(desc: string, fn: Function, params?: Record<string, unknown>|null) => any} recordTransaction - run several commands as one undo step
 * @property {() => void} persist - persist patterns to storage
 * @property {(obj: object) => number} coalesceId - stable id for coalesce keys
 * @property {(track: import('../../model/track_schema.js').Track) => void} incrementPatternVersionByTrack - bump owning pattern version
 * @property {(name?: string) => import('../../model/pattern_schema.js').Pattern} addPattern - cross-module (patterns)
 * @property {(pattern: import('../../model/pattern_schema.js').Pattern, type: string, stepsPerBeat?: number) => import('../../model/track_schema.js').Track} addTrack - cross-module (tracks)
 * @property {(track: import('../../model/track_schema.js').Track, beat: number, beatStep: number, pitch?: number) => import('../../core/note_schema.js').Note} addNote - cross-module (notes)
 */

/**
 * @typedef {import('../../model/track_schema.js').Track} Track
 * @typedef {import('../../model/pattern_schema.js').Pattern} Pattern
 */

/** What a transaction can change: the song and what is selected in it. */
const TRANSACTION_KEYS = ['patterns', 'songs', 'songInfos', 'selectedPatternIdx', 'selectedTrackIdx', 'selectedSongIdx']

export default class Commander {
    static TAG = 'Commander'
    static #TRACK_KEY_SET = new Set(Object.keys(TRACK_DEFAULTS))
    static TRACK_VALUE_RANGES = TRACK_VALUE_RANGES

    /**
     * Names of the methods supplied by the ./*_commands.js sub-modules.
     * Guarded by tests/cmd_mixin_contract.test.js: every entry must stay an
     * own, spread-safe function property of each Commander instance.
     */
    static MIXIN_METHODS = [
        'deleteNote',
        'addNote',
        'updateNote',
        'pasteStepNotes',
        'addTrack',
        'removeTrack',
        'pasteTrack',
        'createTrack',
        'setStepsPerBeat',
        'incrStepsPerBeat',
        'decrLoopPoint',
        'cleanPattern',
        'cleanTrack',
        'compactTrack',
        'randomizeTrack',
        'changeTrackSound',
        'changeTrackName',
        'getSampleIdFromUrl',
        'addPattern',
        'removePattern',
        'renamePattern',
        'getPatternByName',
        'setPatternBpm',
        'setPatternBeatCount',
        'refreshPatternId',
        'setPatternDescription',
        'importPatternFromJson',
        'createPattern',
        'addSongClip',
        'removeSongClips',
        'addPatternAtMeasure',
        'repeatPatternAtMeasure',
        'removePatternAtMeasure',
        'removePatternClips',
        'editSong',
        'addSong',
        'removeSong',
        'setSelectedSongIdx',
        'setSelectedDrumkitIdx',
        'autoAssignSoundsForNewDrumkit',
        'setSelectedPatternIdx',
        'setSelectedTrackIdx',
        'setCurrentPage',
        'resetPage',
        'setCurrentView',
        'setPlayMode',
        'toggleShowVus',
    ]

    #history
    #persistPatterns
    #registry
    /** How many withSuppressedRecord() calls are running. */
    #suppressDepth = 0
    /** The open transaction; transactions that overlap it are part of it. */
    #transaction = null
    #genSnapshot = null
    #coalesceIds = new WeakMap()
    #coalesceSeq = 1
    #notes
    #tracks
    #patterns
    #songs
    #selection

    constructor({ history = null, persistPatterns = null, registry = null } = {}) {
        this.#history = history
        this.#persistPatterns = persistPatterns
        this.#registry = registry

        this.#notes = new NoteCommands(this)
        this.#tracks = new TrackCommands(this)
        this.#patterns = new PatternCommands(this)
        this.#songs = new SongCommands(this)
        this.#selection = new SelectionCommands({ registry: this.#registry })

        // Own-property arrow delegates: every MIXIN_METHODS entry must be an
        // own enumerable function so {...cmd} copies keep driving THIS instance.
        this.deleteNote = (...args) => this.#notes.deleteNote(...args)
        this.addNote = (...args) => this.#notes.addNote(...args)
        this.updateNote = (...args) => /** @type {Function} */ (this.#notes.updateNote)(...args)
        this.pasteStepNotes = (...args) => this.#notes.pasteStepNotes(...args)
        this.addTrack = (...args) => this.#tracks.addTrack(...args)
        this.removeTrack = (...args) => this.#tracks.removeTrack(...args)
        this.pasteTrack = (...args) => this.#tracks.pasteTrack(...args)
        this.createTrack = (...args) => this.#tracks.createTrack(...args)
        this.setStepsPerBeat = (...args) => /** @type {Function} */ (this.#tracks.setStepsPerBeat)(...args)
        this.incrStepsPerBeat = (...args) => this.#tracks.incrStepsPerBeat(...args)
        this.decrLoopPoint = (...args) => this.#tracks.decrLoopPoint(...args)
        this.cleanPattern = (...args) => this.#tracks.cleanPattern(...args)
        this.cleanTrack = (...args) => this.#tracks.cleanTrack(...args)
        this.compactTrack = (...args) => this.#tracks.compactTrack(...args)
        this.randomizeTrack = (...args) => this.#tracks.randomizeTrack(...args)
        this.changeTrackSound = (...args) => this.#tracks.changeTrackSound(...args)
        this.changeTrackName = (...args) => this.#tracks.changeTrackName(...args)
        this.getSampleIdFromUrl = (...args) => this.#tracks.getSampleIdFromUrl(...args)
        this.addPattern = (...args) => this.#patterns.addPattern(...args)
        this.removePattern = (...args) => this.#patterns.removePattern(...args)
        this.renamePattern = (...args) => this.#patterns.renamePattern(...args)
        this.getPatternByName = (...args) => this.#patterns.getPatternByName(...args)
        this.setPatternBpm = (...args) => this.#patterns.setPatternBpm(...args)
        this.setPatternBeatCount = (...args) => /** @type {Function} */ (this.#patterns.setPatternBeatCount)(...args)
        this.refreshPatternId = (...args) => /** @type {Function} */ (this.#patterns.refreshPatternId)(...args)
        this.setPatternDescription = (...args) => this.#patterns.setPatternDescription(...args)
        this.importPatternFromJson = (...args) => this.#patterns.importPatternFromJson(...args)
        this.createPattern = (...args) => this.#patterns.createPattern(...args)
        this.addSongClip = (...args) => /** @type {Function} */ (this.#songs.addSongClip)(...args)
        this.removeSongClips = (...args) => /** @type {Function} */ (this.#songs.removeSongClips)(...args)
        this.addPatternAtMeasure = (...args) => /** @type {Function} */ (this.#songs.addPatternAtMeasure)(...args)
        this.repeatPatternAtMeasure = (...args) => /** @type {Function} */ (this.#songs.repeatPatternAtMeasure)(...args)
        this.removePatternAtMeasure = (...args) => /** @type {Function} */ (this.#songs.removePatternAtMeasure)(...args)
        this.removePatternClips = (...args) => /** @type {Function} */ (this.#songs.removePatternClips)(...args)
        this.editSong = (...args) => /** @type {Function} */ (this.#songs.editSong)(...args)
        this.addSong = (...args) => this.#songs.addSong(...args)
        this.removeSong = (...args) => this.#songs.removeSong(...args)
        this.setSelectedSongIdx = (...args) => /** @type {Function} */ (this.#songs.setSelectedSongIdx)(...args)
        this.setSelectedDrumkitIdx = (...args) => this.#selection.setSelectedDrumkitIdx(...args)
        this.autoAssignSoundsForNewDrumkit = (...args) =>
            /** @type {Function} */ (this.#selection.autoAssignSoundsForNewDrumkit)(...args)
        this.setSelectedPatternIdx = (...args) => this.#selection.setSelectedPatternIdx(...args)
        this.setSelectedTrackIdx = (...args) => this.#selection.setSelectedTrackIdx(...args)
        this.setCurrentPage = (...args) => this.#selection.setCurrentPage(...args)
        this.resetPage = (...args) => /** @type {Function} */ (this.#selection.resetPage)(...args)
        this.setCurrentView = (...args) => this.#selection.setCurrentView(...args)
        this.setPlayMode = (...args) => this.#selection.setPlayMode(...args)
        this.toggleShowVus = (...args) => /** @type {Function} */ (this.#selection.toggleShowVus)(...args)
    }

    getHistory() {
        return this.#history
    }

    /**
     * Record a reversible command.
     * @param {object} command
     * @param {Function} [command.execute] - re-applies the change (redo)
     * @param {Function} [command.undo] - reverts the change
     * @param {string} [command.desc] - human-readable label (toolbar tooltips)
     * @param {string} [command.coalesceKey] - same key within the coalesce
     *   window merges with the previous entry (one undo step per gesture)
     * @param {Record<string, unknown>} [command.params] - parameter snapshot shown in the
     *   undo/redo report toast (key → value)
     * @param {Record<string, unknown>} [command.prev] - values the undo restores, for the
     *   "new → old" arrows in the report toast
     *
     * The change is ALREADY applied when record() is called — execute only
     * replays it on redo. A missing execute degrades to "undo works, redo is
     * blocked loudly" (never a silent no-op that corrupts the stack).
     */
    record({ execute, undo, desc = '', coalesceKey, params, prev } = {}) {
        if (this.#suppressDepth > 0 || this.#transaction || this.#genSnapshot) return
        if (typeof undo !== 'function') {
            logger.error('Commander', 'record skipped: missing undo closure', desc)
            return
        }
        const history = this.getHistory()
        if (!history) return
        if (typeof execute !== 'function') {
            logger.error('Commander', 'record: missing execute closure — redo unavailable', desc)
        }
        history.record({
            execute: typeof execute === 'function' ? execute : null,
            undo,
            meta: { desc, params: params ?? null, prev: prev ?? null },
            coalesceKey,
        })
    }

    /**
     * Stable identity for a mutable object (note, track, …) used to build
     * coalesce keys: continuous UI gestures must never merge edits belonging
     * to two different objects.
     * @param {object} obj
     * @returns {number} id unique for the lifetime of obj
     */
    coalesceId(obj) {
        let id = this.#coalesceIds.get(obj)
        if (id === undefined) {
            id = this.#coalesceSeq++
            this.#coalesceIds.set(obj, id)
        }
        return id
    }

    /**
     * Run fn with history recording suppressed (previous state restored even
     * on throw) — used by loadSong() so boot does not fill the undo stack.
     */
    withSuppressedRecord(fn) {
        this.#suppressDepth++
        try {
            return fn()
        } finally {
            this.#suppressDepth--
        }
    }

    /**
     * Run fn as ONE undoable history entry: inner cmd.record calls are
     * suppressed and a single before/after snapshot command is recorded
     * instead (used by MIDI/JSON/song imports).
     *
     * Async-aware: when fn returns a thenable the "after" snapshot is taken
     * after it settles. It used to be taken immediately, so a transaction whose
     * body awaits (song load → setSelectedPatternIdx → auto-assign) recorded a
     * redo state missing everything the async tail had written. Whatever is
     * recorded meanwhile, by the body or by an overlapping transaction, belongs
     * to the same entry: the snapshots cover it.
     *
     * @param {string} desc - history label
     * @param {Function} fn - action to run (may return a promise)
     * @param {Record<string, unknown>|null} [params] - parameter snapshot for the undo/redo report toast
     * @returns {any} fn's return value, or a promise of it when fn is async
     *   (partial mutations are still recorded if it throws)
     */
    recordTransaction(desc, fn, params = null) {
        this.#transaction ??= { desc, params, before: captureKeys(appState, TRANSACTION_KEYS), openCount: 0 }
        this.#transaction.openCount++

        let result
        try {
            result = fn()
        } catch (err) {
            this.#closeTransaction()
            throw err
        }
        if (typeof result?.then === 'function') return result.finally(() => this.#closeTransaction())

        this.#closeTransaction()
        return result
    }

    /** Records the open transaction once its last body has settled. */
    #closeTransaction() {
        const transaction = this.#transaction
        if (--transaction.openCount > 0) return
        this.#transaction = null
        const { desc, params, before } = transaction
        const after = captureKeys(appState, TRANSACTION_KEYS)
        if (TRANSACTION_KEYS.every((key) => isSameState(before.get(key), after.get(key)))) return
        this.record({
            desc,
            params,
            execute: () => this.#restoreState(after),
            undo: () => this.#restoreState(before),
        })
    }

    #restoreState(snapshots) {
        restoreKeys(appState, snapshots)
        const { patterns, songs } = appState
        const clampIdx = (idx, list) => clamp(idx ?? 0, 0, Math.max(0, (list?.length ?? 0) - 1))
        appState.selectedPatternIdx = clampIdx(appState.selectedPatternIdx, patterns)
        appState.selectedTrackIdx = clampIdx(appState.selectedTrackIdx, getTracksArray(appState.selectedPattern ?? {}))
        appState.selectedSongIdx = clampIdx(appState.selectedSongIdx, songs)
        for (const pattern of patterns) this.#bumpRevision(pattern)
        this.persist()
    }

    /** Tells the caches that the pattern changed. */
    #bumpRevision(pattern) {
        pattern._revision = (pattern._revision ?? 0) + 1
    }

    persist = () => {
        if (this.#persistPatterns) {
            this.#persistPatterns()
        }
    }

    incrementPatternVersionByTrack(track) {
        for (const pattern of appState.patterns) {
            if (getTracksArray(pattern).includes(track)) {
                this.#bumpRevision(pattern)
                break
            }
        }
    }

    /**
     * Apply a partial track update (known keys only, range-clamped), persist
     * and record one undoable entry.
     * @param {Track} track
     * @param {Record<string, unknown>} updates - key → value (unknown/derived keys skipped)
     * @param {object} [opts]
     * @param {string} [opts.desc] - history label (defaults to "Update <name>")
     * @param {boolean} [opts.coalesce] - merge rapid same-key updates of this
     *   track into ONE undo step (slider/knob drags)
     * @returns {Track} the track
     */
    updateTrack = (track, updates, { desc, coalesce = false } = {}) => {
        if (!track || !updates || typeof updates !== 'object') {
            return track
        }

        const oldValues = {}
        const newValues = {}
        let changed = false
        for (const [k, v] of Object.entries(updates)) {
            if (!Commander.#TRACK_KEY_SET.has(k)) continue
            // A non-finite number would survive the clamp below (it is skipped)
            // and then be written + persisted + recorded as an undo step:
            // NaN !== NaN always reports a change, so reject it outright.
            if (typeof v === 'number' && !Number.isFinite(v)) {
                reportUserError('Commander.updateTrack.nonFinite', `Ignored a non-finite value for "${k}"`, {
                    cause: new Error(`updateTrack: ${k}=${v}`),
                })
                continue
            }
            let clamped = v
            const range = TRACK_VALUE_RANGES[k]
            if (range && typeof v === 'number') {
                clamped = clamp(v, range.min, range.max)
            }
            if (track[k] !== clamped) {
                oldValues[k] = track[k]
                newValues[k] = clamped
                track[k] = clamped
                changed = true
            }
        }

        if (changed) {
            const applyValues = (values) => {
                for (const [k, v] of Object.entries(values)) {
                    track[k] = v
                }
                this.incrementPatternVersionByTrack(track)
                this.persist()
            }
            const coalesceKey = coalesce
                ? `track:${this.coalesceId(track)}:${Object.keys(newValues).sort().join(',')}`
                : undefined
            applyValues(newValues)
            this.record({
                desc: desc ?? `Update ${track.name}`,
                coalesceKey,
                params: { track: track.name, ...newValues },
                prev: { ...oldValues },
                execute: () => applyValues(newValues),
                undo: () => applyValues(oldValues),
            })
        }

        return track
    }

    /**
     * Open a generation transaction. Returns false when one is already open:
     * #genSnapshot is a single slot, so a second concurrent generation used to
     * overwrite it — the first commit then recorded the half-generated state
     * and the second commit silently did nothing (corrupted undo stack).
     * @param {Pattern} pattern
     * @returns {boolean} true when the transaction was opened
     */
    beginGenerationUndo = (pattern) => {
        if (this.#genSnapshot) {
            reportUserError('Commander.generation.busy', 'A generation is already running — try again in a moment', {
                once: false,
            })
            return false
        }
        this.#genSnapshot = { pattern, before: captureState(pattern) }
        return true
    }

    commitGenerationUndo = (desc = 'Generate pattern') => {
        if (!this.#genSnapshot) {
            reportUserError('Commander.generation.orphanCommit', 'Generation undo was not open', { once: false })
            return
        }
        const { pattern, before } = this.#genSnapshot
        this.#genSnapshot = null

        const after = captureState(pattern)
        const applySnapshot = (snapshot) => {
            restoreState(snapshot)
            this.#bumpRevision(pattern)
            this.persist()
        }
        this.record({
            desc,
            params: { pattern: pattern.name ?? '' },
            execute: () => applySnapshot(after),
            undo: () => applySnapshot(before),
        })
    }

    /** Abort a generation transaction without recording. Safe to call anytime. */
    cancelGenerationUndo = () => {
        this.#genSnapshot = null
    }
}
