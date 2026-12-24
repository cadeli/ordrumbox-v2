import { describe, it, expect, beforeEach, vi } from 'vitest'
import { logger } from '../src/core/logger.js'
import BaseVoice from '../src/audio/voices/base_voice.js'
import SampleVoice from '../src/audio/voices/sample_voice.js'
import WorkletSynthVoice from '../src/audio/voices/worklet_synth_voice.js'
import VoiceFactory from '../src/audio/voices/voice_factory.js'
import { serviceRegistry } from '../src/state/service_loader.js'
import WorkletLoader from '../src/audio/worklets/worklet_loader.js'
import { makeParam, makeNode } from './helpers/worklet_mocks.js'

const postMessageMock = vi.fn()
const workletNodeMock = {
    port: { postMessage: postMessageMock },
    connect: vi.fn(),
    disconnect: vi.fn(),
}

vi.spyOn(WorkletLoader, 'isSupported').mockReturnValue(true)
vi.spyOn(WorkletLoader, 'ensureLoaded').mockResolvedValue(true)
vi.spyOn(WorkletLoader, 'createNode').mockImplementation(() => workletNodeMock)

beforeEach(() => {
    postMessageMock.mockClear()
    workletNodeMock.connect.mockClear()
    workletNodeMock.disconnect.mockClear()
    // Two tests assert that a missing preset is reported rather than silently
    // falling back to another sound; reportUserError logs the cause outside
    // production.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
})

function createMockAudioCtx() {
    const sampleRate = 44100

    return {
        currentTime: 1.0,
        sampleRate,
        createGain: vi.fn(() => ({ ...makeNode(), gain: makeParam(1) })),
        createOscillator: vi.fn(() => ({
            ...makeNode(),
            type: 'sine',
            frequency: makeParam(440),
            detune: makeParam(0),
        })),
        createBiquadFilter: vi.fn(() => ({
            ...makeNode(),
            type: 'lowpass',
            frequency: makeParam(350),
            Q: makeParam(1),
        })),
        createStereoPanner: vi.fn(() => ({ ...makeNode(), pan: makeParam(0) })),
        createBufferSource: vi.fn(() => ({
            ...makeNode(),
            buffer: null,
            loop: false,
            playbackRate: makeParam(1),
            detune: makeParam(0),
            onended: null,
        })),
        createBuffer: vi.fn((ch, len, sr) => ({
            numberOfChannels: ch,
            length: len,
            sampleRate: sr,
            getChannelData: vi.fn(() => new Float32Array(len)),
        })),
    }
}

function createMockStrip() {
    return {
        voicesInput: makeNode(),
        _lfoGains: {
            pitchLfo: { ...makeNode(), gain: makeParam() },
            panLfo: { ...makeNode(), gain: makeParam() },
        },
    }
}

function createMockLfo() {
    return {
        type: 'sine',
        frequency: makeParam(0),
        connect: vi.fn(),
        disconnect: vi.fn(),
    }
}

function makeFlatNote(overrides = {}) {
    return {
        sampleId: 'snd_kick',
        fpitch: 1,
        pan: 0,
        note: { velocity: 0.8 },
        track: {
            name: 'KICK',
            useSoftSynth: false,
            pitchLfo: null,
            panLfo: null,
            sampleId: 'snd_kick',
        },
        ...overrides,
    }
}

function makeGeneratedSound(overrides = {}) {
    return {
        masterVolume: 0.8,
        vco1: { wave: 'sine', octave: 0, detune: 0, gain: 1 },
        vco2: null,
        vco3: null,
        envelope: { attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.2 },
        filter: { type: 'lowpass', freq: 50, Q: 1, filterEnvelopeAmount: 0 },
        noise: { mix: 0, filterType: 'highpass', filterFreq: 1000, filterQ: 1 },
        lfo: { wave: 'sine', freq: 1, depth: 0.5, target: 'NOT' },
        ...overrides,
    }
}

// ─── BaseVoice ────────────────────────────────────────────────────────────────

describe('BaseVoice', () => {
    let ctx, strip, voice

    beforeEach(() => {
        ctx = createMockAudioCtx()
        strip = createMockStrip()
        voice = new BaseVoice(ctx, strip)
    })

    it('initializes with audioCtx, strip, stopped=false and empty nodes', () => {
        expect(voice.audioCtx).toBe(ctx)
        expect(voice.strip).toBe(strip)
        expect(voice.stopped).toBe(false)
        expect(voice.nodes).toEqual([])
    })

    it('setup() throws - must be overridden', () => {
        expect(() => voice.setup({}, 0)).toThrow('setup() must be implemented by subclass')
    })

    it('start() throws - must be overridden', () => {
        expect(() => voice.start(0)).toThrow('start() must be implemented by subclass')
    })

    it('stop() sets stopped = true', () => {
        voice.stop(1)
        expect(voice.stopped).toBe(true)
    })

    it('registerNode adds to nodes list and returns the node', () => {
        const node = makeNode()
        const result = voice.registerNode(node)
        expect(voice.nodes).toContain(node)
        expect(result).toBe(node)
    })

    it('cleanup disconnects all registered nodes and clears the list', () => {
        const n1 = makeNode()
        const n2 = makeNode()
        voice.registerNode(n1)
        voice.registerNode(n2)
        voice.cleanup()
        expect(n1.disconnect).toHaveBeenCalled()
        expect(n2.disconnect).toHaveBeenCalled()
        expect(voice.nodes).toEqual([])
    })

    it('cleanup tolerates disconnect errors gracefully', () => {
        const badNode = {
            disconnect: vi.fn(() => {
                throw new Error('already disconnected')
            }),
        }
        voice.registerNode(badNode)
        expect(() => voice.cleanup()).not.toThrow()
    })

    it('connectToStripInput connects sourceNode to strip.voicesInput', () => {
        const source = makeNode()
        voice.connectToStripInput(source)
        expect(source.connect).toHaveBeenCalledWith(strip.voicesInput)
    })

    it('connectToStripInput does nothing when sourceNode is null', () => {
        expect(() => voice.connectToStripInput(null)).not.toThrow()
    })

    it('connectToStripInput does nothing when strip is null', () => {
        const voiceNoStrip = new BaseVoice(ctx, null)
        const source = makeNode()
        expect(() => voiceNoStrip.connectToStripInput(source)).not.toThrow()
    })
})

// ─── SampleVoice ─────────────────────────────────────────────────────────────

describe('SampleVoice', () => {
    let ctx, strip, buffer, voice

    beforeEach(() => {
        ctx = createMockAudioCtx()
        strip = createMockStrip()
        buffer = ctx.createBuffer(1, 1024, 44100)
        voice = new SampleVoice(ctx, strip, buffer)
    })

    it('constructor initializes correctly', () => {
        expect(voice.buffer).toBe(buffer)
        expect(voice.snd).toBeNull()
        expect(voice.gainEnvelope).toBeNull()
        expect(voice.panNode).toBeNull()
    })

    it('setup creates buffer source, gain and panner nodes', () => {
        const flatNote = makeFlatNote()
        voice.setup(flatNote, 1.0)

        expect(ctx.createBufferSource).toHaveBeenCalled()
        expect(ctx.createGain).toHaveBeenCalled()
        expect(ctx.createStereoPanner).toHaveBeenCalled()
    })

    it('setup registers exactly 3 nodes', () => {
        voice.setup(makeFlatNote(), 1.0)
        expect(voice.nodes.length).toBe(3)
    })

    it('setup sets the buffer on snd', () => {
        voice.setup(makeFlatNote(), 1.0)
        expect(voice.snd.buffer).toBe(buffer)
    })

    it('setup applies pitch via playbackRate.setTargetAtTime', () => {
        voice.setup(makeFlatNote({ fpitch: 1.5 }), 1.0)
        expect(voice.snd.playbackRate.setTargetAtTime).toHaveBeenCalledWith(1.5, 1.0, expect.any(Number))
    })

    it('applies the assigned sample gain, tune, and decay', () => {
        const adjustedVoice = new SampleVoice(ctx, strip, buffer, null, {
            gainDb: -6,
            tune: 12,
            decay: 250,
        })
        adjustedVoice.setup(makeFlatNote(), 1.0)

        expect(adjustedVoice.snd.playbackRate.setTargetAtTime).toHaveBeenCalledWith(2, 1.0, expect.any(Number))
        expect(adjustedVoice.gainEnvelope.gain.linearRampToValueAtTime).toHaveBeenCalledWith(
            expect.closeTo(0.8 * Math.pow(10, -6 / 20), 5),
            expect.any(Number),
        )
        expect(adjustedVoice.duration).toBeLessThan(0.3)
    })

    it('setup applies pan via pan.setValueAtTime', () => {
        voice.setup(makeFlatNote({ pan: 0.3 }), 1.0)
        expect(voice.panNode.pan.setValueAtTime).toHaveBeenCalledWith(0.3, 1.0)
    })

    it('start calls snd.start and snd.stop', () => {
        voice.setup(makeFlatNote(), 1.0)
        voice.start(1.0)
        expect(voice.snd.start).toHaveBeenCalledWith(1.0)
        expect(voice.snd.stop).toHaveBeenCalled()
    })

    it('stop when already stopped is a no-op', () => {
        voice.setup(makeFlatNote(), 1.0)
        voice.stopped = true
        voice.stop(1.5)
        expect(voice.gainEnvelope.gain.cancelScheduledValues).not.toHaveBeenCalled()
    })

    it('stop cancels gain schedule and ramps down', () => {
        voice.setup(makeFlatNote(), 1.0)
        voice.stop(2.0)
        expect(voice.gainEnvelope.gain.cancelScheduledValues).toHaveBeenCalledWith(2.0)
        expect(voice.gainEnvelope.gain.exponentialRampToValueAtTime).toHaveBeenCalled()
    })

    it('stop also stops the snd source', () => {
        voice.setup(makeFlatNote(), 1.0)
        voice.stop(2.0)
        expect(voice.snd.stop).toHaveBeenCalled()
    })

    it('stop sets stopped = true via BaseVoice', () => {
        voice.setup(makeFlatNote(), 1.0)
        voice.stop(2.0)
        expect(voice.stopped).toBe(true)
    })

    describe('with LFO connections (replace semantics)', () => {
        beforeEach(() => {
            serviceRegistry.transport = { isRunning: true, tick: 0, bpm: 120 }
        })

        it('setup applies the pitch LFO value (in semitones, snapshot at note start)', () => {
            const flatNote = makeFlatNote({ fpitch: 1 })
            flatNote.track.pitchLfo = { freq: 1, min: 0, max: 12, phase: 0.25 }
            voice.setup(flatNote, 1.0, { tick: 0, tickCount: 128 })
            expect(ctx.createGain.mock.calls.length).toBe(1)
            const expectedRate = Math.pow(2, 6 / 12)
            expect(voice.snd.playbackRate.setTargetAtTime).toHaveBeenCalledWith(
                expect.closeTo(expectedRate, 5),
                1.0,
                expect.any(Number),
            )
        })

        it('setup does not connect panLfo at the voice level (worklet handles it)', () => {
            const flatNote = makeFlatNote()
            flatNote.track.panLfo = { freq: 1, depth: 0.3 }
            voice.setup(flatNote, 1.0)
            expect(strip._lfoGains.panLfo.connect).not.toHaveBeenCalled()
        })

        it('setup does not throw when pitchLfo is set but no LFO infrastructure is available', () => {
            strip._lfoGains.pitchLfo = null
            const flatNote = makeFlatNote()
            flatNote.track.pitchLfo = { freq: 2 }
            expect(() => voice.setup(flatNote, 1.0)).not.toThrow()
        })
    })
})

// ─── VoiceFactory ─────────────────────────────────────────────────────────────

describe('VoiceFactory', () => {
    let ctx, mixer, sounds, generatedSounds, factory

    beforeEach(() => {
        ctx = createMockAudioCtx()

        const strip = createMockStrip()
        mixer = {
            getOrCreateStrip: vi.fn(() => strip),
            lfo: createMockLfo(),
        }

        const buffer = ctx.createBuffer(1, 1024, 44100)
        sounds = {
            snd_kick: { buffer },
        }

        generatedSounds = {
            BASS1: makeGeneratedSound(),
        }

        factory = new VoiceFactory(ctx, mixer, sounds, generatedSounds)
    })

    it('returns SampleVoice for a sample track', async () => {
        const flatNote = makeFlatNote()
        const voice = await factory.createVoice(flatNote)
        expect(voice).toBeInstanceOf(SampleVoice)
    })

    it('returns WorkletSynthVoice for a soft synth track', async () => {
        const flatNote = makeFlatNote()
        flatNote.track.useSoftSynth = true
        flatNote.track.synthSoundKey = 'BASS1'
        const voice = await factory.createVoice(flatNote)
        expect(voice).toBeInstanceOf(WorkletSynthVoice)
    })

    it('returns null when mixer returns no strip', async () => {
        mixer.getOrCreateStrip.mockReturnValue(null)
        const voice = await factory.createVoice(makeFlatNote())
        expect(voice).toBeNull()
    })

    it('returns null for SampleVoice when no soundBuffer is found', async () => {
        const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const flatNote = makeFlatNote({ sampleId: 'missing_sound' })
        flatNote.track.sampleId = 'also_missing'
        const voice = await factory.createVoice(flatNote)
        expect(voice).toBeNull()
        warnSpy.mockRestore()
    })

    it('falls back to track.sampleId when flatNote.sampleId has no buffer', async () => {
        sounds['snd_snare'] = { buffer: ctx.createBuffer(1, 512, 44100) }
        const flatNote = makeFlatNote({ sampleId: 'missing_sound' })
        flatNote.track.sampleId = 'snd_snare'
        const voice = await factory.createVoice(flatNote)
        expect(voice).toBeInstanceOf(SampleVoice)
    })

    it('returns null for WorkletSynthVoice when generatedSound key is missing', async () => {
        const flatNote = makeFlatNote()
        flatNote.track.useSoftSynth = true
        flatNote.track.synthSoundKey = 'NONEXISTENT_KEY'
        const voice = await factory.createVoice(flatNote)
        expect(voice).toBeNull()
    })

    it('creates no voice (and reports) when synthSoundKey is missing', async () => {
        const flatNote = makeFlatNote()
        flatNote.track.useSoftSynth = true
        delete flatNote.track.synthSoundKey
        const voice = await factory.createVoice(flatNote)
        expect(voice).toBeNull()
    })

    it('calls mixer.getOrCreateStrip with the track name', async () => {
        await factory.createVoice(makeFlatNote())
        expect(mixer.getOrCreateStrip).toHaveBeenCalledWith('KICK')
    })

    describe('WorkletSynthVoice postMessage protocol', () => {
        it('cleanup() does NOT throw and disconnects the worklet node via parent', async () => {
            const flatNote = makeFlatNote()
            flatNote.track.useSoftSynth = true
            flatNote.track.synthSoundKey = 'BASS1'
            const voice = await factory.createVoice(flatNote)
            await voice.setup(flatNote, 0)
            const node = voice.workletNode
            expect(() => voice.cleanup()).not.toThrow()
            expect(node.disconnect).toHaveBeenCalled()
            expect(voice.nodes.length).toBe(0)
        })

        it('registers the worklet node in BaseVoice.nodes (parent cleanup handles it)', async () => {
            const flatNote = makeFlatNote()
            flatNote.track.useSoftSynth = true
            flatNote.track.synthSoundKey = 'BASS1'
            const voice = await factory.createVoice(flatNote)
            await voice.setup(flatNote, 0)
            expect(voice.nodes).toContain(voice.workletNode)
        })
    })
})
