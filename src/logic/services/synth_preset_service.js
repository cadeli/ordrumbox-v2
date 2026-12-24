import { soundRegistry } from '../../state/sound_registry.js'
import { cacheGeneratedSounds } from '../../cache/idb_cache.js'
import DeferredSave from '../../core/deferred_save.js'
import { reportUserError } from '../../core/notify.js'
import { withFrontValue } from '../../audio/front_panel.js'

/** Changes that follow each other sooner than this are saved together, in ms. */
const SAVE_DELAY_MS = 200

/** Edits the synth presets in place: every track that plays one hears the change. */
export default class SynthPresetService {
    #registry
    #saving = new DeferredSave(() => this.#save(), SAVE_DELAY_MS)

    /** @param {import('../../state/service_loader.js').ServiceRegistry} registry */
    constructor(registry) {
        this.#registry = registry
    }

    /**
     * Changes one setting of a preset, the drag of a knob being one undo step.
     * @param {string} key the preset
     * @param {string} path the setting, as in SYNTH_PARAM_META
     * @param {number|string} value
     * @param {string} label the name of the setting, for the undo report
     */
    set(key, path, value, label) {
        const before = soundRegistry.generatedSounds[key]
        if (!before) return
        const after = withFrontValue(before, path, value)
        this.#put(key, after)
        this.#registry.cmd.record({
            desc: `${label} on ${key.replaceAll('_', ' ')}`,
            coalesceKey: `synth:${key}:${path}`,
            params: { preset: key, [label]: value },
            execute: () => this.#put(key, after),
            undo: () => this.#put(key, before),
        })
    }

    /** @param {string} key @param {Record<string, any>} sound */
    #put(key, sound) {
        soundRegistry.generatedSounds[key] = sound
        this.#registry.audioEngine?.setGeneratedSounds(soundRegistry.generatedSounds)
        this.#saving.schedule()
    }

    async #save() {
        try {
            await cacheGeneratedSounds(structuredClone(soundRegistry.generatedSounds))
        } catch (err) {
            reportUserError('SynthPresetService.save', 'Synth preset changes are not being saved', { cause: err })
        }
    }
}
