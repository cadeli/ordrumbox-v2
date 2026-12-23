// e2e/color-scheme.spec.js
//
// The color scheme lives in settings.json (written by the MCP setColorScheme
// tool — the file only overrides the stored value when it carries a NEW
// number, see ResourcesLoader) and in IndexedDB (the 'c' shortcut's cycle,
// persisted by saveSettings). Either way it is normalized on load and applied
// to <html data-scheme> by applyColorScheme(). The service worker is blocked
// here so page.route can answer the settings fetch deterministically.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

test.use({ serviceWorkers: 'block' })

function routeSettings(page, colorScheme) {
    return page.route('**/settings.json', (route) =>
        route.fulfill({
            contentType: 'application/json',
            body: JSON.stringify({ version: 1, sampleDirs: [], maxSampleDirs: 10, colorScheme }),
        }),
    )
}

test('applies the stored color scheme at boot', async ({ page }) => {
    await routeSettings(page, 2)
    await bootApp(page)

    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.scheme)).toBe('2')
    // the override really drives the tokens, not just the attribute
    await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()))
        .toBe('#ffb02e')
})

test('falls back to Cartoon for an unknown stored value', async ({ page }) => {
    await routeSettings(page, 42)
    await bootApp(page)

    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.scheme)).toBe('4')
    await expect
        .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()))
        .toBe('#822864')
})

test('applies Cartoon when the shipped settings.json has no override', async ({ page }) => {
    await bootApp(page)

    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.scheme)).toBe('4')
})

test('the "c" key cycles through the schemes and the choice survives a reload', async ({ page }) => {
    await bootApp(page)
    const scheme = () => page.evaluate(() => document.documentElement.dataset.scheme)
    await expect.poll(scheme).toBe('4')

    for (const next of ['1', '2', '3', '4', '1', '2']) {
        await page.keyboard.press('c')
        await expect.poll(scheme).toBe(next)
    }

    // wait for the 'c' handler's saveSettings() to land before reloading
    await expect
        .poll(async () =>
            page.evaluate(async () => {
                const { idbGet } = await import('/src/core/idb.js')
                const settings = await idbGet('settings', 'ordrumbox_settings')
                return settings?.colorScheme ?? null
            }),
        )
        .toBe(2)

    await page.reload()
    await bootApp(page)
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.scheme)).toBe('2')
})

test('Cartoon draws each track with its own character, and the other schemes with none', async ({ page }) => {
    await bootApp(page)
    const faces = page.locator('#pattern-panel .pp-face')
    await expect(faces.first()).toBeVisible()

    // every character asked for has its drawing, on the faces as on the notes
    const masks = await page.evaluate(() =>
        [...document.querySelectorAll('#pattern-panel .pp-track[data-character]')].map((row) => [
            row.dataset.character,
            getComputedStyle(row.querySelector('.pp-face'), '::before').maskImage,
        ]),
    )
    expect(masks.length).toBeGreaterThan(3)
    for (const [, mask] of masks) expect(mask).toMatch(/^url\(/)
    // one drawing per character (its URL holds the drawing itself, Vite inlines small files)
    const characters = new Set(masks.map(([character]) => character))
    expect(characters.size).toBeGreaterThan(3)
    expect(new Set(masks.map(([, mask]) => mask)).size).toBe(characters.size)

    await page.keyboard.press('c')
    await expect(faces.first()).toBeHidden()
    await expect(page.locator('.op-dj')).toBeHidden()
})

test('the DJ of Cartoon plays with the transport and rests with it', async ({ page }) => {
    await bootApp(page)
    const pose = () => page.locator('.op-dj').evaluate((el) => el.style.getPropertyValue('--pose'))
    const rest = await pose()

    await page.locator('.tb-start').click()
    const seen = new Set()
    await expect
        .poll(async () => {
            seen.add(await pose())
            return seen.size
        })
        .toBeGreaterThan(3)

    await page.locator('.tb-start').click()
    await expect.poll(pose).toBe(rest)
})
