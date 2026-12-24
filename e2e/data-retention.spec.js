// e2e/data-retention.spec.js
//
// What the user made must survive a reload, whatever its age: patterns, synth presets,
// and every kind of edit of a drum kit.

import fs from 'node:fs'
import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'
import { buildWav } from '../tests/helpers/wav_builder.js'

const DAY_MS = 24 * 60 * 60 * 1000

/** Rewrites a stored entry as an old release would have left it. */
const ageEntry = (page, store, key, changes) =>
    page.evaluate(
        async ({ store, key, changes }) => {
            const { idbGet, idbPut } = await import('/src/core/idb.js')
            const entry = await idbGet(store, key)
            await idbPut(store, key, { ...entry, ...changes })
        },
        { store, key, changes },
    )

const storedText = (page, store, key) =>
    page.evaluate(
        async ({ store, key }) => {
            const { idbGet } = await import('/src/core/idb.js')
            return JSON.stringify((await idbGet(store, key))?.data ?? null)
        },
        { store, key },
    )

const sampleOf = (page, url) =>
    page.evaluate(async (url) => {
        const { soundRegistry, serviceRegistry } = window.__e2e
        const kit = soundRegistry.drumkitList.find((k) => k.instruments.some((i) => i.url === url))
        if (!kit) return null
        await serviceRegistry.resourcesLoader.loadMissingSamplesFromDrumkits([kit])
        const { gainDb, tune, decay, key, displayName, duration, buffer } = soundRegistry.sounds[url]
        const peak = buffer.getChannelData(0).reduce((max, v) => Math.max(max, Math.abs(v)), 0)
        return { kit: kit.name, gainDb, tune, decay, key, displayName, duration, peak }
    }, url)

const OLD = { savedAt: Date.now() - 60 * DAY_MS, version: '0.0.1' }

test.describe('User data retention', () => {
    test('data stored under the former key names is renamed, values kept', async ({ page }) => {
        await bootApp(page)
        await page.evaluate(() => window.__e2e.serviceRegistry.cmd.addPattern('MY WORK'))
        await expect.poll(() => storedText(page, 'patterns', 'song_data')).toContain('MY WORK')

        // a same-origin page without the app: nothing holds the database open there
        await page.goto('/assets/data/settings.json')
        await page.evaluate(async () => {
            const done = (request) =>
                new Promise((resolve, reject) => {
                    request.onsuccess = () => resolve(request.result)
                    request.onerror = () => reject(request.error)
                    request.onblocked = () => reject(new Error('blocked'))
                })
            const current = await done(indexedDB.open('ordrumbox'))
            const stores = [...current.objectStoreNames]
            const [patterns, kits] = await Promise.all(
                [
                    ['patterns', 'song_data'],
                    ['drumkits', 'drumkits_data'],
                ].map(([store, key]) => done(current.transaction(store).objectStore(store).get(key))),
            )
            current.close()
            await done(indexedDB.deleteDatabase('ordrumbox'))

            const track = { name: 'KICK', notes: [], prob_pitch: 71, auto_variant: 'fill', pitch_range: 5 }
            const [firstKit] = Object.values(kits.data)
            const { displayName: _displayName, ...sample } = firstKit.instruments[0]
            firstKit.isEdited = true
            firstKit.instruments = [{ ...sample, display_name: 'MY KICK' }]
            patterns.data.patterns.find((p) => p.name === 'MY WORK').tracks = [track]

            const open = indexedDB.open('ordrumbox', 8)
            open.onupgradeneeded = () => stores.forEach((name) => open.result.createObjectStore(name))
            const old = await done(open)
            const tx = old.transaction(['patterns', 'drumkits', 'songs', 'samples'], 'readwrite')
            tx.objectStore('patterns').put(patterns, 'song_data')
            tx.objectStore('drumkits').put(kits, 'drumkits_data')
            tx.objectStore('songs').put({ patterns: [{ name: 'IN SONG', tracks: [track] }], songs: [] }, 'My song')
            tx.objectStore('samples').put({ data: new Uint8Array([1, 2, 3]).buffer }, 'mine.wav')
            await new Promise((resolve) => (tx.oncomplete = resolve))
            old.close()
        })

        await bootApp(page)
        const renamed = { autoPitchChance: 71, autoVariant: 'fill', pitchRange: 5 }
        const found = await page.evaluate(async () => {
            const { appState, soundRegistry } = window.__e2e
            const { idbGet } = await import('/src/core/idb.js')
            return {
                track: appState.patterns.find((p) => p.name === 'MY WORK').tracks[0],
                savedTrack: (await idbGet('songs', 'My song')).patterns[0].tracks[0],
                sample: soundRegistry.drumkitList[0].instruments[0],
                audio: [...new Uint8Array((await idbGet('samples', 'mine.wav')).data)],
            }
        })
        expect(found.track).toMatchObject(renamed)
        expect(found.savedTrack).toEqual({ name: 'KICK', notes: [], ...renamed })
        expect(found.sample.displayName).toBe('MY KICK')
        expect(found.sample).not.toHaveProperty('display_name')
        expect(found.audio).toEqual([1, 2, 3])
    })

    test('patterns and synth presets stored long ago by another version are still there', async ({ page }) => {
        await bootApp(page)
        await page.evaluate(async () => {
            const { serviceRegistry, soundRegistry } = window.__e2e
            serviceRegistry.cmd.addPattern('MY WORK')
            const { cacheGeneratedSounds } = await import('/src/cache/idb_cache.js')
            const [first] = Object.values(soundRegistry.generatedSounds)
            // a stored list without the shipped presets: a new release has to add them
            await cacheGeneratedSounds({ MY_PRESET: first })
        })
        await expect.poll(() => storedText(page, 'patterns', 'song_data')).toContain('MY WORK')
        await ageEntry(page, 'patterns', 'song_data', OLD)
        await ageEntry(page, 'generated_sounds', 'generated_sounds_data', OLD)

        await bootApp(page)
        const { patterns, presets } = await page.evaluate(async () => {
            const { appState, soundRegistry, serviceRegistry } = window.__e2e
            await serviceRegistry.resourcesLoader.loadGeneratedSounds('assets/data/synth_presets.json')
            return {
                patterns: appState.patterns.map((p) => p.name),
                presets: Object.keys(soundRegistry.generatedSounds),
            }
        })
        expect(patterns).toContain('MY WORK')
        expect(presets).toContain('MY_PRESET')
        expect(presets.length, 'the shipped presets are added to it').toBeGreaterThan(1)
    })

    test('kit edits and imported sounds survive a reload, and a newer set of shipped kits', async ({
        page,
    }, testInfo) => {
        await bootApp(page)
        const file = testInfo.outputPath('my_kick.wav')
        fs.writeFileSync(file, Buffer.from(await buildWav({ duration: 0.321, onsets: [{ sample: 0, freq: 300 }] })))
        const tuned = await page.evaluate(async () => {
            const { soundRegistry, serviceRegistry, appState } = window.__e2e
            const kit = soundRegistry.drumkitList[appState.selectedDrumkitIdx]
            await serviceRegistry.resourcesLoader.loadMissingSamplesFromDrumkits([kit])
            const { url } = kit.instruments[0]
            Object.assign(soundRegistry.sounds[url], { gainDb: -7, tune: 3, decay: 640 })
            serviceRegistry.drumkitService.saveSound(url)
            return url
        })
        await page.getByRole('button', { name: 'Setup' }).click()
        await page.locator('input[type="file"][aria-label="Sounds"]').setInputFiles(file)
        await expect(page.getByText('1 sounds in the kit "Imported"')).toBeVisible()
        await expect.poll(() => storedText(page, 'drumkits', 'drumkits_data')).toContain('my_kick.wav')

        const expectEdits = async () => {
            expect(await sampleOf(page, tuned)).toMatchObject({ gainDb: -7, tune: 3, decay: 640 })
            const imported = await page.evaluate(
                () => window.__e2e.soundRegistry.drumkitList.find(({ name }) => name === 'Imported').instruments[0].url,
            )
            const sample = await sampleOf(page, imported)
            expect(sample).toMatchObject({ kit: 'Imported' })
            expect(sample.peak).toBeGreaterThan(0.1)
            return imported
        }
        await bootApp(page)
        const imported = await expectEdits()

        await ageEntry(page, 'drumkits', 'drumkits_data', { ...OLD, assetsRevision: 0 })
        await ageEntry(page, 'samples', imported, { ...OLD, assetsRevision: 0 })
        await bootApp(page)
        await expectEdits()
    })

    test('an edit made just before the page goes away is kept', async ({ page }) => {
        await bootApp(page)
        const preset = await page.evaluate(() => {
            const { serviceRegistry, soundRegistry } = window.__e2e
            const [key] = Object.keys(soundRegistry.generatedSounds)
            serviceRegistry.cmd.addPattern('LAST SECOND')
            serviceRegistry.synthPresetService.set(key, 'filter.Q', 1.123, 'Volume')
            return key
        })
        await bootApp(page)
        const kept = await page.evaluate((key) => {
            const { appState, soundRegistry } = window.__e2e
            return {
                hasPattern: appState.patterns.some(({ name }) => name === 'LAST SECOND'),
                q: soundRegistry.generatedSounds[key].filter.Q,
            }
        }, preset)
        expect(kept).toEqual({ hasPattern: true, q: 1.123 })
    })

    test('work that cannot be read at startup is not overwritten', async ({ page }) => {
        await bootApp(page)
        await page.evaluate(() => {
            const { serviceRegistry, soundRegistry } = window.__e2e
            const [key] = Object.keys(soundRegistry.generatedSounds)
            serviceRegistry.cmd.addPattern('MY WORK')
            serviceRegistry.synthPresetService.set(key, 'filter.Q', 1.123, 'Volume')
            soundRegistry.settings.master.volume = 0.321
            void serviceRegistry.resourcesLoader.saveSettings()
        })
        const entries = [
            ['patterns', 'song_data', 'MY WORK'],
            ['generated_sounds', 'generated_sounds_data', '1.123'],
        ]
        for (const [store, key, text] of entries) await expect.poll(() => storedText(page, store, key)).toContain(text)

        // one visit where the storage does not answer, as after a disk error
        await page.addInitScript(() => {
            if (sessionStorage.getItem('storage-works')) return
            IDBObjectStore.prototype.get = () => {
                throw new DOMException('Internal error', 'UnknownError')
            }
        })
        await bootApp(page)
        await expect(page.getByText(/could not be read/)).toBeVisible()
        await page.evaluate(() => {
            const { serviceRegistry, soundRegistry } = window.__e2e
            const [key] = Object.keys(soundRegistry.generatedSounds)
            serviceRegistry.cmd.addPattern('AFTER THE FAILURE')
            serviceRegistry.synthPresetService.set(key, 'filter.Q', 1.9, 'Volume')
            sessionStorage.setItem('storage-works', '1')
        })
        await page.waitForTimeout(800)

        await bootApp(page)
        for (const [store, key, text] of entries) expect(await storedText(page, store, key)).toContain(text)
        const { names, volume } = await page.evaluate(() => ({
            names: window.__e2e.appState.patterns.map(({ name }) => name),
            volume: window.__e2e.soundRegistry.settings.master.volume,
        }))
        expect(names).toContain('MY WORK')
        expect(volume).toBe(0.321)
    })
})
