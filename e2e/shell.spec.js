// e2e/shell.spec.js
//
// The interface on a computer: the six views of the phone laid out in width, and the
// grids of the pattern and of the song. What the views do is in mobile-shell.mobile.spec.js.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const VIEWS = ['dj', 'circle', 'pads', 'mixer', 'sound', 'breed', 'grid', 'song']

const open = (page, view) => page.locator(`.mb-tab[data-tab="${view}"]`).click()

test.beforeEach(async ({ page }) => {
    await bootApp(page, '')
})

test('every view fits the window, and plays and stops with the same key', async ({ page }) => {
    await expect(page.locator('.mb-tab:visible')).toHaveCount(VIEWS.length)
    const play = page.locator('.mb-play')
    for (const size of [
        { width: 1440, height: 900 },
        { width: 1024, height: 700 },
    ]) {
        await page.setViewportSize(size)
        for (const view of VIEWS) {
            await open(page, view)
            const shown = page.locator('.mb-view:visible')
            await expect(shown).toHaveCount(1)
            const overflow = await shown.evaluate((el) => el.scrollWidth - el.clientWidth)
            expect(overflow, `${view} at ${size.width}`).toBeLessThanOrEqual(1)
            await expect(play).toBeInViewport({ ratio: 1 })
            await play.click()
            await expect(play).toHaveClass(/running/)
            await play.click()
            await expect(play).not.toHaveClass(/running/)
        }
    }
    // nothing of the former panels
    for (const id of ['#tb', '#te-panel', '#soft-synth-panel', '#piano-roll-panel']) {
        await expect(page.locator(id)).toBeHidden()
    }
})

test('the desk keeps its two floors of four', async ({ page }) => {
    await open(page, 'mixer')
    const tops = await page
        .locator('.mb-desk > *')
        .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
    expect(tops).toHaveLength(8)
    expect(new Set(tops.slice(0, 4)).size).toBe(1)
    expect(new Set(tops.slice(4)).size).toBe(1)
    expect(tops[4]).toBeGreaterThan(tops[0])
})

test('a note put on the pattern grid is on the wheel, and undone from the header', async ({ page }) => {
    await open(page, 'grid')
    await expect(page.locator('#pattern-panel')).toBeVisible()
    const notes = () => page.evaluate(() => window.__e2e.appState.selectedPattern.tracks[0].notes.length)
    const before = await notes()
    const cell = await page.evaluate(() => {
        const { notes: taken } = window.__e2e.appState.selectedPattern.tracks[0]
        const isFree = (step) => !taken.some((n) => n.beat === 0 && n.beatStep === step)
        return [0, 1, 2, 3].find(isFree)
    })
    await page.locator(`#pattern-panel .pp-cell[data-track="0"][data-beat="0"][data-step="${cell}"]`).click()
    await expect.poll(notes).toBe(before + 1)

    await open(page, 'circle')
    await page.locator('.mb-circle .mb-chip').first().click()
    await expect(page.locator(`.mb-step[data-step="${cell}"]`)).toHaveClass(/is-filled/)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(notes).toBe(before)
    await expect(page.locator(`.mb-step[data-step="${cell}"]`)).not.toHaveClass(/is-filled/)
})

test('the song grid shows the arrangement and offers the demos', async ({ page }) => {
    await open(page, 'song')
    const song = page.locator('#song-panel')
    await expect(song).toBeVisible()
    await expect(song.locator('#sa-list')).toBeVisible()
    const { height } = await song.boundingBox()
    expect(height).toBeGreaterThan(500)
    await song.locator('#sg-demos').click()
    await expect(page.locator('dialog, [role="dialog"]').first()).toBeVisible()
})

test('a window made narrow gives the grids up, and has them back when it grows', async ({ page }) => {
    await open(page, 'grid')
    await page.setViewportSize({ width: 412, height: 839 })
    await expect(page.locator('.mb-dj')).toBeVisible()
    await expect(page.locator('.mb-tab:visible')).toHaveCount(6)
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, 'grid')
    await expect(page.locator('#pattern-panel')).toBeVisible()
})

test('the spectrum moves with the music and falls when it stops', async ({ page }) => {
    const spectrum = page.locator('.mb-spectrum')
    const { width } = await spectrum.boundingBox()
    expect(width).toBeGreaterThan(page.viewportSize().width * 0.9)
    const drawn = () =>
        spectrum.evaluate((el) => {
            const { data } = el.getContext('2d').getImageData(0, 0, el.width, el.height)
            let count = 0
            for (let i = 3; i < data.length; i += 4) if (data[i]) count++
            return count
        })
    expect(await drawn()).toBe(0)
    await page.locator('.mb-play').click()
    await expect.poll(drawn).toBeGreaterThan(500)
    const shape = await drawn()
    await expect.poll(drawn).not.toBe(shape)
    await page.locator('.mb-play').click()
    await expect.poll(drawn).toBe(0)
})
