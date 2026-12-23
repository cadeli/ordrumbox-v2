/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import TrackEditor from '../src/ui/track_editor.js'
import { appState } from '../src/state/app_state.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { serviceRegistry } from '../src/state/service_loader.js'

const SAMPLE_DRAFT = {
    masterVolume: 0.9,
    vco1: { gain: 1, octave: 0, detune: 0, wave: 'sine' },
    vco2: { gain: 0, octave: 0, detune: 0, wave: 'sawtooth' },
    vco3: { gain: 0, octave: 0, detune: 0, wave: 'square' },
    filter: { type: 'lowpass', freq: 1200, Q: 2, filterEnvelopeAmount: 0.3 },
    lfo: { target: 'NOT', wave: 'sine', freq: 4, depth: 0.1 },
    noise: { mix: 0.05, filterType: 'highpass', filterFreq: 2000, filterQ: 1 },
    envelope: { attack: 0.01, decay: 0.12, sustain: 0.7, release: 0.1 },
}

describe('Soft Synth Editor display', () => {
    let trackEditor
    let mockTrack

    beforeEach(() => {
        global.window.innerWidth = 1200
        global.window.innerHeight = 800

        appState.reset()
        soundRegistry.reset()
        serviceRegistry.reset()

        soundRegistry.drumkitList = [{ name: 'real', instruments: [{ key: 'KICK', url: 'real/kick.wav' }] }]
        soundRegistry.sounds = {
            'real/kick.wav': {
                key: 'KICK',
                url: 'real/kick.wav',
                buffer: { duration: 0.5, sampleRate: 44100, getChannelData: () => new Float32Array(1024) },
            },
        }
        soundRegistry.generatedSounds = {
            BASS1: { ...SAMPLE_DRAFT, _key: 'BASS1' },
        }

        serviceRegistry.audioEngine = {
            setGeneratedSounds: vi.fn(),
            invalidateCache: vi.fn(),
        }
        serviceRegistry.cmd = { changeTrackSound: vi.fn() }

        document.body.innerHTML = ''
        const appContent = document.createElement('div')
        appContent.id = 'app-content'
        document.body.appendChild(appContent)

        global.fetch = vi.fn().mockResolvedValue({
            json: () => Promise.resolve({ major: { scaleSteps: [0, 2, 4, 5, 7, 9, 11] } }),
        })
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

        mockTrack = {
            name: 'BASS_1',
            notes: [],
            mute: false,
            solo: false,
            useAutoAssignSound: false,
            useSoftSynth: true,
            synthSoundKey: 'BASS1',
            sampleId: '',
            velocity: 0.8,
            pan: 0,
            pitch: 0,
            filterCutoff: 12000,
            filterResonance: 1,
            filterType: 'lowpass',
            filterLfo: 0,
            filterEnvelopeAmount: 0,
            lfoPitch: 0,
            lfoVolume: 0,
            lfoPan: 0,
            lfoFilter: 0,
            pitchLfo: 0.2,
            volumeLfo: 0.1,
            panLfo: 0.05,
            filterLfoValue: 0.15,
            pitchEnv: 0,
            delaySend: 0,
            reverbSend: 0,
            saturationDrive: 0,
            delayActive: false,
            reverbActive: false,
            saturationActive: false,
            swingAmount: 0,
            swingMode: 'off',
            beatCount: 4,
            stepsPerBeat: 4,
            loopLength: 4,
            loopEnabled: false,
        }

        trackEditor = new TrackEditor({ serviceRegistry })
        trackEditor.init()
        // Attach synth panel to app-content (like main.js does)
        const appContentEl = document.getElementById('app-content')
        if (appContentEl && trackEditor.synthEditor.panel) {
            appContentEl.appendChild(trackEditor.synthEditor.panel)
        }
        trackEditor.setTrack(mockTrack, 0)
    })

    it('creates the soft-synth-panel in app-content (hidden by default)', () => {
        const panel = document.getElementById('soft-synth-panel')
        expect(panel).not.toBeNull()
        expect(panel.style.display).toBe('none')
        expect(panel.parentElement?.id).toBe('app-content')
    })

    it('opens the editor, shows the panel, and hides the track editor', async () => {
        await trackEditor.synthEditor.showPanel()

        const panel = document.getElementById('soft-synth-panel')
        expect(panel.style.display).toBe('flex')
        expect(trackEditor.container.style.display).toBe('none')
    })

    it('renders the waveform canvas', async () => {
        await trackEditor.synthEditor.showPanel()
        const canvas = document.querySelector('#soft-synth-panel .ss-waveform')
        expect(canvas).not.toBeNull()
        expect(canvas.tagName).toBe('CANVAS')
        expect(canvas.width).toBe(320)
        expect(canvas.height).toBe(60)
    })

    it('renders one group block per draft key', async () => {
        await trackEditor.synthEditor.showPanel()
        const groups = document.querySelectorAll('#soft-synth-panel .ss-group')
        expect(groups.length).toBeGreaterThanOrEqual(Object.keys(SAMPLE_DRAFT).length)
    })

    it('renders an input control for every parameter path', async () => {
        await trackEditor.synthEditor.showPanel()
        const knobs = document.querySelectorAll('#soft-synth-panel .or-knob')
        const selects = document.querySelectorAll('#soft-synth-panel select')
        const count = knobs.length + selects.length
        expect(count).toBeGreaterThanOrEqual(20)

        const knobKeys = Array.from(knobs).map((k) => k.dataset.orKnob)
        expect(knobKeys).toContain('masterVolume')
        expect(knobKeys).toContain('vco1.gain')
        expect(knobKeys).toContain('filter.freq')
        expect(knobKeys).toContain('envelope.attack')

        const selectPaths = Array.from(selects).map((s) => s.dataset.synthPath)
        expect(selectPaths).toContain('lfo.target')
    })

    it('closes the panel and re-shows the track editor when reverting', async () => {
        await trackEditor.synthEditor.showPanel()
        const panel = document.getElementById('soft-synth-panel')
        expect(panel.style.display).toBe('flex')

        trackEditor.synthEditor.closeEditor(false)

        expect(panel.style.display).toBe('none')
        expect(trackEditor.container.style.display).toBe('block')
    })

    it('synthEditor.destroy() stops the LFO loop and detaches the panel', async () => {
        const editor = trackEditor.synthEditor
        await editor.showPanel()
        expect(editor.lfoRafId).not.toBeNull()

        editor.destroy()

        expect(editor.lfoRafId).toBeNull()
        expect(document.getElementById('soft-synth-panel')).toBeNull()
    })

    it('trackEditor.destroy() tears down the synth editor too', async () => {
        const editor = trackEditor.synthEditor
        await editor.showPanel()
        expect(editor.lfoRafId).not.toBeNull()

        trackEditor.destroy()

        expect(editor.lfoRafId).toBeNull()
        expect(document.getElementById('soft-synth-panel')).toBeNull()
    })

    it('re-binds click delegation after destroy() then createDOM()', async () => {
        const editor = trackEditor.synthEditor
        editor.destroy()
        expect(document.getElementById('soft-synth-panel')).toBeNull()

        editor.createDOM()
        document.getElementById('app-content').appendChild(editor.panel)
        await editor.showPanel()

        const icon = editor.panel.querySelector('[data-synth-path="vco1.wave"].ss-wave-icon:not(.selected)')
        expect(icon).not.toBeNull()

        icon.click()

        expect(icon.classList.contains('selected')).toBe(true)
        expect(editor.model.draft.vco1.wave).toBe(icon.dataset.waveVal)
    })
})
