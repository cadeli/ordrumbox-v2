// e2e/note-length.spec.js
// The length of a note: what the synth renders, and how the Note Editor and the Piano Roll show it.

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

test('the Length slider holds the note, and the piano roll draws it', async ({ page }) => {
    await bootApp(page)
    await page.evaluate(() => {
        const { appState, serviceRegistry } = window.__e2e
        const tracks = Object.values(appState.selectedPattern.tracks)
        const trackIdx = tracks.findIndex((t) => t.useSoftSynth)
        tracks[trackIdx].notes = []
        serviceRegistry.cmd.addNote(tracks[trackIdx], 0, 0)
        serviceRegistry.flatNotes.applyFlatNotes(appState.selectedPattern)
        serviceRegistry.cmd.setSelectedTrackIdx(trackIdx)
    })
    await page.locator('.tb-view-btn[data-view="proll"], .tb-view-btn[data-view="pianoroll"]').first().click()
    const drawn = page.locator('.pp-pr-note').first()
    await drawn.scrollIntoViewIfNeeded()
    const oneStep = (await drawn.boundingBox()).width
    await drawn.click()
    const slider = page.locator('#ne-container input[data-key="lengthSteps"]')
    await expect(slider).toHaveValue('1')

    await slider.fill('4')

    await expect.poll(async () => (await drawn.boundingBox()).width).toBeGreaterThan(oneStep * 3.9)
    await page.locator('body').press('ControlOrMeta+z')
    await expect.poll(async () => (await drawn.boundingBox()).width).toBeCloseTo(oneStep, 0)
})
