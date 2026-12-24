// e2e/undo_redo.spec.js
// P0 regression: redo used to be a no-op (Commander recorded
// `execute: () => {}`), so Ctrl+Y never re-applied anything and a second
// Ctrl+Z could corrupt notes. This spec proves the real UI loop:
// click cells → Ctrl+Z → Ctrl+Y → notes come back exactly.

import { test, expect } from '@playwright/test'
import { bootApp, bootGrid, headerKey } from './fixtures.js'

test.describe('Undo / Redo', () => {
    const historyState = (page) =>
        page.evaluate(() => {
            const { appState, serviceRegistry } = window.__e2e
            const h = serviceRegistry.history
            const pat = appState.patterns[appState.selectedPatternIdx]
            const notes = (pat?.tracks ?? []).flatMap((t) => t.notes ?? [])
            return {
                pastLength: h.pastLength,
                futureLength: h.futureLength,
                canUndo: h.canUndo,
                canRedo: h.canRedo,
                noteCount: notes.length,
                filled: notes.map((n) => `${n.beat}/${n.beatStep}`),
            }
        })

    /** Two empty grid positions on track 0 for the current pattern. */
    const findTwoEmptyCells = (page) =>
        page.evaluate(() => {
            const { appState } = window.__e2e
            const track = appState.patterns[appState.selectedPatternIdx].tracks[0]
            const filled = new Set((track.notes ?? []).map((n) => `${n.beat}/${n.beatStep}`))
            const out = []
            const beatCount = track.beatCount ?? 4
            const spb = track.stepsPerBeat ?? 4
            for (let beat = 0; beat < beatCount && out.length < 2; beat++) {
                for (let step = 0; step < spb && out.length < 2; step++) {
                    if (!filled.has(`${beat}/${step}`)) out.push({ beat, step })
                }
            }
            return out
        })

    const cell = (page, beat, step) =>
        page.locator(`.pp-cell[data-track="0"][data-beat="${beat}"][data-step="${step}"]`)

    test('boot leaves the undo stack empty (no per-note load entries)', async ({ page }) => {
        await bootGrid(page)

        const state = await historyState(page)
        expect(state.pastLength).toBe(0)
        expect(state.canUndo).toBe(false)
        expect(state.canRedo).toBe(false)
    })

    test('Ctrl+Z / Ctrl+Y undo and redo grid notes losslessly', async ({ page }) => {
        await bootGrid(page)

        const [{ beat: b1, step: s1 }, { beat: b2, step: s2 }] = await findTwoEmptyCells(page)
        const base = await historyState(page)

        // Add two notes
        await cell(page, b1, s1).click()
        await expect(cell(page, b1, s1)).toHaveClass(/filled/)
        await cell(page, b2, s2).click()
        await expect(cell(page, b2, s2)).toHaveClass(/filled/)

        let state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount + 2)
        expect(state.pastLength).toBe(base.pastLength + 2)
        expect(state.canRedo).toBe(false)

        // Undo both
        await page.keyboard.press('Control+z')
        await expect(cell(page, b2, s2)).not.toHaveClass(/filled/)
        state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount + 1)
        expect(state.canRedo).toBe(true)

        await page.keyboard.press('Control+z')
        await expect(cell(page, b1, s1)).not.toHaveClass(/filled/)
        state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount)
        expect(state.pastLength).toBe(base.pastLength)

        // Redo both — the actual P0 fix
        await page.keyboard.press('Control+y')
        await expect(cell(page, b1, s1)).toHaveClass(/filled/)
        state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount + 1)

        await page.keyboard.press('Control+y')
        await expect(cell(page, b2, s2)).toHaveClass(/filled/)
        state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount + 2)
        expect(state.canRedo).toBe(false)
        expect(state.filled).toEqual(expect.arrayContaining([`${b1}/${s1}`, `${b2}/${s2}`]))

        // Another full cycle stays lossless (double undo → double redo)
        await page.keyboard.press('Control+z')
        await page.keyboard.press('Control+z')
        state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount)

        await page.keyboard.press('Control+y')
        await page.keyboard.press('Control+y')
        state = await historyState(page)
        expect(state.noteCount).toBe(base.noteCount + 2)
        expect(state.filled).toEqual(expect.arrayContaining([`${b1}/${s1}`, `${b2}/${s2}`]))
    })

    test('redo button state follows the history stacks', async ({ page }) => {
        await bootGrid(page)

        const [{ beat, step }] = await findTwoEmptyCells(page)

        const redoBtn = headerKey(page, 'Redo')

        await cell(page, beat, step).click()
        await expect(cell(page, beat, step)).toHaveClass(/filled/)

        // After a fresh action there is nothing to redo
        await page.keyboard.press('Control+z')
        await expect(cell(page, beat, step)).not.toHaveClass(/filled/)

        // After undo the redo entry exists → button enabled
        await expect(redoBtn).toBeEnabled()
        const state = await historyState(page)
        expect(state.canRedo).toBe(true)

        await page.keyboard.press('Control+y')
        await expect(cell(page, beat, step)).toHaveClass(/filled/)
        const afterRedo = await historyState(page)
        expect(afterRedo.canRedo).toBe(false)
        expect(afterRedo.noteCount).toBeGreaterThan(0)
    })

    test('a range delete is one undo step, and the edits before it still undo', async ({ page }) => {
        await bootGrid(page)
        const base = await historyState(page)
        const cells = await findTwoEmptyCells(page)
        for (const { beat, step } of cells) await cell(page, beat, step).click()

        // extend a range over the steps around the second note, then delete it
        const beforeDelete = await historyState(page)
        for (let i = 0; i < 2; i++) await page.keyboard.press('ArrowLeft')
        for (let i = 0; i < 6; i++) await page.keyboard.press('Shift+ArrowRight')
        await page.keyboard.press('Delete')
        const afterDelete = await historyState(page)
        expect(afterDelete.noteCount).toBeLessThan(beforeDelete.noteCount - 1)
        expect(afterDelete.pastLength).toBe(beforeDelete.pastLength + 1)

        for (let i = 0; i < 3; i++) await page.keyboard.press('Control+z')
        const state = await historyState(page)
        expect(state.pastLength).toBe(base.pastLength)
        expect(state.filled).toEqual(base.filled)
    })
})

test('a tempo key held down is one undo step, and one step too many is not taken', async ({ page }) => {
    await bootApp(page)
    const state = () =>
        page.evaluate(() => {
            const { appState, serviceRegistry } = window.__e2e
            const { history, transport } = serviceRegistry
            return { bpm: appState.selectedPattern.bpm, steps: history.pastLength, heard: transport?.bpm }
        })
    const before = await state()
    await headerKey(page, 'Faster').click()
    await expect.poll(async () => (await state()).bpm).toBe(before.bpm + 1)

    await headerKey(page, 'Faster').hover()
    await page.mouse.down()
    await expect.poll(async () => (await state()).bpm).toBeGreaterThan(before.bpm + 4)
    const held = await state()
    await page.mouse.up()
    const released = await state()
    // the finger lifting is not one more tap
    expect(released.bpm - held.bpm).toBeLessThanOrEqual(1)
    await page.waitForTimeout(300)
    expect((await state()).bpm).toBe(released.bpm)

    for (let left = (await state()).steps; left > before.steps; left--) await headerKey(page, 'Undo').click()
    expect((await state()).bpm).toBe(before.bpm)
})

test('a track that evolves as it plays leaves the history to the user', async ({ page }) => {
    await bootApp(page)
    const steps = () => page.evaluate(() => window.__e2e.serviceRegistry.history.pastLength)
    await page.evaluate(() => {
        const track = window.__e2e.appState.selectedPattern.tracks[0]
        Object.assign(track, { auto: true, autoVariant: 'basic', autoDensity: 1 })
        window.__former = track.notes
    })
    const before = await steps()
    await page.keyboard.press('Space')
    await page.waitForFunction(() => window.__e2e.appState.selectedPattern.tracks[0].notes !== window.__former)
    await page.keyboard.press('Space')
    expect(await steps()).toBe(before)
})
