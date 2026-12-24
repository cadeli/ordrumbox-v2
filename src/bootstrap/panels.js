import PatternPanel from '../ui/pattern_panel.js'
import MobileShell from '../ui/mobile/mobile_shell.js'
import { getServices } from '../state/service_loader.js'

const services = getServices()

/** Builds the interface: the shell, and the grid of the pattern that a wide screen shows in it. */
export function createAndInitPanels() {
    const patternPanel = new PatternPanel({ serviceRegistry: services })
    patternPanel.init()
    const mobileShell = new MobileShell({ serviceRegistry: services, gridPanel: patternPanel })
    mobileShell.init()
    return { patternPanel, mobileShell }
}
