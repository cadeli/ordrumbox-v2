// The strip of tracks shown by the views that work on one of them.

import { button, el, face, hueOf, selectedTrack, slotsSignature, trackSlots } from '../components/view_dom.js'

export default class TrackChips {
    #shell
    #strip
    #signature = ''

    /** @param {import('./mobile_shell.js').default} shell */
    constructor(shell) {
        this.#shell = shell
    }

    /** @param {Array<HTMLElement>} [extras] what follows the tracks */
    createDOM(extras = []) {
        this.#strip = el('div', { className: 'mb-chips', role: 'group', ariaLabel: 'Tracks' })
        this.#shell.listen(this.#strip, 'click', (event) => {
            const chip = /** @type {HTMLElement|null} */ (event.target.closest('.mb-chip'))
            if (chip) this.#shell.selectTrack(Number(chip.dataset.track))
        })
        return el('div', { className: 'mb-chip-bar' }, [this.#strip, ...extras])
    }

    sync() {
        const { trackIdx } = selectedTrack()
        const slots = trackSlots().filter((slot) => slot !== null)
        const signature = slotsSignature(slots)
        if (signature !== this.#signature) {
            this.#signature = signature
            this.#strip.replaceChildren(
                ...slots.map(({ track: { name }, trackIdx: i }) => {
                    const chip = button('', { className: 'mb-chip', dataset: { track: String(i), hue: hueOf(i) } })
                    chip.append(face(name), el('span', { textContent: name }))
                    return chip
                }),
            )
        }
        ;[...this.#strip.children].forEach((chip, i) => {
            const isSelected = slots[i].trackIdx === trackIdx
            if (isSelected && !chip.classList.contains('active')) {
                // keeps the chosen track in sight without scrolling the page itself
                const strip = this.#strip
                strip.scrollLeft = chip.offsetLeft - (strip.clientWidth - chip.offsetWidth) / 2
            }
            chip.classList.toggle('active', isSelected)
            chip.setAttribute('aria-pressed', String(isSelected))
            chip.classList.toggle('is-muted', Boolean(slots[i].track.mute))
        })
    }
}
