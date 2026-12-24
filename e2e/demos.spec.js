// e2e/demos.spec.js
// The demo browser of the Song and Pattern views: demos load on demand and play with sounds this app has.

import { test, expect } from '@playwright/test'
import { bootApp, bootGrid, openView } from './fixtures.js'

test('a demo song is fetched on demand, added, and played', async ({ page }) => {
    const demoRequests = []
    page.on('request', (request) => {
        if (request.url().includes('/data/demos/')) demoRequests.push(request.url().split('/').pop())
    })
    await bootApp(page)
    expect(demoRequests, 'no demo is read at startup').toEqual([])

    await openView(page, 'song')
    await page.getByRole('button', { name: 'Demo songs and patterns by style' }).click()
    await page.locator('#sg-demo-style').selectOption({ label: 'Space Age & Concrete (2 songs, 4 patterns)' })
    await page.locator('[data-demo-song]').first().click()
    await expect(page.locator('[data-demo-song]').first()).toContainText('✓')
    await page.locator('[data-demo-close]').click()
    await expect(page.locator('.sv-title')).toContainText('Moog Parade')
    expect(new Set(demoRequests)).toEqual(new Set(['index.json', '15-space_age.json']))

    await page.locator('.mb-play').click()
    await page.waitForFunction(() => window.__e2e.serviceRegistry.transport?.isRunning === true)
    const silentTracks = await page.evaluate(() => {
        const { appState, soundRegistry } = window.__e2e
        const played = appState.patterns.filter((p) => p.name.startsWith('Moog Parade'))
        return played
            .flatMap((p) => p.tracks)
            .filter((t) =>
                t.useSoftSynth
                    ? !soundRegistry.generatedSounds[t.synthSoundKey]
                    : !soundRegistry.sounds[t.sampleId]?.buffer,
            )
            .map((t) => t.name)
    })
    expect(silentTracks).toEqual([])
})

test('every demo is added at once from the Pattern view, and is still there after a reload', async ({ page }) => {
    await bootGrid(page)
    await page.locator('[data-pp-action="demos"]').click()
    const items = page.locator('.sg-demo-item')
    await expect(items.first()).toBeVisible()
    const demoCount = await items.count()
    expect(demoCount).toBeGreaterThan(180)

    await page.locator('[data-demo-all]').click()
    await expect(items.filter({ hasText: '✓' })).toHaveCount(demoCount)
    await page.locator('[data-demo-close]').click()

    const libraryState = () =>
        page.evaluate(async () => {
            const { appState, serviceRegistry, soundRegistry } = window.__e2e
            // an auto-assigned track gets its sample from the kit when its pattern is selected or played
            const autoAssign = await serviceRegistry.getAutoAssign()
            const silentTracks = appState.patterns.flatMap((pattern) => {
                autoAssign.autoAssignSounds(pattern)
                return Object.values(pattern.tracks)
                    .filter((t) =>
                        t.useSoftSynth
                            ? !soundRegistry.generatedSounds[t.synthSoundKey]
                            : !soundRegistry.drumkitList.some(({ instruments }) =>
                                  instruments.some(({ url }) => url === t.sampleId),
                              ),
                    )
                    .map((t) => `${pattern.name}/${t.name}`)
            })
            return { count: appState.patterns.length + appState.songs.length, silentTracks }
        })
    expect(await libraryState()).toEqual({ count: demoCount, silentTracks: [] })

    await page.waitForTimeout(1500) // the library is saved 500 ms after its last change
    await bootApp(page)
    expect(await libraryState()).toEqual({ count: demoCount, silentTracks: [] })
})

test('"More patterns…" in the pattern list opens the demo browser and keeps the selection', async ({ page }) => {
    await bootApp(page)
    const list = page.locator('.mb-header select').filter({ hasText: 'More patterns…' })
    const selected = () => list.evaluate((select) => /** @type {any} */ (select).selectedOptions[0].textContent)
    const before = await selected()

    await list.click()
    await page.locator('.od-select-option', { hasText: 'More patterns…' }).click()
    await expect(page.locator('.sg-demos')).toBeVisible()
    expect(await selected()).toBe(before)

    await page.locator('[data-demo-pattern="techno-acid"]').click()
    await page.locator('[data-demo-close]').click()
    expect(await selected()).toBe('Techno Acid')
})
