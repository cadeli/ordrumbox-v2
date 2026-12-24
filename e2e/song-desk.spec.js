// e2e/song-desk.spec.js
//
// The song on a computer, with the mouse and the keys: clips, hills, measures, rows,
// loop, automation lanes and exports. The rows are drawn on a canvas, so a test acts at
// a measure and a row, and reads what the song has become.

import fs from 'node:fs'
import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

/** Those of src/ui/song_view/song_layout.js at the zoom the view opens with. */
const MEASURE = 128
const ROW = 28
const HILLS = 46
const RULER_Y = HILLS + 11

/** House and Techno, one measure long, then a clip of each further on. */
const CLIPS = [
    ['house', 0, 2],
    ['techno', 2, 2],
    ['house', 5, 1],
]

const body = (page) => page.locator('.sv-body')
const top = (page) => page.locator('.sv-top')
const rowY = (row) => row * ROW + 12
const at = (measure, row) => ({ position: { x: measure * MEASURE, y: rowY(row) } })
const key = (page, name) => page.locator('.sv-cards').getByRole('button', { name, exact: true })
const menuItem = (page, name) => page.getByRole('menuitem', { name })

/** The clips as [pattern, start, length], in the order of the song. */
const clips = (page) =>
    page.evaluate(() => {
        const { appState } = window.__e2e
        return appState.songs[appState.selectedSongIdx].clips
            .map((clip) => [clip.pattern, clip.startMeasure, clip.measureCount])
            .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))
    })

const songNow = (page) =>
    page.evaluate(() => {
        const { appState } = window.__e2e
        return structuredClone(appState.songs[appState.selectedSongIdx])
    })

const loopNow = (page) => page.evaluate(() => window.__e2e.serviceRegistry.seq.songLoop)

/** How loud the song is once rendered, over its whole length. */
const loudness = (page) =>
    page.evaluate(async () => {
        const { appState, serviceRegistry } = window.__e2e
        await serviceRegistry.seq.assignSongSounds()
        const exporter = await serviceRegistry.getWavExporter()
        const song = appState.songs[appState.selectedSongIdx]
        const blob = await exporter.exportSongToWav(song, { patterns: appState.patterns })
        const context = new OfflineAudioContext(1, 1, 44100)
        const samples = (await context.decodeAudioData(await blob.arrayBuffer())).getChannelData(0)
        return Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length)
    })

const undo = (page) => page.getByRole('button', { name: 'Undo', exact: true }).click()

/** Drags on a canvas from one place to another. */
async function drag(page, canvas, from, to, options = {}) {
    const box = await canvas.boundingBox()
    await page.mouse.move(box.x + from.x, box.y + from.y)
    await page.mouse.down(options)
    await page.mouse.move(box.x + (from.x + to.x) / 2, box.y + (from.y + to.y) / 2)
    await page.mouse.move(box.x + to.x, box.y + to.y)
    await page.mouse.up(options)
}

const place = (measure, row) => at(measure, row).position

test.beforeEach(async ({ page }) => {
    await bootApp(page)
    await page.locator('.mb-tab[data-tab="song"]').click()
    await page.evaluate((written) => {
        const { serviceRegistry } = window.__e2e
        serviceRegistry.cmd.addSong({ name: 'Desk', bpm: 240 })
        serviceRegistry.cmd.editSong('Fixture', (song) => {
            song.clips = written.map(([pattern, startMeasure, measureCount]) => ({
                pattern,
                startMeasure,
                measureCount,
            }))
        })
    }, CLIPS)
    await expect(page.locator('.sv-name')).toHaveText(['House', 'Techno'])
})

test('clips are moved, stretched and added with the mouse, each in one undo step', async ({ page }) => {
    await expect(page.locator('.sv-title')).toHaveText('Song Desk 6 measures plays at 240 BPM')

    await drag(page, body(page), place(2.5, 1), place(3.5, 1))
    await expect.poll(() => clips(page)).toEqual([CLIPS[0], ['techno', 3, 2], CLIPS[2]])
    await undo(page)
    await expect.poll(() => clips(page)).toEqual(CLIPS)

    // by its right edge
    await drag(page, body(page), { x: 2 * MEASURE - 3, y: rowY(0) }, { x: 3 * MEASURE, y: rowY(0) })
    await expect.poll(() => clips(page)).toEqual([['house', 0, 3], CLIPS[1], CLIPS[2]])
    await undo(page)

    await body(page).dblclick(at(4.5, 1))
    await expect.poll(() => clips(page)).toEqual([CLIPS[0], CLIPS[1], ['techno', 4, 1], CLIPS[2]])
    await undo(page)
    await expect.poll(() => clips(page)).toEqual(CLIPS)

    // never before the start
    await drag(page, body(page), place(1.5, 0), place(0.2, 0))
    await expect.poll(() => clips(page)).toEqual(CLIPS)

    await page.getByLabel('New pattern').selectOption({ label: 'Bossa Nova' })
    await expect(page.locator('.sv-name')).toHaveText(['House', 'Techno', 'Bossa Nova'])
})

test('clips caught together are repeated, moved, copied and deleted with the keys', async ({ page }) => {
    // from an empty place, over the first two
    await drag(page, body(page), place(3.8, 0), place(1, 1))
    await page.keyboard.press('Control+d')
    const repeated = [CLIPS[0], CLIPS[1], ['house', 4, 2], CLIPS[2], ['techno', 6, 2]]
    await expect.poll(() => clips(page)).toEqual(repeated)

    // the copies are the ones selected now
    await page.keyboard.press('Alt+ArrowRight')
    await expect.poll(() => clips(page)).toContainEqual(['techno', 7, 2])
    await page.keyboard.press('Delete')
    await expect.poll(() => clips(page)).toEqual(CLIPS)

    await body(page).click(at(2.5, 1))
    await page.keyboard.press('Control+c')
    await top(page).click({ position: { x: 6.5 * MEASURE, y: RULER_Y } })
    await page.keyboard.press('Control+v')
    await expect.poll(() => clips(page)).toEqual([...CLIPS, ['techno', 6, 2]])

    await page.keyboard.press('Control+a')
    await page.keyboard.press('Control+x')
    await expect.poll(() => clips(page)).toEqual([])
    await expect(page.locator('.sv-empty')).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect.poll(async () => (await clips(page)).length).toBe(4)
})

test('a clip is split from its menu and opens its pattern on a double click', async ({ page }) => {
    await body(page).click({ ...at(1.5, 0), button: 'right' })
    await menuItem(page, 'Split at measure 2').click()
    await expect.poll(() => clips(page)).toEqual([['house', 0, 1], ['house', 1, 1], CLIPS[1], CLIPS[2]])

    await body(page).dblclick(at(2.5, 1))
    await expect(page.locator('#pattern-panel')).toBeVisible()
    expect(await page.evaluate(() => window.__e2e.appState.selectedPattern.id)).toBe('techno')
})

test('a hill pulled down calms its clip, and what it plays', async ({ page }) => {
    const energies = async () => (await songNow(page)).clips.map(({ energy }) => energy ?? 0)
    const foot = { x: MEASURE, y: HILLS - 8 }
    await drag(page, top(page), foot, { x: MEASURE, y: HILLS + 60 })
    await expect.poll(energies).toEqual([-100, 0, 0])
    const calm = await loudness(page)
    await undo(page)
    await expect.poll(energies).toEqual([0, 0, 0])
    expect(calm).toBeLessThan(0.95 * (await loudness(page)))

    await top(page).click({ position: foot, button: 'right' })
    await menuItem(page, 'Wilder').click()
    await expect.poll(energies).toEqual([50, 0, 0])
})

test('rows are muted, soloed and put in another order', async ({ page }) => {
    const row = (name) => page.locator('.sv-row', { hasText: name })
    await page.getByRole('button', { name: 'Mute House' }).click()
    await expect(row('House')).toHaveClass(/is-silent/)
    await undo(page)
    await page.getByRole('button', { name: 'Solo Techno' }).click()
    await expect(row('House')).toHaveClass(/is-silent/)
    await expect(row('Techno')).not.toHaveClass(/is-silent/)

    const names = page.locator('.sv-names')
    await drag(page, names, place(0.3, 0), place(0.3, 1))
    await expect(page.locator('.sv-name')).toHaveText(['Techno', 'House'])
    // the drag was not a click on the name
    expect(await page.evaluate(() => window.__e2e.appState.selectedPattern.id)).not.toBe('house')

    await row('House').click({ button: 'right', position: { x: 40, y: 10 } })
    await menuItem(page, 'Delete row').click()
    await expect(page.locator('.sv-name')).toHaveText(['Techno'])
})

test('measures are inserted, deleted and repeated with what is on them', async ({ page }) => {
    await top(page).click({ position: { x: MEASURE * 1.5, y: RULER_Y } })
    await key(page, 'Insert a measure at the cursor').click()
    await expect
        .poll(() => clips(page))
        .toEqual([
            ['house', 0, 1],
            ['house', 2, 1],
            ['techno', 3, 2],
            ['house', 6, 1],
        ])
    await key(page, 'Delete the measure at the cursor').click()
    await expect.poll(async () => (await clips(page)).at(-1)).toEqual(CLIPS[2])

    // repeats the measures of the loop: the clip of the third and fourth ones
    await drag(page, top(page), { x: 2 * MEASURE + 2, y: RULER_Y }, { x: 4 * MEASURE, y: RULER_Y })
    await top(page).click({ position: { x: 3 * MEASURE, y: RULER_Y }, button: 'right' })
    await menuItem(page, 'Repeat measures 3-4').click()
    await expect.poll(() => clips(page)).toContainEqual(['techno', 4, 2])
    await expect.poll(async () => (await clips(page)).at(-1)).toEqual(['house', 7, 1])
})

test('swap, break and finish rearrange the song, and are undone at once', async ({ page }) => {
    const before = await songNow(page)
    for (const name of ['Swap two parts of the song', 'A break before a part', 'A finish that climbs']) {
        await key(page, name).click()
        await expect.poll(async () => (await songNow(page)).clips).not.toEqual(before.clips)
        await undo(page)
        await expect.poll(async () => (await songNow(page)).clips).toEqual(before.clips)
    }
})

test('the song played goes round the loop drawn on the ruler', async ({ page }) => {
    await drag(page, top(page), { x: 2 * MEASURE + 2, y: RULER_Y }, { x: 3 * MEASURE, y: RULER_Y })
    await expect.poll(() => loopNow(page)).toEqual({ first: 2, end: 3, isOn: true })
    await top(page).click({ position: { x: 2.5 * MEASURE, y: RULER_Y } })
    await page.locator('.mb-header').getByText('PATT', { exact: true }).click()
    await page.locator('.mb-play').click()
    // the loop lasts one second at this tempo: the song would be far past it without
    const ticks = []
    for (let i = 0; i < 12; i++) {
        ticks.push(await page.evaluate(() => window.__e2e.serviceRegistry.seq.songTick))
        await page.waitForTimeout(250)
    }
    const heard = ticks.slice(1).map((tick) => tick / 128)
    expect(Math.min(...heard)).toBeGreaterThanOrEqual(2)
    expect(Math.max(...heard)).toBeLessThanOrEqual(3.1)
    expect(heard.some((measure, i) => i > 0 && measure < heard[i - 1])).toBe(true)

    await page.keyboard.press('Control+l')
    await expect.poll(async () => (await loopNow(page)).isOn).toBe(false)
    await key(page, 'Remove the loop').click()
    await expect.poll(() => loopNow(page)).toBeNull()
})

test('a lane is drawn, moved by its line and erased, each in one undo step', async ({ page }) => {
    await page.getByLabel('New automation').selectOption({ label: 'Volume KICK' })
    await expect(page.locator('.sv-lane')).toContainText('Volume KICK')
    await expect(page.locator('.sv-lane')).toContainText('silent..0.0 dB')
    const points = async () => (await songNow(page)).automations[0].points
    const valueAt = async (step) => {
        const held = (await points()).filter((point) => point.step <= step).at(-1)
        return held?.value ?? null
    }
    // its rows come after those of the patterns and the button that adds one
    const laneTop = 3 * ROW
    const height = 2 * ROW - 4
    const yOf = (value) => laneTop + 1 + (1 - value) * height

    // two measures going down
    await drag(page, body(page), { x: 2, y: yOf(1) }, { x: 2 * MEASURE - 3, y: yOf(0.2) })
    await expect.poll(() => valueAt(0)).toBeCloseTo(1, 1)
    expect(await valueAt(16)).toBeCloseTo(0.6, 1)
    expect(await valueAt(31)).toBeCloseTo(0.2, 1)
    const drawn = await points()

    await drag(page, body(page), { x: 0.5 * MEASURE, y: yOf(0.6) }, { x: MEASURE, y: yOf(0.6) }, { button: 'right' })
    await expect.poll(points).not.toEqual(drawn)
    await undo(page)
    await expect.poll(points).toEqual(drawn)

    await body(page).click({ position: { x: 2.5 * MEASURE, y: yOf(0.5) }, button: 'right' })
    page.once('dialog', (dialog) => dialog.accept('silent'))
    await menuItem(page, 'Enter a value...').click()
    await expect.poll(async () => (await points()).find(({ step }) => step === 40)?.value).toBe(0)

    await page.locator('.sv-lane').click({ button: 'right' })
    await menuItem(page, 'Bypass lane').click()
    await expect(page.locator('.sv-lane')).toContainText('BYP')
    await page.locator('.sv-lane').click({ button: 'right' })
    await menuItem(page, 'Delete lane').click()
    await expect(page.locator('.sv-lane')).toHaveCount(0)
})

test('songs are made, copied, renamed, described and deleted', async ({ page }) => {
    const songs = page.getByLabel('Song shown')
    const names = () => songs.locator('option').allTextContents()
    const before = await names()
    await key(page, 'Duplicate the song').click()
    await expect(songs.locator('option:checked')).toHaveText('Desk copy')
    expect(await clips(page)).toEqual(CLIPS)

    page.once('dialog', (dialog) => dialog.accept('Encore'))
    await key(page, 'Rename the song').click()
    await expect(songs.locator('option:checked')).toHaveText('Encore')
    await page.getByLabel('Description of the song').fill('Last one')
    await page.keyboard.press('Enter')
    await expect.poll(async () => (await songNow(page)).description).toBe('Last one')

    await key(page, 'Delete the song').click()
    await expect.poll(names).toEqual(before)
    await songs.selectOption('0')
    await expect(page.locator('.sv-title')).not.toContainText('Desk')
})

test('the page zooms, fits the whole song and goes along it', async ({ page }) => {
    const thumb = page.locator('.sv-thumb')
    const widthOf = async () => (await thumb.boundingBox()).width
    // the scroll bar follows the song a frame after its names
    await expect.poll(widthOf).toBeGreaterThan(400)
    const opened = await widthOf()
    await key(page, 'Zoom in').click()
    await expect.poll(widthOf).toBeLessThan(opened)
    await body(page).hover()
    await page.mouse.wheel(0, 300)
    await expect.poll(async () => await thumb.evaluate((el) => parseFloat(el.style.left))).toBeGreaterThan(0)
    await key(page, 'The whole song across the page').click()
    await expect.poll(() => thumb.evaluate((el) => parseFloat(el.style.left))).toBe(0)

    await key(page, 'Demo songs and patterns by style').click()
    await expect(page.locator('dialog, [role="dialog"]').first()).toBeVisible()
})

test('the song is exported as audio, as one file per instrument and as MIDI', async ({ page }) => {
    for (const [name, extension, magic] of [
        ['Export the song as audio', 'wav', 'RIFF'],
        ['Export one audio file per instrument', 'zip', 'PK\x03\x04'],
        ['Export the song as MIDI', 'mid', 'MThd'],
    ]) {
        const downloading = page.waitForEvent('download')
        await key(page, name).click()
        const download = await downloading
        expect(download.suggestedFilename()).toBe(`ordrumbox-Desk.${extension}`)
        const bytes = fs.readFileSync(await download.path())
        expect(bytes.subarray(0, 4).toString('latin1')).toBe(magic)
        // each instrument of the two patterns has its file, named in the archive
        if (extension === 'zip') expect(bytes.toString('latin1')).toContain('KICK.wav')
    }
})

test('energies, rows and lanes come back with the library saved', async ({ page }) => {
    await page.evaluate(() => {
        window.__e2e.serviceRegistry.cmd.editSong('All of it', (song) => {
            song.clips[0].energy = -40
            song.mutedRows = ['techno']
            song.rowOrder = ['techno', 'house']
            song.automations = [{ instrument: 'KICK', target: 'cutoff', rows: 3, points: [{ step: 0, value: 0.5 }] }]
        })
    })
    const written = await songNow(page)
    page.once('dialog', (dialog) => dialog.accept('Kept'))
    await key(page, 'Save the library in the browser').click()
    await expect(page.getByText('Song "Kept" saved')).toBeVisible()
    await page.reload()
    await page.locator('#waiting-screen-start-btn').click()
    await page.waitForFunction(() => window.__e2e?.ready === true)
    await page.locator('.mb-tab[data-tab="song"]').click()
    await key(page, 'Load a library saved in the browser').click()
    await page.locator('#sg-load-ok').click()
    await page.getByLabel('Song shown').selectOption({ label: 'Desk' })
    await expect(page.locator('.sv-title')).toContainText('Desk')
    expect(await songNow(page)).toEqual(written)
    await expect(page.locator('.sv-name')).toHaveText(['Techno', 'House'])
})
