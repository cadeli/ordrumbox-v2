/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { appState } from '../src/state/app_state.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import TrackEditor from '../src/ui/track_editor.js'
import NoteEditor from '../src/ui/note_editor.js'
import PatternPanel from '../src/ui/pattern_panel.js'
import ToolsPanel from '../src/ui/tools_panel.js'
import ViewManager from '../src/ui/view_manager.js'
import MobileTabBar from '../src/ui/mobile_tab_bar.js'
import { EVENTS } from '../src/core/events.js'

describe('Mobile tab bar', () => {
    let trackEditor, noteEditor, patternPanel, toolsPanel, viewManager, mobileTabBar

    const MOCK_TRACK = {
        name: 'KICK',
        notes: [],
        beatCount: 4,
        stepsPerBeat: 4,
        loopAtStep: 16,
        mute: false,
        solo: false,
        useAutoAssignSound: true,
        velocity: 0.8,
        pan: 0,
        pitch: 0,
        filterCutoff: 12000,
        filterResonance: 1,
        filterType: 'lowpass',
        filterLfo: 0,
        filterEnvelopeAmount: 0,
        pitchLfo: 0,
        volumeLfo: 0,
        panLfo: 0,
        filterLfoValue: 0,
        pitchEnv: 0,
        delaySend: 0,
        reverbSend: 0,
        saturationDrive: 0,
        delayActive: false,
        reverbActive: false,
        saturationActive: false,
        swingAmount: 0,
        swingMode: 'off',
        synthSoundKey: 'BASS1',
    }

    const TEST_PATTERN = {
        name: 'Test',
        beatCount: 4,
        bpm: 120,
        tracks: [structuredClone(MOCK_TRACK)],
    }

    beforeEach(() => {
        global.window.innerWidth = 768
        global.window.innerHeight = 480

        appState.reset()
        soundRegistry.reset()
        serviceRegistry.reset()

        appState.patterns = [TEST_PATTERN]
        appState.selectedPatternIdx = 0
        appState.selectedTrackIdx = 0

        document.body.innerHTML = ''
        const appContent = document.createElement('div')
        appContent.id = 'app-content'
        document.body.appendChild(appContent)

        HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue({
            fillRect: vi.fn(),
            clearRect: vi.fn(),
            getImageData: vi.fn(),
            putImageData: vi.fn(),
            createImageData: vi.fn(),
            setTransform: vi.fn(),
            drawImage: vi.fn(),
            save: vi.fn(),
            fillText: vi.fn(),
            restore: vi.fn(),
            beginPath: vi.fn(),
            moveTo: vi.fn(),
            lineTo: vi.fn(),
            closePath: vi.fn(),
            stroke: vi.fn(),
            translate: vi.fn(),
            scale: vi.fn(),
            rotate: vi.fn(),
            arc: vi.fn(),
            fill: vi.fn(),
            measureText: vi.fn().mockReturnValue({ width: 0 }),
            transform: vi.fn(),
            rect: vi.fn(),
            clip: vi.fn(),
            setLineDash: vi.fn(),
        })

        patternPanel = new PatternPanel()
        patternPanel.init()
        trackEditor = new TrackEditor({ serviceRegistry })
        trackEditor.init()
        // Attach synth panel to app-content
        document.getElementById('app-content').appendChild(trackEditor.synthEditor.panel)
        noteEditor = new NoteEditor({ serviceRegistry })
        noteEditor.setContainer(trackEditor.neContainer)
        noteEditor.init()
        trackEditor.setNoteEditor(noteEditor)
        toolsPanel = new ToolsPanel({ serviceRegistry })
        toolsPanel.init()

        viewManager = new ViewManager({
            trackEditor,
            synthEditor: trackEditor.synthEditor,
            pianoRollPanel: { hide: vi.fn(), show: vi.fn() },
            noteEditor,
            toolsPanel,
            patternSettingsPanel: { hide: vi.fn(), show: vi.fn(), isOpen: false },
        })
        viewManager.init()

        mobileTabBar = new MobileTabBar()
        mobileTabBar.init()
    })

    afterEach(() => {
        mobileTabBar?.destroy()
        viewManager?.destroy()
    })

    // Which panel each tab shows is checked in a browser: e2e/mobile-tabs.mobile.spec.js

    describe('active tab tracking', () => {
        it('clicking same tab is a no-op', () => {
            const trackBtn = mobileTabBar.container.querySelector('[data-tab="track"]')
            trackBtn.click()
            const spy = vi.fn()
            playbackEvents.on(EVENTS.MOBILE_TRACK_TOGGLE, spy)
            trackBtn.click()
            expect(spy).not.toHaveBeenCalled()
        })
    })

    describe('no recursive dispatch', () => {
        it('does not cause infinite recursion when dispatching events', () => {
            const spy = vi.fn()
            playbackEvents.on(EVENTS.MOBILE_SEQ_TOGGLE, spy)
            playbackEvents.emit(EVENTS.MOBILE_SEQ_TOGGLE)
            expect(spy).toHaveBeenCalledTimes(1)
        })
    })

    describe('destroy()', () => {
        it('detaches the bar from the document', () => {
            expect(document.getElementById('mobile-tab-bar')).not.toBeNull()

            mobileTabBar.destroy()

            expect(document.getElementById('mobile-tab-bar')).toBeNull()
            expect(mobileTabBar.container).toBeNull()
        })

        it('stops tracking tab events once destroyed', () => {
            const trackBtn = mobileTabBar.container.querySelector('[data-tab="track"]')
            expect(trackBtn.classList.contains('active')).toBe(false)

            mobileTabBar.destroy()

            playbackEvents.emit(EVENTS.EDIT_TOGGLE)
            expect(trackBtn.classList.contains('active')).toBe(false)
        })

        it('can init again after destroy without duplicating the bar', () => {
            mobileTabBar.destroy()
            mobileTabBar.init()

            expect(document.querySelectorAll('#mobile-tab-bar').length).toBe(1)
            expect(document.getElementById('mobile-tab-bar').parentElement).toBe(document.body)
        })
    })
})
