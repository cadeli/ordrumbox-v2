import { logger } from '../core/logger.js'
import { reportUserError } from '../core/notify.js'
import WorkletLoader from '../audio/worklets/worklet_loader.js'
import LFO_UI_SOURCE from '../audio/worklets/processors/lfo_ui_source.js'
import { LFO_MAP } from '../audio/lfo_engine.js'
import { computeLfoValue } from '../audio/math.js'

WorkletLoader.register('lfo-ui', LFO_UI_SOURCE)

export default class LfoUiBridge {
    #node = null
    #pending = new Map()
    #timers = new Map()
    #nextId = 1
    #fallback = false

    /** @param {AudioContext} audioCtx */
    constructor(audioCtx) {
        if (!audioCtx || !WorkletLoader.isSupported(audioCtx)) {
            this.#fallback = true
            return
        }
        this.#init(audioCtx).catch((err) => {
            logger.warn('LfoUiBridge', 'LFO worklet init failed, using JS fallback', err)
            this.#fallback = true
            this.#node = null
        })
    }

    /** @returns {boolean} */
    get fallback() {
        return this.#fallback
    }

    async #init(audioCtx) {
        await WorkletLoader.ensureLoaded(audioCtx)
        this.#node = WorkletLoader.createNode(audioCtx, 'lfo-ui', {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [1],
        })
        this.#node.port.onmessage = (e) => {
            const { id, vals } = e.data
            const resolve = this.#pending.get(id)
            if (resolve) {
                resolve(vals)
                this.#pending.delete(id)
            }
        }
    }

    /**
     * @param {import('../model/track_schema.js').Track} track
     * @param {number} tick
     * @param {number} tickCount
     * @returns {Promise<Record<string, number>>|Record<string, number>|null}
     */
    compute(track, tick, tickCount) {
        const lfos = {}
        for (const { lfoKey, resultKey } of LFO_MAP) {
            const lfo = track[lfoKey]
            if (lfo) lfos[resultKey] = lfo
        }
        if (Object.keys(lfos).length === 0) return null

        if (this.#fallback || !this.#node) {
            const values = {}
            for (const { lfoKey, resultKey } of LFO_MAP) {
                const lfo = track[lfoKey]
                values[resultKey] = lfo ? computeLfoValue(lfo, tick, tickCount, resultKey, null, 120) : 0
            }
            return values
        }

        // Without a timeout, a worklet that never answered left this promise
        // pending forever — the awaiting rAF loop simply stopped updating.
        return new Promise((resolve) => {
            const id = this.#nextId++
            const timeoutMs = 250
            let settled = false
            const settle = (values) => {
                if (settled) return
                settled = true
                clearTimeout(timer)
                this.#timers.delete(id)
                this.#pending.delete(id)
                resolve(values)
            }
            const timer = setTimeout(() => {
                reportUserError('LfoBridge.timeout', 'LFO meters stopped responding', {
                    cause: new Error(`lfo bridge request ${id} timed out after ${timeoutMs}ms`),
                })
                settle(null)
            }, timeoutMs)
            this.#timers.set(id, timer)
            this.#pending.set(id, settle)
            this.#node.port.postMessage({ id, lfos, tick, tickCount })
        })
    }

    /** @returns {void} */
    destroy() {
        if (this.#node) {
            this.#node.port.onmessage = null
            this.#node.disconnect()
            this.#node = null
        }
        for (const [, timer] of this.#timers) clearTimeout(timer)
        this.#timers.clear()
        for (const [, resolve] of this.#pending) resolve(null)
        this.#pending.clear()
    }
}
