import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { emitTrackChanged, playbackEvents } from '../../state/event_bus.js'
import { getTracksArray } from '../../core/tracks.js'
import { autoMix, sampleLoudness } from '../auto_mix.js'
import { FULL_VELOCITY_GAIN } from '../../audio/synth_level_meter.js'
import { logger } from '../../core/logger.js'

/** Mixes the selected pattern by itself, in one undo step. */
export default class AutoMixer {
    #registry
    #genreOf

    /**
     * @param {object} deps
     * @param {import('../../state/service_loader.js').ServiceRegistry} deps.registry
     * @param {(tags: any) => string|null} deps.genreOf the style that the tags of a pattern name
     */
    constructor({ registry, genreOf }) {
        this.#registry = registry
        this.#genreOf = genreOf
    }

    /** @returns {Promise<boolean>} whether there was something to mix */
    async mixSelectedPattern() {
        const pattern = appState.selectedPattern
        const tracks = getTracksArray(pattern ?? {})
        if (tracks.length === 0) return false
        const loudness = await this.#measure(tracks)
        const mix = autoMix(tracks, {
            genre: pattern._autoGenGenre ?? this.#genreOf(pattern.tags),
            loudnessOf: (track) => loudness.get(track),
        })
        const { cmd } = this.#registry
        cmd.recordTransaction('Automatic mix', () => {
            tracks.forEach((track, i) => cmd.updateTrack(track, mix[i]))
        })
        playbackEvents.batch(() => tracks.forEach((track) => emitTrackChanged(track)))
        return true
    }

    /** @returns {Promise<Map<object, number>>} how loud the sound of each track is, when it is known */
    async #measure(tracks) {
        const loudness = new Map()
        const synths = tracks.filter(
            (track) => track.useSoftSynth && soundRegistry.generatedSounds[track.synthSoundKey],
        )
        for (const track of tracks) {
            const sound = track.useSoftSynth ? null : soundRegistry.sounds[track.sampleId]
            if (sound?.buffer) loudness.set(track, sampleLoudness(sound.buffer) * 10 ** ((sound.gainDb ?? 0) / 20))
        }
        if (synths.length === 0) return loudness
        try {
            const meter = await this.#registry.getSynthLevelMeter()
            const levels = await meter.measure(
                synths.map((track) => soundRegistry.generatedSounds[track.synthSoundKey]),
            )
            synths.forEach((track, i) => loudness.set(track, levels[i] * FULL_VELOCITY_GAIN))
        } catch (err) {
            // the mix still works, from the instruments alone
            logger.warn('AutoMixer', 'synth levels unknown', err)
        }
        return loudness
    }
}
