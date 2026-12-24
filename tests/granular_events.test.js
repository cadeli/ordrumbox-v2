/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { appState } from '../src/state/app_state.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import Commander from '../src/logic/commands/commander.js'
import PatternPanel from '../src/ui/pattern_panel.js'
import { applyFlatNotes } from '../src/patterns/flat_notes.js'
import { EVENTS } from '../src/core/events.js'

describe('Granular patternChange events', () => {
    let cmd

    const PATTERN_2BEAT = {
        name: 'Test',
        beatCount: 2,
        bpm: 120,
        tracks: [
            { name: 'KICK', notes: [], beatCount: 2, stepsPerBeat: 4, loopAtStep: 8 },
            { name: 'SNARE', notes: [], beatCount: 2, stepsPerBeat: 4, loopAtStep: 8 },
        ],
    }

    beforeEach(() => {
        global.window.innerWidth = 1200
        global.window.innerHeight = 800

        appState.reset()
        soundRegistry.reset()
        serviceRegistry.reset()

        appState.patterns = [structuredClone(PATTERN_2BEAT)]
        appState.selectedPatternIdx = 0
        appState.currentPage = 0

        cmd = new Commander({ registry: serviceRegistry })
        serviceRegistry.cmd = cmd
        serviceRegistry.seq = { setBpm: vi.fn() }
        serviceRegistry.flatNotes = { applyFlatNotes: (pat) => applyFlatNotes(pat) }
        serviceRegistry.audioEngine = { invalidateCache: vi.fn(), syncAllTracks: vi.fn(), syncTrack: vi.fn() }

        document.body.innerHTML = ''
    })

    afterEach(() => {
        // The panels built below subscribe to playbackEvents and are never
        // destroyed, so their handlers would stay live for the rest of the file
        // (and EventBus swallows their errors). BasePanel.destroy() would do the
        // same thing through the `off` handles it keeps.
        playbackEvents.clearListeners()
        vi.restoreAllMocks()
    })

    /** Clicks a key of the panel's header. */
    const act = (panel, name) => panel.container.querySelector(`[data-pp-action="${name}"]`).click()

    function captureGranular() {
        const captured = {}
        for (const evt of [
            EVENTS.NOTE_CHANGE,
            EVENTS.TRACK_PARAM_CHANGE,
            EVENTS.PATTERN_STRUCTURE_CHANGE,
            EVENTS.PATTERN_META_CHANGE,
        ]) {
            captured[evt] = vi.fn()
            playbackEvents.on(evt, captured[evt])
        }
        return captured
    }

    describe(EVENTS.NOTE_CHANGE, () => {
        it('emitted by applyFlatNotes', () => {
            const cap = captureGranular()
            const pattern = appState.patterns[0]
            applyFlatNotes(pattern)
            expect(cap.noteChange).toHaveBeenCalled()
            expect(cap.trackParamChange).not.toHaveBeenCalled()
            expect(cap.patternStructureChange).not.toHaveBeenCalled()
            expect(cap.patternMetaChange).not.toHaveBeenCalled()
        })
    })

    describe(EVENTS.TRACK_PARAM_CHANGE, () => {
        it('not emitted on noteChange', () => {
            const cap = captureGranular()
            playbackEvents.emit(EVENTS.NOTE_CHANGE)
            expect(cap.trackParamChange).not.toHaveBeenCalled()
        })
    })

    describe(EVENTS.PATTERN_STRUCTURE_CHANGE, () => {
        it('emitted by pattern_panel new action', () => {
            const cap = captureGranular()
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            act(pp, 'new')
            expect(cap.patternStructureChange).toHaveBeenCalled()
        })

        it('emitted by pattern_panel delete action', () => {
            const cap = captureGranular()
            appState.patterns = [structuredClone(PATTERN_2BEAT), structuredClone(PATTERN_2BEAT)]
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            vi.spyOn(window, 'confirm').mockReturnValue(true)
            act(pp, 'delete')
            expect(cap.patternStructureChange).toHaveBeenCalled()
        })

        it('emitted by pattern_panel duplicate action', async () => {
            const cap = captureGranular()
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            act(pp, 'duplicate')
            await vi.waitFor(() => expect(cap.patternStructureChange).toHaveBeenCalled())
        })

        it('emitted by pattern_panel clean action', () => {
            const cap = captureGranular()
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            vi.spyOn(window, 'confirm').mockReturnValue(true)
            act(pp, 'clean')
            expect(cap.noteChange).toHaveBeenCalled()
        })
    })

    describe(EVENTS.PATTERN_META_CHANGE, () => {
        it('always emitted alongside patternChange', () => {
            const granularSpy = vi.fn()
            const patternChangeSpy = vi.fn()
            playbackEvents.on(EVENTS.PATTERN_META_CHANGE, granularSpy)
            playbackEvents.on(EVENTS.PATTERN_CHANGE, patternChangeSpy)
            playbackEvents.emit(EVENTS.PATTERN_META_CHANGE)
            playbackEvents.emit(EVENTS.PATTERN_CHANGE)
            expect(granularSpy).toHaveBeenCalled()
            expect(patternChangeSpy).toHaveBeenCalled()
        })
    })

    describe('patternChange emission independence', () => {
        it('granular events do not auto-fire patternChange', () => {
            const spy = vi.fn()
            playbackEvents.on(EVENTS.PATTERN_CHANGE, spy)

            playbackEvents.emit(EVENTS.NOTE_CHANGE)
            playbackEvents.emit(EVENTS.TRACK_PARAM_CHANGE)
            expect(spy).not.toHaveBeenCalled()

            playbackEvents.emit(EVENTS.PATTERN_CHANGE)
            expect(spy).toHaveBeenCalledTimes(1)
        })
    })

    describe('Pattern panel, as a listener', () => {
        it('pattern_panel responds to noteChange', () => {
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            const spy = vi.spyOn(pp, 'requestSync')
            playbackEvents.emit(EVENTS.NOTE_CHANGE)
            expect(spy).toHaveBeenCalled()
        })

        it('pattern_panel responds to trackParamChange', () => {
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            const spy = vi.spyOn(pp, 'requestSync')
            playbackEvents.emit(EVENTS.TRACK_PARAM_CHANGE)
            expect(spy).toHaveBeenCalled()
        })

        it('pattern_panel responds to patternStructureChange', () => {
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            const spy = vi.spyOn(pp, 'requestSync')
            playbackEvents.emit(EVENTS.PATTERN_STRUCTURE_CHANGE)
            expect(spy).toHaveBeenCalled()
        })

        it('pattern_panel responds to drumkitChange', () => {
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            const spy = vi.spyOn(pp, 'requestSync')
            playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
            expect(spy).toHaveBeenCalled()
        })

        it('drumkitChange refreshes track-url labels in pattern panel', async () => {
            appState.patterns = [
                {
                    name: 'Test',
                    beatCount: 4,
                    bpm: 120,
                    tracks: [{ name: 'KICK', notes: [], beatCount: 4, stepsPerBeat: 4, sampleId: 'kick_old' }],
                },
            ]
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            pp.show()

            const urlEl = pp.tracksEl.querySelector('.pp-track-url')
            expect(urlEl).toBeTruthy()
            expect(urlEl.textContent).toBe('kick_old')

            appState.patterns[0].tracks[0].sampleId = 'kick_new'
            playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

            const urlElAfter = pp.tracksEl.querySelector('.pp-track-url')
            expect(urlElAfter.textContent).toBe('kick_new')
        })

        it('drumkitChange refreshes synth track-url labels', async () => {
            appState.patterns = [
                {
                    name: 'Test',
                    beatCount: 4,
                    bpm: 120,
                    tracks: [
                        {
                            name: 'SYNTH',
                            notes: [],
                            beatCount: 4,
                            stepsPerBeat: 4,
                            useSoftSynth: true,
                            synthSoundKey: 'SAW1',
                        },
                    ],
                },
            ]
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            pp.show()

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('SYNTH: SAW1')

            appState.patterns[0].tracks[0].synthSoundKey = 'SQUARE2'
            playbackEvents.emit(EVENTS.DRUMKIT_CHANGE)
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('SYNTH: SQUARE2')
        })

        it('trackParamChange updates track-url label in-place', async () => {
            appState.patterns = [
                {
                    name: 'Test',
                    beatCount: 4,
                    bpm: 120,
                    tracks: [{ name: 'KICK', notes: [], beatCount: 4, stepsPerBeat: 4, sampleId: 'old_sound' }],
                },
            ]
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            pp.show()

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('old_sound')

            appState.patterns[0].tracks[0].sampleId = 'new_sound'
            playbackEvents.emit(EVENTS.TRACK_PARAM_CHANGE, appState.patterns[0].tracks[0])
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('new_sound')
        })

        it('trackParamChange updates synth track-url label in-place', async () => {
            appState.patterns = [
                {
                    name: 'Test',
                    beatCount: 4,
                    bpm: 120,
                    tracks: [
                        {
                            name: 'SYNTH',
                            notes: [],
                            beatCount: 4,
                            stepsPerBeat: 4,
                            useSoftSynth: true,
                            synthSoundKey: 'SAW1',
                        },
                    ],
                },
            ]
            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            pp.show()

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('SYNTH: SAW1')

            appState.patterns[0].tracks[0].synthSoundKey = 'SQUARE2'
            playbackEvents.emit(EVENTS.TRACK_PARAM_CHANGE, appState.patterns[0].tracks[0])
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('SYNTH: SQUARE2')
        })

        it('trackParamChange resolves sound URL from soundRegistry', async () => {
            appState.patterns = [
                {
                    name: 'Test',
                    beatCount: 4,
                    bpm: 120,
                    tracks: [{ name: 'KICK', notes: [], beatCount: 4, stepsPerBeat: 4, sampleId: 'samples/kick.wav' }],
                },
            ]
            soundRegistry.sounds['samples/kick.wav'] = { url: 'assets/sounds/kick_heavy.wav' }

            const pp = new PatternPanel({ serviceRegistry })
            pp.init()
            pp.show()

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('assets/sounds/kick_heavy.wav')

            soundRegistry.sounds['samples/kick.wav'] = { url: 'assets/sounds/kick_v2.wav' }
            playbackEvents.emit(EVENTS.TRACK_PARAM_CHANGE, appState.patterns[0].tracks[0])
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))

            expect(pp.tracksEl.querySelector('.pp-track-url').textContent).toBe('assets/sounds/kick_v2.wav')
        })
    })
})
