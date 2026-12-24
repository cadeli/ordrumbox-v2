// e2e/setup.spec.js
//
// The Setup view: MIDI files and sounds that come in, MIDI devices (a fake Web MIDI: the real
// device list and the permission are the browser's business), and the data of the browser.

import fs from 'node:fs'
import path from 'node:path'
import { test, expect } from '@playwright/test'
import { bootApp, headerKey, openView } from './fixtures.js'
import { buildMidi } from '../tests/helpers/midi_builder.js'
import { buildWav } from '../tests/helpers/wav_builder.js'

const key = (page, name) => page.locator('.mb-setup').getByRole('button', { name })
const picker = (page, label) => page.locator(`input[type="file"][aria-label="${label}"]`)
const kits = (page) =>
    page.evaluate(() =>
        window.__e2e.soundRegistry.drumkitList.map(({ name, instruments }) => [name, instruments.length]),
    )

async function writeWav(file, freq) {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(await buildWav({ duration: 0.2, onsets: [{ sample: 0, freq }] })))
    return file
}

/** One MIDI input and one output; what the output is sent is kept in `window.__noteOns`. */
async function installFakeMidi(page) {
    await page.addInitScript(() => {
        window.__noteOns = []
        const output = {
            id: 'fake-out',
            name: 'Fake synth',
            send: (data) => {
                if ((data[0] & 0xf0) === 0x90) window.__noteOns.push([data[0] & 0x0f, data[1]])
            },
        }
        window.__midiInput = Object.assign(new EventTarget(), { id: 'fake-in', name: 'Fake pads', type: 'input' })
        const access = Object.assign(new EventTarget(), {
            inputs: new Map([['fake-in', window.__midiInput]]),
            outputs: new Map([[output.id, output]]),
        })
        navigator.requestMIDIAccess = async () => access
    })
}

/** What the fake device plays, through whichever handler the app gave it. */
const receive = (page, bytes) =>
    page.evaluate((data) => {
        const event = Object.assign(new Event('midimessage'), { data: new Uint8Array(data) })
        window.__midiInput.onmidimessage?.(event)
        window.__midiInput.dispatchEvent(event)
    }, bytes)

const isRunning = (page) => page.evaluate(() => Boolean(window.__e2e.serviceRegistry.seq.isRunning))

test('the gear opens the setup, and goes back to the view it was opened from', async ({ page }) => {
    await bootApp(page)
    await openView(page, 'pads')
    await headerKey(page, 'Setup').click()
    await expect(page.locator('.mb-setup')).toBeVisible()
    await headerKey(page, 'Setup').click()
    await expect(page.locator('.mb-pads')).toBeVisible()
})

test('a MIDI file becomes a new pattern, at its tempo', async ({ page }, testInfo) => {
    await bootApp(page)
    const before = await page.evaluate(() => window.__e2e.appState.patterns.length)
    const file = testInfo.outputPath('beat.mid')
    const kick = [0, 96, 192, 288].map((tick) => ({ tick, note: 36, velocity: 100 }))
    const snare = [
        { tick: 96, note: 38, velocity: 100 },
        { tick: 286, note: 40, velocity: 100 }, // a hair before the fourth beat
    ]
    fs.writeFileSync(
        file,
        Buffer.from(
            buildMidi({
                format: 1,
                division: 96,
                tempo: 93,
                tracks: [
                    { name: 'KICK', channel: 9, program: 0, notes: kick },
                    { name: 'SNARE', channel: 9, program: 0, notes: snare },
                ],
            }),
        ),
    )
    await headerKey(page, 'Setup').click()
    await picker(page, 'MIDI file').setInputFiles(file)

    await expect.poll(() => page.evaluate(() => window.__e2e.appState.patterns.length)).toBe(before + 1)
    const { bpm, tracks } = await page.evaluate(() => {
        const { bpm, tracks } = window.__e2e.appState.selectedPattern
        return { bpm, tracks: tracks.map(({ name, notes }) => [name, notes.map((n) => [n.beat, n.beatStep])]) }
    })
    expect(bpm).toBe(93)
    expect(Object.fromEntries(tracks)).toMatchObject({
        KICK: [
            [0, 0],
            [1, 0],
            [2, 0],
            [3, 0],
        ],
        SNARE: [
            [1, 0],
            [3, 0],
        ],
    })
})

test('sounds become a kit that is heard, and a file that is no sound is named', async ({ page }, testInfo) => {
    await bootApp(page)
    const before = await kits(page)
    const bad = testInfo.outputPath('broken.wav')
    fs.writeFileSync(bad, 'this is no sound')
    await headerKey(page, 'Setup').click()
    await picker(page, 'Sounds').setInputFiles([
        await writeWav(testInfo.outputPath('kick.wav'), 60),
        bad,
        await writeWav(testInfo.outputPath('snare.wav'), 200),
    ])
    await expect(page.getByText('2 sounds in the kit "Imported", not read: broken.wav')).toBeVisible()
    expect(await kits(page)).toEqual([...before, ['Imported', 2]])

    const kick = await page.evaluate(() => {
        const { appState, soundRegistry } = window.__e2e
        const { sampleId } = appState.selectedPattern.tracks.find(({ name }) => name === 'KICK')
        const { kitName, buffer } = soundRegistry.sounds[sampleId]
        return { kitName, hasSound: Boolean(buffer) }
    })
    expect(kick).toEqual({ kitName: 'Imported', hasSound: true })
})

test('a folder of sounds becomes a kit of its name', async ({ page }, testInfo) => {
    await bootApp(page)
    const before = await kits(page)
    const dir = testInfo.outputPath('FolderKit')
    await writeWav(path.join(dir, 'kick.wav'), 60)
    await writeWav(path.join(dir, 'snare.wav'), 200)
    // the same name in another folder is another sound
    await writeWav(path.join(dir, 'soft', 'snare.wav'), 300)
    await headerKey(page, 'Setup').click()
    await picker(page, 'Folder of sounds').setInputFiles(dir)
    await expect(page.getByText('3 sounds in the kit "FolderKit"')).toBeVisible()
    expect(await kits(page)).toEqual([...before, ['FolderKit', 3]])
    const loaded = await page.evaluate(
        () => Object.values(window.__e2e.soundRegistry.sounds).filter(({ kitName }) => kitName === 'FolderKit').length,
    )
    expect(loaded).toBe(3)
})

test('MIDI connected after a first playback sends the pattern being played', async ({ page }) => {
    await installFakeMidi(page)
    await bootApp(page)
    await page.evaluate(async () => {
        const { cmd } = window.__e2e.serviceRegistry
        const pattern = cmd.addPattern('MIDI OUT')
        cmd.addNote(cmd.addTrack(pattern, 'KICK'), 0, 0, 0)
        cmd.addNote(cmd.addTrack(pattern, 'BASS'), 0, 2, 5)
        await cmd.setSelectedPatternIdx(window.__e2e.appState.patterns.indexOf(pattern))
    })
    const noteOns = () => page.evaluate(() => [...new Set(window.__noteOns.map(String))].sort())

    // a first run builds the audio engine while MIDI is still off
    await page.locator('.mb-play').click()
    await expect.poll(() => isRunning(page)).toBe(true)
    await page.locator('.mb-play').click()
    await expect.poll(() => isRunning(page)).toBe(false)

    await headerKey(page, 'Setup').click()
    await key(page, 'Connect').click()
    await expect(page.getByText('Listening to Fake pads')).toBeVisible()
    await expect(page.locator('select[aria-label="MIDI output"]')).toHaveValue('fake-out')
    expect(await noteOns()).toEqual([])

    await page.locator('.mb-play').click()
    // KICK on the drum channel, BASS on its own, 5 semitones above its sample's root (36)
    await expect.poll(noteOns).toEqual(['0,41', '9,36'])
    await page.locator('.mb-play').click()

    await key(page, 'Disconnect').click()
    await expect(page.getByText('Not connected.')).toBeVisible()
})

test('the clock of a device starts and stops the app, and never starts it by itself', async ({ page }) => {
    const [CLOCK, START, STOP] = [0xf8, 0xfa, 0xfc]
    await installFakeMidi(page)
    await bootApp(page)
    await headerKey(page, 'Setup').click()
    await key(page, 'Connect').click()
    await key(page, 'Follow its clock').click()
    await expect(key(page, 'Follow its clock')).toHaveAttribute('aria-pressed', 'true')

    await receive(page, [CLOCK])
    await page.waitForTimeout(200)
    expect(await isRunning(page)).toBe(false)
    await receive(page, [START])
    await expect.poll(() => isRunning(page)).toBe(true)
    await receive(page, [STOP])
    await expect.poll(() => isRunning(page)).toBe(false)
    // many machines go on sending their clock once stopped
    await receive(page, [CLOCK])
    await page.waitForTimeout(200)
    expect(await isRunning(page)).toBe(false)
})

test('everything is deleted once confirmed only, and the app starts again as new', async ({ page }) => {
    await bootApp(page)
    const names = () => page.evaluate(() => window.__e2e.appState.patterns.map(({ name }) => name))
    const shipped = await names()
    await page.evaluate(() => window.__e2e.serviceRegistry.cmd.addPattern('MY WORK'))
    await headerKey(page, 'Setup').click()

    page.once('dialog', (dialog) => dialog.dismiss())
    await key(page, 'Delete everything').click()
    expect(await names()).toContain('MY WORK')

    page.once('dialog', (dialog) => dialog.accept())
    await Promise.all([page.waitForEvent('load'), key(page, 'Delete everything').click()])
    await bootApp(page)
    expect(await names()).toEqual(shipped)
})
