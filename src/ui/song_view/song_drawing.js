// src/ui/song_view/song_drawing.js
// Draws the song: its hills and its ruler on one canvas, its rows and lanes on another.

import { TICK } from '../../core/constants.js'
import { detectTrackType, isMelodicTrack } from '../../core/drum_taxonomy.js'
import { getHeldSteps } from '../../core/notes.js'
import { getTracksArray } from '../../core/tracks.js'
import { BEATS_PER_MEASURE, measuresForPattern } from '../../model/song_schema.js'
import { heldValueAt, LANE_STEPS_PER_MEASURE } from '../../patterns/automation_edit.js'
import { automationTarget, isOn } from '../../patterns/automation_targets.js'
import { computeTickCountForPattern, writtenHits } from '../../patterns/pattern_engine.js'
import { laneValueAt } from '../../patterns/song_automation.js'
import { silentRowTest } from '../../patterns/song_rows.js'
import { hillHeightAt } from './song_hills.js'
import { HILLS_HEIGHT, ROW_INSET, RULER_HEIGHT } from './song_layout.js'

/** The colors of the rows, given in turn: those of the tracks (cartoon.css). */
const TONES = ['red', 'orange', 'yellow', 'lime', 'green', 'cyan', 'blue', 'violet', 'purple', 'pink']
/** Every this many measures a phrase starts: it is marked brighter. */
const PHRASE = 4
const CLIP_RADIUS = 6
const HILL_POINTS = 48
const EYE_RADIUS = 5
/** The four lines of the notes in a clip, from the top: what is held, hats and percussion, snares, kicks. */
const NOTE_LINES = 4

/** @param {{name?: string}} track */
function noteLineOf(track) {
    if (isMelodicTrack(track)) return 0
    const type = detectTrackType(track.name)
    if (type === 'KICK') return 3
    return ['SNARE', 'CLAP', 'COWBELL'].includes(type) ? 2 : 1
}

/** @type {WeakMap<object, {revision: number, marks: Array<{at: number, length: number, line: number}>}>} */
const marksByPattern = new WeakMap()

/** Where the notes of a pattern are, in measures. @param {any} pattern */
function noteMarks(pattern) {
    const revision = pattern._revision ?? 0
    const known = marksByPattern.get(pattern)
    if (known?.revision === revision) return known.marks
    const ticksPerMeasure = TICK * BEATS_PER_MEASURE
    const tickCount = computeTickCountForPattern(pattern.beatCount ?? BEATS_PER_MEASURE)
    const marks = getTracksArray(pattern)
        .filter((track) => !track.mute)
        .flatMap((track) => {
            const line = noteLineOf(track)
            const stepMeasures = 1 / ((track.stepsPerBeat ?? 4) * BEATS_PER_MEASURE)
            return writtenHits(track, tickCount).map(({ tick, note }) => ({
                at: tick / ticksPerMeasure,
                length: stepMeasures * (line === 0 ? getHeldSteps(note) : 0.6),
                line,
            }))
        })
    marksByPattern.set(pattern, { revision, marks })
    return marks
}

/** @param {string} color `#rrggbb`, or what mix() gives */
const channels = (color) =>
    color.startsWith('#')
        ? [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
        : color.match(/\d+/g).map(Number)

/** @param {string} a @param {string} b @param {number} share of `b` */
function mix(a, b, share) {
    const [from, to] = [channels(a), channels(b)]
    return `rgb(${from.map((channel, i) => Math.round(channel + (to[i] - channel) * share)).join(' ')})`
}

/** @param {HTMLElement} element */
function paletteOf(element) {
    const style = getComputedStyle(element)
    const token = (name) => style.getPropertyValue(`--${name}`).trim()
    const [ink, ground] = [token('ink'), token('ground')]
    return {
        ink,
        ground,
        red: token('red'),
        green: token('green'),
        tones: TONES.map(token),
        band: mix(ground, '#ffffff', 0.42),
        room: mix(ground, '#ffffff', 0.14),
        line: mix(ground, ink, 0.12),
        phrase: mix(ground, ink, 0.4),
        font: style.getPropertyValue('--font'),
    }
}

/** A canvas made as large as it is shown, cleared. @param {HTMLCanvasElement} canvas @param {number} width @param {number} height */
function openCanvas(canvas, width, height) {
    const ratio = window.devicePixelRatio || 1
    const [w, h] = [Math.round(width * ratio), Math.round(height * ratio)]
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h })
    canvas.style.height = `${height}px`
    const ctx = canvas.getContext('2d')
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    return ctx
}

export default class SongDrawing {
    #view

    /** @param {import('./song_view.js').default} view */
    constructor(view) {
        this.#view = view
    }

    // ── The hills and the ruler ──

    /** @param {HTMLCanvasElement} canvas */
    drawTop(canvas) {
        const { layout } = this.#view
        const ctx = openCanvas(canvas, layout.width, HILLS_HEIGHT + RULER_HEIGHT)
        const palette = paletteOf(canvas)
        this.#drawHills(ctx, palette)
        this.#drawRuler(ctx, palette)
        this.#drawLoop(ctx, palette)
    }

    #drawHills(ctx, palette) {
        const { hills, layout, selection, song, hovered, playing } = this.#view
        const isSilent = song ? silentRowTest(song) : () => false
        for (const hill of hills) {
            const left = Math.max(0, hill.center - hill.halfWidth)
            const right = Math.min(layout.width, hill.center + hill.halfWidth)
            ctx.beginPath()
            ctx.moveTo(left, HILLS_HEIGHT)
            for (let i = 0; i <= HILL_POINTS; i++) {
                // evenly spread in angle: more points where the sides are steep
                const x = hill.center - hill.halfWidth * Math.cos((Math.PI * i) / HILL_POINTS)
                const shown = Math.min(right, Math.max(left, x))
                ctx.lineTo(shown, HILLS_HEIGHT - hillHeightAt(hill, shown))
            }
            ctx.lineTo(right, HILLS_HEIGHT)
            ctx.closePath()
            const tone = this.#toneOf(hill.clip.pattern, palette)
            const silent = isSilent(hill.clip.pattern)
            if (silent) ctx.fillStyle = mix(tone, palette.ground, 0.65)
            else ctx.fillStyle = hovered?.hill === hill.clip ? mix(tone, '#ffffff', 0.3) : tone
            ctx.fill()
            const isSelected = selection.has(hill.clip)
            ctx.strokeStyle = isSelected ? palette.ink : palette.ground
            ctx.lineWidth = isSelected ? 2.5 : 1.5
            ctx.stroke()
            this.#drawEyes(
                ctx,
                hill,
                { left, right },
                silent ? 'asleep' : playing.has(hill.clip) ? 'awake' : 'idle',
                palette,
            )
        }
    }

    /** Eyes near the top, in the middle of what is shown of the hill, where there is room for them. */
    #drawEyes(ctx, hill, { left, right }, mood, palette) {
        const r = EYE_RADIUS
        let x = Math.min(right, Math.max(left, hill.center))
        if (hillHeightAt(hill, x) < hill.height * 0.9) x = (left + right) / 2
        const height = hillHeightAt(hill, x)
        if (x - 3 * r < left || x + 3 * r > right || height < 3 * r) return
        const y = HILLS_HEIGHT - height + 2 * r
        ctx.strokeStyle = palette.ink
        ctx.lineWidth = 1.5
        for (const side of [-1, 1]) {
            const at = x + side * r * 1.05
            ctx.beginPath()
            if (mood === 'asleep') {
                ctx.arc(at, y - 1, r * 0.8, 0.15 * Math.PI, 0.85 * Math.PI)
                ctx.stroke()
                continue
            }
            ctx.arc(at, y, r, 0, 2 * Math.PI)
            ctx.fillStyle = '#ffffff'
            ctx.fill()
            ctx.stroke()
            ctx.fillStyle = palette.ink
            ctx.fillRect(at - 0.5, y - 1.5, 3, mood === 'awake' ? 4 : 3)
            // half closed until it plays
            if (mood === 'idle') ctx.fillRect(at - r, y - 3, 2 * r, 1.5)
        }
    }

    #drawRuler(ctx, palette) {
        const { layout } = this.#view
        const { measureWidth, songEnd } = layout
        const bottom = HILLS_HEIGHT + RULER_HEIGHT
        ctx.font = `700 11px ${palette.font}`
        ctx.textBaseline = 'middle'
        const widest = ctx.measureText(String(layout.total)).width + 6
        let every = 1
        while (every * measureWidth < widest) every *= 2

        const last = Math.ceil(layout.first + layout.span)
        const beatWidth = measureWidth / BEATS_PER_MEASURE
        for (let m = Math.floor(layout.first); m < last; m++) {
            const x = layout.xOf(m)
            const isPhrase = m % PHRASE === 0
            const isRoom = m >= Math.ceil(songEnd)
            ctx.fillStyle = isRoom
                ? mix(palette.ink, palette.ground, 0.5)
                : mix(palette.ink, '#ffffff', isPhrase ? 0.2 : 0)
            ctx.fillRect(x, HILLS_HEIGHT, Math.max(1, measureWidth - 1), RULER_HEIGHT)
            this.#drawTicks(ctx, x, bottom)
            const hasBeats = beatWidth > 46
            ctx.fillStyle = isPhrase ? '#ffffff' : mix(palette.ink, '#ffffff', 0.68)
            if (m % every === 0) {
                ctx.textAlign = hasBeats ? 'left' : 'center'
                const wide = every === 1 ? measureWidth : widest
                ctx.fillText(String(m + 1), hasBeats ? x + 4 : x + wide / 2, bottom - RULER_HEIGHT / 2)
            }
            for (let beat = 1; hasBeats && beat < BEATS_PER_MEASURE; beat++) {
                ctx.fillStyle = mix(palette.ink, '#ffffff', 0.5)
                ctx.fillText(`${m + 1}.${beat + 1}`, x + beat * beatWidth + 4, bottom - RULER_HEIGHT / 2)
            }
        }
    }

    /** A tick on each beat, and on each step, as far as the zoom goes. */
    #drawTicks(ctx, x, bottom) {
        const { measureWidth, snap } = this.#view.layout
        ctx.fillStyle = 'rgb(255 255 255 / 55%)'
        for (let i = 1; i < 1 / snap; i++) {
            const isBeat = Number.isInteger(i * snap * BEATS_PER_MEASURE)
            const height = isBeat ? 6 : 3
            ctx.fillRect(x + i * snap * measureWidth - 1, bottom - height, 1, height)
        }
    }

    #drawLoop(ctx, palette) {
        const { layout, loop } = this.#view
        if (!loop) return
        const [left, right] = [layout.xOf(loop.first), layout.xOf(loop.end)]
        const color = loop.isOn ? palette.green : mix(palette.ink, '#ffffff', 0.55)
        ctx.globalAlpha = 0.45
        ctx.fillStyle = color
        ctx.fillRect(left, HILLS_HEIGHT, right - left, RULER_HEIGHT)
        ctx.globalAlpha = 1
        for (const [x, way] of [
            [left, 1],
            [right, -1],
        ]) {
            ctx.beginPath()
            ctx.moveTo(x, HILLS_HEIGHT)
            ctx.lineTo(x + way * 9, HILLS_HEIGHT)
            ctx.lineTo(x + way * 3, HILLS_HEIGHT + 9)
            ctx.lineTo(x + way * 3, HILLS_HEIGHT + RULER_HEIGHT)
            ctx.lineTo(x, HILLS_HEIGHT + RULER_HEIGHT)
            ctx.fillStyle = color
            ctx.fill()
        }
    }

    // ── The rows and the lanes ──

    /** @param {HTMLCanvasElement} canvas */
    drawBody(canvas) {
        const { layout, lasso } = this.#view
        const ctx = openCanvas(canvas, layout.width, layout.height)
        canvas.style.width = `${layout.width}px`
        const palette = paletteOf(canvas)
        for (const line of layout.lines) this.#drawBand(ctx, line, palette)
        this.#drawMeasures(ctx, palette)
        for (const line of layout.lines) {
            if (line.kind === 'pattern') this.#drawRow(ctx, line, palette)
            if (line.kind === 'lane') this.#drawLane(ctx, line, palette)
        }
        if (lasso) {
            ctx.fillStyle = 'rgb(255 255 255 / 40%)'
            ctx.strokeStyle = palette.ink
            ctx.lineWidth = 1.5
            ctx.setLineDash([4, 3])
            ctx.fillRect(lasso.left, lasso.top, lasso.right - lasso.left, lasso.bottom - lasso.top)
            ctx.strokeRect(lasso.left, lasso.top, lasso.right - lasso.left, lasso.bottom - lasso.top)
            ctx.setLineDash([])
        }
    }

    #drawBand(ctx, { kind, top, height }, palette) {
        if (kind !== 'pattern' && kind !== 'lane') return
        const { layout } = this.#view
        const end = layout.xOf(layout.songEnd)
        ctx.fillStyle = palette.room
        ctx.fillRect(0, top, layout.width, height - ROW_INSET)
        ctx.fillStyle = palette.band
        if (end > 0) ctx.fillRect(0, top, Math.min(end, layout.width), height - ROW_INSET)
    }

    #drawMeasures(ctx, palette) {
        const { layout } = this.#view
        // too close, the lines would hide the clips
        const every = layout.measureWidth >= 6 ? 1 : PHRASE
        for (let m = Math.ceil(layout.first / every) * every; m <= layout.first + layout.span; m += every) {
            ctx.fillStyle = m % PHRASE === 0 ? palette.phrase : palette.line
            ctx.fillRect(Math.round(layout.xOf(m)), 0, 1, layout.height)
        }
        ctx.fillStyle = palette.ink
        if (layout.songEnd > 0) ctx.fillRect(Math.round(layout.xOf(layout.songEnd)) - 1, 0, 2, layout.height)
    }

    /** @param {string} patternId @param {ReturnType<typeof paletteOf>} palette */
    #toneOf(patternId, palette) {
        const row = this.#view.layout.lines.find(({ id }) => id === patternId)
        return palette.tones[(row?.idx ?? 0) % TONES.length]
    }

    #drawRow(ctx, line, palette) {
        const { song, shownClips, layout } = this.#view
        const clips = shownClips.filter(({ clip }) => clip.pattern === line.id)
        const isSilent = silentRowTest(song)(line.id)
        const tone = palette.tones[line.idx % TONES.length]
        for (const shown of clips)
            this.#drawClip(ctx, line, shown, isSilent ? mix(tone, palette.ground, 0.65) : tone, palette)
        // where two clips of a row play at once
        const byStart = [...clips].sort((a, b) => a.startMeasure - b.startMeasure)
        let end = 0
        ctx.fillStyle = palette.red
        for (const { startMeasure, measureCount } of byStart) {
            if (startMeasure < end) {
                const to = Math.min(end, startMeasure + measureCount)
                const width = (to - startMeasure) * layout.measureWidth
                ctx.fillRect(layout.xOf(startMeasure), line.top, width, 3)
                ctx.fillRect(layout.xOf(startMeasure), line.top + line.height - ROW_INSET - 3, width, 3)
            }
            end = Math.max(end, startMeasure + measureCount)
        }
    }

    #drawClip(ctx, line, { clip, startMeasure, measureCount }, color, palette) {
        const { layout, selection, hovered } = this.#view
        const x = layout.xOf(startMeasure)
        const width = Math.max(2, measureCount * layout.measureWidth - 1)
        if (x > layout.width || x + width < 0) return
        const [top, height] = [line.top + 1, line.height - ROW_INSET - 2]
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(x, top, width, height, Math.min(CLIP_RADIUS, width / 3))
        ctx.fillStyle = line.pattern ? color : mix(palette.red, '#ffffff', 0.4)
        ctx.fill()
        ctx.save()
        ctx.clip()
        if (line.pattern) this.#drawNotes(ctx, line.pattern, clip, { x, width, top, height, measureCount }, palette)
        if (hovered?.clip === clip && width > 16) {
            ctx.fillStyle = palette.ink
            ctx.fillRect(x + width - 7, top + 6, 2, height - 12)
            ctx.fillRect(x + width - 4, top + 6, 2, height - 12)
        }
        ctx.restore()
        const isSelected = selection.has(clip)
        if (isSelected) {
            ctx.strokeStyle = '#ffffff'
            ctx.lineWidth = 5
            ctx.stroke()
        }
        ctx.strokeStyle = palette.ink
        ctx.lineWidth = isSelected ? 2.5 : 1
        ctx.stroke()
        ctx.restore()
    }

    /** The notes of the pattern in miniature, and a notch each time it starts again. */
    #drawNotes(ctx, pattern, clip, { x, width, top, height, measureCount }, palette) {
        const { layout } = this.#view
        const { measureWidth } = layout
        const length = measuresForPattern(pattern)
        const offset = clip.offsetMeasures ?? 0
        const lineHeight = (height - 6) / NOTE_LINES
        const marks = noteMarks(pattern)
        const isReadable = measureWidth >= 12
        ctx.fillStyle = palette.ink
        for (let pass = Math.floor(offset / length); pass * length < offset + measureCount; pass++) {
            const start = x + (pass * length - offset) * measureWidth
            if (start > layout.width) break
            if (start + length * measureWidth < 0) continue
            if (start > x + 1) {
                ctx.fillRect(start - 0.5, top, 1, 4)
                ctx.fillRect(start - 0.5, top + height - 4, 1, 4)
            }
            if (!isReadable) continue
            for (const { at, length: held, line } of marks) {
                const left = start + at * measureWidth
                if (left > layout.width || left > x + width || left < x - 1) continue
                ctx.fillRect(left, top + 4 + line * lineHeight, Math.max(1.5, held * measureWidth - 1), lineHeight - 2)
            }
        }
    }

    #drawLane(ctx, line, palette) {
        const { layout } = this.#view
        const { lane, top } = line
        const points = this.#view.pointsOf(line)
        const target = automationTarget(lane.target)
        const height = line.height - ROW_INSET - 2
        const bottom = top + height + 1
        const stepWidth = layout.measureWidth / LANE_STEPS_PER_MEASURE
        // three colors apart, so that two lanes one under the other stay two
        const tone = palette.tones[(line.idx * 3 + 1) % TONES.length]
        const color = lane.bypassed ? mix(palette.ground, palette.ink, 0.35) : tone
        const yOf = (value) => bottom - value * height

        const firstStep = Math.floor(layout.first * LANE_STEPS_PER_MEASURE)
        const lastStep = Math.min(
            Math.ceil((layout.first + layout.span) * LANE_STEPS_PER_MEASURE),
            Math.ceil(layout.songEnd) * LANE_STEPS_PER_MEASURE,
        )
        // a curve is drawn as it is heard: held, or gliding along what was drawn by hand
        const valueAt = (position) => laneValueAt({ ...lane, points }, position)
        const stride = Math.max(1, Math.floor(1 / stepWidth))
        for (let step = firstStep; step < lastStep; step += stride) {
            const value = heldValueAt(points, step)
            if (value === null) continue
            const x = layout.xOf(step / LANE_STEPS_PER_MEASURE)
            const width = stepWidth * stride
            if (target.isSwitch) {
                ctx.fillStyle = color
                if (isOn(value)) ctx.fillRect(x, top + 3, width + 0.5, height - 3)
                else ctx.fillRect(x, bottom - 3, width + 0.5, 2)
                continue
            }
            const next = valueAt(step + 0.999) ?? value
            ctx.beginPath()
            ctx.moveTo(x, bottom)
            ctx.lineTo(x, yOf(value))
            ctx.lineTo(x + width + 0.3, yOf(next))
            ctx.lineTo(x + width + 0.3, bottom)
            ctx.fillStyle = mix(color, '#ffffff', 0.5)
            ctx.fill()
            ctx.beginPath()
            ctx.moveTo(x, yOf(value))
            ctx.lineTo(x + width + 0.3, yOf(next))
            ctx.strokeStyle = color
            ctx.lineWidth = 2.5
            ctx.stroke()
        }
        if (target.neutral !== undefined) {
            ctx.strokeStyle = palette.ink
            ctx.lineWidth = 1
            ctx.setLineDash([4, 4])
            ctx.beginPath()
            const y = Math.round(yOf(target.neutral)) + 0.5
            ctx.moveTo(0, y)
            ctx.lineTo(layout.width, y)
            ctx.stroke()
            ctx.setLineDash([])
        }
    }
}
