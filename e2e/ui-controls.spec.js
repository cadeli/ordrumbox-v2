// e2e/ui-controls.spec.js
//
// Controls that used to fight the user: the piano roll taking the keys typed in
// a text field, and the grid's Master slider going back to 1 on every redraw.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const noteCount = (page) =>
    page.evaluate(() => {
        const { appState } = window.__e2e
        return appState.selectedPattern.tracks[appState.selectedTrackIdx].notes.length
    })

test('typing in a text field leaves the piano roll alone', async ({ page }) => {
    await bootApp(page)
    await page.locator('.tb-view-btn[data-view="proll"]').click()
    const note = page.locator('.pp-pr-note').first()
    await note.scrollIntoViewIfNeeded()
    await note.click()
    await expect(page.locator('.pp-pr-note.selected').first()).toBeVisible()
    const before = await noteCount(page)

    await page.evaluate(() => {
        const field = document.createElement('input')
        field.id = 'e2e-field'
        field.style.cssText = 'position:fixed;top:0;left:0;z-index:99999'
        document.body.appendChild(field)
        field.focus()
    })
    await page.keyboard.type('abc')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Backspace')
    await expect(page.locator('#e2e-field')).toHaveValue('ac')
    expect(await noteCount(page)).toBe(before)

    // Outside a field, the same key still deletes the selected note.
    await page.evaluate(() => document.getElementById('e2e-field').remove())
    await page.keyboard.press('Backspace')
    expect(await noteCount(page)).toBe(before - 1)
})

test('the grid Master slider keeps its value and follows the output panel', async ({ page }) => {
    await bootApp(page)
    const slider = page.locator('.pp-master-volume')
    const redrawGrid = () => page.evaluate(() => window.__e2e.playbackEvents.emit('patternStructureChange'))
    const knobValue = page.locator('#op-master-grid .ne-val').first()

    await slider.fill('0.5')
    await redrawGrid()
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
    await expect(slider).toHaveValue('0.5')
    await expect(knobValue).toHaveText('0.50')

    // Saved with the other master settings (500 ms debounce).
    await page.waitForTimeout(900)
    await bootApp(page)
    await expect(page.locator('.pp-master-volume')).toHaveValue('0.5')
    await expect(knobValue).toHaveText('0.50')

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

    // The other way round: the panel's knob moves the slider.
    await page
        .locator('.or-knob[data-or-knob="op-master-vol"]')
        .evaluate((el) =>
            el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })),
        )
    await expect(page.locator('.pp-master-volume')).toHaveValue('0.51')
})

test('Ctrl+S downloads the pattern and says so', async ({ page }) => {
    await bootApp(page)
    const name = await page.evaluate(() => window.__e2e.appState.selectedPattern.name)

    const [download] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')])

    expect(download.suggestedFilename()).toBe(`ordrumbox-${name}.json`)
    await expect(page.locator('#odbox-toast-container')).toContainText(`Pattern "${name}" exported`)
})
