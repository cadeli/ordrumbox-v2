/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import PatternPanel from '../src/ui/pattern_panel.js'
import { appState } from '../src/state/app_state.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { EVENTS } from '../src/core/events.js'
import { showToast } from '../src/core/notify.js'

vi.mock('../src/core/notify.js', () => ({
    showToast: vi.fn(),
}))

describe('Pattern Panel UI Grid', () => {
    let panel

    beforeEach(() => {
        vi.clearAllMocks()
        // Mock appState with a test pattern
        appState.reset()
        const testPattern = {
            name: 'Test Pattern',
            beatCount: 2,
            bpm: 120,
            tracks: {
                T1: {
                    name: 'KICK',
                    beatCount: 1,
                    stepsPerBeat: 4,
                    loopAtStep: 3, // Loop point at index 2 (4th step of 1st beat)
                    notes: [
                        { beat: 0, beatStep: 0, pitch: 0, velocity: 1 }, // Main note
                        { beat: 0, beatStep: 1, pitch: 0, velocity: 0.8, retriggerCount: 3, rate: 1 }, // Note with 2 ghost notes
                    ],
                },
            },
        }
        appState.patterns = [testPattern]
        appState.selectedPatternIdx = 0
        appState.currentPage = 0

        // Mock dependencies
        serviceRegistry.transport = { isRunning: false, tick: 0 }
        serviceRegistry.cmd = {
            recordTransaction: (_desc, fn) => fn(),
            updateTrack: vi.fn((track, updates) => Object.assign(track, updates)),
        }

        // Setup DOM
        document.body.innerHTML = ''
        panel = new PatternPanel({ serviceRegistry })
        panel.init()
    })

    // The header counts measures of the time signature: dividing by stepsPerBeat
    // made the number change with the grid subdivision (8 beats showed "1 measure"
    // at 8 steps/beat instead of 2).
    it('counts measures in beats, not in step groups', () => {
        panel.sync()
        const meta = panel.container.querySelector('.pp-meta').textContent
        // fixture: beatCount 2 → 2 beats, one 4/4 measure
        expect(meta).toContain('2 beats (1 measures)')

        appState.patterns[0].beatCount = 8
        panel.sync()
        expect(panel.container.querySelector('.pp-meta').textContent).toContain('8 beats (2 measures)')
    })

    it('renders the pattern header with correct info', () => {
        const header = document.querySelector('.pp-header')
        expect(header.textContent).toContain('Test Pattern')
        expect(header.textContent).toContain('120 BPM')
        expect(header.textContent).toContain('2 beats')
    })

    it('renders the correct number of tracks', () => {
        // Only count regular track names, not the master track
        const trackNames = document.querySelectorAll('.pp-track:not(.pp-master-track) .pp-track-name')
        expect(trackNames.length).toBe(1)
        expect(trackNames[0].textContent).toBe('KICK')
    })

    it('displays active notes with the "filled" class', () => {
        const filledCells = document.querySelectorAll('.pp-cell.filled')
        // We have 2 notes in the mocked track
        expect(filledCells.length).toBe(2)
    })

    it('renders the loop point correctly', () => {
        // loopAtStep: 3 means the 3rd step (index 2) should have the pp-loop class
        const loopCell = document.querySelector('.pp-cell[data-pos="2"]')
        expect(loopCell.classList.contains('pp-loop')).toBe(true)
    })

    it('renders ghost notes for retriggering notes', () => {
        // The second note (beat 0, step 1) has retriggerCount: 3
        // This should generate 2 ghost notes in addition to the main note
        const ghosts = document.querySelectorAll('.pp-ghost')
        expect(ghosts.length).toBeGreaterThan(0)

        // Check if ghosts are inside the expected cell or nearby
        const cellWithGhosts = document.querySelector('.pp-cell[data-pos="1"]')
        expect(cellWithGhosts.querySelector('.pp-ghost')).not.toBeNull()
    })

    it('paints beats and cells according to track quantization', () => {
        // T1 has stepsPerBeat: 4. The pattern has 2 beats.
        // So we expect 2 beats * 4 steps = 8 cells.
        const cells = document.querySelectorAll('.pp-cell')
        expect(cells.length).toBe(8)
    })

    it('rebuilds cell count per beat when stepsPerBeat changes without PATTERN_META_CHANGE', () => {
        // TRACK_PARAM_CHANGE only marks trackDataDirty — structureSig must force full render.
        expect(document.querySelectorAll('.pp-cell').length).toBe(8)
        expect(document.querySelectorAll('.pp-beat')[0].querySelectorAll('.pp-cell').length).toBe(4)

        appState.patterns[0].tracks['T1'].stepsPerBeat = 8
        panel.sync()

        expect(document.querySelectorAll('.pp-cell').length).toBe(16)
        const firstBeat = document.querySelectorAll('.pp-beat')[0]
        expect(firstBeat.querySelectorAll('.pp-cell').length).toBe(8)
    })

    it('handles empty tracks gracefully', () => {
        appState.patterns[0].tracks = {}
        panel.sync()
        const masterBtn = document.querySelector('#pp-master-btn')
        expect(masterBtn).not.toBeNull()
        const addTrack = document.querySelector('#pp-add-track')
        expect(addTrack).not.toBeNull()
        expect(addTrack.textContent).toContain('new track')
    })

    it('renders a mute divider for each track', () => {
        const dividers = document.querySelectorAll('.pp-divider')
        expect(dividers.length).toBe(1)
        expect(dividers[0].dataset.track).toBe('0')
    })

    it('divider has muted class when track.mute is true', () => {
        appState.patterns[0].tracks['T1'].mute = true
        panel.sync()
        const divider = document.querySelector('.pp-divider')
        expect(divider.classList.contains('muted')).toBe(true)
        const trackRow = divider.closest('.pp-track')
        expect(trackRow.classList.contains('pp-muted')).toBe(true)
    })

    it('divider does not have muted class when track.mute is false', () => {
        appState.patterns[0].tracks['T1'].mute = false
        panel.sync()
        const divider = document.querySelector('.pp-divider')
        expect(divider.classList.contains('muted')).toBe(false)
        const trackRow = divider.closest('.pp-track')
        expect(trackRow.classList.contains('pp-muted')).toBe(false)
    })

    it('clicking divider toggles track.mute', () => {
        appState.patterns[0].tracks['T1'].mute = false
        panel.sync()
        document.querySelector('.pp-divider').click()
        expect(appState.patterns[0].tracks['T1'].mute).toBe(true)
        document.querySelector('.pp-divider').click()
        expect(appState.patterns[0].tracks['T1'].mute).toBe(false)
    })

    it('clicking divider updates DOM classes', () => {
        appState.patterns[0].tracks['T1'].mute = false
        panel.sync()
        document.querySelector('.pp-divider').click()
        expect(document.querySelector('.pp-divider').classList.contains('muted')).toBe(true)
        document.querySelector('.pp-divider').click()
        expect(document.querySelector('.pp-divider').classList.contains('muted')).toBe(false)
    })

    describe('structure change on add/delete track buttons', () => {
        let offs
        let structureSpy
        let patternSpy

        beforeEach(() => {
            offs = []
            structureSpy = vi.fn()
            patternSpy = vi.fn()
            offs.push(playbackEvents.on(EVENTS.PATTERN_STRUCTURE_CHANGE, structureSpy))
            offs.push(playbackEvents.on(EVENTS.PATTERN_CHANGE, patternSpy))
            serviceRegistry.cmd = {
                recordTransaction: (_desc, fn) => fn(),
                ...serviceRegistry.cmd,
                addTrack: vi.fn(() => ({ name: 'T2', notes: [] })),
                removeTrack: vi.fn(() => ({ name: 'T1', notes: [] })),
            }
        })

        afterEach(() => {
            offs.forEach((off) => off())
            offs = []
        })

        it('add-track button emits structure + pattern change like the menu path', () => {
            document.querySelector('#pp-add-track').click()

            expect(serviceRegistry.cmd.addTrack).toHaveBeenCalledTimes(1)
            expect(structureSpy).toHaveBeenCalledTimes(1)
            expect(patternSpy).toHaveBeenCalledTimes(1)
        })

        it('delete-track button emits structure + pattern change like the menu path', () => {
            appState.patterns[0].tracks['T2'] = { name: 'SNARE', beatCount: 1, stepsPerBeat: 4, notes: [] }
            appState.selectedTrackIdx = 0

            document.querySelector('#pp-delete-track').click()

            expect(serviceRegistry.cmd.removeTrack).toHaveBeenCalledTimes(1)
            expect(structureSpy).toHaveBeenCalledTimes(1)
            expect(patternSpy).toHaveBeenCalledTimes(1)
        })

        it('delete-track button leaves no cursor on the removed row', () => {
            appState.patterns[0].tracks['T2'] = { name: 'SNARE', beatCount: 1, stepsPerBeat: 4, notes: [] }
            serviceRegistry.cmd.addNote = vi.fn((track, beat, beatStep) => ({ beat, beatStep, pitch: 0 }))
            panel.sync()
            document.querySelector('.pp-cell[data-track="1"][data-pos="2"]').click()
            expect(panel.gridSelection.rowIdx).toBe(1)

            document.querySelector('#pp-delete-track').click()

            expect(serviceRegistry.cmd.removeTrack).toHaveBeenCalledWith(appState.patterns[0], 1)
            expect(panel.gridSelection.hasCursor).toBe(false)
        })

        it('delete-track button is a no-op on the last remaining track', () => {
            document.querySelector('#pp-delete-track').click()

            expect(serviceRegistry.cmd.removeTrack).not.toHaveBeenCalled()
            expect(structureSpy).not.toHaveBeenCalled()
        })
    })

    it('clicking an empty cell adds a note surgically and previews audio', () => {
        const simpleBeepSpy = vi.fn()
        serviceRegistry.seq = { simpleBeep: simpleBeepSpy }
        serviceRegistry.cmd = {
            recordTransaction: (_desc, fn) => fn(),
            addNote: vi.fn((track, beat, step) => {
                const note = { beat, beatStep: step, pitch: 0, velocity: 0.8 }
                track.notes.push(note)
                return note
            }),
        }

        const initialTrackEl = document.querySelector('.pp-track')
        const emptyCell = document.querySelector('.pp-cell[data-pos="3"]')
        expect(emptyCell.classList.contains('filled')).toBe(false)

        emptyCell.click()

        // Verify note was added and cell was updated in-place
        expect(emptyCell.classList.contains('filled')).toBe(true)
        expect(serviceRegistry.cmd.addNote).toHaveBeenCalledWith(appState.patterns[0].tracks['T1'], 0, 3)
        // Verify audio preview was called
        expect(simpleBeepSpy).toHaveBeenCalledWith(0, expect.objectContaining({ beat: 0, beatStep: 3 }))
        // Verify DOM elements were preserved in-place (not destroyed and recreated)
        expect(document.querySelector('.pp-track')).toBe(initialTrackEl)
    })

    it('clicking an existing note selects it and triggers audio preview', () => {
        const simpleBeepSpy = vi.fn()
        serviceRegistry.seq = { simpleBeep: simpleBeepSpy }

        const filledCell = document.querySelector('.pp-cell[data-pos="0"]')
        expect(filledCell.classList.contains('filled')).toBe(true)

        filledCell.click()

        expect(filledCell.classList.contains('selected')).toBe(true)
        expect(simpleBeepSpy).toHaveBeenCalledWith(0, expect.objectContaining({ beat: 0, beatStep: 0 }))
    })

    it('clicking an already-selected note deletes it surgically', () => {
        const deleteNoteSpy = vi.fn((track, note) => {
            const idx = track.notes.indexOf(note)
            if (idx >= 0) track.notes.splice(idx, 1)
        })
        serviceRegistry.cmd = { deleteNote: deleteNoteSpy, recordTransaction: (_desc, fn) => fn() }
        serviceRegistry.seq = { simpleBeep: vi.fn() }

        const filledCell = document.querySelector('.pp-cell[data-pos="0"]')
        // First click selects
        filledCell.click()
        expect(filledCell.classList.contains('selected')).toBe(true)

        // Second click deletes
        filledCell.click()
        expect(deleteNoteSpy).toHaveBeenCalled()
        expect(filledCell.classList.contains('filled')).toBe(false)
        expect(filledCell.classList.contains('selected')).toBe(false)
    })

    it('clicking a track name selects track and previews track audio', () => {
        const simpleBeepSpy = vi.fn()
        serviceRegistry.seq = { simpleBeep: simpleBeepSpy }

        const trackName = document.querySelector('.pp-track-name')
        trackName.click()

        expect(trackName.classList.contains('selected')).toBe(true)
        expect(simpleBeepSpy).toHaveBeenCalledWith(0)
    })

    describe('keyboard Delete/Backspace', () => {
        function pressKey(key) {
            panel.container.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        }

        function mockDeleteNote() {
            serviceRegistry.cmd = {
                recordTransaction: (_desc, fn) => fn(),
                ...serviceRegistry.cmd,
                deleteNote: vi.fn((track, note) => {
                    const idx = track.notes.indexOf(note)
                    if (idx >= 0) track.notes.splice(idx, 1)
                }),
                setCurrentPage: vi.fn(),
                addNote: vi.fn((track, beat, step) => {
                    const note = { beat, beatStep: step, pitch: 0, velocity: 0.8 }
                    track.notes.push(note)
                    return note
                }),
            }
            serviceRegistry.seq = { simpleBeep: vi.fn() }
        }

        it('Delete removes the note under the cursor without prior selection', () => {
            mockDeleteNote()
            const track = appState.patterns[0].tracks['T1']
            const note = track.notes[0]
            expect(note).toEqual(expect.objectContaining({ beat: 0, beatStep: 0 }))

            pressKey('Delete')

            expect(track.notes).not.toContain(note)
            expect(panel.gridSelection.note).toBeNull()
            const cell = document.querySelector('.pp-cell[data-pos="0"]')
            expect(cell.classList.contains('filled')).toBe(false)
            expect(cell.classList.contains('selected')).toBe(false)
        })

        it('Backspace removes the note under the cursor without prior selection', () => {
            mockDeleteNote()
            const track = appState.patterns[0].tracks['T1']
            const note = track.notes[0]

            pressKey('Backspace')

            expect(track.notes).not.toContain(note)
            expect(panel.gridSelection.note).toBeNull()
            const cell = document.querySelector('.pp-cell[data-pos="0"]')
            expect(cell.classList.contains('filled')).toBe(false)
        })

        it('Delete removes selected note and clears selection', () => {
            mockDeleteNote()
            const track = appState.patterns[0].tracks['T1']
            const note = track.notes[0]

            document.querySelector('.pp-cell[data-pos="0"]').click()
            expect(panel.gridSelection.note).toBe(note)
            expect(document.querySelector('.pp-cell[data-pos="0"]').classList.contains('selected')).toBe(true)

            pressKey('Delete')

            expect(track.notes).not.toContain(note)
            expect(panel.gridSelection.note).toBeNull()
            expect(panel.gridSelection.trackIdx).toBe(-1)
            expect(document.querySelector('.pp-cell[data-pos="0"]').classList.contains('selected')).toBe(false)
        })

        it('Delete on empty cell clears selection without error', () => {
            mockDeleteNote()
            const track = appState.patterns[0].tracks['T1']
            const initialCount = track.notes.length

            document.querySelector('.pp-cell[data-pos="0"]').click()
            expect(panel.gridSelection.note).not.toBeNull()

            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
            )
            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
            )
            pressKey('Delete')

            expect(track.notes.length).toBe(initialCount)
            expect(panel.gridSelection.note).toBeNull()
        })

        it('Delete preventDefault stops browser back navigation', () => {
            mockDeleteNote()
            const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true })
            const preventSpy = vi.spyOn(event, 'preventDefault')
            panel.container.dispatchEvent(event)
            expect(preventSpy).toHaveBeenCalled()
        })

        it('Delete removes every note stacked on the same step', () => {
            mockDeleteNote()
            const track = appState.patterns[0].tracks['T1']
            track.notes.push({ beat: 0, beatStep: 0, pitch: 12, velocity: 0.9 })
            expect(track.notes.filter((n) => n.beat === 0 && n.beatStep === 0).length).toBe(2)

            pressKey('Delete')

            expect(track.notes.filter((n) => n.beat === 0 && n.beatStep === 0).length).toBe(0)
            expect(track.notes.filter((n) => n.beat === 0 && n.beatStep === 1).length).toBe(1)
        })
    })

    describe('keyboard Escape', () => {
        function pressKey(key) {
            panel.container.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        }

        function setupCmd() {
            serviceRegistry.cmd = {
                recordTransaction: (_desc, fn) => fn(),
                ...serviceRegistry.cmd,
                setCurrentPage: vi.fn(),
                addNote: vi.fn((track, beat, step) => {
                    const note = { beat, beatStep: step, pitch: 0, velocity: 0.8 }
                    track.notes.push(note)
                    return note
                }),
                deleteNote: vi.fn((track, note) => {
                    const idx = track.notes.indexOf(note)
                    if (idx >= 0) track.notes.splice(idx, 1)
                }),
            }
            serviceRegistry.seq = { simpleBeep: vi.fn() }
        }

        it('Escape clears cursor and selection state', () => {
            setupCmd()
            pressKey('ArrowRight')
            expect(panel.gridSelection.rowIdx).toBe(0)

            document.querySelector('.pp-cell[data-pos="0"]').click()
            expect(panel.gridSelection.note).not.toBeNull()

            pressKey('Escape')

            expect(panel.gridSelection.rowIdx).toBe(-1)
            expect(panel.gridSelection.note).toBeNull()
            expect(panel.gridSelection.trackIdx).toBe(-1)
        })

        it('Escape removes cursor and selected classes from the grid', () => {
            setupCmd()
            pressKey('ArrowRight')
            document.querySelector('.pp-cell[data-pos="0"]').click()
            expect(document.querySelector('.pp-cell.selected')).not.toBeNull()

            pressKey('Escape')

            expect(document.querySelector('.pp-cell.cursor')).toBeNull()
            expect(document.querySelector('.pp-cell.selected')).toBeNull()
            expect(document.querySelector('.pp-note-slice.selected')).toBeNull()
        })

        it('Escape preventDefault', () => {
            setupCmd()
            const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
            const preventSpy = vi.spyOn(event, 'preventDefault')
            panel.container.dispatchEvent(event)
            expect(preventSpy).toHaveBeenCalled()
        })

        it('next arrow after Escape re-initializes the cursor', () => {
            setupCmd()
            pressKey('ArrowRight')
            pressKey('Escape')
            expect(panel.gridSelection.rowIdx).toBe(-1)

            pressKey('ArrowRight')

            expect(panel.gridSelection.rowIdx).toBe(0)
            expect(panel.gridSelection.beat).toBe(0)
            expect(panel.gridSelection.beatStep).toBe(1)
            const cell = document.querySelector('.pp-cell[data-pos="1"]')
            expect(cell.classList.contains('selected') || cell.classList.contains('cursor')).toBe(true)
        })
    })

    describe('keyboard Ctrl+C / Ctrl+V', () => {
        function pressKey(key) {
            panel.container.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        }

        function pressMod(key, { shift = false } = {}) {
            const code = key === 'c' || key === 'C' ? 'KeyC' : key === 'v' || key === 'V' ? 'KeyV' : key
            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key,
                    code,
                    ctrlKey: true,
                    shiftKey: shift,
                    bubbles: true,
                    cancelable: true,
                }),
            )
        }

        function initCursor() {
            // ArrowUp with cursor at -1 initializes to 0:0 without moving track
            pressKey('ArrowUp')
        }

        function setupCmd() {
            serviceRegistry.cmd = {
                recordTransaction: (_desc, fn) => fn(),
                ...serviceRegistry.cmd,
                setCurrentPage: vi.fn(),
                addNote: vi.fn((track, beat, step) => {
                    const note = { beat, beatStep: step, pitch: 0, velocity: 0.8 }
                    track.notes.push(note)
                    return note
                }),
                deleteNote: vi.fn((track, note) => {
                    const idx = track.notes.indexOf(note)
                    if (idx >= 0) track.notes.splice(idx, 1)
                }),
                pasteStepNotes: vi.fn((track, beat, beatStep, sourceNotes) => {
                    track.notes = (track.notes ?? []).filter((n) => !(n.beat === beat && n.beatStep === beatStep))
                    for (const src of sourceNotes) {
                        track.notes.push({ ...src, beat, beatStep })
                    }
                }),
                pasteTrack: vi.fn((pattern, insertIdx, sourceTrack) => {
                    if (!Array.isArray(pattern.tracks)) {
                        pattern.tracks = Object.values(pattern.tracks)
                    }
                    const clone = structuredClone(sourceTrack)
                    clone.name = `${sourceTrack.name} copy`
                    pattern.tracks.splice(insertIdx, 0, clone)
                    return clone
                }),
            }
            serviceRegistry.seq = { simpleBeep: vi.fn() }
        }

        it('Ctrl+C copies notes at the cursor step', () => {
            setupCmd()
            initCursor()

            pressMod('c')

            expect(panel.clipboardSection.content).not.toBeNull()
            expect(panel.clipboardSection.content.type).toBe('step')
            expect(panel.clipboardSection.content.notes).toHaveLength(1)
            expect(panel.clipboardSection.content.notes[0]).toEqual(expect.objectContaining({ beat: 0, beatStep: 0 }))
            expect(showToast).toHaveBeenCalledWith('Copied 1 note — KICK @ beat 1.1', 'success')
        })

        it('Ctrl+C on empty step copies empty step clipboard', () => {
            setupCmd()
            initCursor()
            pressKey('ArrowRight')
            pressKey('ArrowRight')
            pressKey('ArrowRight')

            pressMod('c')

            expect(panel.clipboardSection.content.type).toBe('step')
            expect(panel.clipboardSection.content.notes).toHaveLength(0)
            expect(showToast).toHaveBeenCalledWith('Copied empty step — KICK @ beat 1.4', 'success')
        })

        it('Ctrl+V pastes step notes at cursor', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']

            initCursor()
            pressMod('c')
            pressKey('ArrowRight')
            pressKey('ArrowRight')
            pressKey('ArrowRight')
            pressMod('V')

            expect(serviceRegistry.cmd.pasteStepNotes).toHaveBeenCalledWith(
                track,
                0,
                3,
                expect.arrayContaining([expect.objectContaining({ beat: 0, beatStep: 0 })]),
            )
            expect(track.notes.some((n) => n.beat === 0 && n.beatStep === 3)).toBe(true)
            expect(showToast).toHaveBeenCalledWith('Pasted 1 note — KICK @ beat 1.4', 'success')
        })

        it('Ctrl+V replaces existing notes on target step', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            const beforeCount = track.notes.length

            initCursor()
            pressMod('c')
            pressKey('ArrowRight')
            pressMod('V')

            expect(track.notes.filter((n) => n.beat === 0 && n.beatStep === 1)).toHaveLength(1)
            expect(track.notes.length).toBe(beforeCount)
        })

        it('Ctrl+Shift+C copies the track when cursor is inactive', () => {
            setupCmd()
            pressKey('Escape')
            expect(panel.gridSelection.rowIdx).toBe(-1)

            pressMod('c', { shift: true })

            expect(panel.clipboardSection.content.type).toBe('track')
            expect(panel.clipboardSection.content.track.name).toBe('KICK')
            expect(panel.clipboardSection.content.track.notes).toHaveLength(2)
            expect(showToast).toHaveBeenCalledWith('Copied track "KICK" (2 notes)', 'success')
        })

        it('Ctrl+Shift+C copies track even with active cursor', () => {
            setupCmd()
            initCursor()

            pressMod('c', { shift: true })

            expect(panel.clipboardSection.content.type).toBe('track')
            expect(panel.clipboardSection.content.track.name).toBe('KICK')
        })

        it('Ctrl+V pastes track clipboard as a new track', () => {
            setupCmd()
            const pattern = appState.patterns[0]
            pressMod('c', { shift: true })

            pressMod('V', { shift: true })

            expect(serviceRegistry.cmd.pasteTrack).toHaveBeenCalled()
            const tracksAfter = Array.isArray(pattern.tracks) ? pattern.tracks : Object.values(pattern.tracks)
            expect(tracksAfter).toHaveLength(2)
            expect(tracksAfter[1].name).toContain('KICK')
            expect(tracksAfter[1].notes).toHaveLength(2)
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Pasted track "KICK copy"'), 'success')
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('(2 notes)'), 'success')
        })

        it('Ctrl+C after Escape with no shift copies track (cursor inactive)', () => {
            setupCmd()
            initCursor()
            pressKey('Escape')
            expect(panel.gridSelection.rowIdx).toBe(-1)

            pressMod('c')

            expect(panel.clipboardSection.content.type).toBe('track')
        })

        it('Ctrl+V with empty clipboard is a no-op', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            const count = track.notes.length

            pressMod('V')

            expect(serviceRegistry.cmd.pasteStepNotes).not.toHaveBeenCalled()
            expect(track.notes).toHaveLength(count)
            expect(showToast).toHaveBeenCalledWith('Clipboard is empty', 'info')
        })

        it('Ctrl+C preventDefault', () => {
            setupCmd()
            const event = new KeyboardEvent('keydown', {
                key: 'c',
                code: 'KeyC',
                ctrlKey: true,
                bubbles: true,
                cancelable: true,
            })
            const spy = vi.spyOn(event, 'preventDefault')
            panel.container.dispatchEvent(event)
            expect(spy).toHaveBeenCalled()
        })
    })

    describe('keyboard Shift+Arrow multi-step selection', () => {
        function pressKey(key, opts = {}) {
            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...opts }),
            )
        }

        function pressArrow(key, { shift = false } = {}) {
            const event = new KeyboardEvent('keydown', {
                key,
                shiftKey: shift,
                bubbles: true,
                cancelable: true,
            })
            const spy = vi.spyOn(event, 'preventDefault')
            panel.container.dispatchEvent(event)
            return spy
        }

        function setupCmd() {
            serviceRegistry.cmd = {
                recordTransaction: (_desc, fn) => fn(),
                ...serviceRegistry.cmd,
                setCurrentPage: vi.fn(),
                addNote: vi.fn((track, beat, step) => {
                    const note = { beat, beatStep: step, pitch: 0, velocity: 0.8 }
                    track.notes.push(note)
                    return note
                }),
                deleteNote: vi.fn((track, note) => {
                    const idx = track.notes.indexOf(note)
                    if (idx >= 0) track.notes.splice(idx, 1)
                }),
            }
            serviceRegistry.seq = { simpleBeep: vi.fn() }
        }

        function initCursor() {
            pressKey('ArrowUp')
        }

        function rangeCells() {
            return document.querySelectorAll('.pp-cell.pp-range')
        }

        it('first Shift+Arrow sets the range anchor at the cursor', () => {
            setupCmd()
            initCursor()
            expect(panel.gridSelection.rangeAnchor).toBeNull()

            pressArrow('ArrowRight', { shift: true })

            expect(panel.gridSelection.rangeAnchor).toEqual({ trackIdx: 0, beat: 0, beatStep: 0 })
            expect(panel.gridSelection.beatStep).toBe(1)
        })

        it('Shift+ArrowRight extends the selection across steps', () => {
            setupCmd()
            initCursor()

            pressArrow('ArrowRight', { shift: true })
            pressArrow('ArrowRight', { shift: true })

            expect(panel.gridSelection.beatStep).toBe(2)
            expect(panel.gridSelection.rangeAnchor).toEqual({ trackIdx: 0, beat: 0, beatStep: 0 })
            expect(rangeCells().length).toBe(3)
            expect(document.querySelector('.pp-cell[data-pos="0"]').classList.contains('pp-range')).toBe(true)
            expect(document.querySelector('.pp-cell[data-pos="1"]').classList.contains('pp-range')).toBe(true)
            expect(document.querySelector('.pp-cell[data-pos="2"]').classList.contains('pp-range')).toBe(true)
            expect(document.querySelector('.pp-cell[data-pos="3"]').classList.contains('pp-range')).toBe(false)
        })

        it('Shift+ArrowLeft extends backwards from the anchor', () => {
            setupCmd()
            initCursor()
            pressArrow('ArrowRight', { shift: true })
            pressArrow('ArrowRight', { shift: true })
            pressArrow('ArrowRight', { shift: true })
            expect(panel.gridSelection.beatStep).toBe(3)

            pressArrow('ArrowLeft', { shift: true })

            expect(panel.gridSelection.beatStep).toBe(2)
            expect(panel.gridSelection.rangeAnchor).toEqual({ trackIdx: 0, beat: 0, beatStep: 0 })
            expect(rangeCells().length).toBe(3)
            expect(document.querySelector('.pp-cell[data-pos="0"]').classList.contains('pp-range')).toBe(true)
            expect(document.querySelector('.pp-cell[data-pos="1"]').classList.contains('pp-range')).toBe(true)
            expect(document.querySelector('.pp-cell[data-pos="2"]').classList.contains('pp-range')).toBe(true)
        })

        it('Shift+ArrowDown extends across tracks', () => {
            setupCmd()
            appState.patterns[0].tracks = {
                T1: {
                    name: 'KICK',
                    beatCount: 1,
                    stepsPerBeat: 4,
                    notes: [{ beat: 0, beatStep: 0, pitch: 0, velocity: 1 }],
                },
                T2: {
                    name: 'SNARE',
                    beatCount: 1,
                    stepsPerBeat: 4,
                    notes: [],
                },
            }
            panel.sync()
            initCursor()

            pressArrow('ArrowDown', { shift: true })

            expect(panel.gridSelection.rowIdx).toBe(1)
            expect(panel.gridSelection.rangeAnchor.trackIdx).toBe(0)
            expect(rangeCells().length).toBe(2)
            const cells = [...rangeCells()]
            expect(cells.map((c) => c.dataset.track).sort()).toEqual(['0', '1'])
        })

        it('plain Arrow clears the range selection', () => {
            setupCmd()
            initCursor()
            pressArrow('ArrowRight', { shift: true })
            pressArrow('ArrowRight', { shift: true })
            expect(rangeCells().length).toBe(3)

            pressArrow('ArrowRight')

            expect(panel.gridSelection.rangeAnchor).toBeNull()
            expect(rangeCells().length).toBe(0)
            expect(panel.gridSelection.beatStep).toBe(3)
        })

        it('Escape clears the range selection', () => {
            setupCmd()
            initCursor()
            pressArrow('ArrowRight', { shift: true })
            expect(panel.gridSelection.rangeAnchor).not.toBeNull()

            pressKey('Escape')

            expect(panel.gridSelection.rangeAnchor).toBeNull()
            expect(rangeCells().length).toBe(0)
            expect(panel.gridSelection.rowIdx).toBe(-1)
        })

        it('click clears the range selection', () => {
            setupCmd()
            initCursor()
            pressArrow('ArrowRight', { shift: true })
            expect(panel.gridSelection.rangeAnchor).not.toBeNull()

            document.querySelector('.pp-cell[data-pos="0"]').click()

            expect(panel.gridSelection.rangeAnchor).toBeNull()
            expect(rangeCells().length).toBe(0)
        })

        it('Shift+Arrow preventDefault', () => {
            setupCmd()
            initCursor()
            const spy = pressArrow('ArrowRight', { shift: true })
            expect(spy).toHaveBeenCalled()
        })

        it('Delete removes every note inside the range', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            track.notes.push({ beat: 0, beatStep: 2, pitch: 0, velocity: 0.9 })
            expect(track.notes).toHaveLength(3)

            initCursor()
            pressArrow('ArrowRight', { shift: true })
            pressArrow('ArrowRight', { shift: true })
            pressKey('Delete')

            expect(track.notes).toHaveLength(0)
            expect(panel.gridSelection.rangeAnchor).toBeNull()
            expect(document.querySelector('.pp-cell.filled')).toBeNull()
        })

        it('Delete on multi-track range only clears notes in selected tracks', () => {
            setupCmd()
            appState.patterns[0].tracks = {
                T1: {
                    name: 'KICK',
                    beatCount: 1,
                    stepsPerBeat: 4,
                    notes: [
                        { beat: 0, beatStep: 0, pitch: 0, velocity: 1 },
                        { beat: 0, beatStep: 3, pitch: 0, velocity: 1 },
                    ],
                },
                T2: {
                    name: 'SNARE',
                    beatCount: 1,
                    stepsPerBeat: 4,
                    notes: [{ beat: 0, beatStep: 0, pitch: 2, velocity: 1 }],
                },
            }
            panel.sync()
            initCursor()
            pressArrow('ArrowDown', { shift: true })
            pressKey('Delete')

            expect(appState.patterns[0].tracks.T1.notes).toHaveLength(1)
            expect(appState.patterns[0].tracks.T1.notes[0]).toEqual(expect.objectContaining({ beatStep: 3 }))
            expect(appState.patterns[0].tracks.T2.notes).toHaveLength(0)
        })

        it('Delete outside range keeps notes beyond the selection', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            track.notes.push({ beat: 0, beatStep: 3, pitch: 0, velocity: 0.9 })

            initCursor()
            pressArrow('ArrowRight', { shift: true })
            pressKey('Delete')

            expect(track.notes).toHaveLength(1)
            expect(track.notes[0]).toEqual(expect.objectContaining({ beat: 0, beatStep: 3 }))
        })
    })

    describe('track context menu (right-click)', () => {
        function openMenu(trackEl = document.querySelector('.pp-track')) {
            const event = new MouseEvent('contextmenu', {
                bubbles: true,
                cancelable: true,
                clientX: 10,
                clientY: 20,
            })
            trackEl.dispatchEvent(event)
            return event
        }

        function menu() {
            return document.querySelector('.cm-menu')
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

        function setupCmd() {
            serviceRegistry.cmd = {
                recordTransaction: (_desc, fn) => fn(),
                ...serviceRegistry.cmd,
                setCurrentPage: vi.fn(),
                removeTrack: vi.fn(),
                changeTrackName: vi.fn(),
                cleanTrack: vi.fn((track) => {
                    track.notes = []
                }),
                randomizeTrack: vi.fn(),
                addNote: vi.fn((track, beat, step, pitch = 0) => {
                    const note = { beat, beatStep: step, pitch, velocity: 0.8 }
                    track.notes.push(note)
                    return note
                }),
                deleteNote: vi.fn((track, note) => {
                    const idx = track.notes.indexOf(note)
                    if (idx >= 0) track.notes.splice(idx, 1)
                }),
                pasteStepNotes: vi.fn((track, beat, beatStep, sourceNotes) => {
                    track.notes = (track.notes ?? []).filter((n) => !(n.beat === beat && n.beatStep === beatStep))
                    for (const src of sourceNotes) {
                        track.notes.push({ ...src, beat, beatStep })
                    }
                }),
                pasteTrack: vi.fn((pattern, insertIdx, sourceTrack) => {
                    if (!Array.isArray(pattern.tracks)) {
                        pattern.tracks = Object.values(pattern.tracks)
                    }
                    const clone = structuredClone(sourceTrack)
                    clone.name = `${sourceTrack.name} copy`
                    pattern.tracks.splice(insertIdx, 0, clone)
                    return clone
                }),
            }
            serviceRegistry.seq = { simpleBeep: vi.fn() }
            serviceRegistry.audioEngine = { invalidateCache: vi.fn() }
        }

        it('right-click preventDefault and opens menu with track name header', () => {
            setupCmd()
            const track = document.querySelector('.pp-track:not(.pp-master-track)')

            const event = openMenu(track)

            expect(event.defaultPrevented).toBe(true)
            expect(menu()).not.toBeNull()
            expect(document.querySelector('.cm-menu-header').textContent).toBe('KICK')
        })

        it('lists Rename track, Copy track, Paste tracks, Duplicate track, Delete track, Randomize, Clear notes', () => {
            setupCmd()
            openMenu()

            expect(menuLabels()).toEqual([
                'Rename track',
                'Copy track',
                'Paste tracks',
                'Duplicate track',
                'Delete track',
                'Randomize',
                'Clear notes',
            ])
        })

        it('right-click outside tracks closes the menu', () => {
            setupCmd()
            openMenu()
            expect(menu()).not.toBeNull()

            const header = document.querySelector('.pp-header')
            header.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))

            expect(menu()).toBeNull()
        })

        it('Escape closes the menu', () => {
            setupCmd()
            openMenu()
            expect(menu()).not.toBeNull()

            document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

            expect(menu()).toBeNull()
        })

        it('click outside closes the menu', () => {
            setupCmd()
            openMenu()

            document.body.click()

            expect(menu()).toBeNull()
        })

        it('menu is removed after choosing an item', () => {
            setupCmd()
            openMenu()
            clickItem('Copy track')
            expect(menu()).toBeNull()
        })

        it('Copy track puts the track on the clipboard with toast', () => {
            setupCmd()
            openMenu()

            clickItem('Copy track')

            expect(panel.clipboardSection.content).not.toBeNull()
            expect(panel.clipboardSection.content.type).toBe('track')
            expect(panel.clipboardSection.content.track.name).toBe('KICK')
            expect(showToast).toHaveBeenCalledWith('Copied track "KICK" (2 notes)', 'success')
        })

        it('Rename track prompts for a new name and applies it', () => {
            setupCmd()
            serviceRegistry.cmd.changeTrackName.mockReturnValue('SNARE')
            const promptSpy = vi.spyOn(window, 'prompt').mockReturnValue('  SNARE  ')

            openMenu()
            clickItem('Rename track')

            expect(promptSpy).toHaveBeenCalledWith('Rename track:', 'KICK')
            expect(serviceRegistry.cmd.changeTrackName).toHaveBeenCalledWith(
                expect.objectContaining({ name: 'KICK' }),
                'SNARE',
            )
            expect(showToast).toHaveBeenCalledWith('Renamed track to "SNARE"', 'success')
            promptSpy.mockRestore()
        })

        it('Rename track ignores a cancelled, empty or unchanged name', () => {
            setupCmd()
            const promptSpy = vi.spyOn(window, 'prompt')

            for (const answer of [null, '   ', 'KICK']) {
                promptSpy.mockReturnValueOnce(answer)
                openMenu()
                clickItem('Rename track')
                expect(serviceRegistry.cmd.changeTrackName).not.toHaveBeenCalled()
            }
            promptSpy.mockRestore()
        })

        it('Paste tracks is disabled when clipboard has no track', () => {
            setupCmd()
            openMenu()

            const paste = menuItem('Paste tracks')
            expect(paste.disabled).toBe(true)
            paste.click()
            expect(serviceRegistry.cmd.pasteTrack).not.toHaveBeenCalled()
        })

        it('Paste tracks is disabled when clipboard holds a step', () => {
            setupCmd()
            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
            )
            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', {
                    key: 'c',
                    code: 'KeyC',
                    ctrlKey: true,
                    bubbles: true,
                    cancelable: true,
                }),
            )
            expect(panel.clipboardSection.content.type).toBe('step')

            openMenu()

            expect(menuItem('Paste tracks').disabled).toBe(true)
        })

        it('Paste tracks inserts the clipboard track after the context track', () => {
            setupCmd()
            const pattern = appState.patterns[0]
            openMenu()
            clickItem('Copy track')
            vi.clearAllMocks()

            openMenu()
            expect(menuItem('Paste tracks').disabled).toBe(false)
            clickItem('Paste tracks')

            expect(serviceRegistry.cmd.pasteTrack).toHaveBeenCalled()
            const tracksAfter = Array.isArray(pattern.tracks) ? pattern.tracks : Object.values(pattern.tracks)
            expect(tracksAfter).toHaveLength(2)
            expect(tracksAfter[1].name).toContain('KICK')
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Pasted track "KICK copy"'), 'success')
        })

        it('Duplicate track inserts a clone without touching the clipboard', () => {
            setupCmd()
            const pattern = appState.patterns[0]

            openMenu()
            clickItem('Duplicate track')

            expect(serviceRegistry.cmd.pasteTrack).toHaveBeenCalledWith(
                pattern,
                1,
                expect.objectContaining({ name: 'KICK' }),
            )
            const tracksAfter = Array.isArray(pattern.tracks) ? pattern.tracks : Object.values(pattern.tracks)
            expect(tracksAfter).toHaveLength(2)
            expect(tracksAfter[1].name).toContain('KICK')
            expect(panel.clipboardSection.content).toBeNull()
            expect(showToast).toHaveBeenCalledWith(
                expect.stringContaining('Duplicated track as "KICK copy"'),
                'success',
            )
        })

        it('Delete track removes the track and shows toast', () => {
            setupCmd()
            appState.patterns[0].tracks = {
                T1: { name: 'KICK', beatCount: 1, stepsPerBeat: 4, notes: [] },
                T2: { name: 'SNARE', beatCount: 1, stepsPerBeat: 4, notes: [] },
            }
            panel.sync()

            openMenu(document.querySelectorAll('.pp-track:not(.pp-master-track)')[0])
            clickItem('Delete track')

            expect(serviceRegistry.cmd.removeTrack).toHaveBeenCalledWith(appState.patterns[0], 0)
            expect(showToast).toHaveBeenCalledWith('Track deleted', 'success')
        })

        it('Delete track on last track shows warning and does not call removeTrack', () => {
            setupCmd()
            openMenu()
            clickItem('Delete track')

            expect(serviceRegistry.cmd.removeTrack).not.toHaveBeenCalled()
            expect(showToast).toHaveBeenCalledWith('Cannot delete the last track', 'warning')
        })

        it('Randomize calls cmd.randomizeTrack for the context track', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']

            openMenu()
            clickItem('Randomize')

            expect(serviceRegistry.cmd.randomizeTrack).toHaveBeenCalledWith(track, appState.patterns[0])
            expect(showToast).toHaveBeenCalledWith('Randomized "KICK"', 'success')
            expect(serviceRegistry.audioEngine.invalidateCache).toHaveBeenCalled()
        })

        it('Clear notes empties the track notes', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            expect(track.notes).toHaveLength(2)

            openMenu()
            clickItem('Clear notes')

            expect(serviceRegistry.cmd.cleanTrack).toHaveBeenCalledWith(track)
            expect(track.notes).toHaveLength(0)
            expect(showToast).toHaveBeenCalledWith('Cleared notes on "KICK"', 'success')
            expect(document.querySelector('.pp-cell.filled')).toBeNull()
        })

        it('right-click on a cell opens the notes menu, not the track menu', () => {
            setupCmd()
            const cell = document.querySelector('.pp-cell')

            openMenu(cell)

            expect(menu()).not.toBeNull()
            expect(document.querySelector('.cm-menu-header').textContent).toBe('KICK @ 1.1')
            expect(menuLabels()).toEqual(['Copy notes', 'Paste notes', 'Delete note', 'Add rnd note'])
        })

        it('right-click on empty cell opens notes menu with step label', () => {
            setupCmd()
            const cell = document.querySelector('.pp-cell[data-pos="3"]')

            openMenu(cell)

            expect(document.querySelector('.cm-menu-header').textContent).toBe('KICK @ 1.4')
            expect(menuLabels()).toEqual(['Copy notes', 'Paste notes', 'Delete note', 'Add rnd note'])
        })

        it('Paste notes is disabled when clipboard has no notes', () => {
            setupCmd()
            openMenu(document.querySelector('.pp-cell'))

            const paste = menuItem('Paste notes')
            expect(paste.disabled).toBe(true)
            paste.click()
            expect(serviceRegistry.cmd.pasteStepNotes).not.toHaveBeenCalled()
        })

        it('Copy notes copies notes at the right-clicked step', () => {
            setupCmd()
            openMenu(document.querySelector('.pp-cell[data-pos="1"]'))

            clickItem('Copy notes')

            expect(panel.clipboardSection.content.type).toBe('step')
            expect(panel.clipboardSection.content.notes).toHaveLength(1)
            expect(panel.clipboardSection.content.notes[0]).toEqual(expect.objectContaining({ beat: 0, beatStep: 1 }))
            expect(showToast).toHaveBeenCalledWith('Copied 1 note — KICK @ beat 1.2', 'success')
        })

        it('Paste notes is enabled after Copy notes and pastes at target step', () => {
            setupCmd()
            openMenu(document.querySelector('.pp-cell[data-pos="0"]'))
            clickItem('Copy notes')
            vi.clearAllMocks()

            openMenu(document.querySelector('.pp-cell[data-pos="3"]'))
            expect(menuItem('Paste notes').disabled).toBe(false)
            clickItem('Paste notes')

            expect(serviceRegistry.cmd.pasteStepNotes).toHaveBeenCalledWith(
                appState.patterns[0].tracks['T1'],
                0,
                3,
                expect.arrayContaining([expect.objectContaining({ beatStep: 0 })]),
            )
            expect(showToast).toHaveBeenCalledWith('Pasted 1 note — KICK @ beat 1.4', 'success')
        })

        it('Delete note is disabled on empty cell and enabled when a note exists', () => {
            setupCmd()

            openMenu(document.querySelector('.pp-cell[data-pos="3"]'))
            expect(menuItem('Delete note').disabled).toBe(true)

            openMenu(document.querySelector('.pp-cell[data-pos="0"]'))
            expect(menuItem('Delete note').disabled).toBe(false)
        })

        it('Delete note removes the note at the right-clicked step', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            const before = track.notes.length

            openMenu(document.querySelector('.pp-cell[data-pos="0"]'))
            clickItem('Delete note')

            expect(serviceRegistry.cmd.deleteNote).toHaveBeenCalled()
            expect(track.notes.length).toBe(before - 1)
            expect(track.notes.some((n) => n.beat === 0 && n.beatStep === 0)).toBe(false)
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Deleted'), 'success')
            expect(document.querySelector('.pp-cell[data-pos="0"].filled')).toBeNull()
        })

        it('Add rnd note adds a note with a random pitch in range', () => {
            setupCmd()
            const track = appState.patterns[0].tracks['T1']
            track.pitchRange = 12

            openMenu(document.querySelector('.pp-cell[data-pos="2"]'))
            clickItem('Add rnd note')

            expect(serviceRegistry.cmd.addNote).toHaveBeenCalledTimes(1)
            const [t, beat, step, pitch] = serviceRegistry.cmd.addNote.mock.calls[0]
            expect(t).toBe(track)
            expect(beat).toBe(0)
            expect(step).toBe(2)
            expect(pitch).toBeGreaterThanOrEqual(-12)
            expect(pitch).toBeLessThanOrEqual(12)
            expect(track.notes.some((n) => n.beat === 0 && n.beatStep === 2)).toBe(true)
            expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Added note (pitch'), 'success')
        })

        it('Shift+Arrow edits the note Add rnd note just added', () => {
            setupCmd()
            serviceRegistry.cmd.updateNote = vi.fn((_track, note, updates) => Object.assign(note, updates))
            openMenu(document.querySelector('.pp-cell[data-pos="2"]'))
            clickItem('Add rnd note')
            const note = appState.patterns[0].tracks['T1'].notes.at(-1)

            panel.container.dispatchEvent(
                new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }),
            )

            expect(note.velocity).toBe(0.75)
        })
    })
})
