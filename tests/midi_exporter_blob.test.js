import { describe, it, expect } from 'vitest'
import MidiExporter from '../src/logic/midi/midi_exporter.js'
import { makePattern, makeTrack, makeNote } from './helpers/make_pattern.js'

function makeSimplePattern(name = 'Pat') {
    const track = makeTrack('KICK', [makeNote(0, 0)], { beatCount: 1, stepsPerBeat: 4 })
    return makePattern({ name, tracks: [track] })
}

describe('MidiExporter.exportBlob', () => {
    it('gives the exported bytes as a MIDI file', async () => {
        const pattern = makeSimplePattern('Groove')
        const exporter = new MidiExporter()

        const blob = exporter.exportBlob(pattern, { loops: 3 })

        expect(blob.type).toBe('audio/midi')
        const bytes = new Uint8Array(await blob.arrayBuffer())
        expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('MThd')
        expect(bytes).toEqual(exporter.export(pattern, { loops: 3 }))
        expect(bytes.length).toBeGreaterThan(exporter.export(pattern).length)
    })
})
