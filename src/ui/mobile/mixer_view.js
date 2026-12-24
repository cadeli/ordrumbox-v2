// The mixing desk: eight channels on two floors, a track each, whose fader sets its level or what it sends to a
// shared effect, and a button that mixes everything by itself.

import { playbackEvents, emitTrackChanged } from '../../state/event_bus.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { MASTER_BUS_DEFAULTS, RETURNS_DEFAULTS, TRACK_COUNT } from '../../core/constants.js'
import { EVENTS } from '../../core/events.js'
import { clamp } from '../../core/numbers.js'
import { SATURATION_TYPES_IDX } from '../../audio/strip.js'
import { OrKnob } from '../components/or_knob.js'
import {
    addTrackSelect,
    button,
    card,
    el,
    face,
    hueOf,
    panText,
    percent,
    selectedTrack,
    setOptions,
    setPressed,
    slotsSignature,
    trackSlots,
} from './mobile_dom.js'

const amount = { min: 0, max: 1, step: 0.01, format: percent }

/** What the faders set, and the controls of the effect they feed. */
const MODES = {
    level: { label: 'Level', key: 'velocity' },
    echo: {
        label: 'Echo',
        key: 'echoSend',
        knobs: [
            { key: 'echoBeats', label: 'Time', min: 0.25, max: 2, step: 0.25, format: (v) => `${v}b` },
            { key: 'echoFeedback', label: 'Repeats', ...amount, max: 0.95 },
            { key: 'echoTone', label: 'Tone', ...amount },
            { key: 'echoLevel', label: 'Level', ...amount },
        ],
    },
    reverb: {
        label: 'Reverb',
        key: 'reverbSend',
        knobs: [
            { key: 'reverbRoom', label: 'Size', ...amount },
            { key: 'reverbDamping', label: 'Damp', ...amount },
            { key: 'reverbSpring', label: 'Spring', ...amount },
            { key: 'reverbLevel', label: 'Level', ...amount },
        ],
    },
    saturation: {
        label: 'Satur.',
        key: 'saturationSend',
        knobs: [
            { key: 'satDrive', label: 'Drive', ...amount },
            { key: 'satLevel', label: 'Level', ...amount },
        ],
    },
}
const FADER_STEP = 0.01
const MASTER_MAX = 2
const SAVE_DELAY = 400
/** A full-scale sine has an RMS level of 0.7: the meter fills up a little under it. */
const METER_GAIN = 2

export default class MixerView {
    #shell
    #modes
    #desk
    #cards = {}
    /** @type {Map<string, OrKnob>} */
    #returnKnobs = new Map()
    #satType
    #master
    #mode = 'level'
    #signature = ''
    /** @type {ReturnType<typeof trackSlots>} */
    #slots = []
    #more
    /** Place of the first channel among the tracks shown. */
    #from = 0
    /** @type {OrKnob[]} */
    #pans = []
    #saveTimer = 0

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
    }

    createDOM() {
        const shell = this.#shell
        this.#modes = el(
            'div',
            { className: 'mb-choices mb-modes', role: 'group', ariaLabel: 'What the faders set' },
            Object.entries(MODES).map(([mode, { label }]) => button(label, { dataset: { mode } })),
        )
        this.#desk = el('div', { className: 'mb-desk' })
        this.#more = button('', { className: 'mb-key mb-more' })

        const mix = button('✨ Mix it for me', { className: 'mb-big' })
        this.#master = new OrKnob({
            ...{ key: 'mb-master', label: 'Volume', min: 0, max: MASTER_MAX, step: 0.01, value: 1 },
            ...{ defaultValue: MASTER_BUS_DEFAULTS.volume, format: percent },
            onChange: (volume) => {
                const mixer = shell.registry.audioEngine?.mixer
                if (mixer?.busWorklet) mixer.setMasterBus({ master: volume })
                // the output panel saves it
                playbackEvents.emit(EVENTS.MASTER_VOLUME_CHANGE, volume)
            },
        })
        this.#cards.level = card('Master', [el('div', { className: 'mb-row' }, [this.#master.createElement(), mix])])
        for (const [mode, { label, knobs }] of Object.entries(MODES)) {
            if (!knobs) continue
            const elements = knobs.map((config) => {
                const knob = new OrKnob({
                    ...config,
                    value: RETURNS_DEFAULTS[config.key],
                    onChange: (value) => this.#setReturn(config.key, value),
                })
                this.#returnKnobs.set(config.key, knob)
                return knob.createElement()
            })
            if (mode === 'saturation') {
                this.#satType = el('select', { ariaLabel: 'Kind of saturation' })
                setOptions(
                    this.#satType,
                    Object.keys(SATURATION_TYPES_IDX).map((value) => ({ value, label: value })),
                    RETURNS_DEFAULTS.satType,
                )
                shell.listen(this.#satType, 'change', () => this.#setReturn('satType', this.#satType.value))
                elements.push(this.#satType)
            }
            const title = `${label === 'Satur.' ? 'Saturation' : label}, shared by all tracks`
            this.#cards[mode] = card(title, [el('div', { className: 'mb-row' }, elements)])
        }

        shell.listen(this.#modes, 'click', ({ target }) => {
            const key = /** @type {HTMLElement} */ (target).closest('button')
            if (!key) return
            this.#mode = key.dataset.mode
            this.sync()
        })
        shell.listen(mix, 'click', async () => {
            const autoMixer = await shell.registry.getAutoMixer()
            await autoMixer.mixSelectedPattern()
        })
        shell.listen(this.#desk, 'click', (event) => {
            const key = /** @type {HTMLElement|null} */ (event.target.closest('[data-switch]'))
            if (!key) return
            const what = key.dataset.switch
            this.#set(Number(key.dataset.track), { [what]: !selectedTrack().tracks[key.dataset.track][what] })
        })
        shell.listen(this.#more, 'click', () => {
            this.#from = this.#nextFrom(trackSlots().length)
            this.sync()
        })
        shell.listen(this.#desk, 'pointerdown', (event) => this.#onFader(event))
        shell.listen(this.#desk, 'keydown', (event) => this.#onFaderKey(event))
        return el('div', {}, [this.#modes, ...Object.values(this.#cards), this.#desk, this.#more])
    }

    sync() {
        const all = trackSlots()
        if (this.#from >= all.length) this.#from = 0
        this.#slots = all.slice(this.#from, this.#from + TRACK_COUNT)
        this.#more.hidden = all.length <= TRACK_COUNT
        const next = this.#nextFrom(all.length)
        this.#more.textContent = `Tracks ${next + 1} to ${Math.min(next + TRACK_COUNT, all.length)} ▸`
        const signature = slotsSignature(this.#slots)
        if (signature !== this.#signature) {
            this.#signature = signature
            for (const pan of this.#pans) pan.destroy()
            this.#pans = []
            this.#desk.replaceChildren(
                ...this.#slots.map((slot) => (slot ? this.#channel(slot) : addTrackSelect('mb-free'))),
            )
        }
        for (const key of this.#modes.children) setPressed(key, key.dataset.mode === this.#mode)
        for (const [mode, element] of Object.entries(this.#cards)) element.hidden = mode !== this.#mode

        const returns = { ...RETURNS_DEFAULTS, ...soundRegistry.settings.returns }
        for (const [key, knob] of this.#returnKnobs) if (!knob.isAdjusting) knob.setValue(returns[key])
        this.#satType.value = returns.satType
        if (!this.#master.isAdjusting) this.#master.setValue(this.#shell.master?.volume ?? MASTER_BUS_DEFAULTS.volume)

        const { key, label } = MODES[this.#mode]
        ;[...this.#desk.children].forEach((channel, i) => {
            if (!this.#slots[i]) return
            const { track } = this.#slots[i]
            const value = track[key] ?? 0
            const fader = /** @type {HTMLElement} */ (channel.querySelector('.mb-fader'))
            fader.style.setProperty('--value', String(value))
            fader.setAttribute('aria-valuenow', percent(value))
            fader.setAttribute('aria-label', `${label} of ${track.name}`)
            channel.querySelector('.mb-fader-value').textContent = percent(value)
            channel.classList.toggle('is-muted', Boolean(track.mute))
            setPressed(channel.querySelector('[data-switch="mute"]'), Boolean(track.mute))
            setPressed(channel.querySelector('[data-switch="solo"]'), Boolean(track.solo))
            if (!this.#pans[i].isAdjusting) this.#pans[i].setValue(track.pan ?? 0)
        })
    }

    frame() {
        ;[...this.#desk.children].forEach((channel, i) => {
            const slot = this.#slots[i]
            const level = this.#shell.isRunning && slot ? this.#shell.levelOf(slot.track.name) : 0
            channel.style.setProperty('--meter', String(Math.min(1, level * METER_GAIN).toFixed(3)))
        })
    }

    /** The first track of the other page, for a pattern with more tracks than channels. */
    #nextFrom(slotCount) {
        const next = this.#from + TRACK_COUNT
        return next < slotCount ? next : 0
    }

    #channel({ track: { name }, trackIdx: i }) {
        const dataset = { track: String(i) }
        const pan = new OrKnob({
            ...{ key: `mb-pan-${i}`, label: 'Pan', min: -1, max: 1, step: 0.01, value: 0, defaultValue: 0 },
            format: panText,
            onChange: (value) => this.#set(i, { pan: value }, true),
        })
        this.#pans.push(pan)
        const fader = el('div', {
            className: 'mb-fader',
            role: 'slider',
            tabIndex: 0,
            dataset,
            aria: { valuemin: 0, valuemax: 100, orientation: 'vertical' },
        })
        fader.append(el('i', { className: 'mb-meter' }), el('i', { className: 'mb-fader-cap' }))
        const key = (label, what) =>
            button(label, { className: 'mb-key', dataset: { ...dataset, switch: what }, ariaLabel: `${what} ${name}` })
        return el('div', { className: 'mb-channel', dataset: { hue: hueOf(i) } }, [
            el('div', { className: 'mb-channel-name' }, [face(name), el('span', { textContent: name })]),
            fader,
            el('div', { className: 'mb-channel-side' }, [
                el('output', { className: 'mb-fader-value' }),
                pan.createElement(),
                key('M', 'mute'),
                key('S', 'solo'),
            ]),
        ])
    }

    #set(trackIdx, updates, coalesce = false) {
        const track = selectedTrack().tracks[trackIdx]
        if (!track) return
        const [key] = Object.keys(updates)
        this.#shell.cmd.updateTrack(track, updates, { desc: `${key} on ${track.name}`, coalesce })
        emitTrackChanged(track)
    }

    #onFader(event) {
        const fader = /** @type {HTMLElement|null} */ (event.target.closest('.mb-fader'))
        if (!fader) return
        const trackIdx = Number(fader.dataset.track)
        const { key } = MODES[this.#mode]
        const from = selectedTrack().tracks[trackIdx]?.[key] ?? 0
        const { clientY, pointerId } = event
        fader.setPointerCapture?.(pointerId)
        // from where the finger lands: a touch alone never makes a level jump
        const move = (e) => {
            const value = clamp(from + (clientY - e.clientY) / fader.clientHeight, 0, 1)
            this.#set(trackIdx, { [key]: Math.round(value / FADER_STEP) * FADER_STEP }, true)
        }
        const gesture = new AbortController()
        const { signal } = gesture
        fader.addEventListener('pointermove', move, { signal })
        for (const type of ['pointerup', 'pointercancel']) {
            fader.addEventListener(type, () => gesture.abort(), { signal })
        }
    }

    #onFaderKey(event) {
        const fader = /** @type {HTMLElement|null} */ (event.target.closest('.mb-fader'))
        const way = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[event.key]
        if (!fader || !way) return
        event.preventDefault()
        event.stopPropagation()
        const { key } = MODES[this.#mode]
        const from = selectedTrack().tracks[fader.dataset.track]?.[key] ?? 0
        this.#set(Number(fader.dataset.track), { [key]: clamp(from + way * 5 * FADER_STEP, 0, 1) }, true)
    }

    #setReturn(key, value) {
        soundRegistry.settings.returns = { ...RETURNS_DEFAULTS, ...soundRegistry.settings.returns, [key]: value }
        this.#shell.registry.audioEngine?.mixer?.setReturns({ [key]: value })
        clearTimeout(this.#saveTimer)
        this.#saveTimer = window.setTimeout(() => void this.#shell.registry.resourcesLoader?.saveSettings(), SAVE_DELAY)
    }
}
