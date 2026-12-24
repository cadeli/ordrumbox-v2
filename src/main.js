import './ui/styles.css'
import './ui/cartoon.css'
import './ui/mobile/mobile.css'
import './ui/song_view/song_view.css'
import './ui/toast.js'
import './bootstrap/services.js'
import { createAndInitPanels } from './bootstrap/panels.js'
import { initGlobalListeners } from './bootstrap/global_listeners.js'
import { startAfterFirstPaint } from './bootstrap/startup.js'
import { initSelectDropdown } from './ui/select_dropdown.js'
import { initClickBursts } from './ui/click_bursts.js'
import { downloadJson } from './ui/components/download.js'
import { getServices } from './state/service_loader.js'

const services = getServices()

/** Bootstrap the application after the Start button click.
 * @returns {void} */
export function init() {
    initGlobalListeners({
        getCmd: () => services.cmd,
        getSeq: () => services.seq,
        getHistory: () => services.history,
        getFlatNotes: () => services.flatNotes,
        getResourcesLoader: () => services.resourcesLoader,
        getAudioEngine: () => services.audioEngine,
        getAutoAssign: () => services.getAutoAssign(),
        getAutoGenerator: () => services.getAutoGenerator(),
        downloadJson,
    })
    initClickBursts()
    createAndInitPanels()
    initSelectDropdown()
    startAfterFirstPaint()
}
