import { appState } from '../../state/app_state.js'
import Defaults from '../../patterns/defaults.js'
import { importPatternFromJson } from './pattern_import.js'
import { logger } from '../../core/logger.js'
import { MAX_BEATS } from '../../core/constants.js'
import { getTracksArray } from '../../core/tracks.js'
import { PATTERN_DEFAULTS } from '../../model/pattern_schema.js'
import { ensurePatternId } from '../../model/song_schema.js'

/**
 * @typedef {import('../../model/pattern_schema.js').Pattern} Pattern
 * @typedef {import('../../model/track_schema.js').Track} Track
 */

/**
 * Pattern commands — sub-module of the Commander (see CommanderHost in ./commander.js).
 */
export default class PatternCommands {
    #host

    /** @param {import('./commander.js').CommanderHost} host */
    constructor(host) {
        this.#host = host
    }

    /** Ids already used by the library, so a new pattern cannot collide. */
    /** @returns {Set<string>} */
    #takenIds() {
        return new Set(appState.patterns.map((p) => p?.id).filter(Boolean))
    }

    /**
     * Give `pattern` a fresh, non-colliding id, replacing whatever it carries.
     * Needed after a clone: copying a pattern field-by-field also copies its id,
     * and two patterns sharing one would make every arrangement reference
     * ambiguous.
     * @param {{ id?: string, name?: string }} pattern
     * @returns {string} the new id
     */
    refreshPatternId(pattern) {
        pattern.id = ''
        return ensurePatternId(pattern, this.#takenIds())
    }

    /** Takes a pattern out; the selected one stays selected, wherever it moves. @param {Pattern} pattern */
    #takeOut(pattern) {
        const idx = appState.patterns.indexOf(pattern)
        if (idx < 0) return
        appState.patterns.splice(idx, 1)
        const lastIdx = Math.max(0, appState.patterns.length - 1)
        const selectedIdx = appState.selectedPatternIdx
        appState.selectedPatternIdx = Math.min(idx < selectedIdx ? selectedIdx - 1 : selectedIdx, lastIdx)
        this.#host.persist()
    }

    /** Puts a pattern back; the selected one stays selected. @param {Pattern} pattern @param {number} idx */
    #putBack(pattern, idx) {
        if (appState.patterns.includes(pattern)) return
        const at = Math.min(idx, appState.patterns.length)
        appState.patterns.splice(at, 0, pattern)
        if (at <= appState.selectedPatternIdx) appState.selectedPatternIdx++
        this.#host.persist()
    }

    /** @param {string} name @returns {Pattern} */
    addPattern(name) {
        const pattern = this.createPattern(name)
        const patternIdx = appState.patterns.length
        appState.patterns.push(pattern)
        this.#host.persist()
        this.#host.record({
            desc: `Add pattern "${pattern.name}"`,
            params: { pattern: pattern.name, index: patternIdx },
            execute: () => this.#putBack(pattern, patternIdx),
            undo: () => this.#takeOut(pattern),
        })
        return pattern
    }

    /** @param {number} idx */
    removePattern(idx) {
        if (appState.patterns.length <= 1) return false
        const removedPattern = appState.patterns[idx]
        const wasSelected = idx === appState.selectedPatternIdx
        this.#takeOut(removedPattern)
        this.#host.record({
            desc: `Remove pattern "${removedPattern.name}"`,
            params: { pattern: removedPattern.name, index: idx },
            execute: () => this.#takeOut(removedPattern),
            undo: () => {
                this.#putBack(removedPattern, idx)
                if (wasSelected) appState.selectedPatternIdx = appState.patterns.indexOf(removedPattern)
            },
        })
        return true
    }

    /** @param {number} idx @param {string} newName */
    renamePattern(idx, newName) {
        const pat = appState.patterns[idx]
        if (!pat) return
        const oldName = pat.name
        pat.name = String(newName ?? '').trim() || pat.name
        const appliedName = pat.name
        this.#host.persist()
        this.#host.record({
            desc: `Rename pattern → "${appliedName}"`,
            params: { pattern: appliedName, from: oldName },
            execute: () => {
                pat.name = appliedName
                this.#host.persist()
            },
            undo: () => {
                pat.name = oldName
                this.#host.persist()
            },
        })
    }

    /** @param {string} name @returns {Pattern|null} */
    getPatternByName(name) {
        const normalizedName = String(name ?? '')
            .trim()
            .toUpperCase()
        return appState.patterns.find((pattern) => pattern?.name?.toUpperCase() === normalizedName) ?? null
    }

    /**
     * @param {Pattern} pattern @param {number} bpm
     * @param {{coalesce?: boolean}} [opts] - `coalesce`: a key held down is one undo step
     */
    setPatternBpm(pattern, bpm, { coalesce = false } = {}) {
        const bpmValue = Number(bpm)
        const oldBpm = pattern.bpm
        if (!Number.isFinite(bpmValue) || bpmValue === 0) {
            logger.warn('Command', 'bpm NaN/0', bpm)
            pattern.bpm = Defaults.getPatternProp({}, 'bpm')
        } else {
            pattern.bpm = bpmValue
        }
        const appliedBpm = pattern.bpm
        this.#host.persist()
        this.#host.record({
            desc: `Set BPM → ${appliedBpm}`,
            coalesceKey: coalesce ? `bpm:${this.#host.coalesceId(pattern)}` : undefined,
            params: { bpm: appliedBpm },
            prev: { bpm: oldBpm },
            execute: () => {
                pattern.bpm = appliedBpm
                this.#host.persist()
            },
            undo: () => {
                pattern.bpm = oldBpm
                this.#host.persist()
            },
        })
        return pattern
    }

    /**
     * Set the pattern length in beats and resync every track: track beatCount
     * follow the pattern, loop points clamp to the new length.
     * @param {Pattern} pattern
     * @param {number} beatCount - target length in beats (1..MAX_BEATS)
     * @returns {Pattern} the pattern
     */
    /** @param {Pattern} pattern @param {number} beatCount */
    setPatternBeatCount(pattern, beatCount) {
        const requested = Math.round(Number(beatCount))
        const appliedBeatCount =
            Number.isFinite(requested) && requested >= 1 && requested <= MAX_BEATS
                ? requested
                : PATTERN_DEFAULTS.beatCount
        if (appliedBeatCount !== requested) {
            logger.warn('Command', 'beatCount out of bounds', beatCount, `→ ${appliedBeatCount}`)
        }

        const readTrackStates = () =>
            getTracksArray(pattern).map((track) => ({
                track,
                beatCount: track.beatCount,
                loopAtStep: track.loopAtStep,
            }))

        const oldBeatCount = pattern.beatCount
        const oldTrackStates = readTrackStates()

        const applyState = (beats, trackStates) => {
            pattern.beatCount = beats
            for (const { track, beatCount, loopAtStep } of trackStates) {
                track.beatCount = beatCount
                track.loopAtStep = loopAtStep
            }
            this.#host.persist()
        }

        const newTrackStates = getTracksArray(pattern).map((track) => {
            const maxSteps = appliedBeatCount * (track.stepsPerBeat ?? 4)
            if (track.loopAtStep > maxSteps) {
                track.loopAtStep = maxSteps
            }
            track.beatCount = appliedBeatCount
            return {
                track,
                beatCount: track.beatCount,
                loopAtStep: track.loopAtStep,
            }
        })
        pattern.beatCount = appliedBeatCount

        if (pattern.beatCount !== oldBeatCount) {
            this.#host.record({
                desc: `Set pattern length → ${appliedBeatCount} beats`,
                params: { pattern: pattern.name, beatCount: appliedBeatCount },
                prev: { beatCount: oldBeatCount },
                execute: () => applyState(appliedBeatCount, newTrackStates),
                undo: () => applyState(oldBeatCount, oldTrackStates),
            })
        }
        this.#host.persist()
        return pattern
    }

    /** @param {Pattern} pattern @param {string} description */
    setPatternDescription(pattern, description) {
        const oldDescription = pattern.description
        pattern.description = String(description ?? '')
        const appliedDescription = pattern.description
        this.#host.persist()
        this.#host.record({
            desc: `Set description on "${pattern.name}"`,
            params: { pattern: pattern.name, description: appliedDescription },
            prev: { description: oldDescription },
            execute: () => {
                pattern.description = appliedDescription
                this.#host.persist()
            },
            undo: () => {
                pattern.description = oldDescription
                this.#host.persist()
            },
        })
        return pattern
    }

    /** @param {Partial<import('../../model/pattern_schema.js').Pattern>} sourcePattern @returns {Pattern} */
    importPatternFromJson(sourcePattern) {
        const result = importPatternFromJson(
            sourcePattern,
            (name) => this.addPattern(name),
            (pattern, name) => this.#host.addTrack(pattern, name),
            (track, beat, beatStep, pitch) => this.#host.addNote(track, beat, beatStep, pitch),
        )
        this.#host.persist()
        return result
    }

    /** @param {string} name @returns {Pattern} */
    createPattern(name) {
        name ??= `NewPat_${appState.patterns.length}`
        // Explicit literal (not a PATTERN_DEFAULTS spread): the spread would
        // share the defaults' tracks array by reference, and freeze() is
        // shallow — a pushed track would mutate the defaults themselves.
        const pattern = { id: '', name, description: '', tags: [], tracks: [], bpm: 120, beatCount: 4 }
        ensurePatternId(pattern, this.#takenIds())
        return pattern
    }
}
