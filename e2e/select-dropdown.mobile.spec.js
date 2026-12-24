// e2e/select-dropdown.mobile.spec.js
//
// The themed list of a <select> under a finger (src/ui/select_dropdown.js): a
// swipe scrolls it, a tap picks, and nothing behind the list gets the tap.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const POPUP = '.od-select-popup'

/** Taps a point as a finger does: locator.tap() would first wait for a stable target. */
async function tapCenter(page, locator) {
    const { x, y, width, height } = await locator.boundingBox()
    await page.touchscreen.tap(x + width / 2, y + height / 2)
}

/** Waits until the list no longer glides: the row a finger aims at must not move away. */
async function settle(popup) {
    let last = -1
    await expect
        .poll(
            async () => {
                const top = await popup.evaluate((el) => el.scrollTop)
                const isStill = top === last
                last = top
                return isStill
            },
            { intervals: [150] },
        )
        .toBe(true)
}

/** Swipes up from the lower part of the popup, with real touch events. */
async function swipeUp(page) {
    const { x, y, width, height } = await page.locator(POPUP).boundingBox()
    const client = await page.context().newCDPSession(page)
    const touch = (type, touchPoints) => client.send('Input.dispatchTouchEvent', { type, touchPoints })
    const point = (dy) => [{ x: x + width / 2, y: y + height - 60 - dy }]
    await touch('touchStart', point(0))
    for (let dy = 20; dy <= 200; dy += 20) await touch('touchMove', point(dy))
    await touch('touchEnd', [])
}

/** The toolbar pattern list and the kit list, by an option only each of them has. */
const LISTS = {
    pattern: (page) => page.locator('select:visible').filter({ hasText: 'More patterns' }).first(),
    kit: async (page) => {
        const name = await page.evaluate(() => window.__e2e.soundRegistry.drumkitList[0].name)
        return page.locator('select:visible').filter({ hasText: name }).first()
    },
}

for (const [name, find] of Object.entries(LISTS)) {
    test(`the ${name} list scrolls, picks on a tap, and opens again`, async ({ page }) => {
        await bootApp(page)
        const select = await find(page)
        const popup = page.locator(POPUP)
        const before = await select.inputValue()

        await tapCenter(page, select)
        await expect(popup).toBeVisible()
        await popup.evaluate((el) => (el.scrollTop = 0))
        await swipeUp(page)
        await expect.poll(() => popup.evaluate((el) => el.scrollTop)).toBeGreaterThan(20)
        expect(await select.inputValue()).toBe(before)
        await settle(popup)

        // the address bar of a phone slides: the page is resized and scrolled
        await page.evaluate(() => {
            window.dispatchEvent(new Event('resize'))
            document.dispatchEvent(new Event('scroll'))
        })
        await expect(popup).toBeVisible()

        await page.evaluate(() => {
            window.__clicksBehind = 0
            document.addEventListener('click', () => window.__clicksBehind++)
        })
        const row = popup.locator('.od-select-option:not(.is-selected)').nth(4)
        const picked = await row.getAttribute('data-index')
        // the swipe may have taken it off the list's window
        await row.evaluate((el) => el.scrollIntoView({ block: 'center' }))
        await settle(popup)
        await tapCenter(page, row)
        await expect(popup).toHaveCount(0)
        await expect(select).toHaveValue(picked)
        expect(await page.evaluate(() => window.__clicksBehind)).toBe(0)

        await tapCenter(page, select)
        await expect(popup).toBeVisible()
        await tapCenter(page, popup.locator('.od-select-option').nth(3))
        await expect(select).toHaveValue('3')
    })
}
