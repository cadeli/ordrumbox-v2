import { soundRegistry } from '../../state/sound_registry.js'

/** What a kit stores about one of its sounds. @param {import('../../state/sound_registry.js').SoundEntry} sound */
const kitEntryOf = (sound) => ({
    url: sound.url,
    displayName: sound.displayName,
    key: sound.key,
    rootMidi: sound.rootMidi ?? null,
    peakDb: sound.peakDb ?? null,
    decay: sound.decay ?? null,
    gainDb: sound.gainDb ?? 0,
    tune: sound.tune ?? 0,
})

export class DrumkitService {
    #registry

    /**
     * @param {object} registry - service container
     */
    constructor(registry) {
        this.#registry = registry
    }

    /** @param {string} name */
    #findKit(name) {
        return soundRegistry.drumkitList.find((kit) => kit.name === name)
    }

    /**
     * Copies the settings of the loaded sounds back into the entries of their kit, which
     * is what gets stored, then saves the kits. Every edit of a kit ends here.
     * @param {...string} kitNames the kits that changed
     */
    #saveKits(...kitNames) {
        for (const name of kitNames) {
            const kit = this.#findKit(name)
            if (!kit) continue
            kit.isEdited = true
            kit.instruments = (kit.instruments ?? []).map((entry) => {
                const sound = soundRegistry.sounds[entry.url]
                return sound ? { ...entry, ...kitEntryOf(sound), url: entry.url } : entry
            })
        }
        this.#registry.resourcesLoader?.persistDrumkits?.()
    }

    /** Saves the settings (gain, tune, decay) of one sound with its kit. @param {string} soundKey */
    saveSound(soundKey) {
        const kitName = soundRegistry.sounds[soundKey]?.kitName
        if (kitName) this.#saveKits(kitName)
    }
}
