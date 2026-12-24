import { soundRegistry } from '../../state/sound_registry.js'
import { emitTrackChanged } from '../../state/event_bus.js'
import { cacheGeneratedSounds } from '../../cache/idb_cache.js'
import { reportUserError } from '../../core/notify.js'
import { breed } from '../../audio/synth_breeding.js'

/**
 * Breeds synth presets. A child heard takes the place of the preset it comes from for the
 * audio engine only: the presets of the user, which are saved and undone, never hold it.
 * `putBack()` has the preset play again, `save()` keeps the child under a name of its own.
 */
export default class SynthBreeder {
    #registry
    /** What plays while a child stands in. @type {Record<string, any>|null} */
    #standingIn = null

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
        this.#standingIn = { ...soundRegistry.generatedSounds, [key]: structuredClone(sound) }
        this.#play()
    }

    /** The presets to play: an audio engine made after `standIn()` starts with them. */
    get playedPresets() {
        return this.#standingIn ?? soundRegistry.generatedSounds
    }

    /** The preset of the user plays again. */
    putBack() {
        if (!this.#standingIn) return
        this.#standingIn = null
        this.#play()
    }

    /**
     * Stores `sound` as a new preset, which `track` plays from now on.
     * @param {import('../../model/track_schema.js').Track} track
     * @param {Record<string, any>} sound
     * @param {string} name what it is called, a number added when it is taken
     * @returns {string} the key of the new preset
     */
    save(track, sound, name) {
        const { generatedSounds } = soundRegistry
        let key = name
        for (let n = 1; key in generatedSounds; n++) key = `${name}_${n}`
        generatedSounds[key] = structuredClone(sound)
        this.#standingIn = null
        this.#play()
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

    #play() {
        this.#registry.audioEngine?.setGeneratedSounds(this.playedPresets)
    }
}
