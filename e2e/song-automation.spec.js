// e2e/song-automation.spec.js
//
// The automation lanes of a song, heard: judged on the WAV of the song, whose
// render runs the same player as live playback, then on the live strips.

import { test, expect } from '@playwright/test'
import { bootApp } from './fixtures.js'

/** RMS of each beat of a song of two measures, one four-beat pattern after the other. */
async function renderBeats(page, { automations, tracks }) {
    return page.evaluate(
        async ({ automations, tracks }) => {
            const { default: WavExporter } = await import('/src/audio/export/wav_exporter.js')
            const { fixPatterns } = await import('/src/patterns/fixer.js')
            const { soundRegistry } = window.__e2e
            soundRegistry.generatedSounds.AUTOMATION_TEST = {
                vco1: { wave: 'sawtooth', gain: 0.5 },
                vco2: { gain: 0 },
                vco3: { gain: 0 },
                enveloppe: { attack: 0.001, decay: 0.05, sustain: 1, release: 0.01 },
            }
            const notes = [0, 1, 2, 3].map((beat) => ({ beat, beatStep: 0, velocity: 0.8, lengthSteps: 3 }))
            const sounding = { name: 'BASS', useSoftSynth: true, synthSoundKey: 'AUTOMATION_TEST', beatCount: 4, notes }
            const patterns = fixPatterns(
                tracks.map((track, i) => ({
                    id: `p${i}`,
                    name: `p${i}`,
                    bpm: 120,
                    beatCount: 4,
                    tracks: [{ ...structuredClone(sounding), ...track }],
                })),
            )
            const clips = patterns.map(({ id }, i) => ({ pattern: id, startMeasure: i, measureCount: 1 }))
            const song = { id: 's', name: 'S', description: '', bpm: 120, clips, automations }
            const blob = await new WavExporter({ soundRegistry: window.__e2e.soundRegistry }).exportSongToWav(song, {
                patterns,
            })
            const samples = new Int16Array(await blob.slice(44).arrayBuffer())
            const beatLength = 22050 * 2
            return Array.from({ length: 8 }, (_, beat) => {
                const part = samples.subarray(beat * beatLength, (beat + 1) * beatLength)
                return Math.sqrt(part.reduce((sum, v) => sum + (v / 32768) ** 2, 0) / part.length)
            })
        },
        { automations, tracks },
    )
}

const lane = (target, points) => ({
    instrument: 'BASS',
    target,
    points: points.map(([step, value]) => ({ step, value })),
})

test('a song renders its mutes, fades and filter moves, and only where they are', async ({ page }) => {
    test.setTimeout(120_000)
    await bootApp(page)
    const tracks = [{}, {}]
    const plain = await renderBeats(page, { tracks })
    for (const level of plain) expect(level).toBeGreaterThan(0.01)

    const beats = await renderBeats(page, {
        tracks,
        automations: [
            lane('mute', [[4, 1], [8, null]]), // prettier-ignore
            lane('volume', [[12, 0.4], [16, null]]), // prettier-ignore
            lane('cutoff', [[20, 0], [24, null]]), // prettier-ignore
        ],
    })
    expect(beats[1]).toBeLessThan(plain[1] * 0.05)
    expect(beats[3]).toBeLessThan(plain[3] * 0.4)
    expect(beats[5]).toBeLessThan(plain[5] * 0.5)
    for (const beat of [0, 2, 4, 6, 7]) expect(beats[beat] / plain[beat]).toBeCloseTo(1, 1)
})

test('each pattern of a rendered song keeps its own filter', async ({ page }) => {
    test.setTimeout(120_000)
    await bootApp(page)
    const dark = { filterType: 'lowpass', filterFreq: 60 }
    const beats = await renderBeats(page, { tracks: [{}, dark] })
    const reversed = await renderBeats(page, { tracks: [dark, {}] })
    expect(beats[1]).toBeGreaterThan(beats[6] * 2)
    expect(reversed[6]).toBeGreaterThan(reversed[1] * 2)
})

test('live, the lanes move the strips and no track, and Stop ends them', async ({ page }) => {
    await bootApp(page)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))

    const { automated, before } = await page.evaluate(async () => {
        const { appState, serviceRegistry } = window.__e2e
        const songIdx = appState.songs.findIndex(({ automations }) => automations?.length > 0)
        appState.selectedSongIdx = songIdx
        const song = appState.songs[songIdx]
        const track = appState.patterns.find(({ id }) => id === song.clips[0].pattern).tracks[0]
        song.automations.push({ instrument: track.name, target: 'volume', points: [{ step: 0, value: 0.5 }] })
        serviceRegistry.cmd.setPlayMode('song')
        window.__automated = track
        // start() may give the track its sound: compared from there on
        await serviceRegistry.seq.start()
        return { automated: track.name, before: JSON.stringify(track) }
    })
    const gain = () =>
        page.evaluate((name) => {
            const strip = window.__e2e.serviceRegistry.audioEngine.mixer.strips[name]
            return strip?.output.gain.value
        }, automated)

    // a level of 0.5 is -15 dB
    await expect.poll(gain).toBeCloseTo(10 ** (-15 / 20), 1)
    expect(await page.evaluate(() => JSON.stringify(window.__automated))).toBe(before)

    // Stop drops the strips: a note previewed next plays through a new one
    await page.evaluate(async () => {
        const { appState, serviceRegistry } = window.__e2e
        serviceRegistry.seq.stop()
        serviceRegistry.cmd.setPlayMode('pattern')
        const patternIdx = appState.patterns.findIndex(({ tracks }) => tracks.includes(window.__automated))
        await serviceRegistry.cmd.setSelectedPatternIdx(patternIdx)
        await serviceRegistry.seq.simpleBeep(appState.selectedPattern.tracks.indexOf(window.__automated))
    })
    const own = await page.evaluate(() => window.__automated.velocity)
    await expect.poll(gain).toBeCloseTo(own, 1)
    expect(errors).toEqual([])
})
