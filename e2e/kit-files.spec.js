// e2e/kit-files.spec.js
//
// Exporting, importing and extending a drum kit through the Drumkit Manager.

import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'
import { buildWav } from '../tests/helpers/wav_builder.js'

const kitNames = (page) => page.evaluate(() => window.__e2e.soundRegistry.drumkitList.map((k) => k.name))
const listItems = (page) => page.locator('#dm-list .dm-list-item')

/** Exports the current kit and returns the parsed file. */
async function exportKit(page) {
    const downloadPromise = page.waitForEvent('download')
    await page.locator('#dm-save-kit').click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toMatch(/^ordrumbox-drumkit-.+\.json$/)
    return JSON.parse(fs.readFileSync(await download.path(), 'utf8'))
}

async function importKit(page, testInfo, kit) {
    const file = testInfo.outputPath('kit.json')
    fs.writeFileSync(file, JSON.stringify(kit))
    await page.locator('#dm-load-kit-file').setInputFiles(file)
}

async function writeWav(file, freq) {
    const wav = await buildWav({ duration: 0.2, onsets: [{ sample: 0, freq }] })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(wav))
}

test.describe('Drum kit files', () => {
    test.beforeEach(async ({ page }) => {
        await bootApp(page)
        await page.locator('.tb-view-btn[data-view="kit"]').click()
        await expect(listItems(page).first()).toBeVisible()
    })

    test('an exported kit, edited, imports back over the same kit', async ({ page }, testInfo) => {
        const names = await kitNames(page)
        const kit = await exportKit(page)
        expect(kit.samples.length).toBeGreaterThan(0)
        expect(kit.samples).toHaveLength(await listItems(page).count())

        kit.samples[0].displayName = 'EDITED SAMPLE'
        await importKit(page, testInfo, kit)

        await expect(page.getByText(`Loaded drumkit "${kit.name}"`)).toBeVisible()
        await expect(listItems(page).filter({ hasText: 'EDITED SAMPLE' })).toHaveCount(1)
        expect(await kitNames(page), 'the kit is replaced, not added twice').toEqual(names)
        expect(await exportKit(page)).toEqual(kit)
    })

    test('a kit file without any usable sample is refused', async ({ page }, testInfo) => {
        const names = await kitNames(page)
        await importKit(page, testInfo, { name: 'Empty kit', samples: [] })

        await expect(page.getByText('Invalid drumkit JSON')).toBeVisible()
        expect(await kitNames(page)).toEqual(names)
    })

    test('a sample file is added to the current kit', async ({ page }, testInfo) => {
        const count = await listItems(page).count()
        const file = testInfo.outputPath('my_kick.wav')
        await writeWav(file, 60)
        await page.locator('#dm-add-file').setInputFiles(file)

        await expect(listItems(page).filter({ hasText: 'my_kick.wav' })).toHaveCount(1)
        await expect(listItems(page)).toHaveCount(count + 1)
    })

    test('a folder of WAV files becomes the selected kit', async ({ page }, testInfo) => {
        const names = await kitNames(page)
        const dir = testInfo.outputPath('FolderKit')
        await writeWav(path.join(dir, 'kick.wav'), 60)
        await writeWav(path.join(dir, 'snare.wav'), 200)
        await page.locator('#dm-import-dir-file').setInputFiles(dir)

        await expect(page.getByText('Imported 2 files into kit "FolderKit"')).toBeVisible()
        await expect(listItems(page)).toHaveCount(2)
        expect(await kitNames(page)).toEqual([...names, 'FolderKit'])
    })
})
