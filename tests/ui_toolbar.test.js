/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import Toolbar from '../src/ui/toolbar.js'
import { appState } from '../src/state/app_state.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import Commander from '../src/logic/commands/commander.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { EVENTS } from '../src/core/events.js'

describe('Toolbar UI Layout', () => {
    let toolbar

    beforeEach(() => {
        // Reset state
        appState.reset()
        soundRegistry.reset()

        // Mock serviceRegistry dependencies
        serviceRegistry.seq = {
            toggleStartStop: vi.fn(),
            setBpm: vi.fn(),
            setTempo: vi.fn(),
        }
        const realCmd = new Commander()
        serviceRegistry.cmd = {
            setPatternBeatCount: (pattern, beatCount) => realCmd.setPatternBeatCount(pattern, beatCount),
            setSelectedPatternIdx: vi.fn(),
            setPlayMode: (mode) => realCmd.setPlayMode(mode),
            setSelectedDrumkitIdx: vi.fn(),
            cleanPattern: vi.fn(),
            resetPage: vi.fn(() => {
                appState.currentPage = 0
            }),
        }
        serviceRegistry.flatNotes = {
            applyFlatNotes: vi.fn(),
        }

        // Clear body
        document.body.innerHTML = ''

        toolbar = new Toolbar({ serviceRegistry })
        toolbar.init()
    })

    afterEach(() => {
        toolbar?.destroy()
    })

    it('renders the toolbar container at the root level', () => {
        const tb = document.getElementById('tb')
        expect(tb).not.toBeNull()
        expect(tb.parentElement).toBe(document.body)
    })

    it('contains all essential control buttons', () => {
        const tb = document.getElementById('tb')
        const buttons = Array.from(tb.querySelectorAll('button'))
        const classes = buttons.map((b) => b.className)
        const textContents = buttons.map((b) => b.textContent)

        // Check BPM button (text is the BPM value, e.g. '120')
        expect(textContents.some((t) => t === '120' || t.includes('BPM'))).toBe(true)
        // Check BPM label exists
        const labels = Array.from(tb.querySelectorAll('.tb-label')).map((l) => l.textContent)
        expect(labels).toContain('BPM')
        expect(classes).toContain('tb-start')
        expect(classes.some((c) => c.includes('tb-tools'))).toBe(true)
        expect(classes.some((c) => c.includes('tb-about'))).toBe(true)

        // Check pagination arrows
        expect(textContents).toContain('◀')
        expect(textContents).toContain('▶')

        // Check generation buttons
        expect(textContents).toContain('↻ Drum')
        expect(textContents).toContain('↻ Bass')
        expect(textContents).toContain('↻ Chords')
    })

    it('toggles the BPM panel visibility when clicked', () => {
        const toggle = document.querySelector('.tb-bpm-toggle')
        const panel = document.querySelector('.tb-bpm-panel')

        // Initially should not have "open" class
        expect(panel.classList.contains('open')).toBe(false)

        toggle.click()
        expect(panel.classList.contains('open')).toBe(true)

        toggle.click()
        expect(panel.classList.contains('open')).toBe(false)
    })

    it('updates BPM when the slider value changes', () => {
        const slider = document.querySelector('.tb-bpm-panel input[type="range"]')
        const valDisplay = document.querySelector('.tb-bpm-val')
        const toggle = document.querySelector('.tb-bpm-toggle')

        slider.value = '140'
        slider.dispatchEvent(new Event('input'))

        expect(valDisplay.textContent).toBe('140')
        expect(toggle.textContent).toBe('140')
        expect(serviceRegistry.seq.setTempo).toHaveBeenCalledWith(140)
    })

    it('lights the play mode, and shows the view of the mode clicked', () => {
        const [pattern, song] = document.querySelectorAll('.tb-mode-btn')
        const pressed = () => [pattern, song].map((btn) => btn.getAttribute('aria-pressed'))
        const showSong = vi.fn()
        const showGrid = vi.fn()
        playbackEvents.on(EVENTS.SONG_TOGGLE, showSong)
        playbackEvents.on(EVENTS.EDIT_TOGGLE, showGrid)
        expect(pressed()).toEqual(['true', 'false'])

        song.click()
        expect(appState.playMode).toBe('song')
        expect(pressed()).toEqual(['false', 'true'])
        expect(showSong).toHaveBeenCalledTimes(1)

        appState.currentView = 'song'
        pattern.click()
        expect(appState.playMode).toBe('pattern')
        expect(pressed()).toEqual(['true', 'false'])
        expect(showGrid).toHaveBeenCalledTimes(1)
    })

    it('contains the pattern, drumkit and beats selectors', () => {
        const selects = document.querySelectorAll('#tb select')
        expect(selects.length).toBe(3)

        // Check labels associated with selects
        const labels = Array.from(document.querySelectorAll('#tb .tb-label')).map((l) => l.textContent)
        expect(labels).toContain('Pattern')
        expect(labels).toContain('Drumkit')
        expect(labels).toContain('Beats')
    })

    it('shows the current page indicator', () => {
        const label = document.querySelector('.tb-page-label')
        expect(label).not.toBeNull()
        expect(label.textContent).toBe('1/1')
    })

    it('updates pattern.beatCount and emits events when beats select changes', () => {
        const track = { name: 'KICK', notes: [], beatCount: 4, stepsPerBeat: 4, loopAtStep: 16 }
        appState.patterns = [{ name: 'Test', bpm: 120, beatCount: 4, tracks: [track] }]
        appState.selectedPatternIdx = 0

        const beatsSelect = document.querySelector('.tb-beats-group select')
        expect(beatsSelect).not.toBeNull()

        const emitSpy = vi.spyOn(playbackEvents, 'emit')
        beatsSelect.value = '6'
        beatsSelect.dispatchEvent(new Event('change'))

        expect(appState.patterns[0].beatCount).toBe(6)
        expect(track.beatCount).toBe(6)
        expect(appState.currentPage).toBe(0)
        expect(emitSpy).toHaveBeenCalledWith('patternMetaChange')
        expect(emitSpy).toHaveBeenCalledWith('patternChange')
    })

    it('clamps track.loopAtStep when beats decrease', () => {
        const track = { name: 'KICK', notes: [], beatCount: 4, stepsPerBeat: 4, loopAtStep: 16 }
        appState.patterns = [{ name: 'Test', bpm: 120, beatCount: 4, tracks: [track] }]
        appState.selectedPatternIdx = 0

        const beatsSelect = document.querySelector('.tb-beats-group select')
        beatsSelect.value = '2'
        beatsSelect.dispatchEvent(new Event('change'))

        // 2 beats * 4 stepsPerBeat = 8 max → loopAtStep clamped
        expect(track.loopAtStep).toBe(8)
    })
})

describe('Toolbar destroy()', () => {
    let toolbar

    beforeEach(() => {
        appState.reset()
        soundRegistry.reset()
        serviceRegistry.transport = { isRunning: false }
        serviceRegistry.history = { canUndo: false, canRedo: false, undo: vi.fn(), redo: vi.fn() }
        document.body.innerHTML = ''
        toolbar = new Toolbar({ serviceRegistry })
        toolbar.init()
    })

    afterEach(() => {
        toolbar?.destroy()
    })

    it('detaches the bar from the document', () => {
        expect(document.getElementById('tb')).not.toBeNull()

        toolbar.destroy()

        expect(document.getElementById('tb')).toBeNull()
        expect(toolbar.container).toBeNull()
        expect(() => toolbar.checkOverflow()).not.toThrow()
    })

    it('stops reacting to bus events once destroyed', () => {
        const startBtn = toolbar.startBtn

        serviceRegistry.transport = { isRunning: true }
        playbackEvents.emit(EVENTS.PLAYBACK_START)
        expect(startBtn.textContent).toBe('■')

        toolbar.destroy()

        serviceRegistry.transport = { isRunning: false }
        playbackEvents.emit(EVENTS.PLAYBACK_STOP)
        expect(startBtn.textContent).toBe('■')
    })

    it('unbinds the undo/redo document shortcut', () => {
        const fire = () =>
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }))

        fire()
        expect(serviceRegistry.history.undo).toHaveBeenCalledTimes(1)

        toolbar.destroy()

        fire()
        expect(serviceRegistry.history.undo).toHaveBeenCalledTimes(1)
    })

    it('can init again after destroy without duplicating the bar', () => {
        toolbar.destroy()
        toolbar.init()

        expect(document.querySelectorAll('#tb').length).toBe(1)
        expect(document.getElementById('tb').parentElement).toBe(document.body)
    })
})
