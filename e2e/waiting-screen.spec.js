// e2e/waiting-screen.spec.js
//
// Dedicated tests for the waiting screen (boot gate).
// Verifies: visibility, button text, click dismiss, Enter key, double-click safety.

import { test, expect } from '@playwright/test'

// startAfterFirstPaint() ends with an unawaited setSelectedDrumkitIdx()
// (src/bootstrap/startup.js), so window.__e2e.ready does not mean the boot
// tail is done: wait for the grid to render AND for the auto-assign to land
// instead of trusting a fixed grace period.
async function waitForBootSettle(page) {
    await page.waitForFunction(() => window.__e2e?.ready === true, { timeout: 15_000 })
    await page.locator('#waiting-screen').waitFor({ state: 'hidden', timeout: 15_000 })
    await expect(page.locator('.pp-cell').first()).toBeVisible({ timeout: 15_000 })
    await expect
        .poll(
            () =>
                page.evaluate(() => {
                    const tracks = window.__e2e.appState.patterns[0]?.tracks ?? []
                    return tracks
                        .filter((t) => t.useAutoAssignSound)
                        .filter((t) => t.sampleId && t.sampleId !== 'NOT_DEFINED' && t.sampleId !== 'NOT_FOUND').length
                }),
            { timeout: 15_000 },
        )
        .toBeGreaterThan(0)
}

test.describe('Waiting screen', () => {
    test('button is visible with correct text on page load', async ({ page }) => {
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await expect(btn).toBeVisible()
        await expect(btn).toHaveText('Start orDrumbox V2')
    })

    test('waiting screen covers the full viewport', async ({ page }) => {
        await page.goto('/?ui=classic')

        const screen = page.locator('#waiting-screen')
        await expect(screen).toBeVisible()
        await expect(screen).toHaveCSS('position', 'fixed')
    })

    test('button has .ready class after page load', async ({ page }) => {
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await expect(btn).toHaveClass(/ready/)
    })

    test('clicking Start hides the waiting screen', async ({ page }) => {
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await expect(btn).toBeVisible()
        await btn.click()

        const screen = page.locator('#waiting-screen')
        await expect(screen).toBeHidden({ timeout: 5_000 })
    })

    test('pressing Enter also dismisses the waiting screen', async ({ page }) => {
        await page.goto('/?ui=classic')

        const screen = page.locator('#waiting-screen')
        await expect(screen).toBeVisible()
        await page.keyboard.press('Enter')

        await expect(screen).toBeHidden({ timeout: 5_000 })
    })

    test('rapid double-click does not cause errors (isStarted guard)', async ({ page }) => {
        await page.goto('/?ui=classic')

        const errors = []
        page.on('pageerror', (err) => errors.push(err.message))

        // Simulate two clicks in rapid succession before the first completes
        await page.evaluate(() => {
            const btn = document.getElementById('waiting-screen-start-btn')
            btn.click()
            btn.click()
        })

        await waitForBootSettle(page)
        expect(errors).toEqual([])
    })

    test('waiting screen does not reappear after boot', async ({ page }) => {
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await btn.click()

        const screen = page.locator('#waiting-screen')
        await expect(screen).toBeHidden({ timeout: 5_000 })
        await waitForBootSettle(page)

        // the screen must stay hidden through the whole boot tail
        await expect(screen).toBeHidden()
    })

    test('app main content is behind the waiting screen initially', async ({ page }) => {
        await page.goto('/?ui=classic')

        const main = page.locator('#app-main')
        await expect(main).toBeAttached()
    })

    test('app loads successfully after waiting screen is dismissed', async ({ page }) => {
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await btn.click()

        await page.waitForFunction(() => window.__e2e?.ready === true, { timeout: 15_000 })

        const state = await page.evaluate(() => ({
            patternCount: window.__e2e.appState.patterns.length,
            songName: window.__e2e.appState.songInfos.name,
        }))

        expect(state.patternCount).toBeGreaterThan(0)
        expect(state.songName).toBeTruthy()
    })

    test('an app that fails to load says so and offers a reload', async ({ page }) => {
        let isBroken = true
        await page.route('**/src/main.js*', (route) => (isBroken ? route.abort() : route.continue()))
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await btn.click()

        await expect(page.getByRole('alert')).toContainText('could not start')
        await expect(page.locator('#waiting-screen')).toBeVisible()
        await expect(btn).toHaveText('Reload')

        isBroken = false
        await btn.click()
        await expect(btn).toHaveText('Start orDrumbox V2')
        await btn.click()
        await waitForBootSettle(page)
    })

    test('the waiting screen stays up while the app is loading', async ({ page }) => {
        let release
        const gate = new Promise((resolve) => (release = resolve))
        await page.route('**/src/main.js*', async (route) => {
            await gate
            await route.continue()
        })
        await page.goto('/?ui=classic')

        const btn = page.locator('#waiting-screen-start-btn')
        await btn.click()
        await expect(btn).toHaveText('Loading…')
        await expect(page.locator('#waiting-screen')).toBeVisible()

        release()
        await waitForBootSettle(page)
    })
})
