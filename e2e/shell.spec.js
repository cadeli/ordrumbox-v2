// e2e/shell.spec.js
//
// The interface on a computer: the six views of the phone laid out in width, and the
// grid of the pattern. What the views do is in mobile-shell.mobile.spec.js, the song in
// song-desk.spec.js.

import { test, expect } from '@playwright/test'
import { bootApp, openView as open } from './fixtures.js'

const VIEWS = ['dj', 'circle', 'pads', 'mixer', 'sound', 'breed', 'grid', 'song']

test.beforeEach(async ({ page }) => {
    await bootApp(page)
})

test('every view fits the window, and plays and stops with the same key', async ({ page }) => {
    await expect(page.locator('.mb-tab:visible')).toHaveCount(VIEWS.length)
    const play = page.locator('.mb-play')
    for (const size of [
        { width: 1440, height: 900 },
        { width: 1024, height: 700 },
    ]) {
        await page.setViewportSize(size)
        for (const view of VIEWS) {
            await open(page, view)
            const shown = page.locator('.mb-view:visible')
            await expect(shown).toHaveCount(1)
            const overflow = await shown.evaluate((el) => el.scrollWidth - el.clientWidth)
            expect(overflow, `${view} at ${size.width}`).toBeLessThanOrEqual(1)
            await expect(play).toBeInViewport({ ratio: 1 })
            await play.click()
            await expect(play).toHaveClass(/running/)
            await play.click()
            await expect(play).not.toHaveClass(/running/)
        }
    }
})

test('the desk keeps its two floors of four', async ({ page }) => {
    await open(page, 'mixer')
    const tops = await page
        .locator('.mb-desk > *')
        .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)))
    expect(tops).toHaveLength(8)
    expect(new Set(tops.slice(0, 4)).size).toBe(1)
    expect(new Set(tops.slice(4)).size).toBe(1)
    expect(tops[4]).toBeGreaterThan(tops[0])
})

test('a note put on the pattern grid is on the wheel, and undone from the header', async ({ page }) => {
    await open(page, 'grid')
    await expect(page.locator('#pattern-panel')).toBeVisible()
    const notes = () => page.evaluate(() => window.__e2e.appState.selectedPattern.tracks[0].notes.length)
    const before = await notes()
    const cell = await page.evaluate(() => {
        const { notes: taken } = window.__e2e.appState.selectedPattern.tracks[0]
        const isFree = (step) => !taken.some((n) => n.beat === 0 && n.beatStep === step)
        return [0, 1, 2, 3].find(isFree)
    })
    await page.locator(`#pattern-panel .pp-cell[data-track="0"][data-beat="0"][data-step="${cell}"]`).click()
    await expect.poll(notes).toBe(before + 1)

    await open(page, 'circle')
    await page.locator('.mb-circle .mb-chip').first().click()
    await expect(page.locator(`.mb-step[data-step="${cell}"]`)).toHaveClass(/is-filled/)
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect.poll(notes).toBe(before)
    await expect(page.locator(`.mb-step[data-step="${cell}"]`)).not.toHaveClass(/is-filled/)
})

test('a window made narrow gives the grids up, and has them back when it grows', async ({ page }) => {
    await open(page, 'grid')
    await page.setViewportSize({ width: 412, height: 839 })
    await expect(page.locator('.mb-dj')).toBeVisible()
    await expect(page.locator('.mb-tab:visible')).toHaveCount(6)
    await page.setViewportSize({ width: 1280, height: 800 })
    await open(page, 'grid')
    await expect(page.locator('#pattern-panel')).toBeVisible()
})

test('the spectrum moves with the music and falls when it stops', async ({ page }) => {
    const spectrum = page.locator('.mb-spectrum')
    const { width } = await spectrum.boundingBox()
    expect(width).toBeGreaterThan(page.viewportSize().width * 0.9)
    const drawn = () =>
        spectrum.evaluate((el) => {
            const { data } = el.getContext('2d').getImageData(0, 0, el.width, el.height)
            let count = 0
            for (let i = 3; i < data.length; i += 4) if (data[i]) count++
            return count
        })
    expect(await drawn()).toBe(0)
    await page.locator('.mb-play').click()
    await expect.poll(drawn).toBeGreaterThan(500)
    const shape = await drawn()
    await expect.poll(drawn).not.toBe(shape)
    await page.locator('.mb-play').click()
    await expect.poll(drawn).toBe(0)
})

test('a pattern of several pages shows them one after the other, whatever its steps', async ({ page }) => {
    await open(page, 'grid')
    const previous = page.locator('[data-pp-action="previous-page"]')
    const next = page.locator('[data-pp-action="next-page"]')
    const beats = () =>
        page
            .locator('#pattern-panel .pp-track')
            .first()
            .locator('.pp-cell')
            .evaluateAll((cells) => [...new Set(cells.map((cell) => Number(cell.dataset.beat)))])

    for (const [stepsPerBeat, beatCount, pages] of [
        [4, 3, [[0, 1, 2]]],
        [8, 4, [[0, 1, 2, 3]]],
        [
            1,
            6,
            [
                [0, 1, 2, 3],
                [4, 5],
            ],
        ],
        [
            8,
            8,
            [
                [0, 1, 2, 3],
                [4, 5, 6, 7],
            ],
        ],
    ]) {
        await page.evaluate(
            ({ stepsPerBeat, beatCount }) => {
                const { appState, playbackEvents } = window.__e2e
                const loopAtStep = beatCount * stepsPerBeat
                appState.selectedPattern.beatCount = beatCount
                for (const track of appState.selectedPattern.tracks) {
                    Object.assign(track, { beatCount, stepsPerBeat, loopAtStep })
                }
                appState.currentPage = 0
                playbackEvents.emit('patternStructureChange')
            },
            { stepsPerBeat, beatCount },
        )
        await expect(page.locator('.pp-meta')).toContainText(`Page 1/${pages.length}`)
        for (const [index, expected] of pages.entries()) {
            if (index > 0) await next.click()
            await expect.poll(beats).toEqual(expected)
        }
        if (pages.length === 1) await expect(next).toHaveCount(0)
        else {
            await expect(next).toBeDisabled()
            await previous.click()
            await expect.poll(beats).toEqual(pages[0])
        }
    }
})

test('each track of the grid has the face of its instrument', async ({ page }) => {
    await open(page, 'grid')
    const masks = await page
        .locator('#pattern-panel .pp-track[data-character]')
        .evaluateAll((rows) =>
            rows.map((row) => [
                /** @type {HTMLElement} */ (row).dataset.character,
                getComputedStyle(row.querySelector('.pp-face'), '::before').maskImage,
            ]),
        )
    for (const [, mask] of masks) expect(mask).toMatch(/^url\(/)
    const characters = new Set(masks.map(([character]) => character))
    expect(characters.size).toBeGreaterThan(3)
    expect(new Set(masks.map(([, mask]) => mask)).size).toBe(characters.size)
})

test('the wheel is played from the keyboard, and Space held down plays once', async ({ page }) => {
    await open(page, 'circle')
    const notes = () =>
        page.evaluate(() => {
            const { appState } = window.__e2e
            return appState.selectedPattern.tracks[appState.selectedTrackIdx ?? 0].notes.length
        })
    const empty = page.locator('.mb-step:not(.is-filled)').first()
    const step = await empty.getAttribute('data-step')
    const before = await notes()
    await empty.focus()
    await page.keyboard.press('Enter')
    const slice = page.locator(`.mb-step[data-step="${step}"]`)
    await expect(slice).toHaveAttribute('aria-pressed', 'true')
    await expect(slice).toBeFocused()
    expect(await notes()).toBe(before + 1)
    await page.keyboard.press('Delete')
    await expect(slice).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('ArrowRight')
    await expect(
        page.locator(`.mb-step[data-step="${(Number(step) + 1) % (await page.locator('.mb-step').count())}"]`),
    ).toBeFocused()

    await page.keyboard.down('Space')
    for (let i = 0; i < 4; i++) await page.keyboard.down('Space')
    await page.keyboard.up('Space')
    await page.waitForTimeout(400)
    expect(await page.evaluate(() => window.__e2e.serviceRegistry.transport?.isRunning)).toBe(true)
})

test('a beat asked in a scale has no note out of it, even as its lines evolve', async ({ page }) => {
    await open(page, 'dj')
    const scales = await page.evaluate(async () => (await fetch('/assets/data/scales.json')).json())
    const list = (name) => page.getByRole('combobox', { name, exact: true })
    const offered = await list('Scale')
        .locator('option')
        .evaluateAll((options) => options.map(({ value }) => value).filter(Boolean))
    expect(offered.length).toBeGreaterThan(5)
    await list('Key').selectOption({ label: 'D' })

    for (const scale of offered) {
        await list('Scale').selectOption(scale)
        await page.getByRole('button', { name: 'Make a beat' }).click()
        await expect(page.locator('.mb-bubble')).not.toHaveText('Hold on…')
        const line = page.getByRole('button', { name: '↻ Bass' })
        // it stays on from one beat to the next
        if ((await line.getAttribute('aria-pressed')) === 'false') await line.click()
        await expect(line).toHaveAttribute('aria-pressed', 'true')

        const degrees = await page.evaluate(async () => {
            const { recomputeFlatNotes } = await import('/src/patterns/pattern_engine.js')
            const { appState } = window.__e2e
            const heard = Array.from({ length: 20 }, (_, loop) => recomputeFlatNotes(appState.selectedPattern, loop))
            const pitches = heard
                .flatMap((flatNotes) => [...flatNotes.values()].flat())
                .filter(({ track }) => /^(BASS|PIANO|ORGAN)/.test(track.name))
                .map(({ note }) => note.pitch)
            return [...new Set(pitches.map((pitch) => (((pitch - 2) % 12) + 12) % 12))]
        })
        expect(degrees.length).toBeGreaterThan(0)
        const strays = degrees.filter((degree) => !scales[scale].scaleSteps.includes(degree))
        expect(strays, scale).toEqual([])
    }
})
