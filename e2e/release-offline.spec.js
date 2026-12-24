// e2e/release-offline.spec.js
//
// The release build, unlike the dev server of the other specs: after a single visit, the
// app must start without a network.

import { cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'
import { build, preview } from 'vite'

const ROOT = join(import.meta.dirname, '..')

let outDir
let server
let url

test.beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'ordrumbox-release-'))
    await build({ root: ROOT, logLevel: 'error', build: { outDir, emptyOutDir: true } })
    // what `npm run build` copies next to the bundle
    cpSync(join(ROOT, 'manifest.json'), join(outDir, 'manifest.json'))
    for (const dir of ['data', 'kits', 'images']) {
        cpSync(join(ROOT, 'assets', dir), join(outDir, 'assets', dir), { recursive: true })
    }
    server = await preview({ root: ROOT, logLevel: 'error', build: { outDir }, preview: { port: 3170, open: false } })
    url = server.resolvedUrls.local[0]
})

test.afterAll(async () => {
    await server?.close()
    rmSync(outDir, { recursive: true, force: true })
})

async function startApp(page) {
    await page.locator('#waiting-screen-start-btn').click()
    await expect(page.locator('#waiting-screen')).toBeHidden({ timeout: 15_000 })
    await expect(page.locator('.mb-dj')).toBeVisible()
}

test('the release starts offline after a single visit', async ({ page, context }) => {
    await page.goto(url)
    await startApp(page)
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('response', (response) => {
        if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`)
    })
    await context.setOffline(true)
    await page.reload()
    await startApp(page)
    // the faces of this view were never shown while online
    await page.locator('.mb-tab[data-tab="breed"]').click()
    await page.getByRole('button', { name: 'Give it a synth' }).click()
    await expect(page.locator('.mb-member[data-child="0"]')).toBeEnabled({ timeout: 15_000 })

    expect(errors).toEqual([])
})
