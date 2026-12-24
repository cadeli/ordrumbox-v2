// A release that changes the shipped presets reaches the users, and never their own work.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { FORMER_PRESETS } from '../src/patterns/former_presets.js'
import { mergePresets, presetFingerprint } from '../src/patterns/preset_merge.js'

const shipped = JSON.parse(readFileSync('assets/data/synth_presets.json', 'utf8'))
/** BASS_SQUARE as the previous release shipped it. */
const formerSquare = JSON.parse(readFileSync('tests/fixtures/former_bass_square.json', 'utf8'))

describe('synth presets of a new release', () => {
    it('replace the ones the user never touched', () => {
        const merged = mergePresets(shipped, { BASS_SQUARE: formerSquare })
        expect(merged.BASS_SQUARE).toEqual(shipped.BASS_SQUARE)
    })

    it('leave the edited ones and the user’s own', () => {
        const edited = { ...formerSquare, masterVolume: 0.123 }
        const merged = mergePresets(shipped, { BASS_SQUARE: edited, MINE: { vco1: { gain: 1 } } })
        expect(merged.BASS_SQUARE).toEqual(edited)
        expect(merged.MINE).toEqual({ vco1: { gain: 1 } })
        expect(Object.keys(merged)).toHaveLength(Object.keys(shipped).length + 1)
    })

    it('are never listed as former ones', () => {
        const stale = Object.keys(shipped).filter((key) =>
            FORMER_PRESETS[key]?.split(' ').includes(presetFingerprint(shipped[key])),
        )
        expect(stale).toEqual([])
    })
})
