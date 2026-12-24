// e2e/ui-controls.spec.js
//
// Controls that used to fight the user: the grid's Master slider going back to 1 on every redraw.

import { test, expect } from '@playwright/test'
import { bootGrid } from './fixtures.js'

test('the grid Master slider keeps its value and is saved', async ({ page }) => {
    await bootGrid(page)
    const slider = page.locator('.pp-master-volume')
    const redrawGrid = () => page.evaluate(() => window.__e2e.playbackEvents.emit('patternStructureChange'))

    await slider.fill('0.5')
    await redrawGrid()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await expect(slider).toHaveValue('0.5')

    // Saved with the other master settings (500 ms debounce).
    await page.waitForTimeout(900)
    await bootGrid(page)
    await expect(page.locator('.pp-master-volume')).toHaveValue('0.5')

    // What is heard is what is shown.
    await page.keyboard.press('Space')
    await expect
        .poll(() =>
            page.evaluate(
                () => window.__e2e.serviceRegistry.audioEngine?.mixer?.busWorklet?.parameters.get('master').value,
            ),
        )
        .toBeCloseTo(0.5, 2)
    await page.keyboard.press('Space')
})

test('Ctrl+S downloads the pattern and says so', async ({ page }) => {
    await bootGrid(page)
    const name = await page.evaluate(() => window.__e2e.appState.selectedPattern.name)

    const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')])

    expect(download.suggestedFilename()).toBe(`ordrumbox-${name}.json`)
    await expect(page.locator('#odbox-toast-container')).toContainText(`Pattern "${name}" exported`)
})
