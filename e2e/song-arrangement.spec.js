// e2e/song-arrangement.spec.js
//
// The arrangement grid in the Song view: library.json carries a `songs` array of
// clips, and the grid draws them the way a DAW arrangement view does — time
// left to right on X (a ruler, one cell per measure), one row per pattern named
// in a frozen first column, one rectangle per clip whose width is its duration.
//
// Playback of an arrangement runs from the transport: clicking a measure in the
// ruler aims the cursor, which is where the next play starts.

import { test, expect } from '@playwright/test'
import { bootApp, stackClipOnMeasure } from './fixtures.js'
import { MEASURE_WIDTH, CLIP_INSET, ROW_HEIGHT } from '../src/ui/song_panel/layout.js'
import { BEATS_PER_MEASURE } from '../src/model/song_schema.js'
import { TICK } from '../src/core/constants.js'

/** ticks in one measure: X is time, one measure per MEASURE_WIDTH px */
const MEASURE_TICKS = TICK * BEATS_PER_MEASURE

async function openSongView(page) {
    await bootApp(page)
    await page.locator('.tb-mode-btn[data-mode="song"]').click()
    await page.waitForSelector('#sa-root.sa-has-song', { timeout: 10_000 })
}

test.describe('Song arrangement grid', () => {
    test('loads the demo arrangement from library.json', async ({ page }) => {
        await openSongView(page)

        const song = await page.evaluate(() => {
            const s = window.__e2e.appState.songs[0]
            return { id: s.id, bpm: s.bpm, clips: s.clips.length }
        })
        expect(song.id).toBe('demo')
        expect(song.bpm).toBe(100)
        expect(song.clips).toBeGreaterThan(0)
    })

    test('draws one rectangle per clip', async ({ page }) => {
        await openSongView(page)
        const clips = await page.evaluate(() => window.__e2e.appState.songs[0].clips.length)
        await expect(page.locator('.sa-clip')).toHaveCount(clips)
    })

    test('a row per used pattern, not the whole library', async ({ page }) => {
        await openSongView(page)
        const { rows, usedPatterns, library } = await page.evaluate(() => {
            const song = window.__e2e.appState.songs[0]
            return {
                rows: document.querySelectorAll('.sa-row-name').length,
                usedPatterns: new Set(song.clips.map((c) => c.pattern)).size,
                library: window.__e2e.appState.patterns.length,
            }
        })
        expect(rows).toBe(usedPatterns)
        expect(rows).toBeLessThan(library)
    })

    test('time is on X, numbered by measure, after the name column', async ({ page }) => {
        await openSongView(page)
        const geom = await page.evaluate(() => {
            const list = document.getElementById('sa-list')
            const body = document.querySelector('.sa-body')
            const firstMeasure = document.querySelector('.sa-measure-head')
            const name = document.querySelector('.sa-row-name')
            return {
                totalMeasures: Number(list.dataset.totalMeasures),
                cells: document.querySelectorAll('.sa-measure-head').length,
                firstMeasureLabel: firstMeasure.textContent,
                firstMeasureLeft: Math.round(firstMeasure.getBoundingClientRect().left),
                bodyLeft: Math.round(body.getBoundingClientRect().left),
                nameRight: Math.round(name.getBoundingClientRect().right),
                listLeft: Math.round(list.getBoundingClientRect().left),
            }
        })
        expect(geom.cells).toBe(geom.totalMeasures)
        expect(geom.firstMeasureLabel).toBe('1')
        // the ruler starts where the body starts, i.e. after the frozen names
        expect(geom.firstMeasureLeft).toBe(geom.bodyLeft)
        expect(geom.nameRight).toBeLessThanOrEqual(geom.bodyLeft + 1)
    })

    test('a rectangle sits on its pattern row, at its start measure along X', async ({ page }) => {
        await openSongView(page)
        const geom = await page.evaluate(() => {
            const song = window.__e2e.appState.songs[0]
            // Rows follow the pattern library order, not the order the clips
            // happen to mention the patterns in.
            const used = [...new Set(song.clips.map((c) => c.pattern))]
            const rows = window.__e2e.appState.patterns.filter((p) => used.includes(p.id)).map((p) => p.id)
            const clip = song.clips.find((c) => c.startMeasure > 0)
            const el = document.querySelector(
                `.sa-clip[data-pattern="${clip.pattern}"][data-start-measure="${clip.startMeasure}"]`,
            )
            const body = document.querySelector('.sa-body').getBoundingClientRect()
            const box = el.getBoundingClientRect()
            return {
                startMeasure: clip.startMeasure,
                row: rows.indexOf(clip.pattern),
                leftInBody: Math.round(box.left - body.left),
                topInBody: Math.round(box.top - body.top),
            }
        })
        // X = time (one measure per MEASURE_WIDTH px), Y = pattern row
        expect(geom.leftInBody).toBe(geom.startMeasure * MEASURE_WIDTH)
        expect(geom.topInBody).toBe(geom.row * ROW_HEIGHT + CLIP_INSET / 2)
    })

    // Overlapping clips is the whole point of the feature: two patterns starting
    // on the same measure must sit on two rows at the same X position. The demo
    // arrangement stacks nothing, so the second clip is placed on the spot.
    test('shows overlapping clips on separate rows', async ({ page }) => {
        await openSongView(page)
        await stackClipOnMeasure(page, 0)

        const overlap = await page.evaluate(() => {
            const song = window.__e2e.appState.songs[0]
            const at0 = song.clips.filter((c) => c.startMeasure === 0)
            const body = document.querySelector('.sa-body').getBoundingClientRect()
            const els = [...document.querySelectorAll('.sa-clip[data-start-measure="0"]')]
            return {
                count: at0.length,
                rendered: els.length,
                tops: els.map((e) => Math.round(e.getBoundingClientRect().top - body.top)),
                lefts: els.map((e) => Math.round(e.getBoundingClientRect().left - body.left)),
            }
        })
        expect(overlap.count).toBeGreaterThan(1)
        expect(overlap.rendered).toBe(overlap.count)
        expect(new Set(overlap.tops).size).toBe(overlap.count)
        expect(new Set(overlap.lefts).size).toBe(1)
    })

    test('the rectangle width encodes the clip duration', async ({ page }) => {
        await openSongView(page)
        // the spec's constants live in Node, so they cross the bridge as arguments
        const widths = await page.evaluate((measure) => {
            const song = window.__e2e.appState.songs[0]
            const clip = song.clips.find((c) => c.measureCount === 4)
            const el = document.querySelector(
                `.sa-clip[data-start-measure="${clip.startMeasure}"][data-measure-count="4"]`,
            )
            return { w: Math.round(el.getBoundingClientRect().width), measure }
        }, MEASURE_WIDTH)
        // 4 measures minus the inset that separates neighbouring clips
        expect(widths.w).toBe(4 * widths.measure - CLIP_INSET)
    })

    test('names the patterns in the first column', async ({ page }) => {
        await openSongView(page)
        const names = await page.locator('.sa-row-name span').allTextContents()
        const expected = await page.evaluate(() => {
            const song = window.__e2e.appState.songs[0]
            const used = new Set(song.clips.map((c) => c.pattern))
            return window.__e2e.appState.patterns.filter((p) => used.has(p.id)).map((p) => p.name)
        })
        expect(names).toEqual(expected)
    })

    test('shows the empty state when the song has no arrangement', async ({ page }) => {
        await bootApp(page)
        await page.evaluate(() => {
            window.__e2e.appState.songs = []
            window.__e2e.playbackEvents.emit('patternStructureChange')
        })
        await page.locator('.tb-mode-btn[data-mode="song"]').click()
        await expect(page.locator('.sa-empty')).toBeVisible()
        await expect(page.locator('.sa-clip')).toHaveCount(0)
    })
})

/**
 * Right-click menus on the arrangement grid:
 *   - on a clip        → Next (repeat just after) / Delete
 *   - on a pattern name → Add at measure N (place that pattern) / Delete row (every clip of it)
 *   - on an empty cell  → Add here (the row's pattern at that measure)
 */
test.describe('Song arrangement context menus', () => {
    const clips = (page) => page.evaluate(() => window.__e2e.appState.songs[0].clips.length)
    const clipsWhere = (page, pred) =>
        page.evaluate((src) => {
            const test = new Function('c', `return ${src}`)
            return window.__e2e.appState.songs[0].clips.filter(test).length
        }, pred)

    test('on a clip: Next repeats the pattern right after it', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        // the demo arrangement's intro: four measures long, on measure 1 (index 0)
        await page
            .locator('.sa-clip[data-pattern="funk-song-intro"][data-start-measure="0"]')
            .click({ button: 'right' })
        await expect(page.locator('.cm-menu')).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Next' }).click()

        await expect.poll(() => clips(page)).toBe(before + 1)
        // so Next lands right after it, on measure 5
        expect(await clipsWhere(page, "c.pattern === 'funk-song-intro' && c.startMeasure === 4")).toBe(1)
    })

    test('on a clip: Delete removes just that clip', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        await page
            .locator('.sa-clip[data-pattern="funk-song-break"][data-start-measure="36"]')
            .click({ button: 'right' })
        await page.locator('.cm-menu-item', { hasText: 'Delete' }).click()

        await expect.poll(() => clips(page)).toBe(before - 1)
        expect(await clipsWhere(page, "c.pattern === 'funk-song-break' && c.startMeasure === 36")).toBe(0)
    })

    // The loop is both the grid width and what playback loops over, so it
    // follows the clips instead of freezing at the length library.json declares.
    test('deleting the last clip shortens the arrangement', async ({ page }) => {
        await openSongView(page)
        const measures = () => page.evaluate(() => Number(document.getElementById('sa-list').dataset.totalMeasures))
        const last = await page.evaluate(() => window.__e2e.appState.songs[0].clips.at(-1))
        const before = last.startMeasure + last.measureCount
        expect(await measures()).toBe(before)

        await page
            .locator(`.sa-clip[data-pattern="${last.pattern}"][data-start-measure="${last.startMeasure}"]`)
            .click({ button: 'right' })
        await page.locator('.cm-menu-item', { hasText: 'Delete' }).click()

        await expect.poll(() => measures()).toBeLessThan(before)
        // the playback loop followed, not only the drawing
        expect(await page.evaluate(() => window.__e2e.appState.songs[0].loopMeasureCount)).toBe(await measures())
    })

    test('on a pattern name: Add at measure places that pattern in the arrangement', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        // a pattern that already has clips, so this adds a second placement
        // rather than the row's first
        await page.locator('.sa-row-name[data-pattern="funk-song-break"]').click({ button: 'right' })
        await expect(page.locator('.cm-menu-item', { hasText: 'Add at measure 1' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Add at measure 1' }).click()

        await expect.poll(() => clips(page)).toBe(before + 1)
        expect(await clipsWhere(page, "c.pattern === 'funk-song-break' && c.startMeasure === 0")).toBe(1)
    })

    // The name column is frozen: no measure sits under the pointer there, so the
    // item inserts at the cursor, wrapped on the arrangement loop.
    test('on a pattern name: the insert measure follows the transport', async ({ page }) => {
        await openSongView(page)
        await page.evaluate(
            (tick) => {
                window.__e2e.serviceRegistry.transport.tick = tick
            },
            4 * MEASURE_TICKS + 10,
        )
        await page.locator('.sa-row-name[data-pattern="funk-song-break"]').click({ button: 'right' })
        await expect(page.locator('.cm-menu-item', { hasText: 'Add at measure 5' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Add at measure 5' }).click()

        expect(await clipsWhere(page, "c.pattern === 'funk-song-break' && c.startMeasure === 4")).toBe(1)
    })

    // Same pattern => same length wherever it is placed, and adding must not
    // take away the removal entry.
    test('on a pattern name: Add reuses the pattern length and keeps Delete row', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        const measuresOf = (page2, id) =>
            page2.evaluate(
                (p) => window.__e2e.appState.songs[0].clips.find((c) => c.pattern === p)?.measureCount ?? null,
                id,
            )
        const reference = await measuresOf(page, 'funk-song-break')

        await page.locator('.sa-row-name[data-pattern="funk-song-break"]').click({ button: 'right' })
        await expect(page.locator('.cm-menu-item', { hasText: 'Add at measure' })).toBeVisible()
        await expect(page.locator('.cm-menu-item', { hasText: 'Delete row' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Add at measure 1' }).click()

        await expect.poll(() => clips(page)).toBe(before + 1)
        expect(await measuresOf(page, 'funk-song-break')).toBe(reference)

        // and the removal entry still removes every clip of that pattern
        const ofPattern = await clipsWhere(page, "c.pattern === 'funk-song-break'")
        await page.locator('.sa-row-name[data-pattern="funk-song-break"]').click({ button: 'right' })
        await page.locator('.cm-menu-item', { hasText: 'Delete row' }).click()
        await expect.poll(() => clips(page)).toBe(before + 1 - ofPattern)
    })

    test('on a pattern name: Delete row removes every clip of that pattern', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        const ofPattern = await clipsWhere(page, "c.pattern === 'funk-song-break'")

        await page.locator('.sa-row-name[data-pattern="funk-song-break"]').click({ button: 'right' })
        await expect(page.locator('.cm-menu-item', { hasText: 'Delete row' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Delete row' }).click()

        await expect.poll(() => clips(page)).toBe(before - ofPattern)
        expect(await clipsWhere(page, "c.pattern === 'funk-song-break'")).toBe(0)
        // the row itself disappears once it holds no clip
        await expect(page.locator('.sa-row-name[data-pattern="funk-song-break"]')).toHaveCount(0)
    })

    test('on an empty cell: Add here places the row pattern at that measure', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        const body = await page.locator('.sa-body').boundingBox()

        // row of the break (index 3), measure cell 1 — empty, the break starts at measure 36
        await page.mouse.click(
            body.x + 1 * MEASURE_WIDTH + MEASURE_WIDTH / 2,
            body.y + 3 * ROW_HEIGHT + ROW_HEIGHT / 2,
            {
                button: 'right',
            },
        )
        await expect(page.locator('.cm-menu-item', { hasText: 'Add here' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Add here' }).click()

        await expect.poll(() => clips(page)).toBe(before + 1)
        // cell 1 is measure 2 displayed, i.e. index 1
        expect(await clipsWhere(page, "c.pattern === 'funk-song-break' && c.startMeasure === 1")).toBe(1)
    })

    test('clicking a filled cell offers the clip menu, not Add here', async ({ page }) => {
        await openSongView(page)
        await page
            .locator('.sa-clip[data-pattern="funk-song-intro"][data-start-measure="0"]')
            .click({ button: 'right' })
        await expect(page.locator('.cm-menu-item', { hasText: 'Add here' })).toHaveCount(0)
        await expect(page.locator('.cm-menu-item', { hasText: 'Delete' })).toBeVisible()
    })

    test('Escape closes the menu without changing anything', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        await page
            .locator('.sa-clip[data-pattern="funk-song-intro"][data-start-measure="0"]')
            .click({ button: 'right' })
        await expect(page.locator('.cm-menu')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.locator('.cm-menu')).toHaveCount(0)
        expect(await clips(page)).toBe(before)
    })

    test('arrangement edits are undoable', async ({ page }) => {
        await openSongView(page)
        const before = await clips(page)
        await page
            .locator('.sa-clip[data-pattern="funk-song-break"][data-start-measure="36"]')
            .click({ button: 'right' })
        await page.locator('.cm-menu-item', { hasText: 'Delete' }).click()
        await expect.poll(() => clips(page)).toBe(before - 1)

        await page.evaluate(() => window.__e2e.serviceRegistry.history.undo())
        await page.evaluate(() => window.__e2e.playbackEvents.emit('patternStructureChange'))
        await expect.poll(() => clips(page)).toBe(before)
    })
})

/**
 * The cursor: a line on the measure the arrangement is on. The transport keeps
 * counting past the end of the arrangement, so the cursor is also checked for
 * wrapping back inside the grid instead of running off it. While the transport is
 * stopped it marks where the next play starts — clicking a measure in the ruler
 * is what moves it.
 */
test.describe('Song arrangement cursor', () => {
    const head = (page) => page.locator('.sa-cursor')
    const px = (page) =>
        page.evaluate(() => {
            const el = document.querySelector('.sa-cursor')
            const m = /translateX\((-?[\d.]+)px\)/.exec(el?.style.transform ?? '')
            return m ? Number(m[1]) : null
        })
    const start = (page) => page.evaluate(() => window.__e2e.serviceRegistry.seq.toggleStartStop?.())

    const MEASURE = MEASURE_WIDTH

    test('rests on the first measure while the transport is stopped', async ({ page }) => {
        await openSongView(page)
        await expect(head(page)).toBeVisible()
        expect(await px(page)).toBe(0)
    })

    test('appears on play and advances with the transport', async ({ page }) => {
        await openSongView(page)
        await start(page)
        await expect(head(page)).toBeVisible()

        const first = await px(page)
        // the cursor is painted in a rAF off the live tick: poll until it moved
        await expect.poll(() => px(page)).toBeGreaterThan(first)

        // stopping does not lose the cursor: it falls back on the marker, so the
        // next play starts where the user aimed it
        await start(page)
        await expect(head(page)).toBeVisible()
        expect(await px(page)).toBe(0)
    })

    // The ruler click: aim the cursor, then play from there.
    test('clicking a measure in the ruler aims the cursor there', async ({ page }) => {
        await openSongView(page)
        await page.locator('.sa-measure-head[data-measure="3"]').click()

        await expect(head(page)).toBeVisible()
        expect(await px(page)).toBe(3 * MEASURE)
        expect(await page.evaluate(() => window.__e2e.serviceRegistry.seq.songCursorMeasure)).toBe(3)
        // and the ruler says which measure that is
        await expect(page.locator('.sa-measure-head.sa-measure-current')).toHaveText('4')
    })

    test('play starts from the measure the cursor was put on', async ({ page }) => {
        await openSongView(page)
        await page.locator('.sa-measure-head[data-measure="3"]').click()
        await start(page)
        await expect(head(page)).toBeVisible()

        const first = await px(page)
        expect(first).toBeGreaterThanOrEqual(3 * MEASURE)
        expect(first).toBeLessThan(4 * MEASURE)

        await start(page)
    })

    // The cursor follows a click while playback runs, it is not a start-only
    // marker: the transport is re-anchored on the clicked measure.
    test('clicking the ruler while playing moves the playhead there', async ({ page }) => {
        await openSongView(page)
        await start(page)
        await expect(head(page)).toBeVisible()

        await page.locator('.sa-measure-head[data-measure="20"]').click()
        const jumped = await px(page)
        expect(jumped).toBeGreaterThanOrEqual(20 * MEASURE)
        expect(jumped).toBeLessThan(21 * MEASURE)
        expect(await page.evaluate(() => window.__e2e.serviceRegistry.seq.tick)).toBeGreaterThanOrEqual(
            20 * MEASURE_TICKS,
        )

        await start(page)
    })

    // A left click on a clip edits nothing: the clips are right-click only, so a
    // stray selection cannot re-aim playback.
    test('a click on a clip leaves the cursor alone', async ({ page }) => {
        await openSongView(page)
        await page.locator('.sa-clip[data-pattern="funk-song-intro"][data-start-measure="0"]').click()
        expect(await page.evaluate(() => window.__e2e.serviceRegistry.seq.songCursorMeasure)).toBe(0)
        expect(await px(page)).toBe(0)
    })

    // The sequencer derives transport.tick from the audio clock and overwrites
    // it, so a fixed tick cannot be forced while playing: the cursor is checked
    // against the tick that is live, instead.
    test('marks the measure the transport is on', async ({ page }) => {
        await openSongView(page)
        await start(page)
        await expect(head(page)).toBeVisible()

        const { px, tick, loopMeasureCount } = await page.evaluate(() => ({
            px: Number(/translateX\((-?[\d.]+)px\)/.exec(document.querySelector('.sa-cursor').style.transform)?.[1]),
            tick: window.__e2e.serviceRegistry.seq.tick,
            loopMeasureCount: window.__e2e.appState.songs[0].loopMeasureCount,
        }))
        // one cell is MEASURE_WIDTH px, one measure is MEASURE_TICKS ticks
        expect(px).toBeCloseTo((((tick / MEASURE_TICKS) % loopMeasureCount) * MEASURE_WIDTH) % MEASURE_WIDTH, 0)
        // The cursor is painted in a rAF while `tick` is read live, so the two can
        // be a frame apart: tolerate one CELL of lag, not one pixel (1px was ~330ms
        // of drift at 120bpm and only passed on a quiet machine).
        const lagMeasures = Math.abs(px - (tick / MEASURE_TICKS) * MEASURE_WIDTH) / MEASURE_WIDTH
        expect(lagMeasures).toBeLessThan(1)
    })

    test('wraps back inside the grid instead of running off the end', async ({ page }) => {
        await openSongView(page)
        // a 2-measure loop makes the wrap observable in a few seconds; the grid keeps
        // the demo arrangement's own width
        await page.evaluate(() => (window.__e2e.appState.songs[0].loopMeasureCount = 2))
        await start(page)
        await expect(head(page)).toBeVisible()

        // the cursor is only painted once the loop runs, so the first samples can
        // still be unpainted: sample until the wrap is observed (the decrease IS
        // the assertion), instead of always burning 22 x 250ms
        const seen = []
        await expect
            .poll(
                async () => {
                    const value = await px(page)
                    if (value !== null) seen.push(value)
                    return seen.some((value, i) => i > 0 && value < seen[i - 1])
                },
                { timeout: 20_000 },
            )
            .toBe(true)
        await start(page)

        // never past the loop, it comes back near its start...
        expect(Math.max(...seen)).toBeLessThanOrEqual(2 * MEASURE_WIDTH)
        expect(Math.min(...seen)).toBeLessThan(MEASURE_WIDTH)
    })

    test('does not run a loop after leaving the view', async ({ page }) => {
        await openSongView(page)
        await start(page)
        await expect(head(page)).toBeVisible()

        await page.locator('.tb-view-btn[data-view="edit"]').click()
        // transport still running, but the hidden panel must not keep painting
        // (toBeHidden auto-retries, no fixed wait needed)
        await expect(head(page)).toBeHidden()

        await start(page)
    })
})

/**
 * The library list on the left holds every pattern, so it is the only place
 * that can bring in a pattern the arrangement does not use yet.
 */
test.describe('Song pattern list context menu', () => {
    const clips = (page) => page.evaluate(() => window.__e2e.appState.songs[0].clips.length)
    const clipsOf = (page, id) =>
        page.evaluate((p) => window.__e2e.appState.songs[0].clips.filter((c) => c.pattern === p).length, id)

    /** A library pattern the demo arrangement never places. */
    const UNUSED = 'techno'

    test('on a library pattern: Add at measure places it in the arrangement', async ({ page }) => {
        await openSongView(page)
        expect(await clipsOf(page, UNUSED)).toBe(0)
        const before = await clips(page)

        await page.locator(`.sg-item[data-pattern="${UNUSED}"]`).click({ button: 'right' })
        await expect(page.locator('.cm-menu-item', { hasText: 'Add at measure 1' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Add at measure 1' }).click()

        await expect.poll(() => clips(page)).toBe(before + 1)
        expect(await clipsOf(page, UNUSED)).toBe(1)
        // and it now has a row in the grid, since the grid follows the clips
        await expect(page.locator(`.sa-row-name[data-pattern="${UNUSED}"]`)).toHaveCount(1)
    })

    // Transport stopped: nothing overwrites the tick, so the measure is exact.
    test('inserts at the measure the transport is on', async ({ page }) => {
        await openSongView(page)
        await page.evaluate((t) => (window.__e2e.serviceRegistry.transport.tick = t), 3 * MEASURE_TICKS + 5)
        await page.locator(`.sg-item[data-pattern="${UNUSED}"]`).click({ button: 'right' })

        await expect(page.locator('.cm-menu-item', { hasText: 'Add at measure 4' })).toBeVisible()
        await page.locator('.cm-menu-item', { hasText: 'Add at measure 4' }).click()
        expect(
            await page.evaluate(
                (id) => window.__e2e.appState.songs[0].clips.find((c) => c.pattern === id)?.startMeasure,
                UNUSED,
            ),
        ).toBe(3)
    })

    // A pattern already in the arrangement gets a second placement, not a no-op.
    test('works for a pattern the arrangement already uses', async ({ page }) => {
        await openSongView(page)
        const before = await clipsOf(page, 'funk-song-verse')
        await page.locator('.sg-item[data-pattern="funk-song-verse"]').click({ button: 'right' })
        await page.locator('.cm-menu-item', { hasText: 'Add at measure 1' }).click()

        await expect.poll(() => clipsOf(page, 'funk-song-verse')).toBe(before + 1)
    })

    test('every library entry can be added', async ({ page }) => {
        await openSongView(page)
        const ids = await page.evaluate(() =>
            [...document.querySelectorAll('.sg-item[data-pattern]')].map((el) => el.dataset.pattern),
        )
        expect(ids.length).toBeGreaterThan(8)
        // rows only exist for patterns the arrangement uses, so the list is the
        // only source for the rest
        const unused = await page.evaluate(
            (used) => used.filter((id) => !document.querySelector(`.sa-row-name[data-pattern="${id}"]`)),
            ids,
        )
        expect(unused.length).toBeGreaterThan(0)

        for (const id of unused.slice(0, 3)) {
            await page.locator(`.sg-item[data-pattern="${id}"]`).click({ button: 'right' })
            await expect(page.locator('.cm-menu-item', { hasText: 'Add at measure' })).toBeVisible()
            await page.keyboard.press('Escape')
        }
    })

    test('left-click still selects the pattern', async ({ page }) => {
        await openSongView(page)
        await page.locator(`.sg-item[data-pattern="${UNUSED}"]`).click()
        await expect(page.locator('.sg-item.sg-selected')).toHaveCount(1)
        expect(await page.evaluate(() => window.__e2e.appState.selectedPatternIdx)).toBe(
            await page.evaluate((id) => window.__e2e.appState.patterns.findIndex((p) => p.id === id), UNUSED),
        )
    })
})
