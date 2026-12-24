// e2e/playback.spec.js
//
// Covers critical scenarios untestable in jsdom:
//   1. AudioContext unlock on first user gesture.
//   2. Playback and playhead advancement.
//   3. Drumkit change without network errors.

import { test, expect } from '@playwright/test'
import { bootApp, bootGrid } from './fixtures.js'

test.describe('Playback and AudioContext', () => {
    test.beforeEach(async ({ page }) => {
        await bootGrid(page)
    })

    test('welcome screen disappears after Start click', async ({ page }) => {
        const screen = page.locator('#waiting-screen')
        await expect(screen).toBeHidden()
    })

    test('Start button gets the "running" class during playback', async ({ page }) => {
        const playBtn = page.locator('.mb-play')
        await playBtn.click()
        await expect(playBtn).toHaveClass(/running/, { timeout: 3_000 })

        await playBtn.click()
        await expect(playBtn).not.toHaveClass(/running/, { timeout: 3_000 })
    })

    test('playhead advances on the step grid', async ({ page }) => {
        const playBtn = page.locator('.mb-play')
        await playBtn.click()

        const playhead = page.locator('.pp-playhead')
        await expect(playhead).toBeVisible({ timeout: 3_000 })

        const pos1 = await playhead.evaluate((el) => el.getBoundingClientRect().left)
        await expect
            .poll(() => playhead.evaluate((el, start) => el.getBoundingClientRect().left !== start, pos1), {
                timeout: 10_000,
            })
            .toBe(true)

        await playBtn.click()
    })
})

test.describe('Drumkit loading', () => {
    test('changing drumkit loads new samples without 404', async ({ page }) => {
        await bootApp(page)

        const failedRequests = []
        page.on('response', (response) => {
            if (response.url().match(/\.(wav|mp3|ogg)$/i) && !response.ok()) {
                failedRequests.push(`${response.status()} ${response.url()}`)
            }
        })

        const kitSelector = page.locator('select[aria-label="Kit"]')
        const loaded = page.waitForResponse((response) => /\.wav$/i.test(response.url()))
        await kitSelector.selectOption({ index: 1 })
        await loaded
        await page.waitForLoadState('networkidle')

        expect(failedRequests, `Failed samples: ${failedRequests.join(', ')}`).toHaveLength(0)
    })
})
