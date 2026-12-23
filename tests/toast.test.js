/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { showToast } from '../src/core/notify.js'
import '../src/ui/toast.js'

describe('showToast', () => {
    beforeEach(() => {
        document.body.innerHTML = ''
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('creates the container on first call', () => {
        showToast('hello')
        const c = document.getElementById('odbox-toast-container')
        expect(c).not.toBeNull()
        expect(c.style.position).toBe('fixed')
    })

    it('reuses the container across calls', () => {
        showToast('a')
        showToast('b')
        const c = document.getElementById('odbox-toast-container')
        expect(c.children.length).toBe(2)
    })

    it('injects the keyframes style exactly once', () => {
        showToast('a')
        showToast('b')
        showToast('c')
        const styles = document.querySelectorAll('#odbox-toast-keyframes')
        expect(styles.length).toBe(1)
    })

    it('renders the message text', () => {
        showToast('it works')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast.textContent).toBe('it works')
    })

    it('applies info background by default', () => {
        showToast('info msg')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast.style.background).toContain('--surface')
    })

    it('applies success background for type success', () => {
        showToast('ok', 'success')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast.style.background).toContain('--bg-success')
    })

    it('applies error background for type error', () => {
        showToast('fail', 'error')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast.style.background).toContain('--bg')
    })

    it('falls back to info styling for unknown type', () => {
        showToast('what', 'bogus')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast.style.background).toContain('--surface')
    })

    it('dismisses after 3s for info', () => {
        showToast('bye')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast).not.toBeNull()

        vi.advanceTimersByTime(3000)
        expect(toast.style.opacity).toBe('0')

        vi.advanceTimersByTime(250)
        expect(document.querySelector('#odbox-toast-container > div')).toBeNull()
    })

    it('dismisses after 4.5s for error', () => {
        showToast('err', 'error')
        const toast = document.querySelector('#odbox-toast-container > div')

        vi.advanceTimersByTime(4500)
        expect(toast.style.opacity).toBe('0')

        vi.advanceTimersByTime(250)
        expect(document.querySelector('#odbox-toast-container > div')).toBeNull()
    })
})

describe('toast placement (always inside the browser window)', () => {
    beforeEach(() => {
        document.body.innerHTML = ''
        vi.useFakeTimers()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('anchors the container as a full-width bottom band', () => {
        showToast('hello')
        const c = document.getElementById('odbox-toast-container')
        expect(c.style.position).toBe('fixed')
        expect(c.style.left).toBe('0px')
        expect(c.style.right).toBe('0px')
        expect(c.style.alignItems).toBe('center')
        expect(c.style.bottom).toContain('20px')
    })

    it('keeps each toast inside that band (480px cap, shrinks on narrow screens)', () => {
        showToast('hello')
        const toast = document.querySelector('#odbox-toast-container > div')
        expect(toast.style.width).toBe('480px')
        expect(toast.style.maxWidth).toBe('100%')
        expect(toast.style.boxSizing).toBe('border-box')
    })

    it('drops the oldest toasts when the stack would leave the top of the viewport', () => {
        showToast('a')
        showToast('b')
        showToast('c')
        const c = document.getElementById('odbox-toast-container')
        // Fake layout: 400px base + 100px per toast → the 4th one overflows 768px.
        c.getBoundingClientRect = () => ({
            x: 0,
            y: 0,
            width: 0,
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            height: 400 + 100 * c.childElementCount,
            toJSON: () => ({}),
        })
        showToast('d')

        expect(c.children.length).toBeLessThan(4)
        expect(c.children.length).toBeGreaterThan(1)
        expect(c.lastElementChild.textContent).toBe('d') // newest survives
        expect(c.firstElementChild.textContent).toBe('b') // oldest dropped
    })
})
