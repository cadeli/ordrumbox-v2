// e2e/kit-change.spec.js
//
// E2E-C: Kit change mid-playback.
// Playback running → drumkitChange → useAutoAssignSound tracks reassigned →
// no orphaned notes, no sampleId pointing to an absent sound.

import { test, expect } from '@playwright/test'

test.describe('E2E-C: Kit change mid-playback', () => {
    test('changing kit during playback reassigns sampleIds without orphans', async ({ page }) => {
        await page.goto('/?ui=classic')
        await page.locator('#waiting-screen-start-btn').click()
        await page.locator('#waiting-screen').waitFor({ state: 'hidden', timeout: 15_000 })
        await page.waitForFunction(() => window.__e2e?.ready === true, { timeout: 10_000 })

        await page.locator('button.tb-start').click()
        await page.waitForFunction(() => window.__e2e.serviceRegistry.transport?.isRunning === true, { timeout: 5_000 })

        const dkCount = await page.evaluate(() => window.__e2e.soundRegistry.drumkitList.length)
        expect(dkCount).toBeGreaterThan(1)

        const dkSelect = page.locator('select.tb-drumkit-select')
        if (await dkSelect.isVisible({ timeout: 2000 }).catch(() => false)) {
            await dkSelect.selectOption({ index: 1 })
        } else {
            await page.evaluate(() => {
                const { serviceRegistry } = window.__e2e
                serviceRegistry.cmd.setSelectedDrumkitIdx(1)
            })
        }

        // setSelectedDrumkitIdx() awaits sample loading + auto-assign before
        // emitting drumkitChange, so wait for its actual outcome.
        const orphanedAutoTracks = () =>
            page.evaluate(() => {
                const { appState, soundRegistry } = window.__e2e
                const tracks = appState.patterns[0]?.tracks ?? []
                return tracks
                    .filter((t) => t.useAutoAssignSound)
                    .filter(
                        (t) =>
                            !t.sampleId ||
                            t.sampleId === 'NOT_DEFINED' ||
                            t.sampleId === 'NOT_FOUND' ||
                            !soundRegistry.sounds[t.sampleId],
                    )
                    .map((t) => t.name)
            })
        await expect.poll(orphanedAutoTracks, { timeout: 15_000 }).toEqual([])

        const afterChange = await page.evaluate(() => {
            const { appState, soundRegistry } = window.__e2e
            const tracks = appState.patterns[0]?.tracks ?? []
            return {
                drumkitName: appState.selectedDrumkit,
                tracks: tracks.map((t) => ({
                    name: t.name,
                    sampleId: t.sampleId,
                    autoAssign: t.useAutoAssignSound,
                    soundExists: !!(t.sampleId && soundRegistry.sounds[t.sampleId]),
                })),
            }
        })

        expect(afterChange.tracks.filter((t) => t.autoAssign).length).toBeGreaterThan(0)
        for (const track of afterChange.tracks) {
            if (track.autoAssign) {
                expect(track.sampleId).not.toBe('NOT_DEFINED')
                expect(track.sampleId).not.toBe('NOT_FOUND')
                expect(track.soundExists, `track "${track.name}" sampleId "${track.sampleId}" missing`).toBe(true)
            }
        }

        const isRunning = await page.evaluate(() => window.__e2e.serviceRegistry.transport?.isRunning)
        expect(isRunning).toBe(true)
    })

    test('flatNotes are rebuilt after kit change', async ({ page }) => {
        await page.goto('/?ui=classic')
        await page.locator('#waiting-screen-start-btn').click()
        await page.locator('#waiting-screen').waitFor({ state: 'hidden', timeout: 15_000 })
        await page.waitForFunction(() => window.__e2e?.ready === true, { timeout: 10_000 })

        // applyFlatNotes() assigns a brand new Map (patterns/flat_notes.js),
        // so an identity change proves the rebuild ran for this kit change.
        await page.evaluate(() => {
            window.__flatNotesBefore = window.__e2e.appState.flatNotes
        })
        await page.evaluate(() => {
            window.__e2e.serviceRegistry.cmd.setSelectedDrumkitIdx(1)
        })
        await expect
            .poll(() => page.evaluate(() => window.__e2e.appState.flatNotes !== window.__flatNotesBefore), {
                timeout: 15_000,
            })
            .toBe(true)

        const afterFlatNotes = await page.evaluate(() => {
            const fn = window.__e2e.appState.flatNotes
            if (!(fn instanceof Map)) return { tickCount: 0, noteCount: 0 }
            return {
                tickCount: fn.size,
                noteCount: [...fn.values()].reduce((n, arr) => n + arr.length, 0),
            }
        })

        expect(afterFlatNotes.tickCount).toBeGreaterThan(0)
        expect(afterFlatNotes.noteCount).toBeGreaterThan(0)
    })
})
