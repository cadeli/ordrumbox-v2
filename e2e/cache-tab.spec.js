// e2e/cache-tab.spec.js
//
// The Cache tab of the Tools panel: what it lists, and what each button really deletes.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const rows = (page, label) =>
    page
        .locator('#tp-cache-list .tp-cache-item')
        .filter({ has: page.locator(`.tp-cache-item-label:text-is("${label}")`) })

async function openCacheTab(page) {
    await page.locator('.tb-tools').click()
    await page.locator('.ne-tab-btn[data-ne-tab="cache"]').click()
    await page.locator('#tp-cache-refresh').click()
}

test.describe('Tools panel — Cache tab', () => {
    test.beforeEach(async ({ page }) => {
        await bootApp(page)
        await openCacheTab(page)
        // the caches are written in the background after the boot
        await expect(async () => {
            await page.locator('#tp-cache-refresh').click()
            await expect(rows(page, 'DK')).not.toHaveCount(0, { timeout: 500 })
            await expect(rows(page, 'SMP')).not.toHaveCount(0, { timeout: 500 })
        }).toPass()
    })

    test('Clear Drumkits empties the kits only, Clear Samples the samples only', async ({ page }) => {
        page.on('dialog', (dialog) => dialog.accept())
        await page.locator('#tp-cache-clear-drumkits').click()
        await expect(rows(page, 'DK')).toHaveCount(0)
        await expect(rows(page, 'SMP')).not.toHaveCount(0)

        await page.locator('#tp-cache-clear-samples').click()
        await expect(rows(page, 'SMP')).toHaveCount(0)
    })

    test('the cross on a row deletes that entry, once confirmed', async ({ page }) => {
        const samples = rows(page, 'SMP')
        const count = await samples.count()
        const key = await samples.first().locator('.tp-cache-item-key').textContent()
        const deleteBtn = samples.first().locator('.tp-cache-item-del')

        page.once('dialog', (dialog) => dialog.dismiss())
        await deleteBtn.click()
        await expect(samples).toHaveCount(count)

        page.once('dialog', (dialog) => dialog.accept())
        await deleteBtn.click()
        await expect(samples).toHaveCount(count - 1)
        await expect(page.locator(`.tp-cache-item-key:text-is("${key}")`)).toHaveCount(0)
    })

    test('no button deletes anything when its confirmation is refused', async ({ page }) => {
        const all = page.locator('#tp-cache-list .tp-cache-item')
        const count = await all.count()
        let dialogCount = 0
        page.on('dialog', (dialog) => {
            dialogCount++
            return dialog.dismiss()
        })
        for (const id of ['patterns', 'drumkits', 'samples', 'all']) {
            await page.locator(`#tp-cache-clear-${id}`).click()
        }
        expect(dialogCount).toBe(4)

        await page.locator('#tp-cache-refresh').click()
        await expect(all).toHaveCount(count)
    })

    test('the app boots with its patterns after a Factory Reset', async ({ page }) => {
        page.on('dialog', (dialog) => dialog.accept())
        await page.locator('#tp-cache-clear-all').click()
        await expect(page.locator('#tp-cache-list')).toContainText('No cached files')

        await page.reload()
        await page.locator('#waiting-screen-start-btn').click()
        await page.waitForFunction(() => window.__e2e?.ready === true)
        await expect(page.locator('#pattern-panel .pp-cell.filled').first()).toBeVisible()
    })
})
