import LEVEL_WORKER_SOURCE from './worklets/processors/level_worker_source.js'
import { TABLE_WAVES } from './fx_values.js'
import { synthPatch } from './synth_patch.js'
import { getWavetable } from './wavetables.js'
import { logger } from '../core/logger.js'

/** Same note as the Rust app measures a preset on. */
const NOTE = { ratio: 1, velocity: 0.8, pan: 0, bpm: 120 }
/** What a note hits full velocity with, against NOTE. */
export const FULL_VELOCITY_GAIN = 1 / NOTE.velocity

/** Tells how loud synth presets play, away from the audio and the interface threads. */
export default class SynthLevelMeter {
    /** @type {Worker|null} */
    #worker = null
    #lastId = 0
    /** @type {Map<number, {resolve: (levels: number[]) => void, reject: (error: Error) => void}>} */
    #waiting = new Map()

    /**
     * @param {Array<Record<string, any>>} presets
     * @returns {Promise<number[]>} RMS level of the loudest 60 ms of each, 0 when silent
     */
    measure(presets) {
        const worker = (this.#worker ??= this.#start())
        const notes = presets.map((preset) => {
            const patch = synthPatch(preset, NOTE)
            const waves = [...new Set(patch.waves)].filter((wave) => TABLE_WAVES.includes(wave))
            return {
                patch,
                tables: waves.map((wave) => ({ index: TABLE_WAVES.indexOf(wave), cycles: getWavetable(wave) })),
            }
        })
        const id = ++this.#lastId
        return new Promise((resolve, reject) => {
            this.#waiting.set(id, { resolve, reject })
            worker.postMessage({ id, notes })
        })
    }

    #start() {
        const url = URL.createObjectURL(new Blob([LEVEL_WORKER_SOURCE], { type: 'application/javascript' }))
        const worker = new Worker(url)
        worker.onmessage = ({ data: { id, levels } }) => {
            // the worker has read its source by its first answer
            URL.revokeObjectURL(url)
            this.#waiting.get(id)?.resolve(levels)
            this.#waiting.delete(id)
        }
        worker.onerror = (event) => {
            logger.warn('SynthLevelMeter', 'measure failed', event.message)
            for (const { reject } of this.#waiting.values()) reject(new Error(event.message))
            this.#waiting.clear()
        }
        return worker
    }
}
