/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import SongPanel from '../src/ui/song_panel.js'
import { appState } from '../src/state/app_state.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { EVENTS } from '../src/core/events.js'

describe('SongPanel', () => {
    let panel

    beforeEach(() => {
        document.body.innerHTML = ''
        appState.reset()
        serviceRegistry.reset()
        serviceRegistry.cmd = {
            setSelectedPatternIdx: vi.fn(),
            renamePattern: vi.fn(),
            removePattern: vi.fn(),
            resetPage: vi.fn(() => {
                appState.currentPage = 0
            }),
        }
        appState.patterns = [
            { name: 'Pattern 1', tracks: [{ name: 'KICK', notes: [] }] },
            { name: 'Pattern 2', tracks: [{ name: 'SNARE', notes: [] }] },
        ]
        appState.selectedPatternIdx = 0
        appState.songInfos = { name: 'Test Song', date: '2024-01-01', description: 'desc' }

        panel = new SongPanel({ serviceRegistry })
        panel.createDOM()
        document.body.appendChild(panel.container)
    })

    it('creates DOM with correct elements', () => {
        expect(panel.container.querySelector('#sg-list')).not.toBeNull()
        expect(panel.container.querySelector('#sg-song-name')).not.toBeNull()
        expect(panel.container.querySelector('#sg-song-date')).not.toBeNull()
        expect(panel.container.querySelector('#sg-song-desc')).not.toBeNull()
    })

    it('sync renders pattern list and metadata', () => {
        panel.sync()

        const items = panel.container.querySelectorAll('.sg-item')
        expect(items.length).toBe(2)

        expect(panel.container.querySelector('#sg-song-name').textContent).toBe('Test Song')
        expect(panel.container.querySelector('#sg-song-date').textContent).toBe('2024-01-01')
    })

    // Undoing the load of a song brings back the infos of an unnamed one.
    it('does not keep the name of a song that is gone', () => {
        panel.sync()
        appState.songInfos = { name: '', date: '', description: '' }
        panel.sync()

        expect(panel.container.querySelector('#sg-song-name').textContent).toBe('Untitled')
    })

    it('sync highlights the selected pattern', () => {
        panel.sync()
        const items = panel.container.querySelectorAll('.sg-item')
        expect(items[0].classList.contains('sg-selected')).toBe(true)
        expect(items[1].classList.contains('sg-selected')).toBe(false)
    })

    it('clicking a pattern selects it', () => {
        panel.sync()
        const items = panel.container.querySelectorAll('.sg-item')
        items[1].click()

        expect(serviceRegistry.cmd.setSelectedPatternIdx).toHaveBeenCalledWith(1)
    })

    // Rename and Delete buttons were removed as redundant: renaming is the
    // double-click on the name, deletion is the x in the pattern panel header
    // (pattern_panel/header_section.js, data-pp-action="delete").
    it('no longer renders the redundant rename/delete buttons', () => {
        panel.sync()
        expect(panel.container.querySelector('#sg-rename')).toBeNull()
        expect(panel.container.querySelector('#sg-delete')).toBeNull()
    })

    it('double-clicking a pattern name starts the rename', () => {
        panel.sync()
        const nameEl = panel.container.querySelector('.sg-item .sg-name')
        nameEl.dispatchEvent(new Event('dblclick', { bubbles: true }))

        const input = panel.container.querySelector('.sg-rename-input')
        expect(input).not.toBeNull()
        expect(input.value).toBe('Pattern 1')
    })

    it('renaming commits new name on blur', async () => {
        panel.sync()
        const items = panel.container.querySelectorAll('.sg-item')
        const nameEl = items[0].querySelector('.sg-name')
        nameEl.dispatchEvent(new Event('dblclick', { bubbles: true }))

        const input = panel.container.querySelector('.sg-rename-input')
        input.value = 'New Name'
        input.dispatchEvent(new Event('blur'))

        expect(serviceRegistry.cmd.renamePattern).toHaveBeenCalledWith(0, 'New Name')
    })

    it('rename cancels on Escape', async () => {
        panel.sync()
        const items = panel.container.querySelectorAll('.sg-item')
        const nameEl = items[0].querySelector('.sg-name')
        nameEl.dispatchEvent(new Event('dblclick', { bubbles: true }))

        const input = panel.container.querySelector('.sg-rename-input')
        input.value = 'Should Not Save'
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

        expect(serviceRegistry.cmd.renamePattern).not.toHaveBeenCalled()
    })

    it('shows "No patterns" when patterns list is empty', () => {
        appState.patterns = []
        panel.sync()
        const empty = panel.container.querySelector('.pp-empty')
        expect(empty).not.toBeNull()
        expect(empty.textContent).toBe('No patterns')
    })

    it('sync updates song description', () => {
        panel.sync()
        const descEl = panel.container.querySelector('#sg-song-desc')
        expect(descEl.textContent).toBe('desc')
    })

    it('dblclick on song name triggers rename input', () => {
        panel.sync()
        const nameEl = panel.container.querySelector('#sg-song-name')
        nameEl.dispatchEvent(new Event('dblclick', { bubbles: true }))

        const input = panel.container.querySelector('.sg-rename-input')
        expect(input).not.toBeNull()
        expect(input.value).toBe('Test Song')
    })

    it('song rename commits on blur', () => {
        panel.sync()
        const nameEl = panel.container.querySelector('#sg-song-name')
        nameEl.dispatchEvent(new Event('dblclick', { bubbles: true }))

        const input = panel.container.querySelector('.sg-rename-input')
        input.value = 'Renamed Song'
        input.dispatchEvent(new Event('blur'))

        expect(appState.songInfos.name).toBe('Renamed Song')
    })

    it('subscribe listens for patternStructureChange', () => {
        panel.subscribe()
        panel.show()
        const syncSpy = vi.spyOn(panel, 'sync')
        playbackEvents.emit(EVENTS.PATTERN_STRUCTURE_CHANGE)
        expect(syncSpy).toHaveBeenCalled()
    })
})
