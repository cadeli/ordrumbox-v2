/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { appState } from '../src/state/app_state.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import PianoRollPanel from '../src/ui/piano_roll_panel.js'
import { getNoteSubPositions } from '../src/patterns/note_positions.js'
import { EVENTS } from '../src/core/events.js'
import { MIDDLE_C, MIDI_MAX, MIDI_MIN, NOTE_HEIGHT, TOTAL_KEYS } from '../src/ui/piano_roll/piano_roll_constants.js'
import { showToast } from '../src/core/notify.js'

vi.mock('../src/core/notify.js', () => ({
    showToast: vi.fn(),
}))

const TEST_PATTERN = {
    beatCount: 8,
    bpm: 120,
    tracks: [
        {
            name: 'KICK',
            beatCount: 8,
            stepsPerBeat: 4,
            pitch: 0,
            notes: [
                { beat: 0, beatStep: 0, pitch: 0, velocity: 0.8 },
                { beat: 0, beatStep: 2, pitch: 0, velocity: 0.5 },
                { beat: 1, beatStep: 0, pitch: 0, velocity: 1.0 },
                { beat: 1, beatStep: 0, pitch: 4, velocity: 0.7 },
                { beat: 2, beatStep: 0, pitch: 0, velocity: 0.3 },
                { beat: 2, beatStep: 0, pitch: 7, velocity: 0.7 },
                { beat: 2, beatStep: 4, pitch: 0, velocity: 0.8, every: 2 },
                { beat: 2, beatStep: 8, pitch: 0, velocity: 0.8, prob: 0.5 },
                { beat: 3, beatStep: 0, pitch: 0, velocity: 0.8, retriggerCount: 3, rate: 8 },
                {
                    beat: 3,
                    beatStep: 0,
                    pitch: 0,
                    velocity: 0.8,
                    retriggerCount: 3,
                    rate: 8,
                    arp: { intervals: [0, 4, 7], mode: 'up' },
                },
                { beat: 3, beatStep: 2, pitch: 0, velocity: 0.8, euclideanFill: 2 },
            ],
        },
    ],
}

function makeCmd() {
    return {
        recordTransaction: (_desc, fn) => fn(),
        addNote: vi.fn((track, beat, beatStep, pitch = 0) => {
            const note = { beat, beatStep, pitch, velocity: 0.8, every: 1, prob: 1 }
            track.notes.push(note)
            return note
        }),
        deleteNote: vi.fn((track, selectedNote) => {
            for (let i = track.notes.length - 1; i >= 0; i--) {
                const n = track.notes[i]
                if (
                    n.beat === selectedNote.beat &&
                    n.beatStep === selectedNote.beatStep &&
                    (n.pitch ?? 0) === (selectedNote.pitch ?? 0)
                ) {
                    track.notes.splice(i, 1)
                    return
                }
            }
        }),
        cleanTrack: vi.fn((track) => {
            track.notes = []
        }),
        updateNote: vi.fn((track, note, updates) => {
            Object.assign(note, updates)
            return note
        }),
        setCurrentPage: vi.fn((page) => {
            appState.currentPage = Math.max(0, Math.floor(page)) || 0
        }),
        resetPage: vi.fn(() => {
            appState.currentPage = 0
        }),
    }
}

function noteRow(note, trackPitch = 0) {
    return MIDDLE_C + trackPitch + (note.pitch ?? 0) - MIDI_MIN
}

function rowToClickY(row) {
    return (TOTAL_KEYS - 1 - row) * NOTE_HEIGHT + NOTE_HEIGHT / 2
}

function stepToClickX(step, cellWidth) {
    return step * cellWidth + cellWidth / 2
}

describe('PianoRollPanel', () => {
    let panel

    beforeEach(() => {
        appState.reset()
        soundRegistry.reset()
        serviceRegistry.reset()

        appState.patterns = [structuredClone(TEST_PATTERN)]
        appState.selectedPatternIdx = 0
        appState.selectedTrackIdx = 0

        serviceRegistry.transport = { isRunning: false, tick: 0 }
        serviceRegistry.cmd = makeCmd()
        serviceRegistry.audioEngine = { sound: { play: vi.fn() } }

        document.body.innerHTML = ''
        global.window.innerWidth = 1200
        global.window.innerHeight = 800

        panel = new PianoRollPanel({ serviceRegistry })
        panel.init()
        panel.show()
    })

    function getTrack() {
        return appState.patterns[0].tracks[0]
    }

    function getGrid() {
        return panel.container.querySelector('#pp-piano-grid')
    }

    function trackLabel() {
        return panel.container.querySelector('#pp-pr-track-name')?.textContent ?? null
    }

    function getNotes() {
        return getGrid()?.querySelectorAll('.pp-pr-note') ?? []
    }

    function getGhosts() {
        return getGrid()?.querySelectorAll('.pp-pr-ghost') ?? []
    }

    function clickGrid(cellX, cellY) {
        const grid = getGrid()
        grid.dispatchEvent(
            new MouseEvent('click', {
                clientX: cellX,
                clientY: cellY,
                bubbles: true,
                cancelable: true,
            }),
        )
    }

    function clickNoteAtStepPitch(step, pitch) {
        const track = getTrack()
        const row = noteRow({ pitch }, track.pitch ?? 0)
        clickGrid(stepToClickX(step, panel.viewport.cellWidth), rowToClickY(row))
    }

    function pressKey(key, { shiftKey = false } = {}) {
        document.dispatchEvent(
            new KeyboardEvent('keydown', {
                key,
                shiftKey,
                bubbles: true,
                cancelable: true,
            }),
        )
    }

    function contextMenuGrid(cellX, cellY) {
        const grid = getGrid()
        const event = new MouseEvent('contextmenu', {
            clientX: cellX,
            clientY: cellY,
            bubbles: true,
            cancelable: true,
        })
        grid.dispatchEvent(event)
        return event
    }

    function openMenuAtStepPitch(step, pitch) {
        const track = getTrack()
        const row = noteRow({ pitch }, track.pitch ?? 0)
        return contextMenuGrid(stepToClickX(step, panel.viewport.cellWidth), rowToClickY(row))
    }

    function menuLabels() {
        return [...document.querySelectorAll('.cm-menu-item')].map((el) => el.textContent)
    }

    function menuItem(label) {
        return [...document.querySelectorAll('.cm-menu-item')].find((el) => el.textContent === label)
    }

    function clickItem(label) {
        const item = menuItem(label)
        expect(item).not.toBeNull()
        expect(item.disabled).toBe(false)
        item.click()
    }

    describe('grid width fills available space', () => {
        it('grid width equals visible steps times cell width', () => {
            const grid = getGrid()
            const track = getTrack()
            const pageSteps = 4 * track.stepsPerBeat
            const expected = pageSteps * panel.viewport.cellWidth
            expect(parseFloat(grid.style.width)).toBeCloseTo(expected, 0)
        })

        it('cell width fills available space', () => {
            const scrollEl = panel.container.querySelector('#pp-piano-scroll')
            Object.defineProperty(scrollEl, 'clientWidth', { value: 800, configurable: true })
            panel.viewport.measureCellWidth()
            const available = 800 - 80
            expect(panel.viewport.cellWidth).toBe(Math.max(16, available / (4 * 4)))
        })
    })

    describe('4-beat paging', () => {
        it('shows page nav when pattern has more than 4 beats', () => {
            const nav = panel.container.querySelector('#pp-pr-page-nav')
            expect(nav.style.display).not.toBe('none')
        })

        it('displays correct page count', () => {
            const info = panel.container.querySelector('#pp-pr-page-info')
            expect(info.textContent).toBe('1/2')
        })

        it('navigates to next page', () => {
            panel.viewport.nextPage()
            const info = panel.container.querySelector('#pp-pr-page-info')
            expect(info.textContent).toBe('2/2')
        })

        it('does not go past last page', () => {
            panel.viewport.nextPage()
            panel.viewport.nextPage()
            const info = panel.container.querySelector('#pp-pr-page-info')
            expect(info.textContent).toBe('2/2')
        })

        it('navigates to previous page', () => {
            panel.viewport.nextPage()
            panel.viewport.prevPage()
            const info = panel.container.querySelector('#pp-pr-page-info')
            expect(info.textContent).toBe('1/2')
        })

        it('does not go before first page', () => {
            panel.viewport.prevPage()
            const info = panel.container.querySelector('#pp-pr-page-info')
            expect(info.textContent).toBe('1/2')
        })

        it('only shows notes on current page', () => {
            const notes = getNotes()
            const track = getTrack()
            const stepsPerBeat = track.stepsPerBeat
            for (const n of notes) {
                const idx = parseInt(n.dataset.note, 10)
                const note = track.notes[idx]
                const step = (note.beat ?? 0) * stepsPerBeat + (note.beatStep ?? 0)
                expect(step).toBeLessThan(4 * stepsPerBeat)
            }
        })

        it('shows different notes after page switch', () => {
            panel.viewport.nextPage()
            const notes = getNotes()
            const track = getTrack()
            const stepsPerBeat = track.stepsPerBeat
            for (const n of notes) {
                const idx = parseInt(n.dataset.note, 10)
                const note = track.notes[idx]
                const step = (note.beat ?? 0) * stepsPerBeat + (note.beatStep ?? 0)
                expect(step).toBeGreaterThanOrEqual(4 * stepsPerBeat)
            }
        })
    })

    describe('note selection', () => {
        it('selects a note on click', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = note.beat * track.stepsPerBeat + note.beatStep
            clickNoteAtStepPitch(step, note.pitch ?? 0)
            expect(panel.selection.note).toBe(note)
        })

        it('applies selected class to clicked note', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = note.beat * track.stepsPerBeat + note.beatStep
            clickNoteAtStepPitch(step, note.pitch ?? 0)
            const selected = getGrid().querySelector('.pp-pr-note.selected')
            expect(selected).not.toBeNull()
        })

        it('deletes note when clicking on already selected note', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = note.beat * track.stepsPerBeat + note.beatStep
            clickNoteAtStepPitch(step, note.pitch ?? 0)
            expect(panel.selection.note).toBe(note)

            clickNoteAtStepPitch(step, note.pitch ?? 0)
            expect(panel.selection.note).toBeNull()
            expect(track.notes).not.toContain(note)
        })

        it('clears selection on hide', () => {
            const track = getTrack()
            const note = track.notes[0]
            panel.selection.selectNote(note)
            panel.hide()
            expect(panel.selection.note).toBeNull()
        })
    })

    describe('chord support (add note on different pitch at same step)', () => {
        it('adds a note at a different pitch on an occupied step', () => {
            const track = getTrack()
            const initialCount = track.notes.length
            const step = 1 * track.stepsPerBeat + 0
            clickNoteAtStepPitch(step, 7)

            expect(track.notes.length).toBe(initialCount + 1)
            const added = track.notes[track.notes.length - 1]
            expect(added.beat).toBe(1)
            expect(added.beatStep).toBe(0)
            expect(added.pitch).toBe(7)
        })

        it('adds a note on an empty step', () => {
            const track = getTrack()
            const initialCount = track.notes.length
            const step = 7 * track.stepsPerBeat + 0
            clickNoteAtStepPitch(step, 0)

            expect(track.notes.length).toBe(initialCount + 1)
        })
    })

    describe('note labels and tooltips', () => {
        it('sets title tooltip with note name on each note', () => {
            const notes = getNotes()
            for (const n of notes) {
                expect(n.title).toMatch(/^[A-G]#?\d+\s+MIDI\s+\d+/)
            }
        })

        it('sets probability label when prob < 1', () => {
            const track = getTrack()
            const probNote = track.notes.find((n) => (n.prob ?? 1) < 1)
            if (!probNote) return
            const step = probNote.beat * track.stepsPerBeat + probNote.beatStep
            if (step >= 4 * track.stepsPerBeat) return

            const notes = getNotes()
            const matching = Array.from(notes).find((n) => {
                const idx = parseInt(n.dataset.note, 10)
                return track.notes[idx] === probNote
            })
            expect(matching).toBeDefined()
            expect(matching.classList.contains('pp-pr-trig-rand')).toBe(true)
            expect(matching.dataset.trig).toBe(String(Math.round(probNote.prob * 10)))
        })

        it('sets every label when every > 1', () => {
            const track = getTrack()
            const everyNote = track.notes.find((n) => (n.every ?? 1) > 1)
            if (!everyNote) return
            const step = everyNote.beat * track.stepsPerBeat + everyNote.beatStep
            if (step >= 4 * track.stepsPerBeat) return

            const notes = getNotes()
            const matching = Array.from(notes).find((n) => {
                const idx = parseInt(n.dataset.note, 10)
                return track.notes[idx] === everyNote
            })
            expect(matching).toBeDefined()
            expect(matching.classList.contains('pp-pr-trig-fixed')).toBe(true)
            expect(matching.dataset.trig).toBe(String(everyNote.every))
        })
    })

    describe('velocity opacity', () => {
        it('applies opacity based on velocity', () => {
            const track = getTrack()
            const notes = getNotes()
            for (const n of notes) {
                const idx = parseInt(n.dataset.note, 10)
                const note = track.notes[idx]
                const vel = note.velocity ?? 0.8
                const expected = (0.25 + vel * 0.75).toFixed(2)
                expect(parseFloat(n.style.opacity)).toBeCloseTo(parseFloat(expected), 2)
            }
        })
    })

    describe('ghost notes', () => {
        it('renders retrigger ghost markers', () => {
            const ghosts = getGhosts()
            const retriggerGhosts = Array.from(ghosts).filter((g) => g.classList.contains('pp-pr-ghost-retrigger'))
            expect(retriggerGhosts.length).toBeGreaterThan(0)
        })

        it('renders euclidean ghost markers', () => {
            const ghosts = getGhosts()
            const euclideanGhosts = Array.from(ghosts).filter((g) => g.classList.contains('pp-pr-ghost-euclidean'))
            expect(euclideanGhosts.length).toBeGreaterThan(0)
        })

        it('ghosts for arp notes have pitch offset (different row than parent)', () => {
            const track = getTrack()
            const arpNote = track.notes.find((n) => n.arp && (n.retriggerCount ?? 1) > 1)
            if (!arpNote) return
            const step = arpNote.beat * track.stepsPerBeat + arpNote.beatStep
            if (step >= 4 * track.stepsPerBeat) return

            const ghosts = getGhosts()
            const parentRow = noteRow(arpNote, track.pitch ?? 0)
            const nonParentGhosts = Array.from(ghosts).filter((g) => {
                const bottom = parseInt(g.style.bottom, 10)
                const ghostRow = bottom / NOTE_HEIGHT
                return Math.abs(ghostRow - parentRow) > 0.5
            })
            expect(nonParentGhosts.length).toBeGreaterThan(0)
        })
    })

    describe('keyboard navigation', () => {
        it('ArrowRight moves cursor step forward', () => {
            panel.selection.moveCursorTo(0, 48)
            pressKey('ArrowRight')
            expect(panel.selection.step).toBe(1)
        })

        it('ArrowLeft moves cursor step backward', () => {
            panel.selection.moveCursorTo(5, 48)
            pressKey('ArrowLeft')
            expect(panel.selection.step).toBe(4)
        })

        it('ArrowUp moves cursor pitch up', () => {
            panel.selection.moveCursorTo(0, 48)
            pressKey('ArrowUp')
            expect(panel.selection.row).toBe(49)
        })

        it('ArrowDown moves cursor pitch down', () => {
            panel.selection.moveCursorTo(0, 48)
            pressKey('ArrowDown')
            expect(panel.selection.row).toBe(47)
        })

        it('ArrowRight wraps to start at end of pattern', () => {
            const track = getTrack()
            const totalSteps = track.beatCount * track.stepsPerBeat
            panel.selection.moveCursorTo(totalSteps - 1, 48)
            pressKey('ArrowRight')
            expect(panel.selection.step).toBe(0)
        })

        it('Enter creates a note at cursor on empty step', () => {
            const track = getTrack()
            const initialCount = track.notes.length
            panel.selection.moveCursorTo(3, 60 - MIDI_MIN)
            pressKey('Enter')
            expect(track.notes.length).toBe(initialCount + 1)
        })

        it('Enter selects note when cursor is on a note', () => {
            const track = getTrack()
            const note = track.notes[0]
            const spb = track.stepsPerBeat
            panel.selection.moveCursorTo(note.beat * spb + note.beatStep, noteRow(note, track.pitch ?? 0))
            pressKey('Enter')
            expect(panel.selection.note).toBe(note)
        })

        it('Enter deletes note when cursor is on already selected note', () => {
            const track = getTrack()
            const note = track.notes[0]
            const spb = track.stepsPerBeat
            panel.selection.moveCursorTo(note.beat * spb + note.beatStep, noteRow(note, track.pitch ?? 0))

            pressKey('Enter')
            expect(panel.selection.note).toBe(note)

            pressKey('Enter')
            expect(panel.selection.note).toBeNull()
            expect(track.notes).not.toContain(note)
        })

        it('Delete removes selected note', () => {
            const track = getTrack()
            const note = track.notes[0]
            panel.selection.selectNote(note)
            pressKey('Delete')
            expect(panel.selection.note).toBeNull()
            expect(track.notes).not.toContain(note)
        })

        it('Backspace removes selected note', () => {
            const track = getTrack()
            const note = track.notes[0]
            panel.selection.selectNote(note)
            pressKey('Backspace')
            expect(panel.selection.note).toBeNull()
            expect(track.notes).not.toContain(note)
        })
    })

    describe('shift+arrow note editing', () => {
        function selectNote(index) {
            const note = getTrack().notes[index]
            panel.selection.selectNote(note)
            return note
        }

        it('Shift+ArrowUp raises the velocity of the selected note', () => {
            const note = selectNote(0)
            pressKey('ArrowUp', { shiftKey: true })
            expect(note.velocity).toBe(0.85)
            expect(serviceRegistry.cmd.updateNote).toHaveBeenCalledWith(
                getTrack(),
                note,
                { velocity: 0.85 },
                expect.objectContaining({ coalesce: true }),
            )
        })

        it('Shift+ArrowDown lowers the velocity of the selected note', () => {
            const note = selectNote(0)
            pressKey('ArrowDown', { shiftKey: true })
            expect(note.velocity).toBe(0.75)
        })

        it('repeated Shift+Arrow steps the velocity without float noise', () => {
            const note = selectNote(0)
            for (let i = 0; i < 3; i++) pressKey('ArrowDown', { shiftKey: true })
            expect(note.velocity).toBe(0.65)
        })

        it('Shift+ArrowRight raises the pitch of the selected note', () => {
            const note = selectNote(3)
            pressKey('ArrowRight', { shiftKey: true })
            expect(note.pitch).toBe(5)
            expect(panel.selection.row).toBe(noteRow(note))
        })

        it('Shift+ArrowLeft lowers the pitch of the selected note', () => {
            const note = selectNote(3)
            pressKey('ArrowLeft', { shiftKey: true })
            expect(note.pitch).toBe(3)
            expect(panel.selection.row).toBe(noteRow(note))
        })

        it('keeps the cursor on the note step while nudging', () => {
            const note = selectNote(4)
            pressKey('ArrowRight', { shiftKey: true })
            expect(panel.selection.step).toBe(2 * getTrack().stepsPerBeat)
            expect(panel.selection.note).toBe(note)
        })

        it('keeps the selection and repaints the note on a velocity nudge', () => {
            const note = selectNote(0)
            pressKey('ArrowDown', { shiftKey: true })
            expect(panel.selection.note).toBe(note)
            expect(getGrid().querySelectorAll('.pp-pr-note.selected')).toHaveLength(1)
            const el = getGrid().querySelector('.pp-pr-note.selected')
            expect(el.style.opacity).toBe((0.25 + 0.75 * 0.75).toFixed(2))
        })

        it('refreshes the note editor on every nudge', () => {
            const listener = vi.fn()
            playbackEvents.on(EVENTS.NOTE_SELECT, listener)
            const note = selectNote(0)
            pressKey('ArrowUp', { shiftKey: true })
            const last = listener.mock.calls.at(-1)[0]
            expect(last.note).toBe(note)
            expect(last.note.velocity).toBe(0.85)
        })

        it('does not record an update when the velocity is already at a bound', () => {
            const track = getTrack()
            const note = selectNote(2)
            expect(note.velocity).toBe(1)
            pressKey('ArrowUp', { shiftKey: true })
            expect(note.velocity).toBe(1)
            expect(serviceRegistry.cmd.updateNote).not.toHaveBeenCalled()
            expect(track.notes).toContain(note)
        })

        it('stops the pitch at the edge of the rendered keyboard', () => {
            const track = getTrack()
            const top = { beat: 4, beatStep: 0, pitch: MIDI_MAX - MIDDLE_C, velocity: 0.8 }
            const bottom = { beat: 4, beatStep: 1, pitch: MIDI_MIN - MIDDLE_C, velocity: 0.8 }
            track.notes.push(top, bottom)

            panel.selection.selectNote(top)
            pressKey('ArrowRight', { shiftKey: true })
            expect(top.pitch).toBe(MIDI_MAX - MIDDLE_C)

            panel.selection.selectNote(bottom)
            pressKey('ArrowLeft', { shiftKey: true })
            expect(bottom.pitch).toBe(MIDI_MIN - MIDDLE_C)
        })

        it('falls back to cursor navigation when no note is selected', () => {
            panel.selection.moveCursorTo(4, 48)
            pressKey('ArrowUp', { shiftKey: true })
            expect(panel.selection.row).toBe(49)
            expect(serviceRegistry.cmd.updateNote).not.toHaveBeenCalled()
        })
    })

    describe('shift+arrow gauge', () => {
        function gauge() {
            return panel.container.querySelector('.pp-tooltip-gauge')
        }

        beforeEach(() => {
            vi.useFakeTimers()
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        it('shows the new velocity over the note', () => {
            const note = getTrack().notes[0]
            panel.selection.selectNote(note)
            pressKey('ArrowUp', { shiftKey: true })
            expect(gauge().textContent).toBe('C4  MIDI 60\nvel:0.85 ▲')
            expect(gauge().style.display).toBe('block')
        })

        it('shows the new pitch with a down arrow', () => {
            const note = getTrack().notes[3]
            panel.selection.selectNote(note)
            pressKey('ArrowLeft', { shiftKey: true })
            expect(gauge().textContent).toBe('D#4  MIDI 63\npitch:+3 ▼')
        })

        it('fades out ~700ms after the last press', () => {
            const note = getTrack().notes[0]
            panel.selection.selectNote(note)
            pressKey('ArrowUp', { shiftKey: true })

            vi.advanceTimersByTime(699)
            expect(gauge().classList.contains('pp-tooltip-fading')).toBe(false)
            vi.advanceTimersByTime(1)
            expect(gauge().classList.contains('pp-tooltip-fading')).toBe(true)
            vi.advanceTimersByTime(150)
            expect(gauge().style.display).toBe('none')
        })

        it('stays visible while the key repeats', () => {
            const note = getTrack().notes[0]
            panel.selection.selectNote(note)
            pressKey('ArrowUp', { shiftKey: true })
            vi.advanceTimersByTime(500)
            pressKey('ArrowUp', { shiftKey: true })

            vi.advanceTimersByTime(699)
            expect(gauge().style.display).toBe('block')
            expect(gauge().textContent).toContain('vel:0.9')
        })

        it('takes the note tooltip down while the gauge is up, then restores it', () => {
            // re-queried every time: each edit replaces the note elements
            const title = () => getGrid().querySelector('.pp-pr-note[data-note="0"]').getAttribute('title')
            expect(title()).toMatch(/^C4/)

            panel.selection.selectNote(getTrack().notes[0])
            pressKey('ArrowUp', { shiftKey: true })
            expect(title()).toBeNull()

            vi.advanceTimersByTime(700 + 150)
            expect(title()).toMatch(/^C4/)
        })

        it('is hidden with the panel', () => {
            const note = getTrack().notes[0]
            panel.selection.selectNote(note)
            pressKey('ArrowUp', { shiftKey: true })
            panel.hide()
            expect(gauge().style.display).toBe('none')
        })

        it('shows nothing when no note is selected', () => {
            panel.selection.moveCursorTo(4, 48)
            pressKey('ArrowUp', { shiftKey: true })
            expect(gauge()).toBeNull()
        })
    })

    describe('note drag', () => {
        /** `data-note` is the index in track.notes, which the render may skip. */
        function noteEl(noteIdx) {
            return getGrid().querySelector(`.pp-pr-note[data-note="${noteIdx}"]`)
        }

        /** Presses a note and drags by (dx, dy) px, with a click at the end. */
        function dragNote(index, dx, dy, { click = true } = {}) {
            const el = noteEl(index)
            el.dispatchEvent(
                new MouseEvent('mousedown', {
                    button: 0,
                    clientX: 100,
                    clientY: 100,
                    bubbles: true,
                    cancelable: true,
                }),
            )
            window.dispatchEvent(
                new MouseEvent('mousemove', {
                    clientX: 100 + dx,
                    clientY: 100 + dy,
                    bubbles: true,
                    cancelable: true,
                }),
            )
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
            if (click) el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
            return el
        }

        it('dragging up raises the velocity', () => {
            const note = getTrack().notes[0]
            dragNote(0, 0, -40)
            expect(note.velocity).toBe(1)
        })

        it('dragging down lowers the velocity', () => {
            const note = getTrack().notes[0]
            dragNote(0, 0, 40)
            expect(note.velocity).toBe(0.6)
        })

        it('dragging right raises the pitch, dragging left lowers it', () => {
            const note = getTrack().notes[3]
            dragNote(3, 24, 0)
            expect(note.pitch).toBe(6)
            dragNote(3, -12, 0)
            expect(note.pitch).toBe(5)
        })

        it('locks the axis on the first movement, so a diagonal stays on one axis', () => {
            const note = getTrack().notes[0]
            dragNote(0, 24, -40) // vertical dominates
            expect(note.velocity).toBe(1)
            expect(note.pitch).toBe(0)

            dragNote(0, 40, -20) // horizontal dominates
            expect(note.pitch).toBe(3)
            expect(note.velocity).toBe(1)
        })

        it('ignores a press that does not move', () => {
            const note = getTrack().notes[0]
            dragNote(0, 1, -1)
            expect(note.velocity).toBe(0.8)
            expect(serviceRegistry.cmd.updateNote).not.toHaveBeenCalled()
        })

        it('does not delete the note the drag ended on', () => {
            const track = getTrack()
            const count = track.notes.length
            dragNote(0, 0, -40)
            expect(track.notes).toHaveLength(count)
            expect(panel.selection.note).toBe(track.notes[0])
        })

        it('keeps a plain click adding and deleting notes', () => {
            const track = getTrack()
            const count = track.notes.length
            clickNoteAtStepPitch(9, 0)
            expect(track.notes).toHaveLength(count + 1)
            clickNoteAtStepPitch(9, 0)
            expect(track.notes).toHaveLength(count)
        })

        it('shows the gauge while dragging and keeps the note selected', () => {
            const note = getTrack().notes[0]
            dragNote(0, 0, -40)
            const gauge = panel.container.querySelector('.pp-tooltip-gauge')
            expect(gauge.textContent).toBe('C4  MIDI 60\nvel:1 ▲')
            expect(gauge.style.display).toBe('block')
            expect(panel.selection.note).toBe(note)
        })

        it('keeps the pitch inside the rendered keyboard', () => {
            const track = getTrack()
            const top = { beat: 0, beatStep: 0, pitch: MIDI_MAX - MIDDLE_C, velocity: 0.8 }
            track.notes.push(top)
            panel.sync()
            const idx = track.notes.indexOf(top)

            dragNote(idx, 600, 0)
            expect(top.pitch).toBe(MIDI_MAX - MIDDLE_C)
        })

        it('cancels a running gesture when the panel hides', () => {
            const note = getTrack().notes[0]
            const el = noteEl(0)
            el.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 100, clientY: 100, bubbles: true }))
            panel.hide()
            window.dispatchEvent(new MouseEvent('mousemove', { clientX: 100, clientY: 40, bubbles: true }))
            expect(note.velocity).toBe(0.8)
        })
    })

    describe('note editor integration', () => {
        it('dispatches noteSelect when a note is clicked', () => {
            const listener = vi.fn()
            playbackEvents.on(EVENTS.NOTE_SELECT, listener)

            const track = getTrack()
            const note = track.notes[0]
            const step = note.beat * track.stepsPerBeat + note.beatStep
            clickNoteAtStepPitch(step, note.pitch ?? 0)

            expect(listener).toHaveBeenCalled()
            const data = listener.mock.calls[0][0]
            expect(data.note).toBe(note)
            expect(data.track).toBe(track)
        })

        it('dispatches noteSelect(null) on clearSelection', () => {
            const listener = vi.fn()
            playbackEvents.on(EVENTS.NOTE_SELECT, listener)
            panel.clearSelection()
            expect(listener).toHaveBeenCalledWith(null)
        })
    })

    describe('playhead', () => {
        it('creates playhead element', () => {
            panel.playback.ensurePlayhead()
            const playhead = panel.container.querySelector('.pp-pr-playhead')
            expect(playhead).not.toBeNull()
        })

        it('playhead is hidden by default', () => {
            panel.playback.ensurePlayhead()
            const playhead = panel.container.querySelector('.pp-pr-playhead')
            expect(playhead.style.display).toBe('none')
        })
    })

    describe('note illumination', () => {
        function getPlayingNotes() {
            return getGrid()?.querySelectorAll('.pp-pr-note.playing') ?? []
        }

        it('illuminates a note when absStep matches its base position', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = (note.beat ?? 0) * track.stepsPerBeat + (note.beatStep ?? 0)
            panel.playback.illuminateStep(step, 1)
            expect(getPlayingNotes().length).toBeGreaterThan(0)
        })

        it('does not illuminate when absStep does not match any note', () => {
            panel.playback.illuminateStep(999, 1)
            expect(getPlayingNotes().length).toBe(0)
        })

        it('clears previous illumination when step changes', () => {
            const track = getTrack()
            const note0 = track.notes[0]
            const step0 = (note0.beat ?? 0) * track.stepsPerBeat + (note0.beatStep ?? 0)
            panel.playback.illuminateStep(step0, 1)
            expect(getPlayingNotes().length).toBeGreaterThan(0)

            panel.playback.illuminateStep(999, 2)
            expect(getPlayingNotes().length).toBe(0)
        })

        it('illuminates retrigger sub-notes at their positions', () => {
            const track = getTrack()
            const retrigNote = track.notes.find(
                (n) => (n.retriggerCount ?? 1) > 1 && !(n.arp && (n.retriggerCount ?? 1) > 1),
            )
            if (!retrigNote) return
            const spb = track.stepsPerBeat
            const basePos = (retrigNote.beat ?? 0) * spb + (retrigNote.beatStep ?? 0)
            if (basePos >= 4 * spb) return

            const subs = getNoteSubPositions(retrigNote, track, (track.beatCount ?? 4) * spb)
            if (subs.length === 0) return
            const subPos = subs[0].pos
            if (subPos >= 4 * spb) return

            panel.playback.illuminateStep(subPos, 42)
            expect(getPlayingNotes().length).toBeGreaterThan(0)
        })

        it('does not illuminate notes beyond loopAtStep', () => {
            const track = getTrack()
            track.loopAtStep = 4
            panel.sync()

            const noteBeyond = track.notes.find((n) => {
                const step = (n.beat ?? 0) * track.stepsPerBeat + (n.beatStep ?? 0)
                return step >= 4
            })
            if (!noteBeyond) return

            const step = (noteBeyond.beat ?? 0) * track.stepsPerBeat + (noteBeyond.beatStep ?? 0)
            panel.playback.illuminateStep(step, 10)
            const playing = Array.from(getPlayingNotes()).filter((el) => {
                const idx = parseInt(el.dataset.note, 10)
                return track.notes[idx] === noteBeyond
            })
            expect(playing.length).toBe(0)
        })

        it('re-illuminates notes on loop repeat (rawTick changes, same absStep)', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = (note.beat ?? 0) * track.stepsPerBeat + (note.beatStep ?? 0)

            panel.playback.illuminateStep(step, 100)
            expect(getPlayingNotes().length).toBeGreaterThan(0)

            panel.playback.illuminateStep(step, 200)
            expect(getPlayingNotes().length).toBeGreaterThan(0)
        })

        it('skips illumination if rawTick has not changed', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = (note.beat ?? 0) * track.stepsPerBeat + (note.beatStep ?? 0)

            panel.playback.illuminateStep(step, 50)
            const count1 = getPlayingNotes().length

            panel.playback.illuminateStep(step, 50)
            expect(getPlayingNotes().length).toBe(count1)
        })

        it('clearIllumination removes all playing classes', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = (note.beat ?? 0) * track.stepsPerBeat + (note.beatStep ?? 0)
            panel.playback.illuminateStep(step, 1)
            expect(getPlayingNotes().length).toBeGreaterThan(0)

            panel.playback.clearIllumination()
            expect(getPlayingNotes().length).toBe(0)
        })

        it('illuminates notes at loop-repeated positions (absStep % loopAtStep === basePos)', () => {
            const track = getTrack()
            const spb = track.stepsPerBeat
            track.loopAtStep = 2 * spb
            panel.sync()
            const note = track.notes[0]
            const basePos = (note.beat ?? 0) * spb + (note.beatStep ?? 0)
            if (basePos >= track.loopAtStep) return

            const repeatedStep = basePos + track.loopAtStep
            panel.playback.illuminateStep(repeatedStep, 77)
            const playing = Array.from(getPlayingNotes()).filter((el) => {
                const idx = parseInt(el.dataset.note, 10)
                return track.notes[idx] === note
            })
            expect(playing.length).toBe(1)
        })

        it('does not illuminate notes beyond loopAtStep even with modulo match', () => {
            const track = getTrack()
            const spb = track.stepsPerBeat
            track.loopAtStep = 2 * spb
            panel.sync()
            const noteOutside = track.notes.find((n) => {
                const step = (n.beat ?? 0) * spb + (n.beatStep ?? 0)
                return step >= track.loopAtStep
            })
            if (!noteOutside) return
            const step = (noteOutside.beat ?? 0) * spb + (noteOutside.beatStep ?? 0)
            panel.playback.illuminateStep(step, 88)
            const playing = Array.from(getPlayingNotes()).filter((el) => {
                const idx = parseInt(el.dataset.note, 10)
                return track.notes[idx] === noteOutside
            })
            expect(playing.length).toBe(0)
        })
    })

    describe('loop point lines', () => {
        it('renders a loop point line when loopAtStep is on current page', () => {
            const track = getTrack()
            track.loopAtStep = 8
            panel.sync()
            const lp = getGrid()?.querySelector('.pp-pr-loop-point')
            expect(lp).not.toBeNull()
        })

        it('does not render loop point line when loopAtStep is off page', () => {
            const track = getTrack()
            track.loopAtStep = 32
            panel.sync()
            const lp = getGrid()?.querySelector('.pp-pr-loop-point')
            expect(lp).toBeNull()
        })

        it('loop point line has correct position', () => {
            const track = getTrack()
            const spb = track.stepsPerBeat
            const loopStep = 2 * spb
            track.loopAtStep = loopStep
            panel.sync()
            const lp = getGrid()?.querySelector('.pp-pr-loop-point')
            expect(lp).not.toBeNull()
            const expectedX = loopStep * panel.viewport.cellWidth
            expect(parseFloat(lp.style.left)).toBeCloseTo(expectedX, 0)
        })

        it('loop point line spans full grid height', () => {
            const track = getTrack()
            track.loopAtStep = 8
            panel.sync()
            const lp = getGrid()?.querySelector('.pp-pr-loop-point')
            expect(lp).not.toBeNull()
            const expectedHeight = TOTAL_KEYS * NOTE_HEIGHT
            expect(parseFloat(lp.style.height)).toBe(expectedHeight)
        })
    })

    describe('async pattern load (grid populates after patternStructureChange)', () => {
        it('re-resolves track and renders grid when patterns load after show()', () => {
            appState.patterns = []
            appState.selectedPatternIdx = 0
            appState.selectedTrackIdx = 0

            panel.hide()
            panel.container?.remove()
            // fresh instance: nothing resolved yet
            panel = new PianoRollPanel({ serviceRegistry })
            panel.init()
            panel.show()

            expect(trackLabel()).toBe('')
            expect(panel.container.querySelectorAll('.pp-pr-col').length).toBe(0)
            expect(panel.container.querySelectorAll('.pp-pr-note').length).toBe(0)

            const pattern = structuredClone(TEST_PATTERN)
            pattern.tracks.push({ name: 'SNARE', beatCount: 8, stepsPerBeat: 4, pitch: 0, notes: [] })
            appState.patterns = [pattern]
            appState.selectedPatternIdx = 0
            appState.selectedTrackIdx = 0
            playbackEvents.emit(EVENTS.PATTERN_STRUCTURE_CHANGE)

            expect(trackLabel()).toBe(' — KICK')
            expect(panel.container.querySelectorAll('.pp-pr-col').length).toBeGreaterThan(0)
            expect(panel.container.querySelectorAll('.pp-pr-note').length).toBeGreaterThan(0)

            // the next structure event follows the selected track index
            appState.selectedTrackIdx = 1
            playbackEvents.emit(EVENTS.PATTERN_STRUCTURE_CHANGE)
            expect(trackLabel()).toBe(' — SNARE')
        })

        it('show() resolves track immediately so grid renders on first sync()', () => {
            expect(trackLabel()).toBe(' — KICK')
            expect(panel.container.querySelectorAll('.pp-pr-col').length).toBeGreaterThan(0)
            expect(panel.container.querySelectorAll('.pp-pr-note').length).toBeGreaterThan(0)
        })

        it('does not override CSS position with secondary-slot top', () => {
            expect(panel.container.classList.contains('workspace-panel')).toBe(true)
            expect(panel.container.style.top || '').not.toBe('518px')
        })
    })

    describe('context menu (right-click)', () => {
        beforeEach(() => {
            vi.clearAllMocks()
            serviceRegistry.seq = { simpleBeep: vi.fn() }
        })

        function menu() {
            return document.querySelector('.cm-menu')
        }

        function menuHeader() {
            return document.querySelector('.cm-menu-header')?.textContent
        }

        it('opens menu with note actions on right-click of grid', () => {
            const event = openMenuAtStepPitch(0, 0)
            expect(event.defaultPrevented).toBe(true)
            expect(menu()).not.toBeNull()
            expect(menuHeader()).toBe('KICK @ 1.1')
            expect(menuLabels()).toEqual(['Add note', 'Delete note', 'Add minor chord', 'Add major chord'])
        })

        it('disables Add note when a note exists and Delete note when empty', () => {
            openMenuAtStepPitch(0, 0)
            expect(menuItem('Add note').disabled).toBe(true)
            expect(menuItem('Delete note').disabled).toBe(false)

            openMenuAtStepPitch(7 * 4, 0)
            expect(menuItem('Add note').disabled).toBe(false)
            expect(menuItem('Delete note').disabled).toBe(true)
        })

        it('opens keyboard menu with Clear all / Add sequence on keys right-click', () => {
            const key = panel.container.querySelector('#pp-piano-keys .pp-pr-key[data-midi="60"]')
            const event = new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: 10,
                clientY: 20,
            })
            key.dispatchEvent(event)

            expect(event.defaultPrevented).toBe(true)
            expect(menu()).not.toBeNull()
            expect(menuLabels()).toEqual(['Clear all', 'Add sequence'])
            expect(menuHeader()).toContain('C4')
        })

        it('does not open menu outside the grid or keys', () => {
            const header = panel.container.querySelector('.ne-header')
            const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 1, clientY: 1 })
            header.dispatchEvent(event)
            expect(menu()).toBeNull()
        })

        it('Clear all removes every note on the track', () => {
            const track = getTrack()
            expect(track.notes.length).toBeGreaterThan(0)

            const key = panel.container.querySelector('#pp-piano-keys .pp-pr-key')
            key.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
            )
            clickItem('Clear all')

            expect(track.notes).toHaveLength(0)
            expect(serviceRegistry.cmd.cleanTrack).toHaveBeenCalledWith(track)
            expect(panel.selection.note).toBeNull()
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Cleared notes'), 'success')
            expect(menu()).toBeNull()
        })

        it('Add sequence places one chord per measure from the composition library', () => {
            const track = getTrack()
            track.notes = [{ beat: 1, beatStep: 0, pitch: 99, velocity: 1 }]
            const pattern = appState.patterns[0]
            const expectedMeasures = Math.ceil(pattern.beatCount / 4)

            const key = panel.container.querySelector('#pp-piano-keys .pp-pr-key[data-midi="60"]')
            key.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
            )
            clickItem('Add sequence')

            expect(serviceRegistry.cmd.cleanTrack).toHaveBeenCalledWith(track)
            const byBeat = new Map()
            for (const n of track.notes) {
                expect(n.beatStep).toBe(0)
                byBeat.set(n.beat, (byBeat.get(n.beat) ?? 0) + 1)
            }
            expect([...byBeat.keys()].sort((a, b) => a - b)).toEqual(
                Array.from({ length: expectedMeasures }, (_, i) => i * 4),
            )
            for (const count of byBeat.values()) {
                expect(count).toBeGreaterThanOrEqual(3)
            }
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Replaced with sequence'), 'success')
        })

        it('Add sequence erases the previous sequence notes', () => {
            const track = getTrack()
            track.notes = [{ beat: 2, beatStep: 1, pitch: 42, velocity: 0.5 }]
            const key = panel.container.querySelector('#pp-piano-keys .pp-pr-key[data-midi="60"]')
            key.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
            )
            clickItem('Add sequence')

            expect(track.notes.some((n) => n.pitch === 42)).toBe(false)
            expect(track.notes.every((n) => n.beatStep === 0)).toBe(true)
            expect(track.notes.every((n) => n.beat % 4 === 0)).toBe(true)
        })

        it('Add sequence uses the clicked key as tonic (relative pitch 0 for C4)', () => {
            const track = getTrack()
            track.notes = []
            const key = panel.container.querySelector('#pp-piano-keys .pp-pr-key[data-midi="60"]')
            key.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
            )
            clickItem('Add sequence')

            const firstMeasurePitches = track.notes
                .filter((n) => n.beat === 0)
                .map((n) => n.pitch)
                .sort((a, b) => a - b)
            expect(firstMeasurePitches).toEqual([0, 4, 7])
        })

        it('Add sequence cycles through the library on successive calls', () => {
            const track = getTrack()
            track.notes = []
            const key = panel.container.querySelector('#pp-piano-keys .pp-pr-key[data-midi="60"]')

            key.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
            )
            expect(menuHeader()).toContain('I-V-vi-IV')
            clickItem('Add sequence')

            key.dispatchEvent(
                new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
            )
            expect(menuHeader()).toContain('I-vi-IV-V')
            clickItem('Add sequence')

            expect(track.notes.every((n) => n.beat % 4 === 0)).toBe(true)
        })

        it('hides menu on Escape', () => {
            openMenuAtStepPitch(0, 0)
            expect(menu()).not.toBeNull()
            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
            expect(menu()).toBeNull()
        })

        it('Add note inserts a note and selects it', () => {
            const track = getTrack()
            const initialCount = track.notes.length
            openMenuAtStepPitch(7 * 4, 5)
            clickItem('Add note')

            expect(track.notes.length).toBe(initialCount + 1)
            const added = track.notes[track.notes.length - 1]
            expect(added.beat).toBe(7)
            expect(added.beatStep).toBe(0)
            expect(added.pitch).toBe(5)
            expect(panel.selection.note).toBe(added)
            expect(serviceRegistry.cmd.addNote).toHaveBeenCalled()
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Added note (pitch 5)'), 'success')
            expect(menu()).toBeNull()
        })

        it('Delete note removes the clicked note', () => {
            const track = getTrack()
            const note = track.notes[0]
            const step = note.beat * track.stepsPerBeat + note.beatStep
            openMenuAtStepPitch(step, note.pitch ?? 0)
            clickItem('Delete note')

            expect(track.notes).not.toContain(note)
            expect(serviceRegistry.cmd.deleteNote).toHaveBeenCalledWith(track, note)
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Deleted note'), 'success')
        })

        it('Add minor chord inserts root + minor third + fifth', () => {
            const track = getTrack()
            const initialCount = track.notes.length
            openMenuAtStepPitch(7 * 4, 0)
            clickItem('Add minor chord')

            const pitches = track.notes.slice(initialCount).map((n) => n.pitch)
            expect(pitches).toEqual([0, 3, 7])
            expect(track.notes.slice(initialCount).every((n) => n.beat === 7 && n.beatStep === 0)).toBe(true)
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Added minor chord'), 'success')
        })

        it('Add major chord inserts root + major third + fifth', () => {
            const track = getTrack()
            const initialCount = track.notes.length
            openMenuAtStepPitch(7 * 4, 4)
            clickItem('Add major chord')

            const pitches = track.notes.slice(initialCount).map((n) => n.pitch)
            expect(pitches).toEqual([4, 8, 11])
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Added major chord'), 'success')
        })

        it('Enter after a chord on an existing root deletes the selected note, not the root', () => {
            const track = getTrack()
            const root = track.notes[0]
            openMenuAtStepPitch(0, root.pitch ?? 0)
            clickItem('Add major chord')
            const selected = panel.selection.note
            expect(selected).not.toBe(root)

            pressKey('Enter')

            expect(track.notes).not.toContain(selected)
            expect(track.notes).toContain(root)
        })

        it('chord skips pitches that already exist on the step', () => {
            const track = getTrack()
            const before = track.notes.filter((n) => n.beat === 2 && n.beatStep === 0).map((n) => n.pitch)
            expect(before).toContain(0)
            expect(before).toContain(7)

            openMenuAtStepPitch(2 * 4, 0)
            clickItem('Add minor chord')

            const after = track.notes.filter((n) => n.beat === 2 && n.beatStep === 0).map((n) => n.pitch)
            expect(after).toContain(3)
            expect(after.filter((p) => p === 0)).toHaveLength(before.filter((p) => p === 0).length)
            expect(after.filter((p) => p === 7)).toHaveLength(before.filter((p) => p === 7).length)
        })

        it('hides context menu when panel is hidden', () => {
            openMenuAtStepPitch(0, 0)
            expect(menu()).not.toBeNull()
            panel.hide()
            expect(menu()).toBeNull()
        })
    })
})
