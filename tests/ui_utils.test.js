/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
    promptNumericInput,
    fmt,
    escapeHtml,
    pitchToNoteName,
    formatNoteTooltip,
    injectUiCss,
} from '../src/ui/components/ui_utils.js'

describe('promptNumericInput', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('returns null when prompt is cancelled', () => {
        vi.spyOn(window, 'prompt').mockReturnValue(null)
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBeNull()
    })

    it('returns null for empty or whitespace input', () => {
        vi.spyOn(window, 'prompt').mockReturnValueOnce('').mockReturnValueOnce('   ')
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBeNull()
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBeNull()
    })

    it('returns null for non-numeric input', () => {
        vi.spyOn(window, 'prompt').mockReturnValue('abc')
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBeNull()
    })

    it('clamps to [min, max]', () => {
        vi.spyOn(window, 'prompt').mockReturnValueOnce('99').mockReturnValueOnce('-5')
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBe(1)
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBe(0)
    })

    it('accepts a value inside the range', () => {
        vi.spyOn(window, 'prompt').mockReturnValue('0.75')
        expect(promptNumericInput('Gain', 0, 1, 0.5)).toBe(0.75)
    })

    it('uses a custom clampFn when provided', () => {
        vi.spyOn(window, 'prompt').mockReturnValue('10')
        const clampEven = (n) => (n % 2 === 0 ? n : n + 1)
        expect(promptNumericInput('X', 0, 100, 0, '', clampEven)).toBe(10)
        vi.spyOn(window, 'prompt').mockReturnValue('11')
        expect(promptNumericInput('X', 0, 100, 0, '', clampEven)).toBe(12)
    })

    it('includes unit in the prompt title', () => {
        const spy = vi.spyOn(window, 'prompt').mockReturnValue('1')
        promptNumericInput('Decay', 0, 100, 50, 'ms')
        expect(spy.mock.calls[0][0]).toContain('ms')
    })
})

describe('fmt', () => {
    it('rounds to at most 2 decimals', () => {
        expect(fmt(1.239)).toBe(1.24)
        expect(fmt(1.5)).toBe(1.5)
        expect(fmt(1)).toBe(1)
    })

    it('coerces string numbers', () => {
        expect(fmt('3.14159')).toBe(3.14)
    })

    it('returns NaN for non-numeric', () => {
        expect(fmt('abc')).toBeNaN()
    })
})

describe('escapeHtml', () => {
    it('escapes &, <, >, " in the right order', () => {
        expect(escapeHtml('&<>"')).toBe('&amp;&lt;&gt;&quot;')
        expect(escapeHtml('<script>')).toBe('&lt;script&gt;')
    })

    it('returns empty string for null/undefined', () => {
        expect(escapeHtml(null)).toBe('')
        expect(escapeHtml(undefined)).toBe('')
    })

    it('stringifies numbers', () => {
        expect(escapeHtml(42)).toBe('42')
    })
})

describe('pitchToNoteName', () => {
    it('maps pitch 0 to C4', () => {
        expect(pitchToNoteName(0)).toBe('C4')
    })

    it('applies trackPitch offset', () => {
        expect(pitchToNoteName(0, 12)).toBe('C5')
        expect(pitchToNoteName(0, -12)).toBe('C3')
    })

    it('maps pitch 12 to C5', () => {
        expect(pitchToNoteName(12)).toBe('C5')
    })

    it('maps -1 to B3 (below C4)', () => {
        expect(pitchToNoteName(-1)).toBe('B3')
    })
})

describe('formatNoteTooltip', () => {
    it('shows note name and MIDI number', () => {
        expect(formatNoteTooltip({ pitch: 0 })).toContain('C4')
        expect(formatNoteTooltip({ pitch: 0 })).toContain('MIDI 60')
    })

    it('omits default vel/prob/every/retrig/rate/pan', () => {
        const tip = formatNoteTooltip({ pitch: 0 })
        expect(tip).not.toContain('vel:')
        expect(tip).not.toContain('prob:')
        expect(tip).not.toContain('every:')
        expect(tip).not.toContain('retrig:')
        expect(tip).not.toContain('rate:')
        expect(tip).not.toContain('pan:')
    })

    it('includes non-default properties', () => {
        const tip = formatNoteTooltip({
            pitch: 0,
            velocity: 0.5,
            prob: 0.7,
            every: 2,
            retriggerCount: 3,
            rate: 2,
            pan: -0.5,
            euclideanFill: 4,
            arpTriggerProbability: 0.5,
        })
        expect(tip).toContain('vel:')
        expect(tip).toContain('prob:')
        expect(tip).toContain('every:2')
        expect(tip).toContain('retrig:3')
        expect(tip).toContain('rate:2')
        expect(tip).toContain('pan:')
        expect(tip).toContain('eucl:4')
        expect(tip).toContain('arpProb:')
    })

    it('formats arp as array', () => {
        const tip = formatNoteTooltip({ pitch: 0, arp: [0, 4, 7] })
        expect(tip).toContain('arp:[0,4,7]')
    })

    it('formats arp as object with intervals', () => {
        const tip = formatNoteTooltip({ pitch: 0, arp: { intervals: [0, 4, 7] } })
        expect(tip).toContain('arp:[0,4,7]')
    })

    it('skips arp arrays shorter than 2 entries', () => {
        const tip = formatNoteTooltip({ pitch: 0, arp: [0] })
        expect(tip).not.toContain('arp:')
    })

    it('uses trackPitch for note name and MIDI', () => {
        const tip = formatNoteTooltip({ pitch: 0 }, 12)
        expect(tip).toContain('C5')
        expect(tip).toContain('MIDI 72')
    })
})

describe('injectUiCss', () => {
    beforeEach(() => {
        document.getElementById('ui-styles')?.remove()
    })

    it('injects a #ui-styles link into head', () => {
        injectUiCss()
        const el = document.getElementById('ui-styles')
        expect(el).toBeTruthy()
        expect(el.tagName).toBe('LINK')
        expect(el.rel).toBe('stylesheet')
    })

    it('is idempotent', () => {
        injectUiCss()
        injectUiCss()
        expect(document.querySelectorAll('#ui-styles')).toHaveLength(1)
    })
})
