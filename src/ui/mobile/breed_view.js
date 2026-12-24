// "Breed a sound": the preset of the track in the middle, its eight children around it.
// A child tapped is heard, in the beat when it plays; it can then have children of its
// own, or be kept as a new preset. The preset it comes from never changes.

import { CHILD_COUNT } from '../../audio/synth_breeding.js'
import { soundRegistry } from '../../state/sound_registry.js'
import { emitTrackChanged } from '../../state/event_bus.js'
import { reportUserError, showToast } from '../../core/notify.js'
import { button, card, el, selectedTrack, setOptions, setPressed } from '../components/view_dom.js'
import { presetsLike } from './preset_choices.js'
import TrackChips from './track_chips.js'

/** Faces of assets/images/crew.png, one under the other. The first one is a preset not bred yet. */
const FACES = ['Beanie', 'Rubber', 'Duck', 'Zapper', 'Honey', 'Croak', 'Glass', 'Fuzzball', 'Moon']
const DEFAULT_STRANGENESS = 35
const NOBODY = ''
/** Waits for the slider to rest before breeding again. */
const REST_MS = 180

/** Face of the child at place `i`: never its parent's, which the first face stands in for. */
const childFace = (i, parentFace) => (i + 1 === parentFace ? 0 : i + 1)

const newSeed = () => Math.floor(Math.random() * 2 ** 31)

export default class BreedView {
    #shell
    #chips
    #family
    #members
    #empty
    #other
    #strangeness
    #adopt
    #save
    #controls
    /** The preset bred from, then each child that had children: the last is the parent. */
    #parent = { sound: null, face: 0 }
    /** Whose family it is; `sound` is the preset as the user has it. */
    #home = { track: null, key: '', sound: null }
    #children = []
    /** Who is heard: a place of #children, or -1 for the parent. */
    #heard = -1
    #seed = newSeed()
    #timer = 0
    /** Tells a family that comes too late from the one asked for last. */
    #request = 0

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
        this.#chips = new TrackChips(shell)
    }

    createDOM() {
        const shell = this.#shell
        this.#members = Array.from({ length: CHILD_COUNT + 1 }, (_, n) => {
            const member = button('', { className: 'mb-member', dataset: { child: String(n - 1) } })
            member.append(el('i', { className: 'mb-crew', aria: { hidden: true } }), el('span', {}))
            return member
        })
        const [parent, ...children] = this.#members
        this.#family = el('div', { className: 'mb-family' }, [...children.slice(0, 4), parent, ...children.slice(4)])

        this.#strangeness = el('input', { type: 'range', min: '0', max: '100', step: '1', ariaLabel: 'Strangeness' })
        this.#strangeness.value = String(DEFAULT_STRANGENESS)
        this.#other = el('select', { ariaLabel: 'Mix with' })
        const again = button('Eight new ones', { className: 'mb-key' })
        this.#adopt = button('', { className: 'mb-key' })
        this.#save = button('Save this sound', { className: 'mb-big' })
        this.#controls = el('div', { className: 'mb-stack' }, [
            el('div', { className: 'mb-row' }, [this.#save, this.#adopt]),
            card('The family', [
                el('label', { className: 'mb-strange' }, [
                    el('span', { textContent: 'Close cousins' }),
                    this.#strangeness,
                    el('span', { textContent: 'Total strangers' }),
                ]),
                el('div', { className: 'mb-row' }, [
                    el('label', { className: 'mb-row mb-grow' }, ['Mix with', this.#other]),
                    again,
                ]),
            ]),
        ])
        const start = button('Give it a synth', { className: 'mb-big' })
        this.#empty = card('Breed a sound', [
            el('p', { textContent: 'This track plays a sample. Only synth sounds have children.' }),
            start,
        ])

        shell.listen(this.#family, 'click', ({ target }) => {
            const member = /** @type {HTMLElement} */ (target).closest('.mb-member')
            if (member) this.#hear(Number(/** @type {HTMLElement} */ (member).dataset.child))
        })
        shell.listen(this.#strangeness, 'input', () => {
            clearTimeout(this.#timer)
            this.#timer = window.setTimeout(() => void this.#breed(), REST_MS)
        })
        shell.listen(this.#other, 'change', () => void this.#breed())
        shell.listen(again, 'click', () => {
            this.#seed = newSeed()
            void this.#breed()
        })
        shell.listen(this.#adopt, 'click', () => this.#adoptHeard())
        shell.listen(this.#save, 'click', () => void this.#saveHeard())
        shell.listen(start, 'click', () => {
            const { track } = selectedTrack()
            const updates = { useSoftSynth: true, useAutoAssignSound: false, synthSoundKey: presetsLike(track.name)[0] }
            shell.cmd.updateTrack(track, updates, { desc: `Synth on ${track.name}` })
            emitTrackChanged(track)
        })
        return el('div', {}, [this.#chips.createDOM(), this.#empty, this.#family, this.#controls])
    }

    sync() {
        this.#chips.sync()
        const { track } = selectedTrack()
        const key = track?.useSoftSynth ? track.synthSoundKey : ''
        const isSynth = Boolean(key && soundRegistry.generatedSounds[key])
        this.#empty.hidden = !track || isSynth
        this.#family.hidden = !isSynth
        this.#controls.hidden = !isSynth
        if (!isSynth) {
            void this.#putBack()
            return
        }
        const home = this.#home
        // an undo may change the preset itself: its family is no longer the right one
        const isSame = track === home.track && key === home.key && soundRegistry.generatedSounds[key] === home.sound
        if (!isSame) this.#start(track, key)
        // a change of another preset has the engine play the user's presets again
        else this.#standIn()
        this.#show()
    }

    leave() {
        clearTimeout(this.#timer)
        this.#request++
        void this.#putBack()
        this.#home = { track: null, key: '', sound: null }
    }

    async #putBack() {
        this.#shell.registry.synthBreeder?.putBack()
    }

    /** Has the one heard played in place of the preset. */
    #standIn() {
        this.#shell.registry.synthBreeder?.standIn(this.#home.key, this.#heardSound)
    }

    /** A new family, from the preset of a track. */
    #start(track, key) {
        void this.#putBack()
        const sound = soundRegistry.generatedSounds[key]
        this.#home = { track, key, sound }
        this.#parent = { sound: structuredClone(sound), face: 0 }
        this.#seed = newSeed()
        const others = Object.keys(soundRegistry.generatedSounds).sort()
        setOptions(
            this.#other,
            [{ value: NOBODY, label: 'nobody' }, ...others.map((value) => ({ value, label: value }))],
            NOBODY,
        )
        void this.#breed()
    }

    async #breed() {
        const request = ++this.#request
        this.#children = []
        this.#heard = -1
        this.#show()
        try {
            const breeder = await this.#shell.registry.getSynthBreeder()
            if (request !== this.#request) return
            breeder.standIn(this.#home.key, this.#parent.sound)
            const children = await breeder.breed({
                parent: this.#parent.sound,
                other: soundRegistry.generatedSounds[this.#other.value] ?? null,
                strangeness: Number(this.#strangeness.value) / 100,
                seed: this.#seed,
            })
            if (request !== this.#request) return
            this.#children = children
            this.#show()
        } catch (err) {
            reportUserError('BreedView.breed', 'This sound could not have children', { cause: err })
        }
    }

    #show() {
        const parentFace = this.#parent.face
        const isReady = this.#children.length > 0
        this.#members.forEach((member, n) => {
            const child = n - 1
            const face = child < 0 ? parentFace : childFace(child, parentFace)
            member.style.setProperty('--face', String(face))
            member.lastChild.textContent = child < 0 ? this.#home.key.replaceAll('_', ' ') : FACES[face]
            member.disabled = child >= 0 && !isReady
            setPressed(member, child === this.#heard)
            member.classList.toggle('is-parent', child < 0)
        })
        const isChild = this.#heard >= 0
        this.#save.disabled = !isChild && parentFace === 0
        this.#adopt.disabled = !isChild
        this.#adopt.textContent = isChild ? `Children of ${this.#heardFace}` : 'Its children'
    }

    get #heardFace() {
        const { face } = this.#parent
        return FACES[this.#heard < 0 ? face : childFace(this.#heard, face)]
    }

    get #heardSound() {
        return this.#children[this.#heard] ?? this.#parent.sound
    }

    #hear(child) {
        this.#heard = child
        this.#standIn()
        this.#show()
        if (!this.#shell.isRunning) void this.#shell.seq.simpleBeep(selectedTrack().trackIdx)
    }

    /** The child heard has children in its turn. */
    #adoptHeard() {
        if (this.#heard < 0) return
        const face = childFace(this.#heard, this.#parent.face)
        this.#parent = { sound: this.#heardSound, face }
        this.#seed = newSeed()
        void this.#breed()
    }

    async #saveHeard() {
        const breeder = await this.#shell.registry.getSynthBreeder()
        const { track, key } = this.#home
        const name = `${key}_${this.#heardFace.toUpperCase()}`
        const saved = breeder.save(track, this.#heardSound, name)
        showToast(`${track.name} now plays ${saved.replaceAll('_', ' ')}`, 'success')
    }
}
