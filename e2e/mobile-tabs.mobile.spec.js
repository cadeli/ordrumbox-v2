// e2e/mobile-tabs.mobile.spec.js
//
// The bottom tab bar: every tab shows its own panel, hides the others and is the active one.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const PANELS = {
    seq: '#pattern-panel',
    track: '#te-panel',
    proll: '#piano-roll-panel',
    synth: '#soft-synth-panel',
    master: '#output-panel',
}

async function expectOnly(page, tab) {
    for (const [name, selector] of Object.entries(PANELS)) {
        const panel = page.locator(selector)
        if (name === tab) await expect(panel, `${tab} shows ${selector}`).toBeVisible()
        else await expect(panel, `${tab} hides ${selector}`).toBeHidden()
    }
    await expect(page.locator('.mtb-btn.active')).toHaveAttribute('data-tab', tab)
}

test('each tab shows its own panel only, all the way round', async ({ page }) => {
    await bootApp(page)
    await expect(page.locator('.mtb-btn')).toHaveCount(5)
    await expectOnly(page, 'seq')

    for (const tab of ['track', 'proll', 'synth', 'master', 'seq', 'master', 'track', 'seq']) {
        await page.locator(`.mtb-btn[data-tab="${tab}"]`).tap()
        await expectOnly(page, tab)
    }
})

test('the synth scrolls and the note editor sits in the track tab', async ({ page }) => {
    await bootApp(page)
    await page.locator('.mtb-btn[data-tab="track"]').tap()
    await expect(page.locator('#te-panel #ne-container')).toBeVisible()

    await page.locator('.mtb-btn[data-tab="synth"]').tap()
    const scrolls = await page
        .locator('#soft-synth-panel')
        .evaluate((panel) =>
            [panel, ...panel.querySelectorAll('.ss-scroll')].some(
                (el) => /auto|scroll/.test(getComputedStyle(el).overflowY) && el.scrollHeight >= el.clientHeight,
            ),
        )
    expect(scrolls).toBe(true)
})
