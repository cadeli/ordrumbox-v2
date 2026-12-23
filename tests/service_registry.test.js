import { describe, it, expect, beforeEach } from 'vitest'

describe('ServiceRegistry', () => {
    let ServiceRegistry, serviceRegistry

    beforeEach(async () => {
        const mod = await import('../src/state/service_loader.js')
        ServiceRegistry = mod.ServiceRegistry
        serviceRegistry = mod.serviceRegistry
        serviceRegistry.reset()
    })

    it('constructor sets all defaults to null', () => {
        const reg = new ServiceRegistry()
        expect(reg.cmd).toBeNull()
        expect(reg.flatNotes).toBeNull()
        expect(reg.midiManager).toBeNull()
        expect(reg.resourcesLoader).toBeNull()
        expect(reg.seq).toBeNull()
        expect(reg.autoGenerator).toBeNull()
        expect(reg.autoAssign).toBeNull()
        expect(reg.wavExporter).toBeNull()
        expect(reg.audioCtx).toBeNull()
        expect(reg.audioEngine).toBeNull()
        expect(reg.transport).toBeNull()
    })

    it('reset restores defaults', () => {
        serviceRegistry.cmd = { mock: true }
        serviceRegistry.audioCtx = { mock: true }
        serviceRegistry.reset()
        expect(serviceRegistry.cmd).toBeNull()
        expect(serviceRegistry.audioCtx).toBeNull()
    })

    it('all default keys are present', () => {
        const keys = Object.keys(ServiceRegistry.DEFAULTS)
        expect(keys).toContain('cmd')
        expect(keys).toContain('flatNotes')
        expect(keys).toContain('midiManager')
        expect(keys).toContain('resourcesLoader')
        expect(keys).toContain('seq')
        expect(keys).toContain('autoGenerator')
        expect(keys).toContain('autoAssign')
        expect(keys).toContain('wavExporter')
        expect(keys).toContain('audioCtx')
        expect(keys).toContain('audioEngine')
        expect(keys).toContain('transport')
        expect(keys).not.toContain('exportLoopsCount')
    })

    it('register assigns a known key and rejects unknown keys', () => {
        const value = { ok: true }
        expect(serviceRegistry.register('cmd', value)).toBe(value)
        expect(serviceRegistry.cmd).toBe(value)
        expect(() => serviceRegistry.register('cmdd', value)).toThrow(/Unknown service key/)
        expect(serviceRegistry).not.toHaveProperty('cmdd')
    })

    it('reset does not leak properties from previous state', () => {
        serviceRegistry.cmd = { a: 1 }
        serviceRegistry.reset()
        expect(serviceRegistry.cmd).toBeNull()
        expect(serviceRegistry).not.toHaveProperty('extraProp')
    })
})

describe('lazyService', () => {
    let serviceRegistry

    beforeEach(async () => {
        const mod = await import('../src/state/service_loader.js')
        serviceRegistry = mod.serviceRegistry
        serviceRegistry.reset()
    })

    it.each([
        ['getAutoAssign', 'autoAssign'],
        ['getAutoGenerator', 'autoGenerator'],
        ['getMidiManager', 'midiManager'],
        ['getWavExporter', 'wavExporter'],
    ])('%s() builds the service once and registers it', async (getter, key) => {
        const first = await serviceRegistry[getter]()
        expect(first).toBeTruthy()
        expect(serviceRegistry[key]).toBe(first)
        expect(await serviceRegistry[getter]()).toBe(first)
    })

    it('returns the service already registered', async () => {
        const mine = { reused: true }
        serviceRegistry.autoAssign = mine
        expect(await serviceRegistry.getAutoAssign()).toBe(mine)
    })
})
