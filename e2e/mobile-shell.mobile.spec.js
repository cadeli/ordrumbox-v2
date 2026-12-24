// e2e/mobile-shell.mobile.spec.js
//
// The mobile interface from start to finish, as a thumb uses it: a beat asked from the
// DJ, steps on the wheel, pads and mutes, the mixing desk, sounds and their children.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

const VIEWS = ['dj', 'circle', 'pads', 'mixer', 'sound', 'breed']

const open = (page, view) => page.locator(`.mb-tab[data-tab="${view}"]`).tap()

/** The selected pattern, as plain data. */
const patternOf = (page) =>
    page.evaluate(() => {
        const { bpm, tracks } = window.__e2e.appState.selectedPattern
        return JSON.parse(JSON.stringify({ bpm, tracks }))
    })

const trackOf = async (page, name) => (await patternOf(page)).tracks.find((track) => track.name === name)

const undo = (page) => page.getByRole('button', { name: 'Undo', exact: true }).tap()

const chip = (page, view, name) => page.locator(`.mb-${view} .mb-chip`).filter({ hasText: new RegExp(`^${name}$`) })

/** What one step tells of a track, without what the player works out. */
const MIX_KEYS = ['velocity', 'pan', 'echoSend', 'reverbSend', 'saturationSend']
const mixOf = ({ tracks }) => tracks.map((track) => MIX_KEYS.map((key) => track[key]))

test.beforeEach(async ({ page }) => {
    await bootApp(page)
})

test('each tab shows its own view only, inside the screen, and no desktop panel', async ({ page }) => {
    for (const { width, height } of [
        { width: 412, height: 839 },
        { width: 360, height: 600 },
        { width: 839, height: 412 },
    ]) {
        await page.setViewportSize({ width, height })
        for (const view of VIEWS) {
            await open(page, view)
            await expect(page.locator('.mb-view:visible')).toHaveCount(1)
            await expect(page.locator(`.mb-${view}`)).toBeVisible()
            const overflow = await page.locator(`.mb-${view}`).evaluate((el) => el.scrollWidth - el.clientWidth)
            expect(overflow, `${view} at ${width}`).toBeLessThanOrEqual(1)

            // the same key starts and stops from everywhere, whatever the view scrolls
            const play = page.locator('.mb-play')
            await page.locator(`.mb-${view}`).evaluate((el) => (el.scrollTop = el.scrollHeight))
            await expect(play).toBeInViewport({ ratio: 1 })
            await play.tap()
            await expect(play).toHaveClass(/running/)
            await play.tap()
            await expect(play).not.toHaveClass(/running/)
        }
    }
    await expect(page.locator('#tb')).toBeHidden()
    await expect(page.locator('#pattern-panel')).toBeHidden()
})

test('the DJ makes a mixed beat in the style asked for, in one undo step', async ({ page }) => {
    const before = await patternOf(page)
    await page.locator('[data-style="drumandbass"]').tap()
    await page.getByRole('button', { name: /Make a beat/ }).tap()

    await expect(page.locator('.mb-bubble')).toContainText('D&B!', { timeout: 15_000 })
    await expect(page.locator('.mb-play')).toHaveClass(/running/)
    const made = await patternOf(page)
    expect(made.bpm).toBeGreaterThanOrEqual(168)
    expect(made.tracks.flatMap(({ notes }) => notes).length).toBeGreaterThan(8)
    expect(made.tracks.some(({ reverbSend }) => reverbSend > 0)).toBe(true)
    await expect(page.locator('.mb-bpm')).toHaveText(String(made.bpm))

    await undo(page)
    const after = await patternOf(page)
    expect(after.bpm).toBe(before.bpm)
    expect(mixOf(after)).toEqual(mixOf(before))
    expect(after.tracks.map(({ notes }) => notes.length)).toEqual(before.tracks.map(({ notes }) => notes.length))
    await expect(page.locator('.mb-bpm')).toHaveText(String(before.bpm))
})

test('a held move changes the whole mix until the finger lifts', async ({ page }) => {
    await page.locator('.mb-play').tap()
    await page.waitForFunction(() => window.__e2e.serviceRegistry.audioEngine?.mixer?.busWorklet)
    const hicut = () =>
        page.evaluate(() => window.__e2e.serviceRegistry.audioEngine.mixer.busWorklet.parameters.get('hicut').value)
    const open = await hicut()
    const { x, y, width, height } = await page.locator('[data-move="low"]').boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await expect.poll(hicut).toBeLessThan(1100)
    await page.mouse.up()
    await expect.poll(hicut).toBeGreaterThan(open * 0.9)
})

test('fill, break and stutters are played over the beat, and leave the pattern as it is', async ({ page }) => {
    const cue = (name) => page.locator(`[data-cue="${name}"]`)
    await cue('fill').tap()
    await expect(page.locator('.mb-bubble')).toHaveText('Press play first!')

    await page.locator('.mb-play').tap()
    await page.waitForFunction(() => window.__e2e.serviceRegistry.audioEngine?.player?.liveMoves)
    const before = await patternOf(page)
    await page.evaluate(() => {
        const { sound } = window.__e2e.serviceRegistry.audioEngine.player
        const play = sound.play
        window.__heard = []
        sound.play = (flatNote, time) => {
            window.__heard.push({ name: flatNote.track.name, time, velocity: flatNote.note.velocity })
            return play(flatNote, time)
        }
    })
    const forget = () => page.evaluate(() => void (window.__heard = []))
    const heard = () => page.evaluate(() => window.__heard)
    const beat = 60 / before.bpm

    // a tap: armed, then one roll of eight hits getting louder, then off by itself
    await cue('fill').tap()
    await expect(cue('fill')).toHaveAttribute('aria-pressed', 'true')
    await expect(cue('fill')).toHaveAttribute('data-state', 'heard', { timeout: 6000 })
    await expect(cue('fill')).toHaveAttribute('data-state', 'off')
    const notes = await heard()
    const roll = notes
        .filter(({ velocity }) => velocity === 0.35)
        .map(({ name, time }) => notes.filter((n) => n.name === name && n.time >= time && n.time < time + beat * 0.99))
        .find((hits) => hits.length === 8)
    expect(roll.map(({ velocity }) => velocity)).toEqual(roll.map(({ velocity }) => velocity).sort())
    expect(roll.at(-1).velocity).toBe(1)

    // held: heard until the finger lifts
    const hold = async (key) => {
        await key.scrollIntoViewIfNeeded()
        const { x, y, width, height } = await key.boundingBox()
        await page.mouse.move(x + width / 2, y + height / 2)
        await page.mouse.down()
        await expect(key).toHaveAttribute('data-state', 'heard')
    }
    await hold(cue('break'))
    await forget()
    await page.waitForTimeout(4 * beat * 1000)
    const during = await heard()
    expect(during.length).toBeGreaterThan(0)
    expect(during.filter((n) => /KICK|BASS/.test(n.name))).toEqual([])
    await page.mouse.up()
    await expect(cue('break')).toHaveAttribute('data-state', 'off')
    await expect.poll(async () => (await heard()).some((n) => n.name === 'KICK')).toBe(true)

    await hold(cue('1/2'))
    await expect(cue('1/2')).toHaveClass(/active/)
    // leaving the view lets go of what is held
    await page.evaluate(() => document.querySelector('[data-tab="pads"]').click())
    await expect
        .poll(() => page.evaluate(() => window.__e2e.serviceRegistry.audioEngine.player.liveMoves.stateOf('1/2')))
        .toBe('off')
    await page.mouse.up()
    expect(await patternOf(page)).toEqual(before)
})

test('the wheel adds a note, edits it and takes it away', async ({ page }) => {
    await open(page, 'circle')
    await chip(page, 'circle', 'KICK').tap()
    const count = async () => (await trackOf(page, 'KICK')).notes.length
    const before = await count()

    const at = await page.locator('.mb-step:not(.is-filled):not(.is-repeat)').first().getAttribute('data-step')
    const step = page.locator(`.mb-step[data-step="${at}"]`)
    await step.tap()
    await expect.poll(count).toBe(before + 1)
    await expect(step).toHaveClass(/is-filled/)

    await step.tap()
    await expect(step).toHaveClass(/is-picked/)
    const knob = page.locator('.mb-circle .or-knob[data-or-knob="mb-note-pitch"]')
    const { x, y, width, height } = await knob.boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2, y - 40, { steps: 6 })
    await page.mouse.up()
    const spot = { beat: Math.floor(at / 4), beatStep: at % 4 }
    const noteAt = async () =>
        (await trackOf(page, 'KICK')).notes.find((n) => n.beat === spot.beat && n.beatStep === spot.beatStep)
    expect((await noteAt()).pitch).toBeGreaterThan(0)

    await step.tap()
    await expect.poll(count).toBe(before)
    await undo(page)
    expect((await noteAt()).pitch).toBeGreaterThan(0)
})

test('a picked note has its trigger, repeats, euclidean hits and arpeggio, heard and undone', async ({ page }) => {
    await page.evaluate(() => {
        const { serviceRegistry, appState, playbackEvents } = window.__e2e
        const [track] = appState.selectedPattern.tracks
        serviceRegistry.cmd.cleanTrack(track)
        serviceRegistry.cmd.addNote(track, 0, 0)
        playbackEvents.emit('trackSelect', { track, trackIdx: 0 })
    })
    await open(page, 'circle')
    await page.locator('.mb-step[data-step="0"]').tap()
    const note = async () => (await patternOf(page)).tracks[0].notes[0]
    /** What the pattern plays of the note: its ticks and pitches. */
    const hits = () =>
        page.evaluate(async () => {
            const { recomputeFlatNotes } = await import('/src/patterns/pattern_engine.js')
            const pattern = window.__e2e.appState.selectedPattern
            const [track] = pattern.tracks
            const flat = recomputeFlatNotes({ beatCount: pattern.beatCount, tracks: [track] }, 0)
            const first = [...flat.entries()].sort(([a], [b]) => a - b)
            return first.map(([tick, [{ note }]]) => [tick, note.pitch])
        })
    const tab = (id) => page.locator(`[data-note-tab="${id}"]`)
    const turn = async (id, key, times = 1) => {
        const knob = page.locator(`.mb-circle [data-or-knob="mb-note-${id}"]`)
        await knob.focus()
        for (let i = 0; i < times; i++) await page.keyboard.press(key)
    }

    // each tab holds in the screen, and none moves the wheel
    const wheelAt = () => page.locator('.mb-wheel').evaluate((el) => el.getBoundingClientRect().toJSON())
    const wheel = await wheelAt()
    await tab('trig').tap()
    await turn('prob', 'ArrowDown', 3)
    await turn('every', 'ArrowUp')
    await turn('pos', 'ArrowUp')
    expect(await note()).toMatchObject({ prob: 0.97, every: 2, pos: 1 })
    await expect(tab('trig')).toHaveClass(/is-set/)
    // back to its defaults: every pass plays it
    for (const id of ['prob', 'every', 'pos']) await page.locator(`[data-or-knob="mb-note-${id}"]`).dblclick()
    expect(await note()).toMatchObject({ prob: 1, every: 1, pos: 0 })
    await expect(tab('trig')).not.toHaveClass(/is-set/)

    await tab('retrig').tap()
    await turn('retriggerCount', 'ArrowUp', 2)
    await turn('rate', 'ArrowUp', 7)
    expect((await hits()).slice(0, 3)).toEqual([0, 8, 16].map((tick) => [tick, 0]))
    await page.locator('[data-or-knob="mb-note-retriggerCount"]').dblclick()

    await tab('eucl').tap()
    const alone = (await hits()).length
    await turn('euclideanFill', 'ArrowUp', 4)
    expect((await hits()).length).toBeGreaterThan(alone)
    await page.locator('[data-or-knob="mb-note-euclideanFill"]').dblclick()
    expect((await hits()).length).toBe(alone)

    await tab('arp').tap()
    const scale = page.getByLabel('Scale of the arpeggio')
    await expect(scale).toBeHidden()
    await page.getByLabel('Arpeggio', { exact: true }).selectOption('up')
    await scale.selectOption('major')
    // three tones and four hits, one step apart
    expect((await hits()).slice(0, 4).map(([, pitch]) => pitch)).toEqual([0, 2, 4, 0])
    await turn('arp-tones', 'ArrowUp')
    expect((await note()).arp).toEqual({ intervals: [0, 2, 4, 5], mode: 'up' })
    await page.getByLabel('Arpeggio', { exact: true }).selectOption('down')
    expect((await hits()).slice(0, 4).map(([, pitch]) => pitch)).toEqual([5, 4, 2, 0])
    await undo(page)
    await expect(page.getByLabel('Arpeggio', { exact: true })).toHaveValue('up')
    await page.getByLabel('Arpeggio', { exact: true }).selectOption('off')
    expect((await note()).arp).toBeNull()

    // tones of no scale keep their name and their place when only the direction changes
    await page.evaluate(() => {
        const { serviceRegistry, appState, playbackEvents } = window.__e2e
        const [track] = appState.selectedPattern.tracks
        serviceRegistry.cmd.updateNote(track, track.notes[0], { arp: [0, 1, 13], _arpScale: undefined })
        playbackEvents.emit('noteChange', { track })
    })
    await expect(scale).toHaveValue('')
    await page.getByLabel('Arpeggio', { exact: true }).selectOption('updown')
    expect((await note()).arp).toEqual({ intervals: [0, 1, 13], mode: 'updown' })
    expect(await wheelAt()).toEqual(wheel)

    for (const [width, height] of [
        [412, 839],
        [360, 600],
        [839, 412],
        [1280, 800],
    ]) {
        await page.setViewportSize({ width, height })
        for (const id of ['note', 'trig', 'retrig', 'eucl', 'arp']) {
            await tab(id).tap()
            const spill = await page.locator('.mb-note').evaluate((card) => {
                const { left, right } = card.getBoundingClientRect()
                const inside = [...card.querySelectorAll('button, select, .or-knob')].filter((el) => el.offsetWidth)
                const boxes = inside.map((el) => el.getBoundingClientRect())
                return Math.max(...boxes.map((box) => Math.max(left - box.left, box.right - right)))
            })
            expect(spill, `${id} at ${width}`).toBeLessThanOrEqual(0)
        }
    }
})

test('a track loops at the step asked for and plays by chance, and shows every note it plays', async ({ page }) => {
    await page.evaluate(() => {
        const { serviceRegistry, appState, playbackEvents } = window.__e2e
        const [track] = appState.selectedPattern.tracks
        serviceRegistry.cmd.cleanTrack(track)
        serviceRegistry.cmd.updateTrack(track, { auto: false, probability: 1 })
        serviceRegistry.cmd.addNote(track, 0, 0)
        serviceRegistry.cmd.addNote(track, 1, 2)
        playbackEvents.emit('trackSelect', { track, trackIdx: 0 })
    })
    await open(page, 'circle')
    const track = async () => (await patternOf(page)).tracks[0]
    const knob = (id) => page.locator(`.mb-circle [data-or-knob="mb-track-${id}"]`)
    const filled = () =>
        page.locator('.mb-step.is-filled').evaluateAll((els) => els.map((el) => Number(el.dataset.step)))
    await expect.poll(filled).toEqual([0, 6])

    // its range is the length of the track; right-click asks for a value
    page.once('dialog', (dialog) => dialog.accept('4'))
    await knob('loop').click({ button: 'right' })
    expect((await track()).loopAtStep).toBe(4)
    // the note past the loop point still plays: it shows, and the repeats around it
    await expect.poll(filled).toEqual([0, 4, 6, 8, 12])
    await expect(page.locator('.mb-step[data-step="6"]')).not.toHaveClass(/is-repeat/)
    await page.locator('.mb-step[data-step="6"]').tap()
    await page.getByRole('button', { name: 'Delete', exact: true }).tap()
    await expect.poll(filled).toEqual([0, 4, 8, 12])
    await undo(page)
    await undo(page)
    await expect.poll(filled).toEqual([0, 6])

    await knob('probability').focus()
    for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown')
    expect((await track()).probability).toBeCloseTo(0.9)
    await undo(page)
    expect((await track()).probability).toBe(1)
    await page.getByRole('button', { name: /Evolve/ }).tap()
    await expect(knob('probability')).toBeHidden()
    await expect(knob('loop')).toBeVisible()
})

test('a track is cut into the steps per beat asked for, its notes and loop staying in time', async ({ page }) => {
    await page.evaluate(() => {
        const { serviceRegistry, appState, playbackEvents } = window.__e2e
        const [track] = appState.selectedPattern.tracks
        serviceRegistry.cmd.cleanTrack(track)
        serviceRegistry.cmd.setStepsPerBeat(track, 4)
        serviceRegistry.cmd.updateTrack(track, { auto: false, loopAtStep: 8 })
        serviceRegistry.cmd.addNote(track, 0, 0)
        serviceRegistry.cmd.addNote(track, 1, 2)
        playbackEvents.emit('trackSelect', { track, trackIdx: 0 })
    })
    await open(page, 'circle')
    const track = async () => (await patternOf(page)).tracks[0]
    const knob = page.locator('.mb-circle [data-or-knob="mb-track-steps"]')
    const steps = page.locator('.mb-step')
    const filled = () =>
        page.locator('.mb-step.is-filled').evaluateAll((els) => els.map((el) => Number(el.dataset.step)))
    await expect(steps).toHaveCount(16)
    await expect.poll(filled).toEqual([0, 6, 8, 14])

    await knob.focus()
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp')
    await expect(steps).toHaveCount(32)
    await expect.poll(filled).toEqual([0, 12, 16, 28])
    expect(await track()).toMatchObject({ stepsPerBeat: 8, loopAtStep: 16 })
    await expect(page.locator('.mb-circle [data-or-control="mb-track-steps"]')).toContainText('8/beat')

    // down to the coarsest grid and back, nothing has moved
    for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowDown')
    await expect(steps).toHaveCount(4)
    await knob.dblclick()
    await expect(steps).toHaveCount(16)
    await expect.poll(filled).toEqual([0, 6, 8, 14])

    // a step of the new grid takes a note
    page.once('dialog', (dialog) => dialog.accept('3'))
    await knob.click({ button: 'right' })
    await expect(steps).toHaveCount(12)
    await page.locator('.mb-step[data-step="1"]').tap()
    expect((await track()).notes.at(-1)).toMatchObject({ beat: 0, beatStep: 1 })

    for (const [width, height] of [
        [412, 839],
        [360, 600],
        [839, 412],
        [1280, 800],
    ]) {
        await page.setViewportSize({ width, height })
        const spill = await page.locator('.mb-bar').evaluate((bar) => {
            const { left, right } = bar.getBoundingClientRect()
            const boxes = [...bar.querySelectorAll('button, .or-knob')].map((el) => el.getBoundingClientRect())
            return Math.max(...boxes.map((box) => Math.max(left - box.left, box.right - right)))
        })
        expect(spill, `at ${width}`).toBeLessThanOrEqual(0)
    }
})

test('the DJ stands in front of his drummer and his guitarist, who play along', async ({ page }) => {
    const players = await page.locator('.mb-player').evaluateAll((els) =>
        els.map((el) => {
            const { left, height } = el.getBoundingClientRect()
            const [, file] = getComputedStyle(el).backgroundImage.match(/(\w+)\.png/)
            return { file, left, height }
        }),
    )
    expect(players.map(({ file }) => file)).toEqual(['drummer', 'dj', 'guitarist'])
    const [drummer, dj, guitarist] = players
    expect(dj.height).toBeGreaterThan(Math.max(drummer.height, guitarist.height) * 1.3)
    const poses = () =>
        page
            .locator('.mb-player')
            .evaluateAll((els) => els.map((el) => getComputedStyle(el).backgroundPositionY).join())
    const resting = await poses()
    await page.locator('.mb-play').tap()
    await expect.poll(poses).not.toBe(resting)
    await page.locator('.mb-play').tap()
    await expect.poll(poses).toBe(resting)
})

test('the desk has eight channels on two floors, free ones included, and no ninth', async ({ page }) => {
    await page.evaluate(() => {
        const { cmd } = window.__e2e.serviceRegistry
        const pattern = window.__e2e.appState.selectedPattern
        while (pattern.tracks.length > 6) cmd.removeTrack(pattern, pattern.tracks.length - 1)
        window.__e2e.playbackEvents.emit('patternStructureChange')
    })
    await open(page, 'mixer')
    const slots = page.locator('.mb-desk > *')
    await expect(slots).toHaveCount(8)
    await expect(page.locator('.mb-channel')).toHaveCount(6)
    for (const size of [
        { width: 412, height: 839 },
        { width: 360, height: 600 },
        { width: 839, height: 412 },
    ]) {
        await page.setViewportSize(size)
        const boxes = await slots.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON()))
        const floors = [...new Set(boxes.map(({ top }) => Math.round(top)))]
        expect(floors.map((top) => boxes.filter((box) => Math.round(box.top) === top).length)).toEqual([4, 4])
        // nothing sticks out of a channel
        const spill = await page.locator('.mb-channel').evaluateAll((els) =>
            els.some((el) => {
                const { right, bottom } = el.getBoundingClientRect()
                return [...el.querySelectorAll('.mb-key, .mb-fader, .ne-val')].some((part) => {
                    const box = part.getBoundingClientRect()
                    return box.right > right + 1 || box.bottom > bottom + 1
                })
            }),
        )
        expect(spill, `at ${size.width}`).toBe(false)
    }
    await page.setViewportSize({ width: 412, height: 839 })
    for (const type of ['COWBELL', 'PIANO']) {
        await page.locator('.mb-desk .mb-add').first().selectOption(type)
        await expect(page.locator('.mb-channel').filter({ hasText: type })).not.toHaveCount(0)
    }
    await expect(page.locator('.mb-channel')).toHaveCount(8)
    await open(page, 'circle')
    await expect(page.locator('.mb-circle .mb-add')).toBeHidden()
})

test('a pattern with more than eight tracks keeps them all, on a second page of the desk', async ({ page }) => {
    const names = await page.evaluate(() => {
        const { cmd } = window.__e2e.serviceRegistry
        const pattern = window.__e2e.appState.selectedPattern
        while (pattern.tracks.length < 10) cmd.addTrack(pattern, `T${pattern.tracks.length}`)
        for (const track of pattern.tracks) if (!track.notes.length) cmd.addNote(track, 0, 0, 0)
        window.__e2e.playbackEvents.emit('patternStructureChange')
        return pattern.tracks.map(({ name }) => name)
    })
    expect(names).toHaveLength(10)
    await open(page, 'mixer')
    const shown = () => page.locator('.mb-channel-name').allInnerTexts()
    await expect.poll(shown).toEqual(names.slice(0, 8))
    await page.getByRole('button', { name: 'Tracks 9 to 10' }).tap()
    await expect.poll(shown).toEqual(names.slice(8))
})

test('a new instrument comes with its sound, and goes with one undo', async ({ page }) => {
    await open(page, 'circle')
    // room for one more
    await page.evaluate(() => {
        const pattern = window.__e2e.appState.selectedPattern
        while (pattern.tracks.length > 7) window.__e2e.serviceRegistry.cmd.removeTrack(pattern, 7)
    })
    const before = (await patternOf(page)).tracks.length
    await page.evaluate(() => {
        const select = document.querySelector('.mb-circle .mb-add')
        select.value = 'COWBELL'
        select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await expect(chip(page, 'circle', 'COWBELL(_\\d+| \\d+)?')).toHaveClass(/active/)
    const added = (await patternOf(page)).tracks.at(-1)
    expect(added.sampleId || added.synthSoundKey).toBeTruthy()
    await undo(page)
    expect((await patternOf(page)).tracks).toHaveLength(before)
})

test('a pad is heard; its keys mute and solo, and one key lets everyone play', async ({ page }) => {
    await open(page, 'pads')
    // the empty tracks past the eighth are left out
    await expect(page.locator('.mb-pad')).toHaveCount(8)

    await page.getByRole('button', { name: 'Play SNARE' }).tap()
    await expect
        .poll(() =>
            page.evaluate(() => window.__e2e.serviceRegistry.audioEngine?.mixer?.strips?.SNARE?.getLevel() ?? 0),
        )
        .toBeGreaterThan(0)

    await page.getByRole('button', { name: 'mute KICK' }).tap()
    await page.getByRole('button', { name: 'solo SNARE' }).tap()
    expect((await trackOf(page, 'KICK')).mute).toBe(true)
    expect((await trackOf(page, 'SNARE')).solo).toBe(true)
    await page.getByRole('button', { name: 'Everyone plays' }).tap()
    const freed = (await patternOf(page)).tracks
    expect(freed.some(({ mute, solo }) => mute || solo)).toBe(false)
    await undo(page)
    expect((await trackOf(page, 'KICK')).mute).toBe(true)
})

test('faders set levels and sends, the effects are shared and kept', async ({ page }) => {
    await open(page, 'mixer')
    const drag = async (name, dy) => {
        const { x, y, width, height } = await page.getByRole('slider', { name }).boundingBox()
        const from = y + height / 2
        await page.mouse.move(x + width / 2, from)
        await page.mouse.down()
        await page.mouse.move(x + width / 2, from + dy, { steps: 8 })
        await page.mouse.up()
    }
    const { velocity } = await trackOf(page, 'KICK')
    await drag('Level of KICK', 80)
    expect((await trackOf(page, 'KICK')).velocity).toBeLessThan(velocity)
    await undo(page)
    expect((await trackOf(page, 'KICK')).velocity).toBe(velocity)

    await page.locator('[data-mode="echo"]').tap()
    await drag('Echo of SNARE', -80)
    expect((await trackOf(page, 'SNARE')).echoSend).toBeGreaterThan(0.1)

    await page.locator('[data-mode="saturation"]').tap()
    await page.evaluate(() => {
        const select = document.querySelector('.mb-mixer select')
        select.value = 'tape'
        select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await page.waitForTimeout(700)
    await page.reload()
    await page.locator('#waiting-screen-start-btn').click()
    await page.waitForFunction(() => window.__e2e?.ready === true)
    await open(page, 'mixer')
    await page.locator('[data-mode="saturation"]').tap()
    await expect(page.locator('.mb-mixer select')).toHaveValue('tape')
    expect((await trackOf(page, 'SNARE')).echoSend).toBeGreaterThan(0.1)
})

test('the desk mixes by itself, in one undo step', async ({ page }) => {
    const before = await patternOf(page)
    await open(page, 'mixer')
    await page.locator('.mb-mixer .mb-big').tap()
    await expect.poll(async () => JSON.stringify(mixOf(await patternOf(page)))).not.toBe(JSON.stringify(mixOf(before)))
    const { tracks } = await patternOf(page)
    const hats = tracks.filter(({ name }) => /^[CO]HH$/.test(name))
    for (const { pan } of hats) expect(pan).not.toBe(0)
    expect(tracks.find(({ name }) => name === 'KICK').pan).toBe(0)

    await undo(page)
    expect(mixOf(await patternOf(page))).toEqual(mixOf(before))
})

test('a track goes from sample to synth, through its presets, and back', async ({ page }) => {
    await open(page, 'sound')
    await chip(page, 'sound', 'KICK').tap()
    await page.locator('[data-source="synth"]').tap()
    const first = await trackOf(page, 'KICK')
    expect(first.useSoftSynth).toBe(true)

    const presets = await page.evaluate(() => Object.keys(window.__e2e.soundRegistry.generatedSounds).length)
    await expect(page.getByLabel('Sound', { exact: true }).locator('option')).toHaveCount(presets)
    await page.getByRole('button', { name: 'Next sound' }).tap()
    await expect.poll(async () => (await trackOf(page, 'KICK')).synthSoundKey).not.toBe(first.synthSoundKey)

    await page.locator('.mb-sound [data-type="highpass"]').tap()
    expect((await trackOf(page, 'KICK')).filterFreq).toBe(300)

    await page.locator('[data-source="sample"]').tap()
    await expect.poll(async () => (await trackOf(page, 'KICK')).useSoftSynth).toBe(false)
    const hasBuffer = await page.evaluate(
        (id) => Boolean(window.__e2e.soundRegistry.sounds[id]?.buffer),
        (await trackOf(page, 'KICK')).sampleId,
    )
    expect(hasBuffer).toBe(true)
})

test('a synth track has the settings of its preset, heard, undone and kept', async ({ page }) => {
    await open(page, 'sound')
    await chip(page, 'sound', 'BASS').tap()
    const panel = page.locator('.mb-synth')
    await page.locator('[data-source="sample"]').tap()
    await expect(panel).toBeHidden()
    await page.locator('[data-source="synth"]').tap()
    await page.getByLabel('Sound', { exact: true }).selectOption('BASS_ANALOG')
    await expect(panel.locator('h2')).toHaveText('BASS')
    await expect(panel.locator('.or-knob-label')).toHaveText([
        'Wave',
        'Octave',
        'Glide',
        'Accent',
        'Cutoff',
        'Q',
        'Env',
        'Decay',
        'Sat',
    ])
    const preset = (key) => page.evaluate((k) => window.__e2e.soundRegistry.generatedSounds[k], key)
    const before = await preset('BASS_ANALOG')
    const knob = (path) => panel.locator(`[data-or-knob="${path}"]`)
    const reads = (path) => panel.locator(`.ne-val[data-key="${path}"]`)
    await expect(reads('filter.freq')).toHaveText('650Hz')

    // a drag is one step back
    await page.evaluate(() => {
        const { seq } = window.__e2e.serviceRegistry
        const beep = seq.simpleBeep
        window.__beeps = 0
        seq.simpleBeep = (...args) => (window.__beeps++, beep(...args))
    })
    await knob('filter.freq').scrollIntoViewIfNeeded()
    const { x, y, width, height } = await knob('filter.freq').boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width / 2, y - 30, { steps: 8 })
    await page.mouse.up()
    expect((await preset('BASS_ANALOG')).filter.freq).toBeGreaterThan(1000)
    expect(await page.evaluate(() => window.__beeps)).toBeGreaterThan(0)
    await undo(page)
    expect(await preset('BASS_ANALOG')).toEqual(before)
    await expect(reads('filter.freq')).toHaveText('650Hz')

    // the oscillators keep their intervals
    await knob('vco1.octave').press('ArrowUp')
    const octaves = ({ vco1, vco2, vco3 }) => [vco1.octave, vco2.octave, vco3.octave]
    expect(octaves(await preset('BASS_ANALOG'))).toEqual(octaves(before).map((octave) => octave + 1))

    await panel.getByLabel('Wave', { exact: true }).selectOption('square')
    await page.getByLabel('Next wave').tap()
    await page.getByLabel('Next wave').tap()
    expect((await preset('BASS_ANALOG')).vco1.wave).toBe('fold')
    await expect(panel.locator('.mb-wave .ne-val')).toHaveText('fold')

    // an envelope that followed the other one gets stages of its own, and opens the filter
    const bare = await page.evaluate(() => {
        const { generatedSounds } = window.__e2e.soundRegistry
        generatedSounds.BARE = { ...generatedSounds.BASS_ANALOG, instrument: undefined }
        delete generatedSounds.BARE.filterEnv
        return 'BARE'
    })
    await page.getByRole('button', { name: 'Next sound' }).tap()
    await page.getByLabel('Sound', { exact: true }).selectOption(bare)
    await expect(panel.locator('h2')).toHaveText('SYNTH')
    await expect(reads('filterEnv.decay')).toHaveText('0.25s')
    await knob('filterEnv.decay').press('ArrowUp')
    const { filterEnv } = await preset(bare)
    expect(filterEnv).toMatchObject({ attack: 0.003, sustain: 0, release: 0.08, filterEnvelopeAmount: 0.5 })
    expect(filterEnv.decay).toBeGreaterThan(0.25)

    // kept for the next visit
    const kept = await preset('BASS_ANALOG')
    await page.waitForTimeout(600)
    await page.reload()
    await page.locator('#waiting-screen-start-btn').click()
    await page.waitForFunction(() => window.__e2e?.soundRegistry?.generatedSounds?.BASS_ANALOG)
    expect(await preset('BASS_ANALOG')).toEqual(kept)
})

test('a track changes instrument with its notes and settings, and its slot can be emptied', async ({ page }) => {
    await open(page, 'sound')
    await chip(page, 'sound', 'KICK').tap()
    const instrument = page.getByLabel('Instrument', { exact: true })
    await expect(instrument).toHaveValue('KICK')
    const before = await patternOf(page)
    const at = before.tracks.findIndex(({ name }) => name === 'KICK')
    const keyOf = (id) => page.evaluate((i) => window.__e2e.soundRegistry.sounds[i]?.key, id)

    // the name is numbered when another track has it
    await instrument.selectOption('SNARE')
    await expect.poll(async () => (await patternOf(page)).tracks[at].name).toMatch(/^SNARE/)
    const changed = (await patternOf(page)).tracks[at]
    expect(changed.notes).toEqual(before.tracks[at].notes)
    expect(changed.velocity).toBe(before.tracks[at].velocity)
    expect(await keyOf(changed.sampleId)).toBe('SNARE')
    await expect(instrument).toHaveValue('SNARE')

    await undo(page)
    expect(await patternOf(page)).toEqual(before)
    await expect(instrument).toHaveValue('KICK')

    await page.locator('[data-source="synth"]').tap()
    await instrument.selectOption('SNARE')
    await expect.poll(async () => (await patternOf(page)).tracks[at].name).toMatch(/^SNARE/)
    const { synthSoundKey } = (await patternOf(page)).tracks[at]
    const suits = await page.evaluate((k) => window.__e2e.soundRegistry.generatedSounds[k].instrument, synthSoundKey)
    expect(suits).toBe('SNARE')

    await page.getByRole('button', { name: 'Empty this slot' }).tap()
    await expect.poll(async () => (await patternOf(page)).tracks.length).toBe(before.tracks.length - 1)
    await open(page, 'mixer')
    await expect(page.locator('.mb-desk > *')).toHaveCount(8)
})

test('a sound has children; one is heard, has its own, and is saved apart from the original', async ({ page }) => {
    await open(page, 'breed')
    await chip(page, 'breed', 'KICK').tap()
    const start = page.getByRole('button', { name: 'Give it a synth' })
    if (await start.isVisible()) await start.tap()

    const { synthSoundKey: home } = await trackOf(page, 'KICK')
    const soundOf = (key) => page.evaluate((k) => JSON.stringify(window.__e2e.soundRegistry.generatedSounds[k]), key)
    const playedFor = (key) =>
        page.evaluate((k) => JSON.stringify(window.__e2e.serviceRegistry.audioEngine.generatedSounds[k]), key)
    // the preset as it ships: what is played now stands in for it
    const shipped = await page.evaluate(async (key) => {
        const presets = await (await fetch('/assets/data/synth_presets.json')).json()
        return JSON.stringify(presets[key])
    }, home)

    const child = page.locator('.mb-member[data-child="0"]')
    await expect(child).toBeEnabled({ timeout: 15_000 })
    await child.tap()
    await expect(child).toHaveClass(/active/)
    expect(await playedFor(home)).not.toBe(shipped)
    // only what is heard changes, never the user's preset
    expect(await soundOf(home)).toBe(shipped)

    await page.getByRole('button', { name: /^Children of/ }).tap()
    await expect(child).toBeEnabled({ timeout: 15_000 })
    await child.tap()
    await page.getByRole('button', { name: 'Save this sound' }).tap()

    await expect.poll(async () => (await trackOf(page, 'KICK')).synthSoundKey).not.toBe(home)
    const { synthSoundKey: saved } = await trackOf(page, 'KICK')
    expect(saved.startsWith(`${home}_`)).toBe(true)
    expect(await soundOf(home)).toBe(shipped)
    const kept = await soundOf(saved)

    await page.waitForTimeout(500)
    await page.reload()
    await page.locator('#waiting-screen-start-btn').click()
    await page.waitForFunction(() => window.__e2e?.ready === true)
    expect(await soundOf(saved)).toBe(kept)
    expect((await trackOf(page, 'KICK')).synthSoundKey).toBe(saved)
})

test('leaving Breed puts the original sound back', async ({ page }) => {
    await open(page, 'breed')
    await chip(page, 'breed', 'KICK').tap()
    const start = page.getByRole('button', { name: 'Give it a synth' })
    if (await start.isVisible()) await start.tap()
    const { synthSoundKey: key } = await trackOf(page, 'KICK')
    const played = () =>
        page.evaluate((k) => JSON.stringify(window.__e2e.serviceRegistry.audioEngine.generatedSounds[k]), key)
    const child = page.locator('.mb-member[data-child="3"]')
    await expect(child).toBeEnabled({ timeout: 15_000 })
    await child.tap()
    const heard = await played()
    await open(page, 'dj')
    expect(await played()).not.toBe(heard)
})

test('an undo while a child is heard gives the preset back, and saves no child in its place', async ({ page }) => {
    await open(page, 'breed')
    await chip(page, 'breed', 'KICK').tap()
    const start = page.getByRole('button', { name: 'Give it a synth' })
    if (await start.isVisible()) await start.tap()
    const { synthSoundKey: key } = await trackOf(page, 'KICK')
    const soundOf = (k) => page.evaluate((id) => JSON.stringify(window.__e2e.soundRegistry.generatedSounds[id]), k)
    const other = await page.evaluate(
        (k) => Object.keys(window.__e2e.soundRegistry.generatedSounds).find((id) => id !== k),
        key,
    )
    const before = { [key]: await soundOf(key), [other]: await soundOf(other) }

    // the user edits both presets, hears a child, then undoes both edits
    for (const id of [key, other]) {
        await page.evaluate(
            (k) => window.__e2e.serviceRegistry.synthPresetService.set(k, 'filter.Q', 1.123, 'Volume'),
            id,
        )
    }
    const child = page.locator('.mb-member[data-child="0"]')
    for (const id of [other, key]) {
        await expect(child).toBeEnabled({ timeout: 15_000 })
        await child.tap()
        await expect(child).toHaveClass(/active/)
        await page.getByRole('button', { name: 'Undo', exact: true }).tap()
        await expect.poll(() => soundOf(id)).toBe(before[id])
    }
    await open(page, 'dj')
    expect(await soundOf(key)).toBe(before[key])

    await page.waitForTimeout(500)
    await page.reload()
    await page.locator('#waiting-screen-start-btn').click()
    await page.waitForFunction(() => window.__e2e?.ready === true)
    expect(await soundOf(key)).toBe(before[key])
    expect(await soundOf(other)).toBe(before[other])
})

test('the spectrum moves with the music and falls when it stops, and lets the finger through', async ({ page }) => {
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
    await page.locator('.mb-play').tap()
    await expect.poll(drawn).toBeGreaterThan(500)
    const shape = await drawn()
    await expect.poll(drawn).not.toBe(shape)
    await page.locator('.mb-play').tap()
    await expect.poll(drawn).toBe(0)
    // a tap where the veil lies reaches what is under it
    await open(page, 'mixer')
    const under = await spectrum.evaluate((el) => {
        const { left, bottom, height } = el.getBoundingClientRect()
        return document.elementFromPoint(left + 40, bottom - height / 2).closest('.mb-mixer') !== null
    })
    expect(under).toBe(true)
})

test('every button of Setup is on the screen', async ({ page }) => {
    await page.getByRole('button', { name: 'Setup' }).tap()
    const { width } = page.viewportSize()
    const controls = page.locator('.mb-card:visible').locator('button, select, label, a')
    await expect(controls.filter({ hasText: 'Delete everything' })).toBeVisible()
    for (const control of await controls.all()) {
        const box = await control.boundingBox()
        expect(box.x + box.width, await control.textContent()).toBeLessThanOrEqual(width)
    }
})
