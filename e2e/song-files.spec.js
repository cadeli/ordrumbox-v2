// e2e/song-files.spec.js
//
// Saving, reloading, exporting and importing a whole song through the Song view.

import fs from 'node:fs'
import { test, expect } from '@playwright/test'
import { bootApp, headerKey, openView } from './fixtures.js'

const libraryKey = (page, name) => page.getByRole('button', { name, exact: true })
const saveKey = (page) => libraryKey(page, 'Save the library in the browser')
const loadKey = (page) => libraryKey(page, 'Load a library saved in the browser')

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

/** Adds a note on the first empty cell of the grid, then opens the Song view. */
async function editSong(page) {
    await openView(page, 'grid')
    const before = await page.locator('#pattern-panel .pp-cell.filled').count()
    await page.locator('#pattern-panel .pp-cell:not(.filled):not(.pp-cell-out)').first().click()
    await expect(page.locator('#pattern-panel .pp-cell.filled')).toHaveCount(before + 1)
    await openView(page, 'song')
}

/** Saves the library under a name. */
async function save(page, name) {
    page.once('dialog', (dialog) => dialog.accept(name))
    await saveKey(page).click()
    await expect(page.getByText(`Song "${name}" saved`)).toBeVisible()
}

async function load(page, name) {
    await loadKey(page).click()
    await page.locator('#sg-load-select').selectOption({ label: name })
    await page.locator('#sg-load-ok').click()
}

/** Replaces the song by something else, so that only a real load can bring it back. */
const wreckSong = (page) =>
    page.evaluate(() => {
        const { appState, playbackEvents } = window.__e2e
        appState.patterns.length = 1
        appState.patterns[0].tracks.forEach((t) => (t.notes = []))
        appState.songs = []
        appState.songInfos.name = 'Something else'
        playbackEvents.emit('patternStructureChange')
    })

test.describe('Song files', () => {
    test.beforeEach(async ({ page }) => {
        await bootApp(page)
    })

    test('a saved song survives a page reload and loads back whole', async ({ page }) => {
        await editSong(page)
        const saved = await songContent(page)
        await save(page, 'My saved song')

        await bootApp(page)
        await openView(page, 'song')
        await wreckSong(page)
        await load(page, 'My saved song')
        await expect.poll(() => songContent(page)).toEqual(saved)
    })

    test('one undo brings back the song a load replaced, arrangements included', async ({ page }) => {
        await editSong(page)
        await save(page, 'My saved song')
        await page.evaluate(() => {
            const { cmd } = window.__e2e.serviceRegistry
            cmd.addPattern('Unsaved')
            cmd.addSong({ name: 'Unsaved arrangement' })
            cmd.addPatternAtMeasure('Unsaved', 0)
        })
        const replaced = await songContent(page)
        const steps = () => page.evaluate(() => window.__e2e.serviceRegistry.history.pastLength)
        const before = await steps()

        await load(page, 'My saved song')
        await expect.poll(() => songContent(page).then(({ songs }) => songs.length)).toBe(replaced.songs.length - 1)
        // the load is recorded once its samples are there
        await expect.poll(steps).toBe(before + 1)

        await headerKey(page, 'Undo').click()
        expect(await songContent(page)).toEqual(replaced)
    })

    test('a song whose name holds quotes and markup loads back', async ({ page }) => {
        const name = 'My "best" <b>beat</b> & co'
        await editSong(page)
        const saved = await songContent(page)
        await save(page, name)
        await wreckSong(page)
        await load(page, name)
        await expect.poll(() => songContent(page)).toEqual(saved)
    })

    test('an exported .odbox file imports back whole', async ({ page }, testInfo) => {
        await editSong(page)
        await save(page, 'My exported song')
        const exported = await songContent(page)
        const downloadPromise = page.waitForEvent('download')
        await libraryKey(page, 'Export the library to a file').click()
        const download = await downloadPromise
        expect(download.suggestedFilename()).toBe('My_exported_song.odbox')
        const file = testInfo.outputPath('song.odbox')
        await download.saveAs(file)
        await wreckSong(page)

        // the same file opens from the Setup view, which a phone has too
        await headerKey(page, 'Setup').click()
        const chooserPromise = page.waitForEvent('filechooser')
        await page.getByRole('button', { name: 'Open a copy…' }).click()
        await (await chooserPromise).setFiles(file)
        await expect.poll(() => songContent(page)).toEqual(exported)
    })

    test('an invalid song file is refused and leaves the song alone', async ({ page }, testInfo) => {
        await openView(page, 'song')
        const before = await songContent(page)
        const file = testInfo.outputPath('bad.odbox')
        fs.writeFileSync(file, JSON.stringify({ name: 'No patterns here' }))

        const chooserPromise = page.waitForEvent('filechooser')
        await libraryKey(page, 'Import a library from a file').click()
        await (await chooserPromise).setFiles(file)

        await expect(page.getByText('Load failed: invalid song file')).toBeVisible()
        expect(await songContent(page)).toEqual(before)
    })
})
