// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { appState } from '../src/state/app_state.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import NoteEditor from '../src/ui/note_editor.js'
import { NOTE_DEFAULTS } from '../src/core/note_schema.js'
import { EVENTS } from '../src/core/events.js'

function fireInput(el, value) {
    el.value = String(value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
}

async function showNote(ne, overrides = {}) {
    const note = {
        beat: 0,
        beatStep: 0,
        velocity: 1,
        pitch: 0,
        pan: 0,
        every: 1,
        pos: 0,
        prob: 1,
        euclideanFill: 0,
        retriggerCount: 1,
        rate: 1,
        arpTriggerProbability: 1,
        ...overrides,
    }
    const track = { name: 'SNARE', notes: [note], beatCount: 1, stepsPerBeat: 4 }
    await ne.show({ track, note, pos: 0, beat: 0, beatStep: 0 })
    return { note, track }
}

describe('NoteEditor — OrSlider integration', () => {
    let noteEditor

    beforeEach(() => {
        global.window.innerWidth = 1200
        global.window.innerHeight = 800

        appState.reset()
        soundRegistry.reset()
        serviceRegistry.reset()

        soundRegistry.drumkitList = [{ name: 'real', instruments: [{ key: 'KICK', url: 'real/kick.wav' }] }]
        soundRegistry.sounds = {
            'real/kick.wav': { key: 'KICK', url: 'real/kick.wav', buffer: {} },
        }
        serviceRegistry.cmd = {
            changeTrackSound: vi.fn(),
            updateNote: vi.fn((track, note, updates) => Object.assign(note, updates)),
        }

        document.body.innerHTML = ''

        global.fetch = vi.fn().mockResolvedValue({
            json: () =>
                Promise.resolve({
                    major: { scaleSteps: [0, 2, 4, 5, 7, 9, 11] },
                    minor: { scaleSteps: [0, 2, 3, 5, 7, 8, 10] },
                    pentaton: { scaleSteps: [0, 3, 5, 7, 10] },
                }),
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
        })

        noteEditor = new NoteEditor({ serviceRegistry })
        noteEditor.init()
    })

    it('renders a rotary knob + display span for each velocity/pitch/pan prop', async () => {
        await showNote(noteEditor)

        for (const p of [
            { key: 'velocity', label: 'Vel' },
            { key: 'pitch', label: 'Pitch' },
            { key: 'pan', label: 'Pan' },
        ]) {
            const knob = noteEditor.container.querySelector(`.or-knob[data-or-knob="${p.key}"]`)
            const span = noteEditor.container.querySelector(`.ne-val[data-key="${p.key}"]`)
            expect(knob, `missing knob for ${p.key}`).not.toBeNull()
            expect(span, `missing span for ${p.key}`).not.toBeNull()
            const row = knob.closest('.ne-row-knob')
            expect(row.querySelector('.or-knob-label').textContent).toBe(p.label)
        }
    })

    it('Retrig and Euclidean tabs both show Prob, bound to the same value', async () => {
        const { note } = await showNote(noteEditor, { arpTriggerProbability: 0.8 })
        const probInTab = (tab) =>
            [...noteEditor.container.querySelectorAll(`[data-tab-panel="${tab}"] .ne-row`)]
                .find((row) => row.querySelector('label').textContent === 'Prob')
                ?.querySelector('input')

        expect(probInTab('retrig')?.value).toBe('0.8')
        expect(probInTab('eucl')?.value).toBe('0.8')

        fireInput(probInTab('eucl'), 0.4)
        expect(note.arpTriggerProbability).toBe(0.4)
        expect(probInTab('retrig').value).toBe('0.4')

        fireInput(probInTab('retrig'), 0.6)
        expect(note.arpTriggerProbability).toBe(0.6)
        expect(probInTab('eucl').value).toBe('0.6')
    })

    // The editor used to keep its own default table, which said velocity 1 and
    // arpTriggerProbability 0 where NOTE_DEFAULTS says 0.8 and 1.
    it('a note opened on an empty cell starts from NOTE_DEFAULTS', async () => {
        const track = { name: 'SNARE', notes: [], beatCount: 1, stepsPerBeat: 4 }
        const written = []
        serviceRegistry.cmd.updateNote = vi.fn((t, note, updates) => {
            written.push(updates)
            Object.assign(note, updates)
        })

        await noteEditor.showDefaultNoteInline({ track, beat: 0, beatStep: 0 })
        const velRow = noteEditor.container.querySelector('.or-knob[data-or-knob="velocity"]').closest('.ne-row-knob')
        // 80% = NOTE_DEFAULTS.velocity: the editor's own table said 1 (100%)
        expect(velRow.querySelector('.ne-val').textContent).toBe('80 %')
        expect(NOTE_DEFAULTS.velocity).toBe(0.8)
        expect(NOTE_DEFAULTS.arpTriggerProbability).toBe(1)
    })

    it('renders a range slider for each trigger/retrig/arpRange prop', async () => {
        await showNote(noteEditor)

        for (const key of [
            'every',
            'pos',
            'prob',
            'euclideanFill',
            'euclideanRotation',
            'retriggerCount',
            'rate',
            'arpRange',
            'arpTriggerProbability',
        ]) {
            const input = noteEditor.container.querySelector(`input[data-key="${key}"]`)
            expect(input, `missing input for ${key}`).not.toBeNull()
        }
    })

    it('displays the initial value using the knob format', async () => {
        await showNote(noteEditor, { velocity: 0.625, pan: -0.3 })

        const velocitySpan = noteEditor.container.querySelector(`.ne-val[data-key="velocity"]`)
        const panSpan = noteEditor.container.querySelector(`.ne-val[data-key="pan"]`)
        expect(velocitySpan.textContent).toBe('63 %')
        expect(panSpan.textContent).toBe('-0.3')
    })

    it('keeps integer and select props as native <select> (not sliders)', async () => {
        await showNote(noteEditor)

        const arpScale = noteEditor.container.querySelector('select[data-key="arpScale"]')
        const arpType = noteEditor.container.querySelector('select[data-key="arpType"]')
        expect(arpScale).not.toBeNull()
        expect(arpType).not.toBeNull()
        expect(arpScale.tagName).toBe('SELECT')
        expect(arpType.tagName).toBe('SELECT')

        // No range inputs for these keys
        expect(noteEditor.container.querySelector('input[type=range][data-key="arpScale"]')).toBeNull()
        expect(noteEditor.container.querySelector('input[type=range][data-key="arpType"]')).toBeNull()
    })

    it('changing a knob updates the note and fires PATTERN_CHANGE', async () => {
        const { note } = await showNote(noteEditor)
        const fn = vi.fn()
        playbackEvents.on(EVENTS.PATTERN_CHANGE, fn)

        const velocityKnob = noteEditor.knobs.find((k) => k.key === 'velocity')
        velocityKnob.setValue(0.42, true)

        expect(note.velocity).toBeCloseTo(0.42, 5)
        expect(fn).toHaveBeenCalled()
    })

    it('changing arpRange recomposes note.arp (intervals + mode)', async () => {
        const { note } = await showNote(noteEditor, { arp: null })

        expect(note.arp).toBeNull()

        const arpRangeInput = noteEditor.container.querySelector('input[data-key="arpRange"]')
        fireInput(arpRangeInput, 3)

        // Range 3 on the first scale (major) → [0, 2, 4]
        expect(note.arp).toEqual({ intervals: [0, 2, 4], mode: 'up' })

        fireInput(arpRangeInput, 0)
        expect(note.arp).toBeNull()
    })

    it('selecting an arp scale updates _arpScale and recomposes arp', async () => {
        const { note } = await showNote(noteEditor, { arp: { intervals: [0, 2], mode: 'up' } })

        const arpScale = noteEditor.container.querySelector('select[data-key="arpScale"]')
        arpScale.value = 'minor'
        arpScale.dispatchEvent(new Event('change', { bubbles: true }))

        expect(note._arpScale).toBe('minor')
        // the range is arp.intervals.length, so 2 degrees on the minor scale → [0, 2]
        expect(note.arp).toEqual({ intervals: [0, 2], mode: 'up' })
    })

    it('keyboard arrow on a knob updates its value (OrKnob _onKeydown)', async () => {
        const { note } = await showNote(noteEditor, { velocity: 0.5 })

        const velocityKnob = noteEditor.knobs.find((k) => k.key === 'velocity')
        const knobEl = velocityKnob.el.querySelector('.or-knob')
        knobEl.focus()
        knobEl.dispatchEvent(
            new KeyboardEvent('keydown', {
                key: 'ArrowRight',
                bubbles: true,
                cancelable: true,
            }),
        )

        expect(note.velocity).toBeCloseTo(0.51, 5)
    })
})
