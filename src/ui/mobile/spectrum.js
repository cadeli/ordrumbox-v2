// The spectrum of what is heard, in colored bars: a band under the views of a wide
// screen, a light veil over the bottom of them on a phone.

import { el } from '../components/view_dom.js'

const LOWEST_HZ = 40
const HIGHEST_HZ = 16_000
/** Room of a bar, its gap included, in CSS pixels. */
const BAR_ROOM = 14
const GAP = 3
const MAX_BARS = 96
/** What a bar keeps of its height at each frame once the sound has gone. */
const FALL = 0.88
const STILL = 0.004
const COLORS = ['red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'blue', 'violet', 'purple', 'pink']

export default class Spectrum {
    /** @type {HTMLCanvasElement} */
    #canvas
    #getAnalyserData
    #heights = new Float32Array(MAX_BARS)
    #width = 0
    #height = 0
    /** @type {string[]} */
    #colors = []

    /** @param {() => {analyser: AnalyserNode, gFftData: Uint8Array<ArrayBuffer>}|null|undefined} getAnalyserData */
    constructor(getAnalyserData) {
        this.#getAnalyserData = getAnalyserData
    }

    createDOM() {
        this.#canvas = el('canvas', { className: 'mb-spectrum', aria: { hidden: true } })
        return this.#canvas
    }

    /** Takes the size the canvas has now; a frame never measures the page. */
    resize() {
        const { clientWidth, clientHeight } = this.#canvas
        const density = Math.min(2, window.devicePixelRatio || 1)
        this.#width = clientWidth
        this.#height = clientHeight
        this.#canvas.width = clientWidth * density
        this.#canvas.height = clientHeight * density
        this.#canvas.getContext('2d')?.scale(density, density)
        const style = getComputedStyle(this.#canvas)
        this.#colors = COLORS.map((name) => style.getPropertyValue(`--${name}`).trim())
    }

    /**
     * Draws one frame.
     * @param {boolean} isRunning
     * @returns {boolean} whether a bar still moves
     */
    draw(isRunning) {
        const context = this.#canvas.getContext('2d')
        const count = Math.min(MAX_BARS, Math.floor(this.#width / BAR_ROOM))
        if (!context || count < 1) return false
        const data = isRunning ? this.#getAnalyserData() : null
        if (data) data.analyser.getByteFrequencyData(data.gFftData)

        const room = this.#width / count
        let isMoving = false
        context.clearRect(0, 0, this.#width, this.#height)
        // a plain loop: it runs at each frame
        for (let i = 0; i < count; i++) {
            const height = Math.max(data ? this.#levelAt(data, i, count) : 0, this.#heights[i] * FALL)
            this.#heights[i] = height < STILL ? 0 : height
            if (this.#heights[i] === 0) continue
            isMoving = true
            const tall = this.#heights[i] * this.#height
            context.fillStyle = this.#colors[Math.floor((i / count) * COLORS.length)]
            context.fillRect(i * room + GAP / 2, this.#height - tall, room - GAP, tall)
        }
        return isMoving
    }

    /** Level of a bar, 0 to 1: the loudest bin of its band, the bands being even to the ear. */
    #levelAt({ analyser, gFftData }, i, count) {
        const binHz = analyser.context.sampleRate / analyser.fftSize
        const hzAt = (n) => LOWEST_HZ * (HIGHEST_HZ / LOWEST_HZ) ** (n / count)
        const from = Math.min(gFftData.length - 1, Math.round(hzAt(i) / binHz))
        const to = Math.min(gFftData.length, Math.max(from + 1, Math.round(hzAt(i + 1) / binHz)))
        let level = 0
        for (let bin = from; bin < to; bin++) if (gFftData[bin] > level) level = gFftData[bin]
        return level / 255
    }
}
