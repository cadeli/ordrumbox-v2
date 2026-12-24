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

    test('kit edits survive a reload, and a newer set of shipped kits', async ({ page }, testInfo) => {
        await bootApp(page)
        const wavPath = testInfo.outputPath('mine.wav')
        fs.writeFileSync(wavPath, Buffer.from(await buildWav({ duration: 0.321, onsets: [{ sample: 0, freq: 300 }] })))
        const wav = fs.readFileSync(wavPath).toString('base64')

        const { tuned, moved, removed, replaced, target } = await page.evaluate(async (wav) => {
            const { soundRegistry, serviceRegistry, appState } = window.__e2e
            const { drumkitService, resourcesLoader, audioCtx } = serviceRegistry
            const kit = soundRegistry.drumkitList[appState.selectedDrumkitIdx]
            await resourcesLoader.loadMissingSamplesFromDrumkits([kit])
            const [tuned, moved, removed, replaced] = kit.instruments.map((i) => i.url)
            const target = soundRegistry.drumkitList.find((k) => k !== kit).name

            Object.assign(soundRegistry.sounds[tuned], { gainDb: -7, tune: 3, decay: 640 })
            drumkitService.saveSound(tuned)
            drumkitService.moveToKit(moved, target)
            drumkitService.removeSample(removed)

            const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0))
            const file = (name) => new File([bytes], name)
            const buffer = await audioCtx.decodeAudioData(bytes.slice().buffer)
            await drumkitService.replaceSample(replaced, file('mine.wav'), buffer)
            await drumkitService.addSample(file('added.wav'), buffer)
            return { tuned, moved, removed, replaced, target }
        }, wav)
        await expect.poll(() => storedText(page, 'drumkits', 'drumkits_data')).toContain('added.wav')

        const expectEdits = async () => {
            expect(await sampleOf(page, tuned)).toMatchObject({ gainDb: -7, tune: 3, decay: 640 })
            expect(await sampleOf(page, moved)).toMatchObject({ kit: target })
            expect(await sampleOf(page, removed)).toBeNull()
            expect(await sampleOf(page, replaced)).toMatchObject({ displayName: 'mine.wav', duration: 321 })
            expect(await sampleOf(page, 'added.wav')).toMatchObject({ duration: 321 })
        }
        await bootApp(page)
        await expectEdits()

        await ageEntry(page, 'drumkits', 'drumkits_data', { ...OLD, assetsRevision: 0 })
        await ageEntry(page, 'samples', replaced, { ...OLD, assetsRevision: 0 })
        await bootApp(page)
        await expectEdits()
    })

    test('a sample replaced from the track editor survives a reload', async ({ page }, testInfo) => {
        await bootApp(page)
        const file = testInfo.outputPath('mine.wav')
        fs.writeFileSync(file, Buffer.from(await buildWav({ duration: 0.321, onsets: [{ sample: 0, freq: 300 }] })))
        // the tracks get their sample a moment after the app is ready
        const sampleId = () => page.evaluate(() => window.__e2e.appState.selectedPattern.tracks[0].sampleId)
        await expect.poll(sampleId).toContain('/')
        const url = await sampleId()
        await page.locator('.te-load-input').setInputFiles(file)
        await expect(page.locator('.te-sample-info')).toContainText('321 ms')
        await expect.poll(() => storedText(page, 'drumkits', 'drumkits_data')).toContain('mine.wav')

        await bootApp(page)
        expect(await sampleOf(page, url)).toMatchObject({ displayName: 'mine.wav', duration: 321 })
    })

    test('gain set with the knob and normalized samples survive a reload', async ({ page }) => {
        // the kit actions are below the fold of a 720 px high window
        await page.setViewportSize({ width: 1280, height: 1100 })
        await bootApp(page)
        await page.locator('.tb-view-btn[data-view="kit"]').click()
        const url = await page.locator('#dm-list .dm-selected').getAttribute('data-key')
        await page.locator('#dm-detail [data-or-knob="gain"], #dm-detail .or-knob').first().press('ArrowDown')
        const { gainDb } = await sampleOf(page, url)
        expect(gainDb).not.toBe(0)

        await page.locator('#dm-normalize-all').click()
        await expect(page.getByText(/^Normalized \d+ sample/)).toBeVisible()
        const { peak } = await sampleOf(page, url)
        expect(peak).toBeCloseTo(1, 2)
        await expect.poll(() => storedText(page, 'drumkits', 'drumkits_data')).toContain(`"gainDb":${gainDb}`)

        await bootApp(page)
        const reloaded = await sampleOf(page, url)
        expect(reloaded.gainDb).toBe(gainDb)
        expect(reloaded.peak).toBeCloseTo(1, 2)
    })
})
