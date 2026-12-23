// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TrackEditor from '../src/ui/track_editor.js'
import { appState } from '../src/state/app_state.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { EVENTS } from '../src/core/events.js'

function makeTrack(overrides = {}) {
    return {
        name: 'KICK',
        velocity: 0.8,
        pan: 0,
        pitch: 0,
        filterType: 'lowpass',
        filterFreq: 632,
        filterQ: 1,
        filterEnvelopeAmount: 0,
        filterLfo: 0,
        reverbAmount: 0,
        reverbType: 'none',
        delayDepth: 0,
        delayTime: 0.25,
        delayType: 'none',
        saturationAmount: 0,
        saturationType: 'soft',
        mute: false,
        mono: false,
        volumeLfo: 0,
        panLfo: 0,
        pitchLfo: 0,
        filterFreqLfo: 0,
        filterQLfo: 0,
        useAutoAssignSound: false,
        useSoftSynth: false,
        synthSoundKey: null,
        sampleId: '',
        beatCount: 4,
        stepsPerBeat: 4,
        loopAtStep: 16,
        swingAmount: 0,
        ...overrides,
    }
}

function setup() {
    document.body.innerHTML = ''
    appState.reset()
    serviceRegistry.reset()
    soundRegistry.reset()
    soundRegistry.drumkitList = [{ name: 'real', instruments: [{ key: 'KICK', url: 'real/kick.wav' }] }]
    soundRegistry.sounds = {
        'real/kick.wav': { key: 'KICK', url: 'real/kick.wav', buffer: {} },
    }
    appState.trackEditorVisibility = {
        basic: true,
        filters: true,
        effects: true,
        sound: false,
        loop: false,
        lfo: true,
    }
    serviceRegistry.cmd = {
        updateTrack: vi.fn((track, updates) => Object.assign(track, updates)),
        setStepsPerBeat: vi.fn((track, value) => {
            track.stepsPerBeat = value
        }),
    }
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
}

describe('TrackEditor — OrSlider integration', () => {
    let editor

    beforeEach(() => {
        setup()
        editor = new TrackEditor({ serviceRegistry })
        editor.init()
        editor.fxTab.setActive('3')
    })

    it('renders GROUPS sliders as OrSlider rows (ne-row + data-key)', () => {
        editor.setTrack(makeTrack(), 0)
        editor.sync()

        for (const key of ['filterFreq', 'filterQ', 'reverbAmount']) {
            const knob = editor.container.querySelector(`.or-knob[data-or-knob="${key}"]`)
            expect(knob, `missing knob for ${key}`).not.toBeNull()
            const row = knob.closest('.ne-row')
            expect(row).not.toBeNull()
            expect(row.dataset.orControl).toBe(key)
        }
    })

    it('booleans stay as native buttons (not sliders)', () => {
        editor.setTrack(makeTrack(), 0)
        editor.sync()
        const monoBtn = editor.container.querySelector('button[data-key="mono"]')
        expect(monoBtn).not.toBeNull()
    })

    it('selects stay as native <select> (not sliders)', () => {
        editor.setTrack(
            makeTrack({
                reverbAmount: 0.5,
                delayDepth: 0.3,
                saturationAmount: 0.2,
            }),
            0,
        )
        editor.sync()
        for (const key of ['reverbType', 'delayType', 'saturationType']) {
            const sel = editor.container.querySelector(`select[data-key="${key}"]`)
            expect(sel, `missing select for ${key}`).not.toBeNull()
        }
    })

    it('switches FX subtabs without rebuilding the Track Editor', () => {
        editor.setTrack(makeTrack(), 0)
        editor.sync()
        const syncSpy = vi.spyOn(editor, 'sync')

        editor.container.querySelector('[data-fx-tab="1"]').click()

        expect(syncSpy).not.toHaveBeenCalled()
        expect(editor.container.querySelector('[data-fx-panel="1"]').classList.contains('fx-tab-panel-hidden')).toBe(
            false,
        )
        expect(editor.container.querySelector('[data-fx-panel="0"]').classList.contains('fx-tab-panel-hidden')).toBe(
            true,
        )
        expect(
            editor.container.querySelector('[data-fx-tab="1"]').closest('.te-subtab').classList.contains('active'),
        ).toBe(true)
    })

    it('filterType renders as icon buttons', () => {
        editor.setTrack(makeTrack(), 0)
        editor.sync()
        const row = editor.container.querySelector('.fx-icon-row[data-prop="filterType"]')
        expect(row).not.toBeNull()
        const btns = row.querySelectorAll('.fx-icon-btn')
        expect(btns.length).toBe(3)
    })

    it('filterFreq knob displays Hz value', () => {
        editor.setTrack(makeTrack({ filterFreq: 632 }), 0)
        editor.sync()
        const valEl = editor.container.querySelector('.ne-val[data-key="filterFreq"]')
        expect(valEl).not.toBeNull()
        expect(valEl.textContent).toBe('632Hz')
    })

    it('changing a knob value via setValue updates the track and fires onTrackParamChange', () => {
        editor.setTrack(makeTrack({ filterFreq: 632 }), 0)
        editor.sync()
        const fn = vi.fn()
        playbackEvents.on(EVENTS.TRACK_PARAM_CHANGE, fn)

        const knob = editor.getControl('filterFreq')
        expect(knob).not.toBeNull()
        knob.setValue(1000)
        knob.onChange?.(1000, 'filterFreq')
        expect(editor.track.filterFreq).toBeCloseTo(1000, 5)
        expect(fn).toHaveBeenCalled()
    })

    it('filterFreq knob shows formatted Hz display after value change', () => {
        editor.setTrack(makeTrack({ filterFreq: 20 }), 0)
        editor.sync()
        const knob = editor.getControl('filterFreq')
        expect(knob).not.toBeNull()
        knob.setValue(2500)
        knob.onChange?.(2500, 'filterFreq')
        const valEl = editor.container.querySelector('.ne-val[data-key="filterFreq"]')
        expect(valEl.textContent).toBe('2.5k')
    })

    it('keyboard arrow on a knob changes its value', () => {
        editor.setTrack(makeTrack({ filterFreq: 1000 }), 0)
        editor.sync()
        const knobEl = editor.container.querySelector('.or-knob[data-or-knob="filterFreq"]')
        knobEl.focus()
        knobEl.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowRight',
                bubbles: true,
                cancelable: true,
            }),
        )
        expect(editor.track.filterFreq).toBeGreaterThan(1000)
    })
})

describe('TrackEditor — LFO mode preservation with OrKnob', () => {
    let editor

    beforeEach(() => {
        setup()
        editor = new TrackEditor({ serviceRegistry })
        editor.init()
        editor.fxTab.setActive('3')
    })

    it('row with an LFO prop gets the "has-lfo" class', () => {
        editor.setTrack(makeTrack({ filterFreq: 632, filterFreqLfo: { freq: 1, min: 0, max: 0.5 } }), 0)
        editor.sync()
        const freqRow = editor.container.querySelector('.ne-row[data-or-control="filterFreq"]')
        expect(freqRow).not.toBeNull()
        expect(freqRow.classList.contains('has-lfo')).toBe(true)
    })

    it('row without an LFO prop does NOT get "has-lfo"', () => {
        editor.setTrack(makeTrack({ filterFreq: 632, filterQ: 1 }), 0)
        editor.sync()
        const qRow = editor.container.querySelector('.ne-row[data-or-control="filterQ"]')
        expect(qRow).not.toBeNull()
        expect(qRow.classList.contains('has-lfo')).toBe(false)
    })

    it('toggling the LFO on preserves the LFO mode (has-lfo re-applied after sync)', () => {
        const track = makeTrack({ filterFreq: 632 })
        appState.patterns = [{ tracks: [track] }]
        appState.selectedPatternIdx = 0
        editor.setTrack(track, 0)
        editor.sync()
        editor.container.querySelector('[data-lfo-select-btn="filterFreq"]').click()

        let freqRow = editor.container.querySelector('.ne-row[data-or-control="filterFreq"]')
        expect(freqRow.classList.contains('has-lfo')).toBe(false)

        editor.container.querySelector('[data-lfo-toggle-btn="filterFreq"]').click()
        freqRow = editor.container.querySelector('.ne-row[data-or-control="filterFreq"]')
        expect(freqRow).not.toBeNull()
        expect(freqRow.classList.contains('has-lfo')).toBe(true)
        expect(editor.track.filterFreqLfo).toBeDefined()

        editor.container.querySelector('[data-lfo-toggle-btn="filterFreq"]').click()
        freqRow = editor.container.querySelector('.ne-row[data-or-control="filterFreq"]')
        expect(freqRow.classList.contains('has-lfo')).toBe(false)
        expect(editor.track.filterFreqLfo).toBeUndefined()
    })

    it('LFO sub-panel: freq/phase are managed by OrSlider with data-lfo-key', () => {
        editor.setTrack(makeTrack({ velocity: 0.5, velocityLfo: { freq: 2, min: 0, max: 1, phase: 0.3 } }), 0)
        editor.sync()
        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()

        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        const phaseInput = editor.container.querySelector('input[data-lfo-key="phase"]')
        expect(freqInput).not.toBeNull()
        expect(freqInput.value).toBe('2')
        expect(phaseInput).not.toBeNull()
        expect(phaseInput.value).toBe('0.3')

        const minInput = editor.container.querySelector('input[data-lfo-key="min"]')
        const maxInput = editor.container.querySelector('input[data-lfo-key="max"]')
        expect(minInput).not.toBeNull()
        expect(maxInput).not.toBeNull()
    })

    it('LFO sub-panel: changing freq via the OrSlider updates track.velocityLfo.freq', () => {
        editor.setTrack(makeTrack({ velocity: 0.5, velocityLfo: { freq: 1, min: 0, max: 1, phase: 0 } }), 0)
        editor.sync()
        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()
        const fn = vi.fn()
        playbackEvents.on(EVENTS.TRACK_PARAM_CHANGE, fn)

        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        freqInput.value = '1.5'
        freqInput.dispatchEvent(new Event('input', { bubbles: true }))
        expect(editor.track.velocityLfo.freq).toBe(1.5)
        expect(freqInput.nextElementSibling.textContent).toBe('1.5')
        expect(fn).toHaveBeenCalled()
    })

    it('LFO sub-panel: changing min in the dual-range updates the shared "min..max" display', () => {
        editor.setTrack(makeTrack({ velocity: 0.5, velocityLfo: { freq: 1, min: 0.1, max: 0.9, phase: 0 } }), 0)
        editor.sync()
        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()

        const minInput = editor.container.querySelector('input[data-lfo-key="min"]')
        minInput.value = '0.25'
        minInput.dispatchEvent(new Event('input', { bubbles: true }))
        expect(editor.track.velocityLfo.min).toBe(0.25)

        const rangeRow = minInput.closest('.ne-row')
        const display = rangeRow.querySelector('.ne-val')
        expect(display).not.toBeNull()
        expect(display.textContent).toBe('0.25..0.9')
    })
})

describe('TrackEditor — modulation sub-tab selection & toggle', () => {
    let editor

    beforeEach(() => {
        setup()
        editor = new TrackEditor({ serviceRegistry })
        editor.init()
    })

    function showModTab(track) {
        editor.setTrack(track, 0)
        editor.sync()
        editor.container.querySelector('[data-ne-tab="mod"]').click()
    }

    it('renders all LFO sub-tab buttons (filterFreq, filterQ, Vel, Pan, Pitch)', () => {
        showModTab(makeTrack())
        const btns = editor.container.querySelectorAll('[data-lfo-select-btn]')
        const keys = [...btns].map((b) => b.dataset.lfoSelectBtn)
        expect(keys).toEqual(['filterFreq', 'filterQ', 'velocity', 'pan', 'pitch'])
    })

    it('clicking a sub-tab button selects it (active class moves)', () => {
        showModTab(makeTrack())
        editor.container.querySelector('[data-lfo-select-btn="pan"]').click()

        const panBtn = editor.container.querySelector('[data-lfo-select-btn="pan"]').closest('.te-subtab')
        expect(panBtn.classList.contains('active')).toBe(true)

        const velBtn = editor.container.querySelector('[data-lfo-select-btn="velocity"]').closest('.te-subtab')
        expect(velBtn.classList.contains('active')).toBe(false)
    })

    /** Parameter whose LFO the modulation tab shows. */
    function shownLfoTarget() {
        const active = editor.container.querySelectorAll('.te-subtab.active [data-lfo-select-btn]')
        expect(active).toHaveLength(1)
        return active[0].dataset.lfoSelectBtn
    }

    it('clicking a sub-tab button shows the LFO of its parameter', () => {
        showModTab(makeTrack())
        editor.container.querySelector('[data-lfo-select-btn="pitch"]').click()
        expect(shownLfoTarget()).toBe('pitch')
    })

    it('clicking a sub-tab shows that target LFO controls (freq, range, phase)', () => {
        const track = makeTrack({ velocity: 0.5, velocityLfo: { freq: 1.5, min: 0.1, max: 0.9, phase: 0.5 } })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()

        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        expect(freqInput).not.toBeNull()
        expect(freqInput.value).toBe('1.5')
    })

    it('clicking different sub-tabs switches the displayed controls', () => {
        const track = makeTrack({
            velocity: 0.5,
            velocityLfo: { freq: 1.8, min: 0, max: 1, phase: 0 },
            filterFreq: 632,
            filterFreqLfo: { freq: 0.5, min: 0.2, max: 0.8, phase: 0.3 },
        })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="filterFreq"]').click()
        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        expect(freqInput.value).toBe('0.5')

        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()
        const freqInput2 = editor.container.querySelector('input[data-lfo-key="freq"]')
        expect(freqInput2.value).toBe('1.8')
    })

    it('clicking the toggle LED turns LFO on/off for the target', () => {
        const track = makeTrack({ velocity: 0.5 })
        showModTab(track)

        expect(track.velocityLfo).toBeUndefined()

        editor.container.querySelector('[data-lfo-toggle-btn="velocity"]').click()

        expect(track.velocityLfo).toBeDefined()
        expect(track.velocityLfo.type).toBe('sine')
        expect(track.velocityLfo.freq).toBe(1)

        editor.container.querySelector('[data-lfo-toggle-btn="velocity"]').click()
        expect(track.velocityLfo).toBeUndefined()
    })

    it('toggle button fires dispatchPatternChange', () => {
        const track = makeTrack({ velocity: 0.5 })
        showModTab(track)
        const fn = vi.fn()
        playbackEvents.on(EVENTS.PATTERN_CHANGE, fn)

        editor.container.querySelector('[data-lfo-toggle-btn="velocity"]').click()
        expect(fn).toHaveBeenCalled()
    })

    it('toggle button also selects the target and shows its controls', () => {
        const track = makeTrack({
            velocity: 0.5,
            filterFreq: 632,
        })
        showModTab(track)

        editor.container.querySelector('[data-lfo-toggle-btn="filterFreq"]').click()

        expect(shownLfoTarget()).toBe('filterFreq')
        expect(track.filterFreqLfo).toBeDefined()
        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        expect(freqInput.value).toBe('1')
    })

    it('changing LFO freq via slider updates track data and display', () => {
        const track = makeTrack({ velocity: 0.5, velocityLfo: { freq: 1, min: 0, max: 1, phase: 0 } })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()
        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        freqInput.value = '1.5'
        freqInput.dispatchEvent(new Event('input', { bubbles: true }))

        expect(track.velocityLfo.freq).toBe(1.5)
        expect(freqInput.value).toBe('1.5')
        expect(freqInput.nextElementSibling.textContent).toBe('1.5')
    })

    it('changing LFO freq fires dispatchTrackParamChange', () => {
        const track = makeTrack({ velocity: 0.5, velocityLfo: { freq: 1, min: 0, max: 1, phase: 0 } })
        showModTab(track)
        const fn = vi.fn()
        playbackEvents.on(EVENTS.TRACK_PARAM_CHANGE, fn)

        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()
        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        freqInput.value = '1.2'
        freqInput.dispatchEvent(new Event('input', { bubbles: true }))

        expect(fn).toHaveBeenCalled()
    })

    it('changing LFO min/max range updates track data and display', () => {
        const track = makeTrack({ pan: 0, panLfo: { freq: 1, min: -0.5, max: 0.5, phase: 0 } })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="pan"]').click()
        const minInput = editor.container.querySelector('input[data-lfo-key="min"]')
        minInput.value = '-0.8'
        minInput.dispatchEvent(new Event('input', { bubbles: true }))

        expect(track.panLfo.min).toBe(-0.8)
        const rangeRow = minInput.closest('.ne-row')
        const display = rangeRow.querySelector('.ne-val')
        expect(display.textContent).toBe('-0.8..0.5')
    })

    it('changing LFO phase via slider updates track data and display', () => {
        const track = makeTrack({ pitch: 0, pitchLfo: { freq: 1, min: 0, max: 1, phase: 0 } })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="pitch"]').click()
        const phaseInput = editor.container.querySelector('input[data-lfo-key="phase"]')
        phaseInput.value = '0.75'
        phaseInput.dispatchEvent(new Event('input', { bubbles: true }))

        expect(track.pitchLfo.phase).toBe(0.75)
        expect(phaseInput.nextElementSibling.textContent).toBe('0.75')
    })

    it('LFO type select updates track data', () => {
        const track = makeTrack({ velocity: 0.5, velocityLfo: { freq: 1, min: 0, max: 1, phase: 0 } })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()
        const typeSelect = editor.container.querySelector('select[data-lfo-type-select]')
        typeSelect.value = 'square'
        typeSelect.dispatchEvent(new Event('change', { bubbles: true }))

        expect(track.velocityLfo.type).toBe('square')

        const typeSelectAfter = editor.container.querySelector('select[data-lfo-type-select]')
        expect(typeSelectAfter.value).toBe('square')
    })

    it('LED shows "on" class when the LFO is active', () => {
        const track = makeTrack({ velocity: 0.5, velocityLfo: { freq: 1, min: 0, max: 1, phase: 0 } })
        showModTab(track)

        const led = editor.container.querySelector('[data-lfo-toggle-btn="velocity"]')
        expect(led.classList.contains('on')).toBe(true)

        const pitchLed = editor.container.querySelector('[data-lfo-toggle-btn="pitch"]')
        expect(pitchLed.classList.contains('on')).toBe(false)
    })

    it('full cycle: select sub-tab → toggle on → change freq → verify display → toggle off', () => {
        const track = makeTrack({ velocity: 0.5 })
        showModTab(track)

        editor.container.querySelector('[data-lfo-select-btn="velocity"]').click()
        expect(shownLfoTarget()).toBe('velocity')

        editor.container.querySelector('[data-lfo-toggle-btn="velocity"]').click()
        expect(track.velocityLfo).toBeDefined()

        const freqInput = editor.container.querySelector('input[data-lfo-key="freq"]')
        freqInput.value = '1.8'
        freqInput.dispatchEvent(new Event('input', { bubbles: true }))
        expect(track.velocityLfo.freq).toBe(1.8)
        expect(freqInput.nextElementSibling.textContent).toBe('1.8')

        editor.container.querySelector('[data-lfo-toggle-btn="velocity"]').click()
        expect(track.velocityLfo).toBeUndefined()
    })
})

describe('TrackEditor — filter bypass (allpass) via LED and icons', () => {
    let editor

    beforeEach(() => {
        setup()
        editor = new TrackEditor({ serviceRegistry })
        editor.init()
    })

    function showFxTab(track) {
        editor.setTrack(track, 0)
        editor.fxTab.setActive('3')
        editor.sync()
    }

    it('filter LED is off when filterType is allpass', () => {
        showFxTab(makeTrack({ filterType: 'allpass' }))
        const led = editor.container.querySelector('[data-fx-toggle-btn="filterType"]')
        expect(led.classList.contains('on')).toBe(false)
    })

    it('filter LED is on when filterType is lowpass', () => {
        showFxTab(makeTrack({ filterType: 'lowpass' }))
        const led = editor.container.querySelector('[data-fx-toggle-btn="filterType"]')
        expect(led.classList.contains('on')).toBe(true)
    })

    it('clicking the filter LED toggles filterType to allpass when active', () => {
        const track = makeTrack({ filterType: 'lowpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        editor.container.querySelector('[data-fx-toggle-btn="filterType"]').click()
        expect(track.filterType).toBe('allpass')
    })

    it('the filter LED writes filterType only, and says so in the undo label', () => {
        const track = makeTrack({ filterType: 'lowpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        editor.container.querySelector('[data-fx-toggle-btn="filterType"]').click()
        const [written, updates, opts] = serviceRegistry.cmd.updateTrack.mock.calls.at(-1)
        expect(written).toBe(track)
        expect(Object.keys(updates)).toEqual(['filterType'])
        // The toast names what the undo step actually does: toggling filterFreq
        // wrote filterType and filterFreq was never touched.
        expect(opts.desc).toBe('Toggle filterType on KICK')
    })

    it('clicking the filter LED restores previous type when off', () => {
        const track = makeTrack({ filterType: 'highpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        const led = editor.container.querySelector('[data-fx-toggle-btn="filterType"]')
        led.click()
        expect(track.filterType).toBe('allpass')
        led.click()
        expect(track.filterType).toBe('highpass')
    })

    it('clicking the filter LED restores lowpass as default when no previous type', () => {
        const track = makeTrack({ filterType: 'allpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        editor.container.querySelector('[data-fx-toggle-btn="filterType"]').click()
        expect(track.filterType).toBe('lowpass')
    })

    it('LED toggles on → off → on cycle', () => {
        const track = makeTrack({ filterType: 'lowpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        const toggle = () => editor.container.querySelector('[data-fx-toggle-btn="filterType"]')

        expect(track.filterType).toBe('lowpass')
        toggle().click()
        expect(track.filterType).toBe('allpass')
        toggle().click()
        expect(track.filterType).toBe('lowpass')
    })

    it('filter icon click sets filterType', () => {
        const track = makeTrack({ filterType: 'allpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        const hpIcon = editor.container.querySelector('[data-fx-icon-val="highpass"]')
        hpIcon.click()
        expect(track.filterType).toBe('highpass')
    })

    it('clicking the same filter icon toggles to allpass', () => {
        const track = makeTrack({ filterType: 'bandpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        const bpIcon = editor.container.querySelector('[data-fx-icon-val="bandpass"]')
        bpIcon.click()
        expect(track.filterType).toBe('allpass')
    })

    it('filter icon click fires dispatchPatternChange', () => {
        const track = makeTrack({ filterType: 'allpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)
        const fn = vi.fn()
        playbackEvents.on(EVENTS.PATTERN_CHANGE, fn)

        editor.container.querySelector('[data-fx-icon-val="lowpass"]').click()
        expect(fn).toHaveBeenCalled()
    })

    it('filter icon selected class reflects current type', () => {
        const track = makeTrack({ filterType: 'highpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        const hpIcon = editor.container.querySelector('[data-fx-icon-val="highpass"]')
        expect(hpIcon.classList.contains('selected')).toBe(true)

        const lpIcon = editor.container.querySelector('[data-fx-icon-val="lowpass"]')
        expect(lpIcon.classList.contains('selected')).toBe(false)
    })

    it('no icon is selected when filter is allpass', () => {
        const track = makeTrack({ filterType: 'allpass', filterFreq: 632, filterQ: 1 })
        showFxTab(track)

        const icons = editor.container.querySelectorAll('[data-fx-icon-val]')
        icons.forEach((icon) => {
            expect(icon.classList.contains('selected')).toBe(false)
        })
    })
})

describe('TrackEditor — LFO live update uses setValue', () => {
    let editor

    beforeEach(() => {
        setup()
        editor = new TrackEditor({ serviceRegistry })
        editor.init()
        editor.fxTab.setActive('3')
    })

    // Drives the LFO step watch (private): PLAYBACK_START starts it, two
    // animation frames let the async update apply. afterEach stops it.
    async function runStepWatch() {
        playbackEvents.emit(EVENTS.PLAYBACK_START)
        await new Promise((resolve) => requestAnimationFrame(resolve))
        await new Promise((resolve) => requestAnimationFrame(resolve))
    }

    afterEach(() => playbackEvents.emit(EVENTS.PLAYBACK_STOP))

    it('LFO live update: replace semantics via setValue (Hz display)', async () => {
        serviceRegistry.transport = { isRunning: true, tick: 0 }
        editor.setTrack(
            makeTrack({
                filterFreq: 632,
                filterFreqLfo: { freq: 0, min: 158, max: 158, phase: 0 },
            }),
            0,
        )
        appState.patterns = [{ tracks: [editor.track], beatCount: 4 }]
        appState.selectedPatternIdx = 0
        editor.sync()

        await runStepWatch()

        const valEl = editor.container.querySelector('.ne-val[data-key="filterFreq"]')
        expect(valEl).not.toBeNull()
        expect(valEl.textContent).toBe('158Hz')
    })

    it('LFO live update: writes the value to the track (displayed), not the base', async () => {
        serviceRegistry.transport = { isRunning: true, tick: 0 }
        editor.setTrack(
            makeTrack({
                filterFreq: 632,
                filterFreqLfo: { freq: 0, min: 5000, max: 5000, phase: 0 },
            }),
            0,
        )
        appState.patterns = [{ tracks: [editor.track], beatCount: 4 }]
        appState.selectedPatternIdx = 0
        editor.sync()

        await runStepWatch()

        const valEl = editor.container.querySelector('.ne-val[data-key="filterFreq"]')
        expect(valEl.textContent).toBe('5.0k')
        expect(editor.track.filterFreq).toBe(632)
    })
})
