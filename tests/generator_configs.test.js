import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import BassGenerator from '../src/logic/generators/bass_generator.js'
import HatGenerator from '../src/logic/generators/hat_generator.js'
import MelodyGenerator from '../src/logic/generators/melody_generator.js'
import PercGenerator from '../src/logic/generators/perc_generator.js'
import SnareGenerator from '../src/logic/generators/snare_generator.js'
import SongStructure from '../src/logic/generators/song_structure.js'
import { NOTE_VALUE_RANGES } from '../src/core/note_schema.js'
import { recomputeFlatNotes } from '../src/patterns/pattern_engine.js'
import { normalizeTrack } from '../src/model/track_schema.js'
import { soundRegistry } from '../src/state/sound_registry.js'

const SCALES = JSON.parse(readFileSync('assets/data/scales.json', 'utf8'))
const GENERATORS = { BassGenerator, HatGenerator, MelodyGenerator, PercGenerator, SnareGenerator }

/** Every value stored under `key`, however deep, with the path that leads to it. */
function collect(value, key, path = '') {
    if (!value || typeof value !== 'object') return []
    return Object.entries(value).flatMap(([k, v]) => {
        const at = `${path}.${k}`
        return k === key ? [[at, v]] : collect(v, key, at)
    })
}

describe('generator variants only use values the app knows', () => {
    for (const [name, Generator] of Object.entries(GENERATORS)) {
        const configs = new Generator().configs

        it(`${name}: every scale exists in scales.json`, () => {
            const unknown = collect(configs, 'scaleName').filter(([, scale]) => !(scale in SCALES))
            expect(unknown).toEqual([])
        })

        it(`${name}: every retrigger rate is in range`, () => {
            const { min, max } = NOTE_VALUE_RANGES.rate
            const outOfRange = collect(configs, 'rate').filter(([, rate]) => rate < min || rate > max)
            expect(outOfRange).toEqual([])
        })
    }

    it('SongStructure draws its scales from scales.json', () => {
        expect(SongStructure.SCALES.filter((scale) => !(scale in SCALES))).toEqual([])
    })
})

describe('variants written in minor', () => {
    let previousScales
    beforeEach(() => {
        previousScales = soundRegistry.scales
        soundRegistry.scales = SCALES
    })
    afterEach(() => {
        soundRegistry.scales = previousScales
    })

    it('stay in the scale of the harmony, arpeggios included, whatever the variant and the chord', () => {
        const key = 2
        const lines = {
            BASS: (track, variant, harmony) => new BassGenerator().generateNewBass(track, variant, 1, harmony),
            PIANO: (track, variant, harmony) =>
                new MelodyGenerator().generateNewMelody(track, variant, 1, null, harmony),
        }
        const variants = {
            BASS: Object.keys(new BassGenerator().configs),
            PIANO: Object.keys(new MelodyGenerator().configs),
        }
        const strays = new Set()
        for (const scale of SongStructure.SCALES) {
            for (const [name, generate] of Object.entries(lines)) {
                for (const variant of variants[name]) {
                    const track = normalizeTrack({ name, beatCount: 4, stepsPerBeat: 4 })
                    generate(track, variant, { root: 9, key, scale })
                    for (const { pitch, arp } of track.notes) {
                        for (const interval of [0, ...(arp?.intervals ?? [])]) {
                            const degree = (((pitch + interval - key) % 12) + 12) % 12
                            if (!SCALES[scale].scaleSteps.includes(degree)) strays.add(`${scale} ${name} ${variant}`)
                        }
                    }
                }
            }
        }
        expect([...strays]).toEqual([])
    })

    it('never play a major third, sixth or seventh when the pattern imposes no scale', () => {
        const minorSteps = SCALES['natural minor'].scaleSteps
        const pitches = new Set()
        for (let i = 0; i < 60; i++) {
            const track = normalizeTrack({ name: 'PIANO', beatCount: 4, stepsPerBeat: 4 })
            new MelodyGenerator().generateNewMelody(track, 'sparse', 1, null, { root: 0, scale: null })
            for (const note of track.notes) pitches.add(((note.pitch % 12) + 12) % 12)
        }
        expect(pitches.size).toBeGreaterThan(2)
        expect([...pitches].filter((pitch) => !minorSteps.includes(pitch))).toEqual([])
    })
})

describe('rolls are heard in full', () => {
    const TICKS_PER_BEAT = 32
    const generators = {
        SNARE: (track, variant) => new SnareGenerator().generateNewSnare(track, variant),
        HAT: (track, variant) => new HatGenerator().generateNewHat(track, variant),
    }

    for (const [kind, name, variant] of [
        ['SNARE', 'SNARE', 'roll'],
        ['SNARE', 'SNARE', 'breakCrescendo'],
        ['HAT', 'CHH', 'chhRoll'],
        ['HAT', 'OHH', 'ohhRoll'],
    ]) {
        it.each([1, 4, 8])(`${variant} on a %i-beat pattern`, (beatCount) => {
            const track = normalizeTrack({ name, beatCount, stepsPerBeat: 4 })
            generators[kind](track, variant)
            for (const note of track.notes) note.prob = 1
            const flatNotes = recomputeFlatNotes({ beatCount, tracks: [track] })
            const ticks = [...flatNotes].flatMap(([tick, notes]) => notes.map(() => tick))

            // no hit falls out of the pattern, and none doubles another
            const hitCount = track.notes.reduce((sum, note) => sum + (note.retriggerCount ?? 1), 0)
            expect(hitCount).toBeGreaterThan(track.notes.length)
            expect(ticks.length).toBeGreaterThanOrEqual(hitCount)
            expect(new Set(ticks).size).toBe(ticks.length)

            // it leads into the end of the pattern, where it is the densest
            const lastSteps = [2, 1].map((back) => {
                const start = beatCount * TICKS_PER_BEAT - back * 8
                return ticks.filter((tick) => tick >= start && tick < start + 8).length
            })
            expect(lastSteps[1]).toBeGreaterThanOrEqual(lastSteps[0])
            expect(lastSteps[1]).toBeGreaterThan(1)
        })
    }
})
