// The synth settings of the Sound view: the front panel of the Rust app, named after the
// instrument of the preset. The wave of its first oscillator and how it is played, then its filter.

import { OSC_WAVES } from '../../audio/fx_values.js'
import { FRONT_WAVE, PRESET_OCTAVE, frontValue, frontWave } from '../../audio/front_panel.js'
import { getLfoWaveformValue } from '../../audio/math.js'
import { SYNTH_PARAM_META } from '../../audio/synth_params.js'
import { waveShape } from '../../audio/wavetables.js'
import { toFiniteNumber } from '../../core/numbers.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { OrKnob } from '../components/or_knob.js'
import { fmtVal } from '../track_editor/track_editor_constants.js'
import { button, card, el, setOptions } from './mobile_dom.js'

const twoDecimals = (v) => v.toFixed(2)
const PLAY = [
    { key: PRESET_OCTAVE, label: 'Octave', min: -2, max: 2, value: 0, format: (v) => (v > 0 ? `+${v}` : String(v)) },
    { key: 'voice.glide', label: 'Glide', value: 0, format: (v) => `${v.toFixed(2)}s` },
    { key: 'voice.accent', label: 'Accent', value: 0, format: twoDecimals },
]
const FILTER = [
    { key: 'filter.freq', label: 'Cutoff', value: 1000, format: (v) => fmtVal('filterFreq', v) },
    { key: 'filter.Q', label: 'Q', value: 0.7, format: twoDecimals },
    { key: 'filterEnv.filterEnvelopeAmount', label: 'Env', value: 0, format: twoDecimals },
    { key: 'filterEnv.decay', label: 'Decay', value: 0.2, format: (v) => `${v.toFixed(2)}s` },
    { key: 'filter.drive', label: 'Sat', value: 0, format: twoDecimals },
]
const UNTAGGED = 'SYNTH'

/** The picture of a wave: two cycles, in a box of 100 by 40. */
const CYCLES = 2
const POINTS = 96

/** @param {string} wave @param {number} width */
function wavePath(wave, width) {
    const points = Array.from({ length: POINTS + 1 }, (_, i) => {
        const at = (i / POINTS) * CYCLES
        const level = wave === 'random' ? getLfoWaveformValue(at * 3, 4) : waveShape(wave, at % 1, width)
        return `${((i / POINTS) * 100).toFixed(1)},${(20 - level * 16).toFixed(1)}`
    })
    return `M${points.join('L')}`
}

export default class SynthCard {
    #shell
    #hear
    #card
    #title
    #wave
    #curve
    #waveName
    #key = ''
    #drawn = ''
    /** @type {Map<string, OrKnob>} */
    #knobs = new Map()

    /**
     * @param {import('./mobile_shell.js').default} shell
     * @param {() => void} hear plays the sound just changed
     */
    constructor(shell, hear) {
        this.#shell = shell
        this.#hear = hear
    }

    createDOM() {
        this.#wave = el('select', { ariaLabel: 'Wave' })
        setOptions(
            this.#wave,
            OSC_WAVES.map((value) => ({ value, label: value })),
            OSC_WAVES[0],
        )
        const picture = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
        picture.setAttribute('viewBox', '0 0 100 40')
        picture.setAttribute('preserveAspectRatio', 'none')
        picture.setAttribute('aria-hidden', 'true')
        this.#curve = document.createElementNS('http://www.w3.org/2000/svg', 'path')
        picture.append(this.#curve)
        this.#waveName = el('span', { className: 'ne-val' })
        const previous = button('◀', { className: 'mb-key', ariaLabel: 'Previous wave' })
        const next = button('▶', { className: 'mb-key', ariaLabel: 'Next wave' })
        const screen = el('div', { className: 'mb-wave' }, [
            el('div', { className: 'mb-wave-row' }, [
                previous,
                el('div', { className: 'mb-wave-screen' }, [picture, this.#wave]),
                next,
            ]),
            el('span', { className: 'or-knob-label', textContent: 'Wave' }),
            this.#waveName,
        ])

        const shell = this.#shell
        const step = (way) => {
            const at = OSC_WAVES.indexOf(this.#wave.value) + way
            this.#set(FRONT_WAVE, OSC_WAVES[(at + OSC_WAVES.length) % OSC_WAVES.length], 'Wave')
        }
        shell.listen(previous, 'click', () => step(-1))
        shell.listen(next, 'click', () => step(1))
        shell.listen(this.#wave, 'change', () => this.#set(FRONT_WAVE, this.#wave.value, 'Wave'))

        this.#card = card(UNTAGGED, [
            el('div', { className: 'mb-row mb-synth-row' }, [screen, ...PLAY.map((config) => this.#knob(config))]),
            el(
                'div',
                { className: 'mb-row mb-synth-row' },
                FILTER.map((config) => this.#knob(config)),
            ),
        ])
        this.#card.classList.add('mb-synth')
        this.#title = this.#card.querySelector('h2')
        return this.#card
    }

    /** @param {{key: string, label: string}} config */
    #knob(config) {
        const { min, max, step, scale } = SYNTH_PARAM_META[config.key]
        const knob = new OrKnob({
            ...{ min, max, step, scale },
            ...config,
            onChange: (value) => this.#set(config.key, value, config.label),
        })
        this.#knobs.set(config.key, knob)
        return knob.createElement()
    }

    /** @param {import('../../model/track_schema.js').Track|null} track */
    sync(track) {
        const key = track?.useSoftSynth ? track.synthSoundKey : ''
        const preset = soundRegistry.generatedSounds[key]
        this.#key = preset ? key : ''
        this.#card.hidden = !preset
        if (!preset) return
        this.#title.textContent = (preset.instrument || UNTAGGED).toUpperCase()
        for (const [path, knob] of this.#knobs) {
            if (!knob.isAdjusting) knob.setValue(frontValue(preset, path))
        }
        this.#showWave(preset)
    }

    #showWave(preset) {
        const wave = frontWave(preset)
        const width = toFiniteNumber(preset.vco1?.width, 0.5)
        if (document.activeElement !== this.#wave) this.#wave.value = wave
        if (this.#drawn === `${wave}:${width}`) return
        this.#drawn = `${wave}:${width}`
        this.#waveName.textContent = wave
        this.#curve.setAttribute('d', wavePath(wave, width))
    }

    /** @param {string} path @param {number|string} value @param {string} label */
    #set(path, value, label) {
        if (!this.#key) return
        this.#shell.registry.synthPresetService.set(this.#key, path, value, label)
        if (path === FRONT_WAVE) this.#showWave(soundRegistry.generatedSounds[this.#key])
        this.#hear()
    }
}
