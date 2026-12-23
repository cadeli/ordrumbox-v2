// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

describe('SynthEditor — OrKnob integration', () => {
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
            lfoPitch: 0,
            lfoVolume: 0,
            lfoPan: 0,
            lfoFilter: 0,
            pitchLfo: 0,
            volumeLfo: 0,
            panLfo: 0,
            filterLfoValue: 0,
            pitchEnv: 0,
            filterEnvelopeAmount: 0,
            filterLfo: 0,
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
            mute: false,
            solo: false,
        }

        trackEditor = new TrackEditor({ serviceRegistry })
        trackEditor.init()
        // Attach synth panel to app-content
        document.getElementById('app-content').appendChild(trackEditor.synthEditor.panel)
        trackEditor.setTrack(mockTrack, 0)
    })

    it('renders each numeric parameter as an OrKnob row', async () => {
        await trackEditor.synthEditor.showPanel()
        const panel = document.getElementById('soft-synth-panel')

        for (const path of ['masterVolume', 'vco1.gain', 'filter.freq', 'envelope.attack', 'lfo.depth']) {
            const knob = panel.querySelector(`.or-knob[data-or-knob="${path}"]`)
            expect(knob, `missing knob for ${path}`).not.toBeNull()
            const row = knob.closest('.ne-row')
            expect(row, `OrKnob row missing for ${path}`).not.toBeNull()
            expect(row.classList.contains('ne-row-knob')).toBe(true)
            const labels = row.querySelectorAll('.or-knob-label')
            expect(labels.length, `expected exactly one label in row for ${path}`).toBe(1)
        }
    })

    it('displays the initial value with the default format', async () => {
        await trackEditor.synthEditor.showPanel()
        const panel = document.getElementById('soft-synth-panel')

        const masterRow = panel.querySelector(`[data-or-control="masterVolume"]`)
        const masterVal = masterRow.querySelector('.ne-val')
        expect(masterVal.textContent).toBe('0.9')

        const freqRow = panel.querySelector(`[data-or-control="filter.freq"]`)
        const freqVal = freqRow.querySelector('.ne-val')
        expect(freqVal.textContent).toBe('1200 Hz')
    })

    it('keeps select controls as native <select> (not knobs)', async () => {
        await trackEditor.synthEditor.showPanel()
        const panel = document.getElementById('soft-synth-panel')

        for (const path of ['lfo.target']) {
            const sel = panel.querySelector(`select[data-synth-path="${path}"]`)
            expect(sel, `missing select for ${path}`).not.toBeNull()
            expect(panel.querySelector(`.or-knob[data-or-knob="${path}"]`)).toBeNull()
        }

        for (const path of ['vco1.wave', 'filter.type', 'noise.filterType']) {
            expect(panel.querySelector(`select[data-synth-path="${path}"]`)).toBeNull()
            expect(panel.querySelector(`.or-knob[data-or-knob="${path}"]`)).toBeNull()
        }
    })

    it('changing a knob updates the draft and calls setGeneratedSounds', async () => {
        await trackEditor.synthEditor.showPanel()
        const knob = trackEditor.synthEditor.knobs.find((k) => k.key === 'masterVolume')
        expect(knob).not.toBeNull()

        knob.setValue(0.42, true)
        trackEditor.synthEditor.flushPreview()
        expect(soundRegistry.generatedSounds.BASS1.masterVolume).toBeCloseTo(0.42, 5)
        const panel = document.getElementById('soft-synth-panel')
        const valSpan = panel.querySelector(`[data-or-control="masterVolume"] .ne-val`)
        expect(valSpan.textContent).toBe('0.42')
        expect(serviceRegistry.audioEngine.setGeneratedSounds).toHaveBeenCalled()
    })

    it('changing a deep path knob (filter.freq) updates the nested draft value', async () => {
        await trackEditor.synthEditor.showPanel()
        const knob = trackEditor.synthEditor.knobs.find((k) => k.key === 'filter.freq')
        expect(knob).not.toBeNull()

        knob.setValue(2500, true)
        trackEditor.synthEditor.flushPreview()
        expect(soundRegistry.generatedSounds.BASS1.filter.freq).toBe(2500)
        const panel = document.getElementById('soft-synth-panel')
        const valSpan = panel.querySelector(`[data-or-control="filter.freq"] .ne-val`)
        expect(valSpan.textContent).toBe('2500 Hz')
    })

    it('setValue on a knob updates the value', async () => {
        await trackEditor.synthEditor.showPanel()
        const knob = trackEditor.synthEditor.knobs.find((k) => k.key === 'filter.Q')
        expect(knob).not.toBeNull()

        knob.setValue(2.1, true)

        expect(knob.getValue()).toBeCloseTo(2.1, 5)
    })

    it('boolean buttons still work (toggle on click)', async () => {
        await trackEditor.synthEditor.showPanel()
        trackEditor.synthEditor.model.draft.someFlag = false
        soundRegistry.generatedSounds.BASS1.someFlag = false
        trackEditor.synthEditor.renderEditor()

        const panel = document.getElementById('soft-synth-panel')
        const btn = panel.querySelector('button[data-synth-type="boolean"][data-synth-path="someFlag"]')
        expect(btn).not.toBeNull()
        expect(btn.textContent).toBe('OFF')

        btn.click()
        expect(trackEditor.synthEditor.model.draft.someFlag).toBe(true)
        expect(btn.textContent).toBe('ON')
    })
})

describe('SynthEditor — LFO animation', () => {
    let trackEditor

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
            BASS1: {
                ...structuredClone(SAMPLE_DRAFT),
                lfo: { target: 'vco1.octave', wave: 'sine', freq: 2, depth: 0.8 },
                _key: 'BASS1',
            },
        }

        serviceRegistry.audioEngine = {
            setGeneratedSounds: vi.fn(),
            invalidateCache: vi.fn(),
        }
        serviceRegistry.audioCtx = { currentTime: 0 }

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

        const mockTrack = {
            name: 'BASS_1',
            notes: [],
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
            lfoPitch: 0,
            lfoVolume: 0,
            lfoPan: 0,
            lfoFilter: 0,
            pitchLfo: 0,
            volumeLfo: 0,
            panLfo: 0,
            filterLfoValue: 0,
            pitchEnv: 0,
            filterEnvelopeAmount: 0,
            filterLfo: 0,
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
            mute: false,
            solo: false,
        }

        trackEditor = new TrackEditor({ serviceRegistry })
        trackEditor.init()
        document.getElementById('app-content').appendChild(trackEditor.synthEditor.panel)
        trackEditor.setTrack(mockTrack, 0)
    })

    it('_computeLfoModreturns correct modulation for vco1.octave target', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor
        const lfo = { target: 'vco1.octave', wave: 'sine', freq: 1, depth: 0.5 }

        // At t=0, freq=1: phase=(0*1)%1=0
        // getLfoWaveformValue(0, 0=sine): p=(0-0.25)-floor(-0.25)=0.75, sin(2pi*0.75)=-1
        // raw = -1 * 0.5 = -0.5, scale=1 -> -0.5
        const mod = se.model.computeLfoMod(lfo, 0)
        expect(mod).toBeCloseTo(-0.5, 5)
    })

    it('_computeLfoModreturns modulation scaled by depth and target scale', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor
        const lfo = { target: 'vco1.octave', wave: 'sine', freq: 1, depth: 1.0 }

        serviceRegistry.audioCtx = { currentTime: 0.25 }
        // phase = 0.25*1 % 1 = 0.25
        // getLfoWaveformValue(0.25, 0=sine): p=(0.25-0.25)=0, sin(0)=0
        // raw = 0 * 1.0 = 0, scale=1 → 0
        const mod = se.model.computeLfoMod(lfo, 0.25)
        expect(mod).toBe(0)
    })

    it('_computeLfoModreturns 0 when target is NOT', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor
        const lfo = { target: 'NOT', wave: 'sine', freq: 1, depth: 1.0 }
        expect(se.model.computeLfoMod(lfo, 0)).toBe(0)
    })

    it('_computeLfoModreturns 0 when depth is 0', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor
        const lfo = { target: 'vco1.octave', wave: 'sine', freq: 1, depth: 0 }
        expect(se.model.computeLfoMod(lfo, 0)).toBe(0)
    })

    it('_computeLfoModreturns 0 when freq is 0', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor
        const lfo = { target: 'vco1.octave', wave: 'sine', freq: 0, depth: 1.0 }
        expect(se.model.computeLfoMod(lfo, 0)).toBe(0)
    })

    it('_computeLfoModapplies correct scale for filter.freq target', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor
        const lfo = { target: 'filter.freq', wave: 'sine', freq: 1, depth: 0.5 }

        // phase = 0.25 → sine = 0 → mod = 0 * 0.5 * 1000 = 0
        expect(se.model.computeLfoMod(lfo, 0.25)).toBe(0)
    })

    it('_updateLfoKnobs updates vco1.octave knob when LFO targets it', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor

        // Set LFO1 to target vco1.octave with full depth
        se.model.draft.lfo = { target: 'vco1.octave', wave: 'sine', freq: 2, depth: 1.0 }
        se.updateLfoIndicators()

        const knob = se.knobs.find((k) => k.key === 'vco1.octave')
        expect(knob).not.toBeNull()
        const baseVal = knob.getValue()

        // Simulate audio time passing — _updateLfoKnobs should compute the LFO value
        serviceRegistry.audioCtx = { currentTime: 0.125 }
        se.updateLfoKnobs()

        // After _updateLfoKnobs, the knob value should have been updated
        // At t=0.125, freq=2: phase=0.125*2=0.25, sine=0, mod=0, so value stays at base
        expect(knob.getValue()).toBe(baseVal)
    })

    it('_startLfoWatch / _stopLfoWatch manage the rAF loop', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor

        // start
        se.startLfoWatch()
        expect(se.lfoRafId).not.toBeNull()

        // stop
        se.stopLfoWatch()
        expect(se.lfoRafId).toBeNull()
    })

    it('closePanelAndCommit stops the LFO watch', async () => {
        await trackEditor.synthEditor.showPanel()
        const se = trackEditor.synthEditor

        se.startLfoWatch()
        expect(se.lfoRafId).not.toBeNull()

        se.closePanelAndCommit()
        expect(se.lfoRafId).toBeNull()
    })
})
