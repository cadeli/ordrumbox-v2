// e2e/note-length.spec.js
// The length of a note: what the synth renders.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'
import { renderSynthBatch, rmsWindow } from './helpers/synth_render.js'

test('a synth note sounds for its length', async ({ page }) => {
    await bootApp(page)
    const sustained = { envelope: { attack: 0.005, decay: 0.05, sustain: 1, release: 0.02 } }
    const [short, long] = await renderSynthBatch(
        page,
        [
            { synthOverrides: sustained, note: { lengthSteps: 1 } },
            { synthOverrides: sustained, note: { lengthSteps: 8 } },
        ],
        { durationPerNote: 1.4 },
    )
    const rmsAt = ({ channelData, sampleRate }, from, to) => rmsWindow(channelData[0], sampleRate, from, to)

    // a step lasts 125 ms at 120 BPM
    expect(rmsAt(short, 0.02, 0.12)).toBeGreaterThan(0.01)
    expect(rmsAt(short, 0.6, 0.95)).toBeLessThan(rmsAt(short, 0.02, 0.12) / 50)
    expect(rmsAt(long, 0.6, 0.95)).toBeGreaterThan(rmsAt(long, 0.02, 0.12) / 3)
    expect(rmsAt(long, 1.2, 1.4)).toBeLessThan(rmsAt(long, 0.02, 0.12) / 50)
})
