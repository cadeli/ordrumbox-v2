// Breeding, heard through the real synth voice: children are close to their parent or
// far from it, as loud as it, and never silent.
import { describe, it, expect } from 'vitest'
import { breed, CHILD_COUNT } from '../src/audio/synth_breeding.js'
import { difference, playSynth, rms } from './helpers/synth_note.js'
import presets from '../assets/data/synth_presets.json'

const listen = async (preset) => (await playSynth(preset, { seconds: 0.4 })).left

async function measure(sounds) {
    const levels = []
    for (const sound of sounds) levels.push(rms(await listen(sound)))
    return levels
}

const parent = presets.BASS_SQUARE
const family = { parent, strangeness: 0.5, seed: 7 }

describe('breed', () => {
    it('gives the same children for the same seed, others for another', async () => {
        const [once, again, others] = [
            await breed(family, measure),
            await breed(family, measure),
            await breed({ ...family, seed: 8 }, measure),
        ]
        expect(once).toHaveLength(CHILD_COUNT)
        expect(again).toEqual(once)
        expect(others).not.toEqual(once)
    })

    it('leaves the parent as it was, and its children alike at no strangeness', async () => {
        const before = structuredClone(parent)
        const children = await breed({ ...family, strangeness: 0 }, measure)
        expect(parent).toEqual(before)
        const heard = await listen(parent)
        for (const child of children) expect(difference(await listen(child), heard)).toBeLessThan(0.02)
    })

    it('has children about as loud as the parent, however strange', async () => {
        const [wanted] = await measure([parent])
        const children = await breed({ ...family, strangeness: 1 }, measure)
        const levels = await measure(children)
        children.forEach((child, i) => {
            expect(levels[i]).toBeGreaterThan(1e-3)
            // a volume at its most cannot go further
            if (child.masterVolume < 1) expect(Math.abs(20 * Math.log10(levels[i] / wanted))).toBeLessThan(2)
        })
        expect(new Set(children.map((child) => JSON.stringify(child))).size).toBe(CHILD_COUNT)
    })

    it('takes whole parts from a second parent', async () => {
        const other = {
            ...structuredClone(presets.BASS_ACID),
            envelope: { attack: 0.01, decay: 0.2, sustain: 0.33, release: 0.2 },
        }
        const children = await breed({ ...family, other, strangeness: 0 }, measure)
        const sustains = new Set(children.map((child) => child.envelope.sustain))
        expect(sustains).toContain(0.33)
        expect(sustains.size).toBeGreaterThan(1)
    })
})
