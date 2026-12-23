// e2e/song-files.spec.js
//
// Saving, reloading, exporting and importing a whole song through the Song view.

import fs from 'node:fs'
import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const openSongView = (page) => page.locator('.tb-view-btn[data-view="song"]').click()

/** What a song file must bring back: every pattern with its notes, and the arrangements. */
function songContent(page) {
    return page.evaluate(() => {
        const { appState } = window.__e2e
        return {
            patterns: appState.patterns.map((p) => ({
                id: p.id,
                name: p.name,
                bpm: p.bpm,
                beatCount: p.beatCount,
                tracks: p.tracks.map((t) => ({
                    name: t.name,
                    notes: t.notes.map((n) => [n.beat, n.beatStep, n.velocity, n.pitch]),
                })),
            })),
            songs: appState.songs.map(({ name, bpm, clips }) => ({ name, bpm, clips })),
        }
    })
}

/** Adds a note on the first empty cell of the grid and names the song. */
async function editSong(page, name) {
    const before = await page.locator('#pattern-panel .pp-cell.filled').count()
    await page.locator('#pattern-panel .pp-cell:not(.filled):not(.pp-cell-out)').first().click()
    await expect(page.locator('#pattern-panel .pp-cell.filled')).toHaveCount(before + 1)

    await openSongView(page)
    await page.locator('#sg-song-name').dblclick()
    await page.locator('.sg-rename-input').fill(name)
    await page.locator('.sg-rename-input').press('Enter')
    await expect(page.locator('#sg-song-name')).toHaveText(name)
}

/** Replaces the song by something else, so that only a real load can bring it back. */
async function wreckSong(page) {
    await page.evaluate(() => {
        const { appState, playbackEvents } = window.__e2e
        appState.patterns.length = 1
        appState.patterns[0].tracks.forEach((t) => (t.notes = []))
        appState.songs = []
        appState.songInfos.name = 'Something else'
        playbackEvents.emit('patternStructureChange')
    })
    await expect(page.locator('#sg-song-name')).toHaveText('Something else')
}

test.describe('Song files', () => {
    test.beforeEach(async ({ page }) => {
        await bootApp(page)
    })

    test('a saved song survives a page reload and loads back whole', async ({ page }) => {
        await editSong(page, 'My saved song')
        const saved = await songContent(page)
        await page.locator('#sg-save').click()
        await expect(page.getByText('Song "My saved song" saved')).toBeVisible()

        await page.reload()
        await page.locator('#waiting-screen-start-btn').click()
        await page.waitForFunction(() => window.__e2e?.ready === true)
        await openSongView(page)
        await wreckSong(page)

        await page.locator('#sg-load').click()
        await page.locator('#sg-load-select').selectOption('My saved song')
        await page.locator('#sg-load-ok').click()

        await expect(page.locator('#sg-song-name')).toHaveText('My saved song')
        await expect(page.locator('#sg-list .sg-item')).toHaveCount(saved.patterns.length)
        expect(await songContent(page)).toEqual(saved)
    })

    test('one undo brings back the song a load replaced, arrangements included', async ({ page }) => {
        await editSong(page, 'My saved song')
        await page.locator('#sg-save').click()
        await expect(page.getByText('Song "My saved song" saved')).toBeVisible()
        await page.evaluate(() => {
            const { cmd } = window.__e2e.serviceRegistry
            cmd.addPattern('Unsaved')
            cmd.addSong({ name: 'Unsaved arrangement' })
            cmd.addPatternAtMeasure('Unsaved', 0)
        })
        const replaced = await songContent(page)

        await page.locator('#sg-load').click()
        await page.locator('#sg-load-select').selectOption('My saved song')
        await page.locator('#sg-load-ok').click()
        await expect.poll(() => songContent(page).then(({ songs }) => songs.length)).toBe(replaced.songs.length - 1)
        // the load is recorded once its samples are there
        await expect(page.locator('button[title^="Undo"][title*="Load song"]')).toBeVisible()

        await page.locator('button[title^="Undo"]').click()
        expect(await songContent(page)).toEqual(replaced)
    })

    test('a song whose name holds quotes and markup loads back', async ({ page }) => {
        const name = 'My "best" <b>beat</b> & co'
        await editSong(page, name)
        await page.locator('#sg-save').click()
        await expect(page.getByText(`Song "${name}" saved`)).toBeVisible()
        await wreckSong(page)

        await page.locator('#sg-load').click()
        await page.locator('#sg-load-select').selectOption({ label: name })
        await page.locator('#sg-load-ok').click()
        await expect(page.locator('#sg-song-name')).toHaveText(name)
    })

    test('an exported .odbox file imports back whole', async ({ page }, testInfo) => {
        await editSong(page, 'My exported song')
        const exported = await songContent(page)
        const downloadPromise = page.waitForEvent('download')
        await page.locator('#sg-export').click()
        const download = await downloadPromise
        expect(download.suggestedFilename()).toBe('My_exported_song.odbox')
        const file = testInfo.outputPath('song.odbox')
        await download.saveAs(file)

        await wreckSong(page)

        const chooserPromise = page.waitForEvent('filechooser')
        await page.locator('#sg-import').click()
        await (await chooserPromise).setFiles(file)

        await expect(page.locator('#sg-song-name')).toHaveText('My exported song')
        await expect(page.locator('#sg-list .sg-item')).toHaveCount(exported.patterns.length)
        expect(await songContent(page)).toEqual(exported)
    })

    test('an invalid song file is refused and leaves the song alone', async ({ page }, testInfo) => {
        await openSongView(page)
        const before = await songContent(page)
        const file = testInfo.outputPath('bad.odbox')
        fs.writeFileSync(file, JSON.stringify({ name: 'No patterns here' }))

        const chooserPromise = page.waitForEvent('filechooser')
        await page.locator('#sg-import').click()
        await (await chooserPromise).setFiles(file)

        await expect(page.getByText('Invalid song file')).toBeVisible()
        expect(await songContent(page)).toEqual(before)
    })
})
