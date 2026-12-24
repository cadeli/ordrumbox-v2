import { appState } from './state/app_state.js'
import { soundRegistry } from './state/sound_registry.js'
import { playbackEvents, emitStructureChanged, emitTrackChanged } from './state/event_bus.js'
import { detectTrackType } from './core/drum_taxonomy.js'
import { getTracksArray } from './core/tracks.js'
import { pickRandom, pickRandomKey } from './core/random.js'
import { COLOR_SCHEME_COUNT, normalizeColorScheme, usesShell } from './core/constants.js'
import { logger } from './core/logger.js'
import { showToast } from './core/notify.js'
import { EVENTS } from './core/events.js'
import { isTextEntry } from './core/text_entry.js'
import { Exporter } from './patterns/exporter.js'

const PHYSICAL_TRACK_MUTE_KEYS = [
    'Digit1',
    'Digit2',
    'Digit3',
    'Digit4',
    'Digit5',
    'Digit6',
    'Digit7',
    'Digit8',
    'Digit9',
]

const PHYSICAL_TRACK_PREVIEW_KEYS = ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP']

const PHYSICAL_KEYS_PREVENTING_BROWSER_DEFAULT = new Set(['Space'])

// Injected by initKeyboardShortcuts(deps) from the bootstrap — never a global import.
let getCmd
let getSeq
let getFlatNotes
let getResourcesLoader
let getAudioEngine
let getAutoAssign
let getAutoGenerator
let downloadJson

function toggleTrackMute(trackIdx) {
    const track = getTracksArray(appState.selectedPattern ?? {})[trackIdx]
    if (!track) return
    getCmd()?.updateTrack(track, { mute: !track.mute }, { desc: `Mute on ${track.name}` })
    emitTrackChanged(track)
}

function previewTrack(trackIdx) {
    getSeq().simpleBeep(trackIdx)
}

async function generatePattern() {
    if (!getCmd()?.addPattern) return

    // B always starts from a brand new pattern instead of overwriting the
    // currently selected one.
    const previousIdx = appState.selectedPatternIdx
    const newIdx = appState.patterns.length
    const generated = await getCmd().recordTransaction('Generate pattern', async () => {
        const added = getCmd().addPattern()
        try {
            await getCmd().setSelectedPatternIdx(newIdx)
            getCmd().resetPage?.()
            emitPatternStructureChange()
            const autoGen = await getAutoGenerator()
            const pattern = await autoGen.generatePattern()
            if (pattern) return pattern
        } catch (err) {
            logger.warn('KeyboardShortcuts', 'pattern generation failed', err)
        }
        // leave no half-built pattern behind
        getCmd().removePattern?.(appState.patterns.indexOf(added))
        await getCmd().setSelectedPatternIdx(Math.min(previousIdx, appState.patterns.length - 1))
        return null
    })

    emitPatternStructureChange()
    if (!generated) {
        showToast('Pattern generation failed', 'error')
        return
    }
    showToast(`Pattern "${generated.name ?? 'pattern'}" generated`, 'success')
}

function toggleVus() {
    getCmd()?.toggleShowVus()
    showToast(appState.showVus ? 'VU meters on' : 'VU meters off', 'info')
}

function cycleColorScheme() {
    // the shell only exists in Cartoon
    if (usesShell()) return
    const current = normalizeColorScheme(soundRegistry.settings.colorScheme)
    const next = (current % COLOR_SCHEME_COUNT) + 1
    soundRegistry.settings.colorScheme = next
    playbackEvents.emit(EVENTS.COLOR_SCHEME_CHANGE, next)
    void getResourcesLoader()?.saveSettings?.()
    showToast(`Color scheme ${next}/${COLOR_SCHEME_COUNT}`, 'info')
}

function toggleStartStop() {
    getSeq().toggleStartStop()
}

function emitPatternStructureChange() {
    emitStructureChanged()
}

function saveCurrentPattern() {
    const pattern = appState.selectedPattern
    if (!pattern) {
        showToast('No pattern selected', 'info')
        return
    }
    const data = Exporter.export(pattern)
    downloadJson(data, `ordrumbox-${pattern.name ?? 'pattern'}.json`)
    showToast(`Pattern "${pattern.name ?? 'pattern'}" exported`, 'success')
}

function addNewPattern() {
    if (!getCmd()?.addPattern) return
    const newIdx = appState.patterns.length
    getCmd().addPattern()
    getCmd().setSelectedPatternIdx(newIdx)
    getCmd().resetPage?.()
    emitPatternStructureChange()
    showToast('Pattern added', 'success')
}

async function duplicateCurrentPattern() {
    const pattern = appState.selectedPattern
    if (!pattern || !getCmd()?.addPattern) return
    const clone = getCmd().addPattern((pattern.name ?? 'Pattern') + ' copy')
    Object.assign(clone, structuredClone(pattern))
    clone.name = (pattern.name ?? 'Pattern') + ' copy'
    // Object.assign copied the source id too — two patterns sharing one would
    // make arrangement references ambiguous.
    getCmd().refreshPatternId(clone)
    await getCmd().setSelectedPatternIdx(appState.patterns.length - 1)
    emitPatternStructureChange()
    showToast('Pattern duplicated', 'success')
}

function selectRandomPattern() {
    const patterns = appState.patterns ?? []
    const picked = pickRandom(patterns)
    if (!picked) {
        showToast('No pattern selected', 'info')
        return
    }
    const num = patterns.indexOf(picked)
    getCmd().setSelectedPatternIdx(num)
    showToast(`Pattern "${picked.name ?? num + 1}" selected`, 'success')
}

function selectRandomDrumkit() {
    const drumkits = soundRegistry.drumkitList ?? []
    const picked = pickRandom(drumkits)
    if (!picked) {
        showToast('No drumkit available', 'info')
        return
    }
    const num = drumkits.indexOf(picked)
    getCmd().setSelectedDrumkitIdx(num)
    showToast(`Drumkit "${picked.name ?? num + 1}" selected`, 'success')
}

const SYNTH_SOUND_MAP = {
    KICK: 'KICK_SYNTH',
    SNARE: 'SNARE_SYNTH',
    HAT: 'CHH_SYNTH',
    OHH: 'OHH_SYNTH',
    BASS: 'BASS_ANALOG',
    PERC: 'CROMAPERC_BELL',
    PIANO: 'PIANO_EPIANO',
    TOM: 'TOM_SYNTH',
}

async function convertToGeneratedSounds() {
    const selectedPattern = appState.selectedPattern
    if (!selectedPattern) {
        showToast('No pattern selected', 'info')
        return
    }

    if (Object.keys(soundRegistry.generatedSounds).length === 0) {
        try {
            await getResourcesLoader().loadGeneratedSounds()
        } catch (e) {
            logger.error('KeyboardShortcuts', 'Failed to load generated sounds', e)
            showToast('Failed to load generated sounds', 'error')
            return
        }
    }

    // A type with no patch of its own used to fall back to 'BASS_ANALOG' (so e.g. COWBELL
    // became a bass patch, silently), then to nothing at all (the track stayed on
    // its sample, so the action silently skipped it). Now it gets a RANDOM patch:
    // the track is converted either way, and the toast names what was random.
    const randomPicks = new Map()
    const generatedSoundKeys = Object.keys(soundRegistry.generatedSounds)
    const tracks = getTracksArray(selectedPattern)
    // One undo step for the whole pattern, not one per track.
    getCmd()?.recordTransaction('Convert tracks to generated sounds', () => {
        for (const track of tracks) {
            const type = detectTrackType(track.name)
            let synthKey = SYNTH_SOUND_MAP[type]
            if (!generatedSoundKeys.includes(synthKey)) {
                synthKey = pickRandomKey(soundRegistry.generatedSounds)
                if (synthKey) randomPicks.set(type || track.name, synthKey)
            }
            getCmd().updateTrack(
                track,
                {
                    useSoftSynth: true,
                    useAutoAssignSound: false,
                    synthSoundKey: synthKey ?? null,
                },
                { desc: `Synth on ${track.name}` },
            )
        }
    })

    getFlatNotes().applyFlatNotes(selectedPattern)
    getAudioEngine()?.invalidateCache()
    playbackEvents.emit(EVENTS.PATTERN_CHANGE)
    logger.info('KeyboardShortcuts', 'All tracks converted to generated sounds')
    if (randomPicks.size > 0) {
        const detail = [...randomPicks].map(([type, key]) => `${type}→${key}`).join(', ')
        showToast(`No synth patch for: ${detail} (random)`, 'info')
    } else {
        showToast('All tracks converted to generated sounds', 'success')
    }
}

function assignRandomSampleAllTracks() {
    const selectedPattern = appState.selectedPattern
    if (!selectedPattern) {
        showToast('No pattern selected', 'info')
        return
    }

    const allSounds = Object.keys(soundRegistry.sounds)
    if (allSounds.length === 0) {
        showToast('No samples loaded', 'error')
        return
    }

    const tracks = getTracksArray(selectedPattern)
    // One undo step for the whole pattern, not one per track.
    getCmd()?.recordTransaction('Random samples on all tracks', () => {
        for (const track of tracks) {
            getCmd().updateTrack(
                track,
                { useAutoAssignSound: false, useSoftSynth: false, sampleId: pickRandom(allSounds) },
                { desc: `Sample on ${track.name}` },
            )
        }
    })

    getFlatNotes().applyFlatNotes(selectedPattern)
    getAudioEngine()?.invalidateCache()
    playbackEvents.emit(EVENTS.PATTERN_CHANGE)
    showToast('Random samples assigned', 'success')
}

async function autoAssignAllTracks() {
    const selectedPattern = appState.selectedPattern
    if (!selectedPattern) {
        showToast('No pattern selected', 'info')
        return
    }

    const tracks = getTracksArray(selectedPattern)
    // One undo step for the whole pattern, not one per track. The service
    // assignment is inside the transaction so its sampleId writes are covered
    // by the same before/after snapshot.
    await getCmd()?.recordTransaction('Auto-assign all tracks', async () => {
        for (const track of tracks) {
            getCmd().updateTrack(
                track,
                { useAutoAssignSound: true, useSoftSynth: false },
                { desc: `Auto-assign on ${track.name}` },
            )
        }
        const autoAssign = await getAutoAssign()
        autoAssign.autoAssignSounds(selectedPattern)
    })

    getFlatNotes().applyFlatNotes(selectedPattern)
    getAudioEngine()?.invalidateCache()
    playbackEvents.emit(EVENTS.PATTERN_CHANGE)
    showToast('All tracks auto-assigned', 'success')
}

const PHYSICAL_KEYBOARD_SHORTCUTS = {
    KeyB: generatePattern,
    KeyC: cycleColorScheme,
    KeyF: selectRandomPattern,
    KeyG: selectRandomDrumkit,
    KeyH: convertToGeneratedSounds,
    KeyJ: autoAssignAllTracks,
    KeyK: assignRandomSampleAllTracks,
    KeyV: toggleVus,
    Space: toggleStartStop,
}

function getModShortcut(event) {
    if (!event.ctrlKey && !event.metaKey) return null
    const key = (event.key || '').toLowerCase()
    if (key === 's' || event.code === 'KeyS') return saveCurrentPattern
    if (key === 'n' || event.code === 'KeyN') return addNewPattern
    if (key === 'd' || event.code === 'KeyD') return duplicateCurrentPattern
    return null
}

function getKeyboardShortcut(code, key) {
    const muteTrackIdx = PHYSICAL_TRACK_MUTE_KEYS.indexOf(code)
    if (muteTrackIdx !== -1) {
        return () => toggleTrackMute(muteTrackIdx)
    }

    const previewTrackIdx = PHYSICAL_TRACK_PREVIEW_KEYS.indexOf(code)
    if (previewTrackIdx !== -1) {
        return () => previewTrack(previewTrackIdx)
    }

    if (code === 'Space' || key === ' ') {
        return PHYSICAL_KEYBOARD_SHORTCUTS.Space
    }

    return PHYSICAL_KEYBOARD_SHORTCUTS[code]
}

async function handleKeyboardShortcut(event) {
    if (isTextEntry(event.target)) return

    const modShortcut = getModShortcut(event)
    if (modShortcut) {
        event.preventDefault()
        await modShortcut()
        return
    }

    // Bare keys only: without this guard Ctrl+C (copy), Ctrl+V (paste)… would
    // also hit the physical-code map below — Ctrl+C would cycle the color
    // scheme while copying in the pattern grid.
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return
    }

    const shortcut = getKeyboardShortcut(event.code, event.key)
    if (!shortcut) {
        return
    }

    if (PHYSICAL_KEYS_PREVENTING_BROWSER_DEFAULT.has(event.code) || event.key === ' ') {
        event.preventDefault()
    }

    await shortcut()
}

/**
 * @param {object} deps
 * @param {() => import('./logic/commands/commander.js').default} deps.getCmd
 * @param {() => import('./logic/sequencer.js').default} deps.getSeq
 * @param {() => typeof import('./patterns/flat_notes.js')} [deps.getFlatNotes]
 * @param {() => import('./loader/resources_loader.js').default} [deps.getResourcesLoader]
 * @param {() => import('./audio/engine.js').default|null} [deps.getAudioEngine] - engine created at runtime
 * @param {() => Promise<import('./logic/services/auto_assign.js').default>} [deps.getAutoAssign]
 * @param {() => Promise<import('./logic/generators/auto_generator.js').default>} [deps.getAutoGenerator]
 * @param {(data: unknown, filename: string) => void} [deps.downloadJson]
 * @returns {void}
 */
export function initKeyboardShortcuts(deps) {
    getCmd = deps.getCmd
    getSeq = deps.getSeq
    getFlatNotes = deps.getFlatNotes ?? (() => null)
    getResourcesLoader = deps.getResourcesLoader ?? (() => null)
    getAudioEngine = deps.getAudioEngine ?? (() => null)
    getAutoAssign = deps.getAutoAssign
    getAutoGenerator = deps.getAutoGenerator
    downloadJson = deps.downloadJson
    document.addEventListener(
        'keydown',
        (event) => {
            void handleKeyboardShortcut(event)
        },
        false,
    )
}
