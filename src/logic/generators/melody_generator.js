import BaseGenerator from './base_generator.js'
import { pickRandom } from '../../core/random.js'
import { getTracksArray } from '../../core/tracks.js'
import { detectTrackType } from '../../core/drum_taxonomy.js'

/**
 * @typedef {import('./base_generator.js').GeneratorConfig} GeneratorConfig
 * @typedef {import('./base_generator.js').Harmony} Harmony
 * @typedef {import('../../model/track_schema.js').Track} Track
 * @typedef {import('../../model/pattern_schema.js').Pattern} Pattern
 */

export default class MelodyGenerator extends BaseGenerator {
    static MELODY_GENERATION_CONFIGS = Object.freeze({
        chordStab: {
            mode: 'phrases',
            scaleName: 'major',
            octaveShift: 0,
            loopBeats: 4,
            phrases: [
                { beat: 0, step: 0, source: 'root', accent: true },
                { beat: 0, step: 0, source: 'third' },
                { beat: 0, step: 0, source: 'fifth' },
                { beat: 2, step: 0, source: 'root', accent: true },
                { beat: 2, step: 0, source: 'third' },
                { beat: 2, step: 0, source: 'fifth' },
            ],
            velocity: {
                base: 0.65,
                accentOnBeat: 0.15,
                ghost: -0.2,
                randomSpread: 0.06,
                clampMin: 0.3,
                clampMax: 0.88,
            },
        },
        arpeggio: {
            mode: 'arpeggio',
            scaleName: 'major',
            octaveShift: 0,
            contour: 'updown',
            noteSpacing: 2,
            spacingJitter: 0,
            phraseLength: 8,
            loopBeats: 4,
            arp: { intervals: [0, 4, 7, 12], mode: 'updown' },
            retriggerCount: 4,
            rate: 16,
            velocity: {
                base: 0.55,
                accentOnBeat: 0.1,
                variationBoost: 0.06,
                randomSpread: 0.08,
                clampMin: 0.28,
                clampMax: 0.82,
            },
        },
        sparse: {
            mode: 'phrases',
            scaleName: 'natural minor',
            octaveShift: 0,
            loopBeats: 4,
            phrases: [
                { beat: 0, step: 0, source: 'root', accent: true },
                { beat: 1, step: 2, source: 'randomScale' },
                { beat: 2, step: 0, source: 'fifth', accent: true },
                { beat: 3, step: 3, source: 'randomScale' },
            ],
            velocity: {
                base: 0.52,
                accentOnBeat: 0.12,
                randomSpread: 0.08,
                clampMin: 0.28,
                clampMax: 0.82,
            },
        },
        walking: {
            mode: 'groove',
            scaleName: 'major',
            octaveShift: 0,
            density: 0.5,
            variation: 0.3,
            strongBeatIntervals: [0, 4, 7],
            strongBeatWeight: 0.7,
            maxLeap: 7,
            loopBeats: 4,
            velocity: {
                base: 0.58,
                accentOnBeat: 0.1,
                variationBoost: 0.08,
                randomSpread: 0.1,
                clampMin: 0.3,
                clampMax: 0.85,
            },
        },
        reggae: {
            mode: 'phrases',
            scaleName: 'major',
            octaveShift: 0,
            loopBeats: 4,
            phrases: [
                { beat: 0, step: 2, source: 'root' },
                { beat: 0, step: 3, source: 'fifth' },
                { beat: 1, step: 2, source: 'third' },
                { beat: 1, step: 3, source: 'root' },
                { beat: 2, step: 2, source: 'fifth' },
                { beat: 2, step: 3, source: 'third' },
                { beat: 3, step: 2, source: 'root' },
                { beat: 3, step: 3, source: 'seventh' },
            ],
            velocity: {
                base: 0.56,
                accentOnBeat: 0.08,
                randomSpread: 0.06,
                clampMin: 0.32,
                clampMax: 0.8,
            },
        },
        break: {
            mode: 'phrases',
            scaleName: 'natural minor',
            octaveShift: 0,
            loopBeats: 4,
            phrases: [
                { beat: 3, step: 0, source: 'root', accent: true },
                { beat: 3, step: 1, source: 'third' },
                { beat: 3, step: 2, source: 'fifth' },
                { beat: 3, step: 3, source: 'octave', accent: true },
            ],
            velocity: {
                base: 0.65,
                accentOnBeat: 0.18,
                ghost: -0.3,
                randomSpread: 0.1,
                clampMin: 0.3,
                clampMax: 1,
            },
        },
    })

    constructor() {
        super('MELODY', MelodyGenerator.MELODY_GENERATION_CONFIGS)
    }

    /** @param {Track} melodyTrack @param {string|null} [variantName] @param {number} [density] @param {Partial<Pattern>|null} [pattern] @param {Harmony} [harmony] */
    generateNewMelody = (
        melodyTrack,
        variantName = null,
        density = 1,
        pattern = null,
        harmony = { root: 0, scale: null },
    ) => {
        const rootNote = harmony.root ?? 0
        const scaleName = harmony.scale ?? null
        if (variantName === 'break') {
            const config = this.configs.break
            this.clearTrackNotes(melodyTrack)
            const tones = this.getScaleSteps(scaleName ?? config.scaleName)
            const octaveShift = (config.octaveShift ?? 1) * 12
            this.generatePhraseVariant(
                melodyTrack,
                config,
                (phrase) => this.resolvePhrasePitch(phrase, tones, [], rootNote + octaveShift),
                (phrase) => phrase.accent === true,
                (phrase) => phrase.ghost === true,
                density,
            )
            this.fitToHarmony(melodyTrack, harmony)
            this.applyLoopPoint(melodyTrack, config)
            return
        }
        if (variantName === 'intro' || variantName === 'outro') return

        const resolvedVariantName = this.resolveVariantName(variantName)
        const config = this.configs[resolvedVariantName] ?? this.configs.sparse
        const tones = this.getScaleSteps(scaleName ?? config.scaleName)
        const octaveShift = (config.octaveShift ?? 1) * 12
        const pitchBias = rootNote + octaveShift

        const bassRootPitch = this.#extractBassRootPitch(pattern)

        this.clearTrackNotes(melodyTrack)

        switch (config.mode) {
            case 'groove':
                this.generateMelodyGrooveVariant(melodyTrack, tones, config, density, pitchBias)
                break
            case 'arpeggio':
                this.generateMelodyArpeggioVariant(melodyTrack, tones, config, density, pitchBias)
                break
            case 'phrases':
            default: {
                const cachedPitches = []
                this.generatePhraseVariant(
                    melodyTrack,
                    config,
                    (phrase) => this.#resolveChordPitch(phrase, tones, cachedPitches, pitchBias, bassRootPitch),
                    (phrase, step) => step % 2 === 0,
                    null,
                    density,
                    { cachedPitches, allowStacking: true },
                )
                break
            }
        }

        this.fitToHarmony(melodyTrack, harmony)
        this.applyLoopPoint(melodyTrack, config)
    }

    #extractBassRootPitch = (pattern) => {
        // The canonical "is this the bass track" answer — a bare name.includes
        // missed SYNTH* (mapped to BASS) and claimed BASS DRUM (a KICK), and
        // it threw when pattern.tracks was the indexed-object shape.
        const bassTrack = getTracksArray(pattern).find((t) => detectTrackType(t.name ?? '') === 'BASS')
        const notes = Object.values(bassTrack?.notes ?? {})
        if (notes.length === 0) return null
        const pitches = notes.map((n) => n.pitch)
        const freq = new Map()
        let maxCount = 0
        let mostFrequent = pitches[0]
        for (const p of pitches) {
            const count = (freq.get(p) ?? 0) + 1
            freq.set(p, count)
            if (count > maxCount) {
                maxCount = count
                mostFrequent = p
            }
        }
        return mostFrequent
    }

    #resolveChordPitch = (phrase, tones, cachedPitches, pitchBias = 0, bassRootPitch = null) => {
        const basePitch = this.resolvePhrasePitch(phrase, tones, cachedPitches, 0)
        if (bassRootPitch === null || typeof basePitch !== 'number') {
            return basePitch + pitchBias
        }
        const chordPitchClass = ((basePitch % 12) + 12) % 12
        const bassPitchClass = ((bassRootPitch % 12) + 12) % 12
        if (chordPitchClass === bassPitchClass) {
            return basePitch + 12 + pitchBias
        }
        return basePitch + pitchBias
    }

    /** @param {Track} melodyTrack @param {number[]} scale @param {GeneratorConfig} config @param {number} [density] @param {number} [pitchBias] */
    generateMelodyGrooveVariant = (melodyTrack, scale, config, density = 1, pitchBias = 0) => {
        const loopPointAbsolute = this.getLoopPointAbsolute(melodyTrack, config, 2)
        const stepsPerBeat = melodyTrack.stepsPerBeat ?? 4

        const strongIntervals = config.strongBeatIntervals ?? [0, 4, 7]

        for (let beat = 0; beat < (melodyTrack.beatCount ?? 1); beat++) {
            let lastStepNote = pitchBias
            for (let step = 0; step < stepsPerBeat; step++) {
                const absoluteStep = beat * stepsPerBeat + step
                if (absoluteStep >= loopPointAbsolute) continue

                const strongBeat = step === 0 || step === Math.floor(stepsPerBeat / 2)
                const playNote = strongBeat || Math.random() < (config.density ?? 0.5) * density
                if (!playNote) continue

                let notePitch
                if (strongBeat || Math.random() > (config.variation ?? 0.3)) {
                    const interval = pickRandom(strongIntervals) ?? 0
                    notePitch = pitchBias + interval
                } else {
                    const degree = pickRandom(scale) ?? 0
                    notePitch = pitchBias + degree
                    if (Math.abs(notePitch - lastStepNote) > (config.maxLeap ?? 7)) {
                        notePitch = pitchBias
                    }
                }

                lastStepNote = notePitch
                this.addNote(
                    melodyTrack,
                    beat,
                    step,
                    notePitch,
                    this.computeVelocity(config.velocity, {
                        step,
                        accent: strongBeat,
                        isVariation: !strongBeat,
                    }),
                )
            }
        }
    }

    /** @param {Track} melodyTrack @param {number[]} scale @param {GeneratorConfig} config @param {number} [density] @param {number} [pitchBias] */
    generateMelodyArpeggioVariant = (melodyTrack, scale, config, density = 1, pitchBias = 0) => {
        const loopPointAbsolute = this.getLoopPointAbsolute(melodyTrack, config, 2)
        const stepsPerBeat = melodyTrack.stepsPerBeat ?? 4

        const phraseLength = Math.max(2, config.phraseLength ?? scale.length)
        const contour = config.contour ?? 'updown'
        const contourSequence = this.buildContour(scale, phraseLength, contour, 0, [0, 3, 5, 7])
        const averageSpacing = Math.max(1, config.noteSpacing ?? 2)
        const spacingJitter = Math.max(0, config.spacingJitter ?? 0)
        const arp = config.arp ?? null
        const retriggerCount = config.retriggerCount ?? 1
        const rate = config.rate ?? 1

        for (let beat = 0; beat < (melodyTrack.beatCount ?? 1); beat++) {
            let step = 0
            let noteIdx = 0

            while (step < stepsPerBeat) {
                const absoluteStep = beat * stepsPerBeat + step
                if (absoluteStep >= loopPointAbsolute) break

                if (Math.random() < density) {
                    const degree = contourSequence[noteIdx % contourSequence.length] ?? 0
                    const pitch = pitchBias + degree
                    const note = this.addNote(
                        melodyTrack,
                        beat,
                        step,
                        pitch,
                        this.computeVelocity(config.velocity, {
                            step,
                            accent: step % 4 === 0,
                            isVariation: noteIdx % contourSequence.length !== 0,
                        }),
                    )
                    if (arp) {
                        note.arp = arp
                        note.retriggerCount = retriggerCount
                        note.rate = rate
                    }
                }

                noteIdx += 1
                step += this.getStepAdvance(averageSpacing, spacingJitter)
            }
        }
    }
}
