// The sound of a track with the few controls that matter: what plays, how it is played,
// one filter, and what it sends to the shared effects.

import { appState } from '../../state/app_state.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { emitStructureChanged, emitTrackChanged } from '../../state/event_bus.js'
import { pickRandom } from '../../core/random.js'
import { baseTrackName } from '../../core/tracks.js'
import { TRACK_VALUE_RANGES } from '../../model/track_schema.js'
import { OrKnob } from '../components/or_knob.js'
import { KNOB_PROPS, fmtVal } from '../components/track_params.js'
import { getCurrentInstrumentId, getCurrentSoundUrl, getSamplesForInstrument } from '../components/sound_queries.js'
import {
    INSTRUMENTS,
    button,
    card,
    el,
    panText,
    percent,
    selectedTrack,
    setOptions,
    setPressed,
} from '../components/view_dom.js'
import { presetChoices, presetsLike } from './preset_choices.js'
import SynthCard from './synth_card.js'
import TrackChips from './track_chips.js'

const FILTERS = { allpass: 'Off', lowpass: 'Low', bandpass: 'Band', highpass: 'High' }
/** Where a filter just turned on lets the sound through: at its own default nothing would. */
const AUDIBLE_CUTOFF = { lowpass: 2500, bandpass: 1200, highpass: 300 }
const SENDS = { echoSend: 'Echo', reverbSend: 'Reverb', saturationSend: 'Satur.' }
const DEFAULT_DECAY = 5000
/** A synth setting being turned is heard at most this often, in ms. */
const HEAR_EVERY = 160
/** How the value of each control reads, a percentage when it is not here. */
const FORMATS = {
    pan: panText,
    pitch: (v) => String(fmtVal('pitch', v)),
    decay: (v) => `${(v / 1000).toFixed(1)}s`,
}

export default class SoundView {
    #shell
    #chips
    #body
    #source
    #choice
    #filters
    #instrument
    #synth
    #heardAt = 0
    /** @type {Map<string, OrKnob>} */
    #knobs = new Map()

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
        this.#chips = new TrackChips(shell)
        this.#synth = new SynthCard(shell, () => {
            const now = performance.now()
            if (now - this.#heardAt < HEAR_EVERY) return
            this.#heardAt = now
            this.#hear()
        })
    }

    createDOM() {
        const shell = this.#shell
        this.#source = el('div', { className: 'mb-choices', role: 'group', ariaLabel: 'What plays' }, [
            button('Sample', { dataset: { source: 'sample' } }),
            button('Synth', { dataset: { source: 'synth' } }),
        ])
        this.#choice = el('select', { ariaLabel: 'Sound' })
        const previous = button('◀', { className: 'mb-key', ariaLabel: 'Previous sound' })
        const next = button('▶', { className: 'mb-key', ariaLabel: 'Next sound' })
        const dice = button('🎲', { className: 'mb-key', ariaLabel: 'Surprise me' })

        const row = (keys) =>
            el(
                'div',
                { className: 'mb-row' },
                keys.map((key) => this.#knobs.get(key).createElement()),
            )
        for (const { key, label, min, max, step, scale } of KNOB_PROPS) {
            this.#addKnob({ key, label, min, max, step, scale, format: FORMATS[key] ?? percent })
        }
        this.#addKnob({
            key: 'filterFreq',
            label: 'Freq',
            step: 1,
            scale: 'log',
            format: (v) => fmtVal('filterFreq', v),
        })
        this.#addKnob({ key: 'filterQ', label: 'Q', step: 0.01, format: (v) => v.toFixed(1) })
        for (const [key, label] of Object.entries(SENDS)) this.#addKnob({ key, label, step: 0.01, format: percent })

        this.#filters = el(
            'div',
            { className: 'mb-choices', role: 'group', ariaLabel: 'Filter' },
            Object.entries(FILTERS).map(([type, label]) => button(label, { dataset: { type } })),
        )
        this.#instrument = el('select', { ariaLabel: 'Instrument' })
        const empty = button('Empty this slot', { className: 'mb-key mb-danger' })

        shell.listen(this.#source, 'click', ({ target }) => {
            const key = /** @type {HTMLElement} */ (target).closest('button')
            if (key) void this.#setSource(key.dataset.source)
        })
        shell.listen(this.#choice, 'change', () => void this.#choose(this.#choice.value))
        shell.listen(previous, 'click', () => void this.#chooseNext(-1))
        shell.listen(next, 'click', () => void this.#chooseNext(1))
        shell.listen(dice, 'click', () => void this.#surprise())
        shell.listen(this.#filters, 'click', ({ target }) => {
            const key = /** @type {HTMLElement} */ (target).closest('button')
            if (key) this.#setFilter(key.dataset.type)
        })
        shell.listen(this.#instrument, 'change', () => void this.#changeInstrument(this.#instrument.value))
        shell.listen(empty, 'click', () => {
            const { trackIdx } = selectedTrack()
            shell.cmd.removeTrack(shell.pattern, trackIdx)
            emitStructureChanged()
        })

        this.#body = el('div', { className: 'mb-stack' }, [
            card('Sound', [this.#source, el('div', { className: 'mb-row' }, [previous, this.#choice, next, dice])]),
            this.#synth.createDOM(),
            card('Play', [row(['velocity', 'pan', 'pitch', 'decay'])]),
            card('Filter', [
                el('div', { className: 'mb-row' }, [
                    this.#filters,
                    ...['filterFreq', 'filterQ'].map((k) => this.#knobs.get(k).createElement()),
                ]),
            ]),
            card('Shared effects', [row(Object.keys(SENDS))]),
            card('Instrument', [el('div', { className: 'mb-row' }, [this.#instrument, empty])]),
        ])
        return el('div', {}, [this.#chips.createDOM(), this.#body])
    }

    #addKnob(config) {
        const range = TRACK_VALUE_RANGES[config.key] ?? {}
        const knob = new OrKnob({ ...config, ...range, onChange: (value) => this.#set(config.key, value) })
        this.#knobs.set(config.key, knob)
    }

    /** What the queries of sound_queries.js read. */
    #context() {
        return /** @type {any} */ ({ track: selectedTrack().track, soundRegistry, appState })
    }

    /** @returns {Array<{value: string, label: string}>} the samples of the same instrument, the kit's first */
    #samples() {
        const context = this.#context()
        const keys = new Set(soundRegistry.drumkitList.flatMap((kit) => kit.instruments.map(({ key }) => key)))
        const instrument = getCurrentInstrumentId(context, [...keys], keys)
        return getSamplesForInstrument(context, instrument).map(({ url, kitName, displayName }) => ({
            value: url,
            label: [kitName, displayName ?? url].filter(Boolean).join(' / '),
        }))
    }

    sync() {
        this.#chips.sync()
        const { track } = selectedTrack()
        this.#body.hidden = !track
        if (!track) return
        const isSynth = Boolean(track.useSoftSynth)
        this.#synth.sync(track)
        for (const key of this.#source.children) setPressed(key, (key.dataset.source === 'synth') === isSynth)
        if (document.activeElement !== this.#choice) {
            if (isSynth) setOptions(this.#choice, presetChoices(track.name), track.synthSoundKey ?? '')
            else setOptions(this.#choice, this.#samples(), getCurrentSoundUrl(this.#context()))
        }
        if (document.activeElement !== this.#instrument) {
            // a name given by hand is an instrument of its own
            const name = baseTrackName(track.name)
            const names = INSTRUMENTS.includes(name) ? INSTRUMENTS : [name, ...INSTRUMENTS]
            setOptions(
                this.#instrument,
                names.map((value) => ({ value, label: value })),
                name,
            )
        }
        const values = { ...track, decay: soundRegistry.sounds[track.sampleId]?.decay ?? DEFAULT_DECAY }
        for (const [key, knob] of this.#knobs) {
            if (!knob.isAdjusting) knob.setValue(values[key] ?? knob.min)
        }
        const isFiltered = track.filterType in AUDIBLE_CUTOFF
        this.#knobs.get('decay').el.hidden = isSynth
        for (const key of ['filterFreq', 'filterQ']) this.#knobs.get(key).el.hidden = !isFiltered
        for (const key of this.#filters.children) {
            setPressed(key, key.dataset.type === (isFiltered ? track.filterType : 'allpass'))
        }
    }

    #update(track, updates, options) {
        this.#shell.cmd.updateTrack(track, updates, options)
        emitTrackChanged(track)
    }

    #set(key, value) {
        const { track } = selectedTrack()
        if (!track) return
        if (key !== 'decay') {
            this.#update(track, { [key]: value }, { desc: `${key} on ${track.name}`, coalesce: true })
            return
        }
        const sound = soundRegistry.sounds[track.sampleId]
        if (!sound) return
        sound.decay = value
        this.#shell.registry.drumkitService?.saveSound(track.sampleId)
    }

    #setFilter(filterType) {
        const { track } = selectedTrack()
        if (!track || track.filterType === filterType) return
        const isTurnedOn = !(track.filterType in AUDIBLE_CUTOFF) && filterType in AUDIBLE_CUTOFF
        const updates = isTurnedOn ? { filterType, filterFreq: AUDIBLE_CUTOFF[filterType] } : { filterType }
        this.#update(track, updates, { desc: `Filter on ${track.name}` })
    }

    async #setSource(source) {
        const { track } = selectedTrack()
        if (!track || (source === 'synth') === Boolean(track.useSoftSynth)) return
        if (source === 'synth') {
            const key = track.synthSoundKey in soundRegistry.generatedSounds ? track.synthSoundKey : null
            await this.#choosePreset(track, key ?? presetsLike(track.name)[0])
        } else {
            await this.#chooseSample(track, this.#samples()[0]?.value)
        }
    }

    async #choose(value) {
        const { track } = selectedTrack()
        if (!track) return
        if (track.useSoftSynth) await this.#choosePreset(track, value)
        else await this.#chooseSample(track, value)
    }

    async #chooseNext(way) {
        const values = [...this.#choice.options].map((option) => option.value)
        if (values.length === 0) return
        const next = values[(this.#choice.selectedIndex + way + values.length) % values.length]
        await this.#choose(next)
    }

    /** Another sound for the same instrument. */
    async #surprise() {
        const { track } = selectedTrack()
        if (!track) return
        const values = track.useSoftSynth ? presetsLike(track.name) : this.#samples().map(({ value }) => value)
        const others = values.filter((value) => value !== this.#choice.value)
        if (others.length > 0) await this.#choose(pickRandom(others))
    }

    /**
     * Another instrument plays the notes of the track, with a sound of its own, in one undo step.
     * @param {string} type
     */
    async #changeInstrument(type) {
        const { track } = selectedTrack()
        const { registry, cmd } = this.#shell
        this.#instrument.blur()
        if (!track || type === baseTrackName(track.name)) return
        const autoAssign = await registry.getAutoAssign()
        cmd.recordTransaction(`${track.name} → ${type}`, () => {
            cmd.changeTrackName(track, type)
            if (track.useSoftSynth) {
                cmd.updateTrack(track, { synthSoundKey: presetsLike(type)[0] })
            } else {
                track.useAutoAssignSound = true
                autoAssign.autoAssignTrackSounds(track)
            }
        })
        emitStructureChanged([track])
        this.#hear()
    }

    async #choosePreset(track, synthSoundKey) {
        if (!synthSoundKey) return
        const updates = { useSoftSynth: true, useAutoAssignSound: false, synthSoundKey }
        this.#update(track, updates, { desc: `Synth on ${track.name}` })
        this.#hear()
    }

    async #chooseSample(track, url) {
        if (!url) return
        const { registry, cmd } = this.#shell
        if (!soundRegistry.sounds[url]?.buffer) {
            const kit = soundRegistry.drumkitList.find(({ instruments }) => instruments.some((s) => s.url === url))
            const sample = kit?.instruments.find((s) => s.url === url)
            if (sample) await registry.resourcesLoader.loadSample(sample, kit.name)
        }
        cmd.changeTrackSound(track, url)
        emitTrackChanged(track)
        this.#hear()
    }

    /** A sound just chosen is heard, unless the beat already plays it. */
    #hear() {
        if (!this.#shell.isRunning) void this.#shell.seq.simpleBeep(selectedTrack().trackIdx)
    }
}
