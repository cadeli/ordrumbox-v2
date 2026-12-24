import { TICK } from '../core/constants.js'
import { DRUM_TYPES, detectTrackType } from '../core/drum_taxonomy.js'
import { hasAnySolo, shouldTrackPlay } from '../core/tracks.js'
import FlatNote from '../model/flat_note.js'
import { BEATS_PER_MEASURE } from '../model/song_schema.js'

/** Name of each stutter -> length of the stretch it repeats, in ticks. */
const STUTTER_TICKS = { 1: TICK, '1/2': TICK / 2, '1/4': TICK / 4, '1/8': TICK / 8 }
export const STUTTERS = ['1', '1/2', '1/4', '1/8']

/** The drums a fill rolls: the first one heard. */
const FILL_TYPES = ['SNARE', 'CLAP', 'PERC', 'COWBELL', 'HAT', 'KICK']
const FILL_TICKS = TICK
/** 32nd notes, louder and louder. */
const FILL_HITS = 8
const FILL_VELOCITY = { from: 0.35, to: 1 }

/** What a break takes out. */
const LOW_END = new Set(['KICK', 'BASS'])
/** A clicked move that would last less than this goes on to the next measure. */
const SHORTEST_BREAK = 2 * TICK
const SHORTEST_STUTTER = TICK / 2

/**
 * @typedef {object} Cue
 * @property {string} move 'fill', 'break' or one of STUTTERS
 * @property {number} from first transport tick it is heard on
 * @property {number} until the tick it stops on, Infinity while held
 */

/**
 * The moves played by hand over the notes, on the beat and without touching the pattern;
 * those of the Rust app (`perform/trigger.rs`, `perform/stutter.rs`):
 *
 * - fill: a roll of the snare, else of another drum, on the last beat of the measure
 * - break: the kick and the bass out
 * - stutter: the last beat, or a fraction of it, again and again
 *
 * Held, a move stops where it can once let go; clicked, it goes on to the end of the
 * measure. The pattern plays on underneath and is found again where it would have been.
 */
export default class LiveMoves {
    /** @type {Cue[]} */
    #cues = []
    #tick = -1
    #loopTicks = BEATS_PER_MEASURE * TICK

    reset() {
        this.#cues = []
        this.#tick = -1
    }

    /**
     * Tells the tick about to play.
     * @param {number} tick transport tick
     * @param {number} loopTicks length of what loops: the pattern, or a measure of a song
     */
    advance(tick, loopTicks) {
        // the transport was sent elsewhere: what was planned there means nothing here
        if (Math.abs(tick - this.#tick) > TICK) this.reset()
        this.#tick = Math.max(this.#tick, tick)
        this.#loopTicks = loopTicks
        if (this.#cues.length > 0) this.#cues = this.#cues.filter(({ until }) => until > tick)
    }

    /** Starts a move, or stops the one still going after a click. @param {string} move */
    press(move) {
        const running = this.#cueOf(move)
        if (running) {
            this.#stopAt(running, this.#nextStart(move))
            return
        }
        if (move === 'fill') {
            let end = this.#measureEnd(this.#tick)
            while (end - FILL_TICKS <= this.#tick) end = this.#measureEnd(end)
            this.#cues.push({ move, from: end - FILL_TICKS, until: end })
            return
        }
        const from = this.#nextStart(move)
        if (move in STUTTER_TICKS) {
            for (const cue of [...this.#cues]) if (cue.move in STUTTER_TICKS) this.#stopAt(cue, from)
        }
        this.#cues.push({ move, from, until: Infinity })
    }

    /**
     * Lets a move go. One not heard yet counts as clicked, so that it is never lost.
     * @param {string} move
     * @param {boolean} [isClick]
     */
    release(move, isClick = false) {
        const cue = this.#cueOf(move)
        if (!cue || cue.until !== Infinity) return
        if (!isClick && this.#tick >= cue.from) {
            this.#stopAt(cue, this.#nextStart(move))
            return
        }
        const end = this.#measureEnd(cue.from)
        const shortest = move === 'break' ? SHORTEST_BREAK : SHORTEST_STUTTER
        cue.until = end - cue.from < shortest ? this.#measureEnd(end) : end
    }

    /** @param {string} move @returns {'off'|'armed'|'heard'} */
    stateOf(move) {
        const cue = this.#cueOf(move)
        if (!cue) return 'off'
        return this.#tick >= cue.from ? 'heard' : 'armed'
    }

    /** The tick whose notes are heard at `tick`: another one during a stutter. @param {number} tick */
    heardTick(tick) {
        const cue = this.#cues.find(({ move, from, until }) => move in STUTTER_TICKS && from <= tick && tick < until)
        if (!cue) return tick
        const length = STUTTER_TICKS[cue.move]
        return cue.from - length + ((tick - cue.from) % length)
    }

    /**
     * The notes to play at `tick` once the fill and the break have had their say.
     * @param {FlatNote[]} notes
     * @param {number} tick
     * @param {any[]} tracks the tracks of the pattern of these notes
     * @returns {FlatNote[]}
     */
    shape(notes, tick, tracks) {
        if (this.#cues.length === 0) return notes
        const typeOf = (note) => detectTrackType(note.track.name)
        const isOn = ({ from, until }) => from <= tick && tick < until
        let played = notes
        if (this.#cues.some((cue) => cue.move === 'break' && isOn(cue))) {
            played = played.filter((note) => !LOW_END.has(typeOf(note)))
        }
        const fill = this.#cues.find((cue) => cue.move === 'fill' && isOn(cue))
        const rolled = fill && rolledTrack(tracks)
        if (!rolled) return played
        played = played.filter((note) => !DRUM_TYPES.has(typeOf(note)))
        const hit = (tick - fill.from) / (FILL_TICKS / FILL_HITS)
        return Number.isInteger(hit) ? [...played, rollNote(rolled, tick, hit)] : played
    }

    /** @param {string} move */
    #cueOf(move) {
        return this.#cues.find((cue) => cue.move === move && cue.until > this.#tick)
    }

    /** @param {Cue} cue @param {number} until */
    #stopAt(cue, until) {
        cue.until = Math.min(cue.until, until)
        if (cue.until <= cue.from) this.#cues = this.#cues.filter((other) => other !== cue)
    }

    /** The next tick a move can start or stop on: a beat, or the grid of the stutter. @param {string} move */
    #nextStart(move) {
        const grid = STUTTER_TICKS[move] ?? TICK
        return (Math.floor(this.#tick / grid) + 1) * grid
    }

    /** End of the measure `tick` is in, cut short by the end of the loop. @param {number} tick */
    #measureEnd(tick) {
        const at = Math.max(0, tick)
        const loopStart = Math.floor(at / this.#loopTicks) * this.#loopTicks
        const measureTicks = BEATS_PER_MEASURE * TICK
        const end = (Math.floor((at - loopStart) / measureTicks) + 1) * measureTicks
        return loopStart + Math.min(end, this.#loopTicks)
    }
}

/** The track a fill rolls: one that is heard. @param {any[]} tracks */
function rolledTrack(tracks) {
    const anySolo = hasAnySolo(tracks)
    const heard = tracks.filter((track) => track.notes?.length > 0 && shouldTrackPlay(track, anySolo))
    for (const type of FILL_TYPES) {
        const track = heard.find(({ name }) => detectTrackType(name) === type)
        if (track) return track
    }
    return null
}

/** @param {any} track @param {number} tick @param {number} hit */
function rollNote(track, tick, hit) {
    const { from, to } = FILL_VELOCITY
    return new FlatNote(tick, track, {
        beat: Math.floor(tick / TICK) % (track.beatCount ?? BEATS_PER_MEASURE),
        // on the beat for the swing too, which would pull the hits apart
        beatStep: 0,
        velocity: from + ((to - from) * hit) / (FILL_HITS - 1),
        pitch: 0,
        pan: 0,
        every: 1,
        prob: 1,
        retriggerCount: 1,
    })
}
