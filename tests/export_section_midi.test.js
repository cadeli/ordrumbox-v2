// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest'

const exportMock = vi.fn(() => new Blob(['midi']))
const downloadMock = vi.fn()
vi.mock('../src/logic/midi/midi_exporter.js', () => ({
    default: class {
        exportBlob = exportMock
    },
}))
vi.mock('../src/ui/components/download.js', () => ({
    downloadBlob: (...args) => downloadMock(...args),
    downloadJson: vi.fn(),
}))

import { appState } from '../src/state/app_state.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import { soundRegistry } from '../src/state/sound_registry.js'
import { playbackEvents } from '../src/state/event_bus.js'
import { showToast } from '../src/core/notify.js'
import { logger } from '../src/core/logger.js'
import { EVENTS } from '../src/core/events.js'
import ToolsPanel from '../src/ui/tools_panel.js'

vi.mock('../src/core/notify.js', () => ({
    showToast: vi.fn(),
}))

function makeToolsPanel() {
    global.window.innerWidth = 1200
    global.window.innerHeight = 800
    appState.reset()
    soundRegistry.reset()
    serviceRegistry.reset()
    document.body.innerHTML = ''
    const toolsPanel = new ToolsPanel({ serviceRegistry })
    toolsPanel.init()
    playbackEvents.emit(EVENTS.TOOLS_TOGGLE, true)
    return toolsPanel
}

describe('ExportSection MIDI branches', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        makeToolsPanel()
    })

    it('warns when no pattern is selected and does not download', async () => {
        appState.patterns = []
        appState.selectedPatternIdx = 0

        const toolsPanel = makeToolsPanel()
        await toolsPanel.exportMidi()

        expect(showToast).toHaveBeenCalledWith('No pattern selected', 'warning')
        expect(downloadMock).not.toHaveBeenCalled()
    })

    it('downloads with filename derived from pattern name and loops from slider', async () => {
        const toolsPanel = makeToolsPanel()
        const input = toolsPanel.container.querySelector('input[data-key="tp-wav-loops"]')
        input.value = '3'
        input.dispatchEvent(new Event('input', { bubbles: true }))

        appState.patterns = [{ name: 'Groove', tracks: [] }]
        appState.selectedPatternIdx = 0
        exportMock.mockClear()
        downloadMock.mockClear()

        await toolsPanel.exportMidi()

        expect(downloadMock).toHaveBeenCalledTimes(1)
        const [pattern, options] = exportMock.mock.calls[0]
        const [blob, filename] = downloadMock.mock.calls[0]
        expect(blob).toBe(exportMock.mock.results[0].value)
        expect(pattern.name).toBe('Groove')
        expect(filename).toBe('ordrumbox-Groove.mid')
        expect(options).toEqual({ loops: 3 })
    })

    it('falls back to "pattern" in the filename when pattern.name is missing', async () => {
        const toolsPanel = makeToolsPanel()
        appState.patterns = [{ tracks: [] }]
        appState.selectedPatternIdx = 0
        exportMock.mockClear()
        downloadMock.mockClear()

        await toolsPanel.exportMidi()

        expect(downloadMock.mock.calls[0][1]).toBe('ordrumbox-pattern.mid')
    })

    it('shows an error toast when the export throws', async () => {
        // Expected failure path: silence the deliberate logger.error output.
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})
        const toolsPanel = makeToolsPanel()
        appState.patterns = [{ name: 'Bad', tracks: [] }]
        appState.selectedPatternIdx = 0
        exportMock.mockImplementationOnce(() => {
            throw new Error('encode fail')
        })

        await toolsPanel.exportMidi()

        expect(showToast).toHaveBeenCalledWith(expect.stringContaining('MIDI Export failed'), 'error')
        expect(errorSpy).toHaveBeenCalled()
        errorSpy.mockRestore()
    })
})
