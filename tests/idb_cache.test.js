import { describe, it, expect, vi, beforeEach } from 'vitest'

function createMockIDB() {
    const stores = {}

    function ensureStore(name) {
        if (!stores[name]) stores[name] = {}
        return stores[name]
    }

    function createDb() {
        const db = {
            close: vi.fn(),
            get objectStoreNames() {
                return Object.keys(stores)
            },
            transaction: (storeName, _mode) => {
                const store = ensureStore(storeName)
                let pendingOps = 0
                const tx = {
                    oncomplete: null,
                    objectStore: () => ({
                        get: (key) => {
                            const req = { result: undefined, onsuccess: null, onerror: null }
                            pendingOps++
                            queueMicrotask(() => {
                                req.result = store[key]
                                req.onsuccess?.()
                                if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                            })
                            return req
                        },
                        put: (value, key) => {
                            const req = { onsuccess: null, onerror: null }
                            pendingOps++
                            queueMicrotask(() => {
                                store[key] = value
                                req.onsuccess?.()
                                if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                            })
                            return req
                        },
                        delete: (key) => {
                            const req = { onsuccess: null, onerror: null }
                            pendingOps++
                            queueMicrotask(() => {
                                delete store[key]
                                req.onsuccess?.()
                                if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                            })
                            return req
                        },
                        getAllKeys: () => {
                            const req = { result: [], onsuccess: null, onerror: null }
                            pendingOps++
                            queueMicrotask(() => {
                                req.result = Object.keys(store)
                                req.onsuccess?.()
                                if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                            })
                            return req
                        },
                        getAll: () => {
                            const req = { result: [], onsuccess: null, onerror: null }
                            pendingOps++
                            queueMicrotask(() => {
                                req.result = Object.values(store)
                                req.onsuccess?.()
                                if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                            })
                            return req
                        },
                        clear: () => {
                            const req = { onsuccess: null, onerror: null }
                            pendingOps++
                            queueMicrotask(() => {
                                for (const k in store) delete store[k]
                                req.onsuccess?.()
                                if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                            })
                            return req
                        },
                        openCursor: () => {
                            const req = { result: null, onsuccess: null, onerror: null }
                            const keys = Object.keys(store)
                            let idx = 0
                            pendingOps++
                            const fire = () => {
                                if (idx < keys.length) {
                                    const key = keys[idx]
                                    req.result = {
                                        key,
                                        value: store[key],
                                        continue: () => {
                                            idx++
                                            queueMicrotask(fire)
                                        },
                                    }
                                } else {
                                    req.result = null
                                }
                                req.onsuccess?.()
                                if (!keys.length) {
                                    if (--pendingOps === 0 && tx.oncomplete) queueMicrotask(() => tx.oncomplete?.())
                                }
                            }
                            queueMicrotask(fire)
                            return req
                        },
                    }),
                }
                return tx
            },
        }
        return db
    }

    return {
        open: () => {
            const req = { result: null, onsuccess: null, onerror: null }
            queueMicrotask(() => {
                req.result = createDb()
                req.onsuccess?.()
            })
            return req
        },
    }
}

describe('IDB Cache', () => {
    let cache

    beforeEach(async () => {
        // The shared IDB connection is module state: reset so every test talks
        // to this test's indexedDB mock instead of the previous one's.
        vi.resetModules()
        globalThis.indexedDB = createMockIDB()
        Object.defineProperty(globalThis, 'navigator', {
            value: { storage: { estimate: vi.fn() } },
            writable: true,
            configurable: true,
        })
        cache = await import('../src/cache/idb_cache.js')
    })

    it('caches and retrieves patterns', async () => {
        const data = { patterns: [{ name: 'test' }], infos: { name: 'Test' } }
        await cache.cachePatterns(data)
        const result = await cache.getCachedPatterns()
        expect(result).toEqual(data)
    })

    it('getCachedPatterns returns null when empty', async () => {
        const result = await cache.getCachedPatterns()
        expect(result).toBeNull()
    })

    it('caches and retrieves drumkits', async () => {
        const data = { kick: { name: 'Kick', instruments: [] } }
        await cache.cacheDrumkits(data)
        const result = await cache.getCachedDrumkits()
        expect(result).toEqual(data)
    })

    it('getCachedDrumkits returns null when empty', async () => {
        const result = await cache.getCachedDrumkits()
        expect(result).toBeNull()
    })

    it('caches and retrieves samples', async () => {
        const buf = new ArrayBuffer(1024)
        await cache.cacheSample('kick.wav', buf)
        const result = await cache.getCachedSample('kick.wav')
        expect(result).toBe(buf)
    })

    it('getCachedSample returns null when empty', async () => {
        const result = await cache.getCachedSample('nonexistent.wav')
        expect(result).toBeNull()
    })

    it('clearAllCache clears all cache stores', async () => {
        await cache.cachePatterns({ patterns: [] })
        await cache.cacheDrumkits({ kick: {} })
        await cache.cacheSample('a.wav', new ArrayBuffer(100))
        await cache.clearAllCache()
        expect(await cache.getCachedPatterns()).toBeNull()
        expect(await cache.getCachedDrumkits()).toBeNull()
        expect(await cache.getCachedSample('a.wav')).toBeNull()
    })

    it('getCachedPatterns returns unwrapped data', async () => {
        await cache.cachePatterns({ patterns: [1, 2] })
        const result = await cache.getCachedPatterns()
        expect(result).toEqual({ patterns: [1, 2] })
        expect(result.savedAt).toBeUndefined()
    })

    it('getCachedSample returns unwrapped ArrayBuffer', async () => {
        const buf = new ArrayBuffer(512)
        await cache.cacheSample('test.wav', buf)
        const result = await cache.getCachedSample('test.wav')
        expect(result).toBe(buf)
        expect(result.savedAt).toBeUndefined()
    })

    // ── User data never expires ─────────────────────────────────────

    it('keeps what the user stored, whatever its age and the app version that wrote it', async () => {
        const { idbPut } = await import('../src/core/idb.js')
        const { ASSETS_REVISION } = await import('../src/core/constants.js')
        const entry = (data) => ({ data, savedAt: 0, version: '0.0.1', assetsRevision: ASSETS_REVISION })
        await idbPut('patterns', 'song_data', entry('patterns'))
        await idbPut('drumkits', 'drumkits_data', entry('kits'))
        await idbPut('samples', 'my_kick.wav', entry('sample'))
        await idbPut('generated_sounds', 'generated_sounds_data', entry('presets'))

        expect(await cache.getCachedPatterns()).toBe('patterns')
        expect(await cache.getCachedDrumkits()).toBe('kits')
        expect(await cache.getCachedSample('my_kick.wav')).toBe('sample')
        // presets of another version are read apart, to be merged with the shipped ones
        expect(await cache.getCachedGeneratedSounds()).toBeNull()
        expect(await cache.getCachedGeneratedSounds({ anyVersion: true })).toBe('presets')
    })

    it('drops kits and shipped samples of an older assets revision, never imported ones', async () => {
        const { APP_VERSION, ASSETS_REVISION } = await import('../src/core/constants.js')
        const { idbPut } = await import('../src/core/idb.js')
        const entry = (data) => ({
            data,
            savedAt: Date.now(),
            version: APP_VERSION,
            assetsRevision: ASSETS_REVISION - 1,
        })
        await idbPut('drumkits', 'drumkits_data', entry([{ name: 'mine' }]))
        await idbPut('samples', 'electro/kick.wav', entry('shipped'))
        await idbPut('samples', 'my_kick.wav', entry('imported'))
        await idbPut('samples', 'electro/snare.wav', { ...entry('replaced'), isUserSample: true })

        expect(await cache.getCachedDrumkits()).toBeNull()
        expect(await cache.getCachedDrumkits({ anyRevision: true })).toEqual([{ name: 'mine' }])
        expect(await cache.getCachedSample('electro/kick.wav')).toBeNull()
        expect(await cache.getCachedSample('my_kick.wav')).toBe('imported')
        expect(await cache.getCachedSample('electro/snare.wav')).toBe('replaced')
    })

    it('wrapWithMeta includes version field', async () => {
        await cache.cachePatterns({ versioned: true })
        const db = await new Promise((resolve) => {
            const req = globalThis.indexedDB.open('ordrumbox')
            req.onsuccess = () => resolve(req.result)
        })
        const tx = db.transaction('patterns', 'readonly')
        const raw = await new Promise((resolve) => {
            const req = tx.objectStore('patterns').get('song_data')
            req.onsuccess = () => resolve(req.result)
        })
        db.close()

        expect(raw).toHaveProperty('version')
        expect(raw).toHaveProperty('store', 'patterns')
        expect(typeof raw.size).toBe('number')
        expect(typeof raw.savedAt).toBe('number')
    })

    it('cachePatterns rethrows when idbPut fails', async () => {
        const idb = await import('../src/core/idb.js')
        const spy = vi.spyOn(idb, 'idbPut').mockRejectedValueOnce(new Error('quota exceeded'))
        // vi.resetModules() in beforeEach gives idb_cache a fresh logger instance
        const { logger: freshLogger } = await import('../src/core/logger.js')
        const warnSpy = vi.spyOn(freshLogger, 'warn').mockImplementation(() => {})
        await expect(cache.cachePatterns({ patterns: [] })).rejects.toThrow('quota exceeded')
        expect(warnSpy).toHaveBeenCalledWith('IdbCache', 'Failed to cache patterns', expect.any(Error))
        spy.mockRestore()
        warnSpy.mockRestore()
    })
})
