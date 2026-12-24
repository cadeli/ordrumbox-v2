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
import { applyColorScheme } from './ui/theme.js'
import { getServices } from './state/service_loader.js'
import { soundRegistry } from './state/sound_registry.js'
import { playbackEvents } from './state/event_bus.js'
import { EVENTS } from './core/events.js'
import { DEFAULT_COLOR_SCHEME, usesShell } from './core/constants.js'

const services = getServices()

/** The stored scheme, except in the shell, which only exists in Cartoon. */
function showColorScheme() {
    applyColorScheme(usesShell() ? DEFAULT_COLOR_SCHEME : soundRegistry.settings.colorScheme)
}

/**
 * Kicks the settings fetch before anything else (loadSettings is single-flight,
 * so startAfterFirstPaint() joins this very call) and lands the stored color
 * scheme on <html> as soon as it resolves — the first painted app frame then
 * shows the right palette instead of flashing the default one. applyColorScheme
 * lives in ui/theme.js; bootstrap and loader layers must not import ui/, so the
 * application point sits here in the orchestrator. Failures are reported (with
 * a toast) by loadStartupResources(); without settings, the scheme index.html
 * starts on (the default one, Cartoon) stays.
 */
function primeColorScheme() {
    void services.resourcesLoader
        .loadSettings()
        .then(showColorScheme)
        .catch(() => {
            // loadSettings() logs its own failures and falls back to defaults;
            // this only keeps a hypothetical rejection from going unhandled —
            // the document stays on the scheme of index.html.
        })
}

/** Bootstrap the application after the Start button click.
 * @returns {void} */
export function init() {
    primeColorScheme()
    // The 'c' shortcut cycles soundRegistry.settings.colorScheme and emits;
    // keyboard_shortcuts.js must not import ui/, so the scheme is applied
    // here, next to primeColorScheme().
    playbackEvents.on(EVENTS.COLOR_SCHEME_CHANGE, showColorScheme)
    playbackEvents.on(EVENTS.VIEW_CHANGED, showColorScheme)
    initGlobalListeners({
        getCmd: () => services.cmd,
        getSeq: () => services.seq,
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
