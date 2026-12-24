// e2e/synth-modulators.spec.js
//
// Architecture note (grep across the repo): LFO modulation exists in THREE
// independent places that must stay synchronized:
//   1. src/audio/worklets/processors/synth_voice_source.js#lfoValue()
//      (real per-sample calculation, audio thread)
//   2. src/ui/synth_editor/synth_preset_model.js::lfoModulations() + LFO_TARGET_SCALE
//      (JS re-implementation for the curve displayed in the synth panel —
//      LFO_TARGET_SCALE is re-exported by src/ui/synth_editor.js, and the
//      comment above it explicitly says
//      "Matches the worklet synth_voice_source.js #lfoValue() mapping",
//      meaning it is a hand-maintained mapping, hence a natural candidate
//      for drift)
//   3. src/audio/lfo_engine.js::computeTrackLfoValues(), used by
//      src/audio/engine.js:200 for a snapshot at note trigger time
//
// This is exactly the class of bug already encountered (LFO1 → octave VCO1:
// the knob displays the modulated value but the sound doesn't move over time).
// The tests below target the two possible symptoms separately:
//   A. Static coherence (fast, no audio render) between the UI-declared targets
//      (SYNTH_LFO_TARGETS) and the mapping used for the curve (LFO_TARGET_SCALE).
//   B. The RENDERED sound is actually time-varying for each target — not just
//      "different from off", but different from one time window to the next.
//      This second criterion would have caught the "frozen" bug: a render can
//      easily differ from the non-modulated case (base value shifted) without
//      ever varying over time.
//
// IMPORTANT: All renders are batched into a SINGLE OfflineAudioContext via
// renderSynthBatch() — Chromium only produces audio on the first
// startRendering() per page.

import { test, expect } from '@playwright/test'
import { renderSynthBatch, rmsWindows } from './helpers/synth_render.js'
import { bootApp } from './fixtures.js'

test.describe('Static coherence of modulation targets', () => {
    test.beforeEach(async ({ page }) => {
        await bootApp(page)
    })

    test('all UI targets have an entry in LFO_TARGET_SCALE (displayed curve)', async ({ page }) => {
        const { targets, scaleKeys } = await page.evaluate(async () => {
            const constants = await import('/src/ui/synth_editor/synth_editor_constants.js')
            const editorModule = await import('/src/ui/synth_editor.js')
            if (!editorModule.LFO_TARGET_SCALE) throw new Error('LFO_TARGET_SCALE must be exported')
            const scaleKeys = Object.keys(editorModule.LFO_TARGET_SCALE)
            return { targets: constants.SYNTH_LFO_TARGETS.filter((t) => t !== 'NOT'), scaleKeys }
        })

        const missing = targets.filter((t) => !scaleKeys.includes(t))
        expect(missing, `Targets missing UI scale (silent curve for these targets): ${missing}`).toEqual([])
    })
})

// Modulating a modEnvelope.* parameter is only observable if the mod envelope
// itself runs AND is still running when the note is released. The processor
// gates the branch on `!bypassModEnv && mTgt > 0 && mDepth > 0.001`, and no
// shipped preset enables it (target 'off' everywhere, PIANO also sets
// bypassModEnv). On top of that every preset ships sustain 0, so the envelope
// has already decayed to zero before note-off and its release has nothing to
// release — modulating the release then produced bit-identical audio. The
// amplitude envelope is stretched too, so the release phase spans several RMS
// windows instead of one. Applied to both sides of the pair, so the LFO target
// stays the only difference.
// Probe depth. NOT 1: the envelope targets are added in SECONDS and clamped at
// zero in the worklet (`mRmod = Math.max(0, R + lfo1ModR)`, same for A/D and the
// mod envelope), so at depth 1 the sine trough drives e.g. the modulation
// envelope release to exactly 0 and the whole note goes silent for the rest of
// the slot — the probe then measures a muted note instead of the modulation, and
// whether it happens depends on the LFO phase at note start (seeded from the
// audio clock, synth_voice_source.js). 0.3 keeps every target audible (release
// still sweeps 0.7–1.3 s) while staying far above the 2% thresholds.
const PROBE_DEPTH = 0.3

const enableModEnv = (target) =>
    target.startsWith('modEnvelope.')
        ? {
              modEnvelope: { target: 'filter', sustain: 1 },
              bypassModEnv: false,
              envelope: { sustain: 1, release: 1.0 },
          }
        : {}

test.describe('Real modulator effect on sound (per target)', () => {
    test.beforeEach(async ({ page }) => {
        await bootApp(page)
    })

    test('each LFO target produces time-varying sound', async ({ page }) => {
        // 29 configs x 1.25 s of audio rendered through an OfflineAudioContext:
        // the render alone outlasts the 30 s default timeout.
        test.setTimeout(120_000)
        const { SYNTH_LFO_TARGETS } = await page.evaluate(() =>
            import('/src/ui/synth_editor/synth_editor_constants.js').then((m) => ({
                SYNTH_LFO_TARGETS: m.SYNTH_LFO_TARGETS,
            })),
        )
        const targets = SYNTH_LFO_TARGETS.filter((t) => t !== 'NOT')
        const durationSec = 1.2
        const lfoFreqHz = 3

        const configs = []
        for (const target of targets) {
            configs.push({
                synthOverrides: {
                    ...enableModEnv(target),
                    lfo: { target, wave: 'sine', freq: lfoFreqHz, depth: PROBE_DEPTH, sync: 'off' },
                },
            })
            configs.push({
                synthOverrides: {
                    ...enableModEnv(target),
                    lfo: { target: 'NOT', wave: 'sine', freq: lfoFreqHz, depth: PROBE_DEPTH, sync: 'off' },
                },
            })
        }

        const results = await renderSynthBatch(page, configs, { durationPerNote: durationSec, gapSec: 0.05 })

        const failures = []
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i]
            const modulated = results[i * 2]
            const baseline = results[i * 2 + 1]

            const windows = rmsWindows(modulated.channelData[0], modulated.sampleRate, durationSec, 8)
            const mean = windows.reduce((a, b) => a + b, 0) / windows.length
            const variance = windows.reduce((a, w) => a + (w - mean) ** 2, 0) / windows.length
            const timeVarying = Math.sqrt(variance) > mean * 0.02 + 1e-5

            const baseWindows = rmsWindows(baseline.channelData[0], baseline.sampleRate, durationSec, 8)
            const overallRms = mean
            const baseRms = baseWindows.reduce((a, b) => a + b, 0) / baseWindows.length
            const differsFromBaseline = Math.abs(overallRms - baseRms) > baseRms * 0.02 + 1e-5

            if (mean < 1e-4 || baseRms < 1e-4) {
                // Distinct from "no modulation": there is nothing to measure. With
                // PROBE_DEPTH this should not happen — if it does, the probe no
                // longer fits the patch and the target has to be re-examined.
                failures.push(
                    `${target}: slot rendered silence (modulated RMS ${mean.toFixed(5)}, unmodulated ${baseRms.toFixed(5)}) — the probe cannot measure this target`,
                )
            } else if (!timeVarying && !differsFromBaseline) {
                failures.push(`${target}: no effect detected (neither time-varying nor differs from unmodulated)`)
            } else if (!timeVarying) {
                failures.push(
                    `${target}: shifts the sound but DOES NOT VARY over time — signature of "frozen modulation" bug (RMS windows: ${windows.map((w) => w.toFixed(4))})`,
                )
            }
        }

        expect(failures, `Suspect LFO targets:\n${failures.join('\n')}`).toEqual([])
    })

    test('each LFO2 target produces time-varying sound', async ({ page }) => {
        // 29 configs x 1.25 s of audio rendered through an OfflineAudioContext:
        // the render alone outlasts the 30 s default timeout.
        test.setTimeout(120_000)
        const { SYNTH_LFO_TARGETS } = await page.evaluate(() =>
            import('/src/ui/synth_editor/synth_editor_constants.js').then((m) => ({
                SYNTH_LFO_TARGETS: m.SYNTH_LFO_TARGETS,
            })),
        )
        const targets = SYNTH_LFO_TARGETS.filter((t) => t !== 'NOT')
        const durationSec = 1.2
        const lfoFreqHz = 3

        const configs = []
        for (const target of targets) {
            configs.push({
                synthOverrides: {
                    ...enableModEnv(target),
                    lfo2: { target, wave: 'sine', freq: lfoFreqHz, depth: PROBE_DEPTH, sync: 'off' },
                },
            })
            configs.push({
                synthOverrides: {
                    ...enableModEnv(target),
                    lfo2: { target: 'NOT', wave: 'sine', freq: lfoFreqHz, depth: PROBE_DEPTH, sync: 'off' },
                },
            })
        }

        const results = await renderSynthBatch(page, configs, { durationPerNote: durationSec, gapSec: 0.05 })

        const failures = []
        for (let i = 0; i < targets.length; i++) {
            const target = targets[i]
            const modulated = results[i * 2]
            const baseline = results[i * 2 + 1]

            const windows = rmsWindows(modulated.channelData[0], modulated.sampleRate, durationSec, 8)
            const mean = windows.reduce((a, b) => a + b, 0) / windows.length
            const variance = windows.reduce((a, w) => a + (w - mean) ** 2, 0) / windows.length
            const timeVarying = Math.sqrt(variance) > mean * 0.02 + 1e-5

            const baseWindows = rmsWindows(baseline.channelData[0], baseline.sampleRate, durationSec, 8)
            const overallRms = mean
            const baseRms = baseWindows.reduce((a, b) => a + b, 0) / baseWindows.length
            const differsFromBaseline = Math.abs(overallRms - baseRms) > baseRms * 0.02 + 1e-5

            if (mean < 1e-4 || baseRms < 1e-4) {
                // Distinct from "no modulation": there is nothing to measure. With
                // PROBE_DEPTH this should not happen — if it does, the probe no
                // longer fits the patch and the target has to be re-examined.
                failures.push(
                    `${target}: slot rendered silence (modulated RMS ${mean.toFixed(5)}, unmodulated ${baseRms.toFixed(5)}) — the probe cannot measure this target`,
                )
            } else if (!timeVarying && !differsFromBaseline) {
                failures.push(`${target}: no effect detected (neither time-varying nor differs from unmodulated)`)
            } else if (!timeVarying) {
                failures.push(
                    `${target}: shifts the sound but DOES NOT VARY over time — signature of "frozen modulation" bug (RMS windows: ${windows.map((w) => w.toFixed(4))})`,
                )
            }
        }

        expect(failures, `Suspect LFO2 targets:\n${failures.join('\n')}`).toEqual([])
    })
})
