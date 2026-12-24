// src/patterns/song_energy.js
//
// The energy of a clip: how much harder or softer than written its pattern plays
// there. The pattern keeps its notes; what a pass of it plays changes, the same way
// every time (nothing is drawn). Port of `song/energy.rs` of the Rust app.

import { TICK } from '../core/constants.js'
import { DRUM_TYPES, detectTrackType } from '../core/drum_taxonomy.js'
import { clamp } from '../core/numbers.js'
import { getTracksArray } from '../core/tracks.js'
import FlatNote from '../model/flat_note.js'
import { ENERGY_MAX } from '../model/song_schema.js'
import { computeTickCountForPattern, writtenHits } from './pattern_engine.js'

/**
 * @typedef {import('../model/pattern_schema.js').Pattern} Pattern
 * @typedef {import('../model/track_schema.js').Track} Track
 * @typedef {Map<number, FlatNote[]>} FlatNotes
 */

/** What the velocities keep of themselves at the calmest. */
const CALM_VELOCITY = 0.5
/** How far to the loudest the velocities go at the wildest. */
const WILD_VELOCITY = 0.6
/** A hit halfway between two beats counts for this much louder: it goes later. */
const HALF_BEAT_WEIGHT = 0.2
/** The velocity of a hit added, as a share of the mean of its track. */
const LIGHT_VELOCITY = 0.45
/** Hits are added on sixteenths, on a finer track too. */
const LIGHT_STEPS_PER_BEAT = 4
/** The kinds given light hits, one track each (the busiest), and the share of the free places filled at the wildest. */
const LIGHT_SHARES = { HAT: 1, SNARE: 0.4, PERC: 0.5 }
/** Under this many hits a beat, a track is an accent (a crash): no light hits. */
const ACCENTS_PER_BEAT = 0.25
/** What writtenEnergy() counts for the busiest pattern. */
const BUSIEST = 8

const typeOf = (track) => detectTrackType(track.name)
const velocityOf = (flatNote) => flatNote.note.velocity ?? 0.8
const withVelocity = (flatNote, velocity) =>
    new FlatNote(flatNote.tick, flatNote.track, { ...flatNote.note, velocity: clamp(velocity, 0, 1) })

/** The velocities of the places a track plays in a pass, added up: the loudest note of each. @param {Track} track @param {number} tickCount */
function onsetVelocities(track, tickCount) {
    const loudest = new Map()
    for (const { tick, note } of writtenHits(track, tickCount)) {
        loudest.set(tick, Math.max(loudest.get(tick) ?? 0, note.velocity ?? 0.8))
    }
    return [...loudest.values()].reduce((sum, velocity) => sum + velocity, 0)
}

/**
 * How intense a pattern is as written: how often its tracks play and how loud.
 * @param {Pattern} pattern
 * @returns {number} 0 to 1
 */
export function writtenEnergy(pattern) {
    const tickCount = computeTickCountForPattern(pattern.beatCount ?? 4)
    const total = getTracksArray(pattern)
        .filter((track) => !track.mute)
        .reduce((sum, track) => sum + Math.sqrt(onsetVelocities(track, tickCount) / (tickCount / TICK)), 0)
    // Squared, so that a verse and a chorus, both busy, stand apart.
    return Math.min(1, total / BUSIEST) ** 2
}

/** @param {FlatNote[]} notes @returns {FlatNotes} */
function byTick(notes) {
    const map = new Map()
    for (const flatNote of notes) {
        if (map.has(flatNote.tick)) map.get(flatNote.tick).push(flatNote)
        else map.set(flatNote.tick, [flatNote])
    }
    return map
}

/** The weakest off-beat hits of a drum, a share of them: of equal ones, the furthest past their beat. */
function weakestHits(notes, track, share) {
    const pastBeat = ({ tick }) => tick % TICK
    const strength = (hit) => velocityOf(hit) + (pastBeat(hit) === TICK / 2 ? HALF_BEAT_WEIGHT : 0)
    const offBeat = notes.filter((hit) => hit.track === track && pastBeat(hit) !== 0)
    offBeat.sort((a, b) => strength(a) - strength(b) || pastBeat(b) - pastBeat(a) || a.tick - b.tick)
    return offBeat.slice(0, Math.round(offBeat.length * share))
}

/** @param {FlatNote[]} notes @param {Pattern} pattern @param {number} amount 0 to 1 */
function calmed(notes, pattern, amount) {
    const drums = getTracksArray(pattern).filter((track) => DRUM_TYPES.has(typeOf(track)))
    const dropped = new Set(drums.flatMap((track) => weakestHits(notes, track, amount)))
    return notes
        .filter((hit) => !dropped.has(hit))
        .map((hit) => withVelocity(hit, velocityOf(hit) * (1 - (1 - CALM_VELOCITY) * amount)))
}

/**
 * Light hits on a share of the free places next to a hit of the track, spread evenly.
 * @param {FlatNote[]} notes @param {Pattern} pattern @param {Track} track @param {number} share
 */
function lightHits(notes, pattern, track, share) {
    /** @type {Map<number, FlatNote>} the first hit of each place */
    const played = new Map()
    for (const hit of notes) if (hit.track === track && !played.has(hit.tick)) played.set(hit.tick, hit)
    const mean = [...played.values()].reduce((sum, hit) => sum + velocityOf(hit), 0) / played.size

    // a light closed hat beside an open one would sound like cutting it
    const isHat = typeOf(track) === 'HAT'
    const others = notes.filter((hit) => isHat && hit.track !== track && typeOf(hit.track) === 'HAT')
    const cut = new Set(others.map(({ tick }) => tick))

    const stride = TICK / LIGHT_STEPS_PER_BEAT
    const free = []
    for (let tick = 0; tick < computeTickCountForPattern(pattern.beatCount ?? 4); tick += stride) {
        const beside = played.get(tick - stride) ?? played.get(tick + stride)
        if (beside && !played.has(tick) && !cut.has(tick) && !cut.has(tick - stride)) free.push({ tick, beside })
    }
    const count = Math.round(free.length * share)
    const isPicked = (i) => Math.floor((i * count) / free.length) !== Math.floor(((i + 1) * count) / free.length)
    return free
        .filter((_, i) => isPicked(i))
        .map(({ tick, beside }) => {
            const beat = Math.floor(tick / TICK)
            const beatStep = ((tick % TICK) * (track.stepsPerBeat ?? LIGHT_STEPS_PER_BEAT)) / TICK
            return new FlatNote(tick, track, { ...beside.note, beat, beatStep, velocity: mean * LIGHT_VELOCITY })
        })
}

/** @param {FlatNote[]} notes @param {Pattern} pattern @param {number} amount 0 to 1 */
function intensified(notes, pattern, amount) {
    const louder = notes.map((hit) => {
        const velocity = velocityOf(hit)
        return withVelocity(hit, velocity + (1 - velocity) * WILD_VELOCITY * amount)
    })
    const accents = ACCENTS_PER_BEAT * (pattern.beatCount ?? 4)
    const placeCount = (track) => new Set(louder.filter((hit) => hit.track === track).map(({ tick }) => tick)).size
    const added = Object.entries(LIGHT_SHARES).flatMap(([type, share]) => {
        const [busiest] = getTracksArray(pattern)
            .filter((track) => !track.mute && typeOf(track) === type)
            .map((track) => ({ track, count: placeCount(track) }))
            .filter(({ count }) => count > accents)
            .sort((a, b) => b.count - a.count)
        return busiest ? lightHits(louder, pattern, busiest.track, share * amount) : []
    })
    return [...louder, ...added]
}

/**
 * What was made of each pass, as long as the pass itself is kept: this is asked at every tick.
 * @type {WeakMap<FlatNotes, Map<number, FlatNotes>>}
 */
const shapedPasses = new WeakMap()

/**
 * A pass of a pattern played at some energy.
 * @param {FlatNotes} flatNotes
 * @param {Pattern} pattern
 * @param {number} [energy]
 * @returns {FlatNotes} `flatNotes` itself at 0
 */
export function atEnergy(flatNotes, pattern, energy = 0) {
    if (!energy) return flatNotes
    if (!shapedPasses.has(flatNotes)) shapedPasses.set(flatNotes, new Map())
    const passes = shapedPasses.get(flatNotes)
    if (!passes.has(energy)) {
        const notes = [...flatNotes.values()].flat()
        const amount = clamp(Math.abs(energy) / ENERGY_MAX, 0, 1)
        passes.set(energy, byTick(energy < 0 ? calmed(notes, pattern, amount) : intensified(notes, pattern, amount)))
    }
    return passes.get(energy)
}
