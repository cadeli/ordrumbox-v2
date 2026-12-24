import { soundRegistry } from './sound_registry.js'

/**
 * Concrete type of every service held by the container, one typedef per key.
 * import() types give consumers real method signatures instead of any: a
 * contract error between engine, UI or persistence becomes a typecheck failure.
 *
 * @typedef {import('../logic/commands/commander.js').default} CmdService
 * @typedef {typeof import('../patterns/flat_notes.js')} FlatNotesService
 * @typedef {import('../logic/midi/midi_manager.js').default} MidiManagerService
 * @typedef {import('../loader/resources_loader.js').default} ResourcesLoaderService
 * @typedef {import('../logic/sequencer.js').default} SeqService
 * @typedef {import('../logic/generators/auto_generator.js').default} AutoGeneratorService
 * @typedef {import('../logic/services/auto_assign.js').default} AutoAssignService
 * @typedef {import('../audio/export/wav_exporter.js').default} WavExporterService
 * @typedef {import('../logic/midi/midi_exporter.js').default} MidiExporterService
 * @typedef {import('../logic/services/auto_mixer.js').default} AutoMixerService
 * @typedef {import('../logic/services/synth_breeder.js').default} SynthBreederService
 * @typedef {import('../audio/synth_level_meter.js').default} SynthLevelMeterService
 * @typedef {import('../audio/engine.js').default} AudioEngineService
 * @typedef {import('../logic/transport/transport.js').default} TransportService
 * @typedef {import('../logic/history_manager.js').default} HistoryService
 * @typedef {import('../logic/services/pattern_auto_gen.js').PatternAutoGen} PatternAutoGenService
 * @typedef {import('../logic/services/drumkit_service.js').DrumkitService} DrumkitServiceService
 * @typedef {import('../logic/services/song_service.js').SongService} SongServiceService
 * @typedef {import('../logic/services/demo_service.js').DemoService} DemoServiceService
 * @typedef {import('../logic/services/synth_preset_service.js').default} SynthPresetServiceService
 * @typedef {import('../logic/services/audio_import_service.js').default} AudioImportServiceService
 * @typedef {import('../logic/services/midi_import_service.js').default} MidiImportServiceService
 */

/**
 * Services built on first use, so their code is only downloaded then.
 * @type {Readonly<Record<string, (registry: ServiceRegistry) => Promise<object>>>}
 */
const LAZY_SERVICES = Object.freeze({
    autoGenerator: async (registry) => {
        const { default: AutoGenerator } = await import('../logic/generators/auto_generator.js')
        return new AutoGenerator({ registry })
    },
    autoAssign: async () => {
        const { default: AutoAssign } = await import('../logic/services/auto_assign.js')
        return new AutoAssign()
    },
    midiManager: async (registry) => {
        const { default: MidiManager } = await import('../logic/midi/midi_manager.js')
        return new MidiManager({ getSeq: () => registry.seq, getAudioCtx: () => registry.audioCtx })
    },
    wavExporter: async (registry) => {
        const { default: WavExporter } = await import('../audio/export/wav_exporter.js')
        return new WavExporter({ soundRegistry, getAutoGenerator: () => registry.getAutoGenerator() })
    },
    midiExporter: async () => {
        const { default: MidiExporter } = await import('../logic/midi/midi_exporter.js')
        return new MidiExporter()
    },
    autoMixer: async (registry) => {
        const [{ default: AutoMixer }, { default: SongStructure }] = await Promise.all([
            import('../logic/services/auto_mixer.js'),
            import('../logic/generators/song_structure.js'),
        ])
        return new AutoMixer({ registry, genreOf: SongStructure.resolveGenreFromTags })
    },
    synthBreeder: async (registry) => {
        const { default: SynthBreeder } = await import('../logic/services/synth_breeder.js')
        return new SynthBreeder({ registry })
    },
    synthLevelMeter: async () => {
        const { default: SynthLevelMeter } = await import('../audio/synth_level_meter.js')
        return new SynthLevelMeter()
    },
})

export class ServiceRegistry {
    static DEFAULTS = {
        cmd: null,
        flatNotes: null,
        midiManager: null,
        resourcesLoader: null,
        seq: null,
        autoGenerator: null,
        autoAssign: null,
        wavExporter: null,
        midiExporter: null,
        autoMixer: null,
        synthBreeder: null,
        synthLevelMeter: null,
        audioCtx: null,
        audioEngine: null,
        transport: null,
        history: null,
        patternAutoGen: null,
        drumkitService: null,
        songService: null,
        demoService: null,
        synthPresetService: null,
        audioImportService: null,
        midiImportService: null,
    }

    // Declared for TypeScript consumers (Object.assign is not modelled by tsc).
    /** @type {CmdService|null} */
    cmd
    /** @type {FlatNotesService|null} */
    flatNotes
    /** @type {MidiManagerService|null} */
    midiManager
    /** @type {ResourcesLoaderService|null} */
    resourcesLoader
    /** @type {SeqService|null} */
    seq
    /** @type {AutoGeneratorService|null} */
    autoGenerator
    /** @type {AutoAssignService|null} */
    autoAssign
    /** @type {WavExporterService|null} */
    wavExporter
    /** @type {MidiExporterService|null} */
    midiExporter
    /** @type {AutoMixerService|null} */
    autoMixer
    /** @type {SynthBreederService|null} */
    synthBreeder
    /** @type {SynthLevelMeterService|null} */
    synthLevelMeter
    /** @type {AudioContext|null} */
    audioCtx
    /** @type {AudioEngineService|null} */
    audioEngine
    /** @type {TransportService|null} */
    transport
    /** @type {HistoryService|null} */
    history
    /** @type {PatternAutoGenService|null} */
    patternAutoGen
    /** @type {DrumkitServiceService|null} */
    drumkitService
    /** @type {SongServiceService|null} */
    songService
    /** @type {DemoServiceService|null} */
    demoService
    /** @type {SynthPresetServiceService|null} */
    synthPresetService
    /** @type {AudioImportServiceService|null} */
    audioImportService
    /** @type {MidiImportServiceService|null} */
    midiImportService

    /**
     * Lazy services being built. Two callers that race (a double click on "Enable
     * MIDI") must share one instance: a second one would keep its own MIDI access,
     * and every note would fire twice.
     * @type {Map<string, Promise<object>>}
     */
    #pending = new Map()

    constructor() {
        Object.assign(this, ServiceRegistry.DEFAULTS)
    }

    /**
     * Assign a known service key. Throws on unknown keys so typos
     * cannot silently create non-resettable properties.
     * @param {string} key
     * @param {object} value
     * @returns {object}
     */
    register(key, value) {
        if (!(key in ServiceRegistry.DEFAULTS)) {
            throw new Error(`Unknown service key: ${key}`)
        }
        this[key] = value
        return value
    }

    reset() {
        Object.assign(this, ServiceRegistry.DEFAULTS)
    }

    /**
     * @param {string} key - a LAZY_SERVICES key
     * @returns {Promise<any>} the registered service, built on first use
     */
    async #lazy(key) {
        if (this[key]) return this[key]
        const inFlight = this.#pending.get(key)
        if (inFlight) return inFlight

        const build = LAZY_SERVICES[key](this).then((service) => (this[key] ??= service))
        this.#pending.set(key, build)
        try {
            return await build
        } finally {
            this.#pending.delete(key)
        }
    }

    /** @returns {Promise<AutoGeneratorService>} */
    getAutoGenerator() {
        return this.#lazy('autoGenerator')
    }

    /** @returns {Promise<AutoAssignService>} */
    getAutoAssign() {
        return this.#lazy('autoAssign')
    }

    /** @returns {Promise<MidiManagerService>} */
    getMidiManager() {
        return this.#lazy('midiManager')
    }

    /** @returns {Promise<WavExporterService>} */
    getWavExporter() {
        return this.#lazy('wavExporter')
    }

    /** @returns {Promise<MidiExporterService>} */
    getMidiExporter() {
        return this.#lazy('midiExporter')
    }

    /** @returns {Promise<AutoMixerService>} */
    getAutoMixer() {
        return this.#lazy('autoMixer')
    }

    /** @returns {Promise<SynthBreederService>} */
    getSynthBreeder() {
        return this.#lazy('synthBreeder')
    }

    /** @returns {Promise<SynthLevelMeterService>} */
    getSynthLevelMeter() {
        return this.#lazy('synthLevelMeter')
    }
}

/**
 * The single service container. Composition-root code (bootstrap) and the
 * transitional panel fallbacks read it through getServices(); tests may use the
 * `serviceRegistry` alias below until they migrate to constructor DI.
 * @type {ServiceRegistry}
 */
const services = new ServiceRegistry()

/** @returns {ServiceRegistry} the live service container */
export const getServices = () => services

/**
 * Transitional alias so the existing test suite keeps a familiar handle on the
 * container. Production code should prefer getServices() or the typed getters.
 */
export { services as serviceRegistry }

/**
 * Eagerly builds and assigns the startup services into the container, in the
 * right dependency order. This is the single composition root for the eager
 * services; call it once from the bootstrap.
 * @returns {Promise<ServiceRegistry>}
 */
export async function initServices() {
    const [
        { default: ResourcesLoader },
        { default: HistoryManager },
        { default: Commander },
        { default: Sequencer },
        flatNotesService,
    ] = await Promise.all([
        import('../loader/resources_loader.js'),
        import('../logic/history_manager.js'),
        import('../logic/commands/commander.js'),
        import('../logic/sequencer.js'),
        import('../patterns/flat_notes.js'),
    ])
    services.resourcesLoader = new ResourcesLoader({ serviceRegistry: services })
    services.history = new HistoryManager()
    services.cmd = new Commander({
        history: services.history,
        persistPatterns: () => services.resourcesLoader?.persistPatterns?.(),
        registry: services,
    })
    services.seq = new Sequencer({ serviceRegistry: services })
    services.flatNotes = flatNotesService

    const [
        { PatternAutoGen },
        { DrumkitService },
        { SongService },
        { DemoService },
        { default: AudioImportService },
        { default: MidiImportService },
        { default: SynthPresetService },
    ] = await Promise.all([
        import('../logic/services/pattern_auto_gen.js'),
        import('../logic/services/drumkit_service.js'),
        import('../logic/services/song_service.js'),
        import('../logic/services/demo_service.js'),
        import('../logic/services/audio_import_service.js'),
        import('../logic/services/midi_import_service.js'),
        import('../logic/services/synth_preset_service.js'),
    ])
    services.patternAutoGen = new PatternAutoGen(services)
    services.synthPresetService = new SynthPresetService(services)
    services.drumkitService = new DrumkitService(services)
    services.songService = new SongService(services)
    services.demoService = new DemoService(services)
    services.audioImportService = new AudioImportService({ registry: services })
    services.midiImportService = new MidiImportService({ registry: services })
    return services
}
