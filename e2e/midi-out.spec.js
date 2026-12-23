// e2e/midi-out.spec.js
//
// Live MIDI output through the Tools panel, on a fake Web MIDI device: the real
// device list, permission prompt and timing are the browser's business.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

/** Install a one-output Web MIDI that records the Note On messages it gets. */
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
        const access = Object.assign(new EventTarget(), { inputs: new Map(), outputs: new Map([[output.id, output]]) })
        navigator.requestMIDIAccess = async () => access
    })
}

const noteOns = (page) => page.evaluate(() => [...new Set(window.__noteOns.map(String))].sort())

test('MIDI enabled after a first playback receives the pattern being played', async ({ page }) => {
    await installFakeMidi(page)
    await bootApp(page)

    await page.evaluate(async () => {
        const { cmd } = window.__e2e.serviceRegistry
        const pattern = cmd.addPattern('MIDI OUT')
        cmd.addNote(cmd.addTrack(pattern, 'KICK'), 0, 0, 0)
        cmd.addNote(cmd.addTrack(pattern, 'BASS'), 0, 2, 5)
        await cmd.setSelectedPatternIdx(window.__e2e.appState.patterns.indexOf(pattern))
    })

    // A first run builds the audio engine while MIDI is still off
    const isRunning = () => page.evaluate(() => window.__e2e.serviceRegistry.seq.isRunning)
    await page.keyboard.press('Space')
    await expect.poll(isRunning).toBe(true)
    await page.keyboard.press('Space')
    await expect.poll(isRunning).toBe(false)

    await page.locator('.tb-tools').click()
    await page.locator('.ne-tab-btn[data-ne-tab="midi"]').click()
    await page.locator('#tp-midi-enable').click()
    await expect(page.locator('#tp-midi-output-select')).toHaveValue('fake-out')
    expect(await noteOns(page)).toEqual([])

    await page.evaluate(() => window.__e2e.serviceRegistry.seq.toggleStartStop())
    // KICK on the drum channel, BASS on its own, 5 semitones above its sample's root (36)
    await expect.poll(() => noteOns(page)).toEqual(['0,41', '9,36'])
})
