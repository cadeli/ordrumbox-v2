// "Ask the DJ", his drummer and his guitarist beside him: a beat in one tap, lines that keep evolving, and moves to hold.

import { appState } from '../../state/app_state.js'
import { DRUM_TYPES, detectTrackType } from '../../core/drum_taxonomy.js'
import { pickRandom } from '../../core/random.js'
import { MASTER_BUS_DEFAULTS, PLAYBACK_MODE } from '../../core/constants.js'
import { STUTTERS } from '../../patterns/live_moves.js'
import { djPose } from '../output_panel/dj_section.js'
import { button, card, el, selectedTrack, setOptions, setPressed } from './mobile_dom.js'

const STYLE_LABELS = { drumandbass: 'D&B', hiphop: 'Hip-hop' }
const KEYS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const ANY = ''

const LINES = {
    drums: { label: 'Drums', isOwn: (type) => DRUM_TYPES.has(type) },
    BASS: { label: 'Bass', isOwn: (type) => type === 'BASS' },
    PIANO: { label: 'Chords', isOwn: (type) => type === 'PIANO' },
}

/** What a held move does to the whole mix. The filters go back to the saved master ones. */
const MOVES = {
    echo: { label: 'Echo', hint: 'throw' },
    low: { label: 'Dark', hint: 'cut highs', filter: { hicut: 1000 } },
    high: { label: 'Thin', hint: 'cut lows', filter: { lowcut: 500 } },
}

/** A press shorter than this is a click: the move goes on to the end of the measure. */
const CLICK_MS = 250

const GREETING = 'What do you want to hear?'
const REPLIES = ['Here you go!', 'Fresh out of the crate.', 'Turn it up!', 'This one moves.', 'Made for you.']

const capitalized = (text) => text[0].toUpperCase() + text.slice(1)
const labelOf = (style) => STYLE_LABELS[style] ?? capitalized(style)

export default class DjView {
    #shell
    #band
    #bubble
    #styles
    #key
    #scale
    #ask
    #lines
    /** Keys of the moves played on the notes @type {HTMLElement[]} */
    #cueKeys = []
    /** When the key held went down @type {Map<string, number>} */
    #pressedAt = new Map()
    #style = ANY
    #pose = ''
    #isBusy = false
    /** @type {Set<string>} */
    #held = new Set()

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
    }

    createDOM() {
        const shell = this.#shell
        const { styles, scales } = shell.registry.patternAutoGen ?? { styles: [], scales: [] }

        this.#band = el('div', { className: 'mb-band', aria: { hidden: true } }, [
            ...['drummer', 'dj', 'guitarist'].map((who) => el('i', { className: `mb-player mb-${who}-player` })),
        ])
        this.#bubble = el('p', { className: 'mb-bubble', textContent: GREETING, aria: { live: 'polite' } })
        this.#styles = el(
            'div',
            { className: 'mb-choices', role: 'group', ariaLabel: 'Style' },
            [ANY, ...styles].map((style) =>
                button(style === ANY ? 'Surprise me' : labelOf(style), { dataset: { style } }),
            ),
        )
        this.#key = el('select', { ariaLabel: 'Key' })
        this.#scale = el('select', { ariaLabel: 'Scale' })
        setOptions(
            this.#key,
            [{ value: ANY, label: 'Any key' }, ...KEYS.map((label, i) => ({ value: String(i), label }))],
            ANY,
        )
        setOptions(
            this.#scale,
            [{ value: ANY, label: 'Any scale' }, ...scales.map((value) => ({ value, label: capitalized(value) }))],
            ANY,
        )
        this.#ask = button('Make a beat ♫', { className: 'mb-big' })
        const mix = button('Mix it for me', { className: 'mb-key' })
        this.#lines = el(
            'div',
            { className: 'mb-choices', role: 'group', ariaLabel: 'Lines that keep evolving' },
            Object.entries(LINES).map(([line, { label }]) => button(`↻ ${label}`, { dataset: { line } })),
        )
        const moves = el(
            'div',
            { className: 'mb-moves' },
            Object.entries(MOVES).map(([move, { label, hint }]) => {
                const key = button('', { className: 'mb-move', dataset: { move } })
                key.append(el('b', { textContent: label }), el('small', { textContent: hint }))
                return key
            }),
        )
        const cueKey = (cue, label, hint = '') => {
            const key = button('', { className: 'mb-move', dataset: { cue } })
            key.append(el('b', { textContent: label }), ...(hint ? [el('small', { textContent: hint })] : []))
            this.#cueKeys.push(key)
            return key
        }
        const fills = el('div', { className: 'mb-moves mb-fills' }, [
            cueKey('fill', 'Fill', 'roll on the last beat'),
            cueKey('break', 'Break', 'kick & bass out'),
        ])
        const stutters = el('div', { className: 'mb-moves mb-stutters', role: 'group', ariaLabel: 'Stutter' }, [
            el('span', { textContent: 'Stutter' }),
            ...STUTTERS.map((length) => cueKey(length, length)),
        ])
        const live = card('Play it live: tap or hold', [fills, stutters, moves], 'mb-live')

        shell.listen(this.#styles, 'click', ({ target }) => {
            const key = /** @type {HTMLElement} */ (target).closest('button')
            if (!key) return
            this.#style = key.dataset.style
            this.sync()
        })
        shell.listen(this.#ask, 'click', () => void this.#makeBeat())
        shell.listen(mix, 'click', () => void this.#mix())
        shell.listen(this.#lines, 'click', ({ target }) => {
            const key = /** @type {HTMLElement} */ (target).closest('button')
            if (key) void this.#toggleLine(key.dataset.line)
        })
        shell.listen(live, 'pointerdown', (event) => {
            const key = /** @type {HTMLElement} */ (event.target).closest('button')
            if (!key) return
            // the move goes on until this finger lifts, wherever it slides
            key.setPointerCapture?.(/** @type {PointerEvent} */ (event).pointerId)
            if (key.dataset.cue) this.#pressCue(key.dataset.cue)
            else this.#hold(key, true)
        })
        // from the keyboard: a click without a pointer
        shell.listen(live, 'click', (event) => {
            const cue = /** @type {HTMLElement} */ (event.target).closest('button')?.dataset.cue
            if (!cue || /** @type {MouseEvent} */ (event).detail !== 0) return
            this.#pressCue(cue)
            this.#releaseCue(cue)
        })
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
            shell.listen(live, type, ({ target }) => {
                const key = /** @type {HTMLElement} */ (target).closest('button')
                if (key?.dataset.cue) this.#releaseCue(key.dataset.cue)
                else if (key) this.#hold(key, false)
            })
        }

        return el('div', {}, [
            el('div', { className: 'mb-dj-stage' }, [this.#bubble, this.#band]),
            card('Ask the DJ', [
                this.#styles,
                el('div', { className: 'mb-row' }, [this.#key, this.#scale]),
                el('div', { className: 'mb-row' }, [this.#ask, mix]),
            ]),
            live,
            card('Keep it evolving', [this.#lines]),
        ])
    }

    sync() {
        for (const key of this.#styles.children) setPressed(key, key.dataset.style === this.#style)
        const { tracks } = selectedTrack()
        for (const key of this.#lines.children) {
            const { isOwn } = LINES[key.dataset.line]
            const isOn = tracks.some((t) => (t.auto || t._toolbarAuto) && isOwn(detectTrackType(t.name)))
            setPressed(key, isOn)
        }
        this.#ask.disabled = this.#isBusy || !appState.selectedPattern
    }

    frame() {
        const { isRunning, registry } = this.#shell
        this.#lightCues()
        const pose = djPose(isRunning, registry.transport?.tick ?? 0)
        const signature = `${isRunning}:${pose}`
        if (signature === this.#pose) return
        this.#pose = signature
        this.#band.style.setProperty('--pose', String(pose))
        this.#band.classList.toggle('is-resting', !isRunning)
    }

    /** No move goes on without the finger that holds it. */
    leave() {
        for (const move of [...this.#held]) this.#play(move, false)
        for (const cue of [...this.#pressedAt.keys()]) this.#releaseCue(cue)
    }

    get #liveMoves() {
        return this.#shell.isRunning ? this.#shell.registry.audioEngine?.player?.liveMoves : null
    }

    /** @param {string} cue */
    #pressCue(cue) {
        if (!this.#liveMoves) {
            this.#bubble.textContent = 'Press play first!'
            return
        }
        this.#pressedAt.set(cue, performance.now())
        this.#liveMoves.press(cue)
        this.#lightCues()
    }

    /** @param {string} cue */
    #releaseCue(cue) {
        const pressedAt = this.#pressedAt.get(cue)
        if (pressedAt === undefined) return
        this.#pressedAt.delete(cue)
        this.#liveMoves?.release(cue, performance.now() - pressedAt < CLICK_MS)
    }

    /** A move blinks until its beat comes, then stays lit as long as it is heard. */
    #lightCues() {
        for (const key of this.#cueKeys) {
            const state = this.#liveMoves?.stateOf(key.dataset.cue) ?? 'off'
            if (key.dataset.state === state) continue
            key.dataset.state = state
            setPressed(key, state !== 'off')
        }
    }

    async #makeBeat() {
        if (this.#isBusy) return
        this.#isBusy = true
        this.#bubble.textContent = 'Hold on…'
        this.sync()
        try {
            const isMade = await this.#shell.registry.patternAutoGen.makeBeat({
                genre: this.#style || undefined,
                keyOffset: this.#key.value === ANY ? undefined : Number(this.#key.value),
                scale: this.#scale.value || undefined,
            })
            const genre = appState.selectedPattern?._autoGenGenre
            const reply = genre ? `${labelOf(genre)}! ${pickRandom(REPLIES)}` : pickRandom(REPLIES)
            this.#bubble.textContent = isMade ? reply : 'Hmm, that one went wrong.'
            if (!isMade) return
            this.#shell.cmd.setPlayMode(PLAYBACK_MODE.PATTERN)
            if (!this.#shell.isRunning) this.#shell.seq.toggleStartStop()
        } finally {
            this.#isBusy = false
            this.sync()
        }
    }

    async #mix() {
        const autoMixer = await this.#shell.registry.getAutoMixer()
        const isMixed = await autoMixer.mixSelectedPattern()
        this.#bubble.textContent = isMixed ? 'All balanced. Listen!' : 'Nothing to mix yet.'
    }

    async #toggleLine(line) {
        const { patternAutoGen } = this.#shell.registry
        if (line === 'drums') await patternAutoGen.toggleDrums()
        else await patternAutoGen.toggleMelodic(line)
        this.sync()
    }

    /** @param {HTMLElement} key @param {boolean} isHeld */
    #hold(key, isHeld) {
        setPressed(key, isHeld)
        this.#play(key.dataset.move, isHeld)
    }

    /** @param {string} move @param {boolean} isOn */
    #play(move, isOn) {
        if (this.#held.has(move) === isOn) return
        if (isOn) this.#held.add(move)
        else this.#held.delete(move)
        const mixer = this.#shell.registry.audioEngine?.mixer
        if (!mixer?.busWorklet) return
        const { filter } = MOVES[move]
        if (!filter) {
            mixer.setEchoThrow(isOn)
            return
        }
        const saved = { ...MASTER_BUS_DEFAULTS, ...this.#shell.master }
        const [[name, value]] = Object.entries(filter)
        mixer.setMasterBus({ [name]: isOn ? value : saved[name] })
    }
}
