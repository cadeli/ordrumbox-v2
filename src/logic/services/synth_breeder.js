import { soundRegistry } from '../../state/sound_registry.js'
import { emitTrackChanged } from '../../state/event_bus.js'
import { cacheGeneratedSounds } from '../../cache/idb_cache.js'
import { reportUserError } from '../../core/notify.js'
import { breed } from '../../audio/synth_breeding.js'

/**
 * Breeds synth presets. A child heard takes the place of the preset it comes from, in
 * the running app only: `putBack()` restores the original, `save()` keeps the child under
 * a name of its own.
 */
export default class SynthBreeder {
    #registry
    /** The preset a child stands in for, as it came. @type {{key: string, sound: object}|null} */
    #home = null

    /** @param {{registry: import('../../state/service_loader.js').ServiceRegistry}} deps */
    constructor({ registry }) {
        this.#registry = registry
    }

    /** @param {Parameters<typeof breed>[0]} family @returns {Promise<Array<Record<string, any>>>} */
    async breed(family) {
        const meter = await this.#registry.getSynthLevelMeter()
        return breed(family, (presets) => meter.measure(presets))
    }

    /** Plays `sound` in place of preset `key`. @param {string} key @param {Record<string, any>} sound */
    standIn(key, sound) {
        if (this.#home?.key !== key) {
            this.putBack()
            this.#home = { key, sound: soundRegistry.generatedSounds[key] }
        }
        this.#set(key, structuredClone(sound))
    }

    /** The original preset plays again. */
    putBack() {
        if (!this.#home) return
        const { key, sound } = this.#home
        this.#home = null
        this.#set(key, sound)
    }

    /**
     * Stores `sound` as a new preset, which `track` plays from now on.
     * @param {import('../../model/track_schema.js').Track} track
     * @param {Record<string, any>} sound
     * @param {string} name what it is called, a number added when it is taken
     * @returns {string} the key of the new preset
     */
    save(track, sound, name) {
        this.putBack()
        const { generatedSounds } = soundRegistry
        let key = name
        for (let n = 1; key in generatedSounds; n++) key = `${name}_${n}`
        this.#set(key, structuredClone(sound))
        Promise.resolve(cacheGeneratedSounds(structuredClone(generatedSounds))).catch((err) => {
            reportUserError('SynthBreeder.save', 'The new sound is not being saved', { cause: err })
        })
        this.#registry.cmd.updateTrack(
            track,
            { useSoftSynth: true, useAutoAssignSound: false, synthSoundKey: key },
            { desc: `New sound on ${track.name}` },
        )
        emitTrackChanged(track)
        return key
    }

    #set(key, sound) {
        soundRegistry.generatedSounds[key] = sound
        this.#registry.audioEngine?.setGeneratedSounds(soundRegistry.generatedSounds)
    }
}
