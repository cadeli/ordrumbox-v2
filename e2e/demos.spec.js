// e2e/demos.spec.js
// The demo browser of the Song view: demos load on demand and play with sounds this app has.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

test('a demo song is fetched on demand, added, and played', async ({ page }) => {
    const demoRequests = []
    page.on('request', (request) => {
        if (request.url().includes('/data/demos/')) demoRequests.push(request.url().split('/').pop())
    })
    await bootApp(page)
    expect(demoRequests, 'no demo is read at startup').toEqual([])

    await page.locator('.tb-view-btn[data-view="song"]').click()
    await page.locator('#sg-demos').click()
    await page.locator('#sg-demo-style').selectOption({ label: 'Space Age & Concrete' })
    await page.locator('[data-demo-song]').first().click()
    await expect(page.locator('[data-demo-song]').first()).toContainText('✓')
    await page.locator('[data-demo-close]').click()
    await expect(page.locator('#sa-title')).toHaveText('Moog Parade')
    expect(new Set(demoRequests)).toEqual(new Set(['index.json', '15-space_age.json']))

    await page.locator('button.tb-start').click()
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
