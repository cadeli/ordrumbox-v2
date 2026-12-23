/**
 * Standard MIDI File (SMF) parser.
 * Parses Type 0 or Type 1 MIDI files from Uint8Array.
 */

export function readUint32BE(bytes, offset) {
    return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

export function readUint16BE(bytes, offset) {
    return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0
}

export function decodeVLQ(bytes, offset) {
    let value = 0,
        bytesRead = 0,
        b
    do {
        b = bytes[offset + bytesRead]
        value = (value << 7) | (b & 0x7f)
        bytesRead++
    } while (b & 0x80)
    return { value, bytesRead }
}

/**
 * @param {Uint8Array} bytes
 * @param {number} dataOffset
 * @param {number} length
 * @returns {MidiEvent[]}
 */
function parseMTrkEvents(bytes, dataOffset, length) {
    /** @type {MidiEvent[]} */
    const events = []
    let pos = dataOffset
    let cursor = 0
    const end = Math.min(dataOffset + length, bytes.length)
    let runningStatus = 0
    while (pos < end) {
        const vlq = decodeVLQ(bytes, pos)
        pos += vlq.bytesRead
        cursor += vlq.value
        let b0 = bytes[pos]

        if (b0 & 0x80) {
            runningStatus = b0
            pos++
        } else {
            b0 = runningStatus
        }

        if (b0 === 0xff) {
            const type = bytes[pos]
            const lv = decodeVLQ(bytes, pos + 1)
            events.push({
                absTick: cursor,
                type: 'meta',
                metaType: type,
                data: Array.from(bytes.slice(pos + 1 + lv.bytesRead, pos + 1 + lv.bytesRead + lv.value)),
            })
            pos += 1 + lv.bytesRead + lv.value
            runningStatus = 0
        } else if (b0 === 0xf0 || b0 === 0xf7) {
            // SysEx: a length then that many bytes, nothing an import can use
            const lv = decodeVLQ(bytes, pos)
            pos += lv.bytesRead + lv.value
            runningStatus = 0
        } else {
            const hi = b0 & 0xf0
            const channel = b0 & 0x0f
            if (hi === 0xc0 || hi === 0xd0) {
                events.push({ absTick: cursor, type: 'midi', status: hi, channel, program: bytes[pos] })
                pos += 1
            } else {
                events.push({
                    absTick: cursor,
                    type: 'midi',
                    status: hi,
                    channel,
                    note: bytes[pos],
                    velocity: bytes[pos + 1] ?? 0,
                })
                pos += 2
            }
        }
    }
    return events
}

/**
 * MThD header, plus the tempo read from the tracks.
 * @typedef {object} MidiHeader
 * @property {number} format
 * @property {number} trackCount
 * @property {number} division
 * @property {number|null} tempo - microseconds per quarter note, null when the file sets none
 */

/**
 * Un evenement de piste, meta ou MIDI.
 * @typedef {object} MidiEvent
 * @property {number} absTick
 * @property {'meta'|'midi'} type
 * @property {number} [metaType]
 * @property {number[]} [data]
 * @property {number} [status]
 * @property {number} [channel]
 * @property {number} [note]
 * @property {number} [velocity]
 * @property {number} [program]
 */

/**
 * Parse a MIDI Uint8Array into a structured object.
 * @param {Uint8Array} bytes - Raw MIDI file bytes
 * @returns {{ header: MidiHeader, tracks: MidiEvent[][], trackNames: string[] }}
 */
export function parseMidi(bytes) {
    /** @type {MidiHeader} */
    const header = { format: 0, trackCount: 0, division: 96, tempo: null }
    const tracks = []

    let i = 0
    while (i + 8 <= bytes.length) {
        const tag = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3])
        const length = readUint32BE(bytes, i + 4)

        if (tag === 'MThd') {
            header.format = readUint16BE(bytes, i + 8)
            header.trackCount = readUint16BE(bytes, i + 10)
            header.division = readUint16BE(bytes, i + 12)
        } else if (tag === 'MTrk') {
            tracks.push(parseMTrkEvents(bytes, i + 8, length))
        }
        i += 8 + length
    }

    const trackNames = tracks.map((trackEvents) => {
        const nameEvent = trackEvents.find((e) => e.type === 'meta' && e.metaType === 0x03)
        return nameEvent ? String.fromCharCode(...nameEvent.data) : ''
    })

    header.tempo = findTempo(tracks)

    return { header, tracks, trackNames }
}

/**
 * The tempo in effect when the first note sounds; a file that sets one only
 * later gets that one. A pattern has a single tempo, so later changes are dropped.
 * @param {MidiEvent[][]} tracks
 * @returns {number|null} microseconds per quarter note
 */
function findTempo(tracks) {
    const events = tracks.flat()
    const firstNoteTick = events
        .filter((e) => e.type === 'midi' && e.status === 0x90 && e.velocity > 0)
        .reduce((min, e) => Math.min(min, e.absTick), Infinity)
    const tempos = events
        .filter((e) => e.type === 'meta' && e.metaType === 0x51 && e.data.length === 3)
        .map((e) => ({ absTick: e.absTick, tempo: (e.data[0] << 16) | (e.data[1] << 8) | e.data[2] }))
        .filter((t) => t.tempo > 0)
        .sort((a, b) => a.absTick - b.absTick)
    return (tempos.filter((t) => t.absTick <= firstNoteTick).at(-1) ?? tempos[0])?.tempo ?? null
}

/**
 * Collect all Note On events, of every track: the first track of a format 1 file
 * usually holds the tempo alone, but some writers put notes in it.
 * @param {{ tracks: MidiEvent[][] }} midi - Parsed MIDI object from parseMidi()
 * @returns {Array<{ absTick: number, channel: number, note: number, velocity: number, trackIdx: number }>}
 */
export function findAllNotes(midi) {
    return midi.tracks.flatMap((events, trackIdx) =>
        events
            .filter((ev) => ev.type === 'midi' && ev.status === 0x90 && ev.velocity > 0)
            .map(({ absTick, channel, note, velocity }) => ({ absTick, channel, note, velocity, trackIdx })),
    )
}

/**
 * Convert velocity 0-127 to normalized 0-1.
 */
export function midiVelocityToNormalized(velocity) {
    return Math.round((velocity / 127) * 100) / 100
}

/**
 * Check if Web MIDI API is supported in this browser.
 */
export function isMidiSupported() {
    return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function'
}

/**
 * Extract program changes per channel from parsed MIDI tracks.
 * @param {{ tracks: Array }} midi - Parsed MIDI object
 * @returns {Map<number, number>} channel → program number (0-based)
 */
export function extractProgramChanges(midi) {
    const channelProgram = new Map()
    for (const events of midi.tracks) {
        for (const ev of events) {
            if (ev.type === 'midi' && ev.status === 0xc0) {
                channelProgram.set(ev.channel, ev.program)
            }
        }
    }
    return channelProgram
}

/**
 * Parse a raw MIDI Note On message (3 bytes: status, note, velocity).
 * @param {Uint8Array|number[]} data - Raw MIDI message bytes
 * @returns {{ noteKey: number, channel: number, velocity: number }|null}
 */
export function parseMidiNoteOn(data) {
    if (!data || data.length < 3) return null
    const status = data[0]
    if ((status & 0xf0) !== 0x90) return null
    const channel = status & 0x0f
    const noteKey = data[1] & 0x7f
    const velocity = data[2] & 0x7f
    if (velocity === 0) return null // Note On with velocity 0 = Note Off
    return { noteKey, channel, velocity }
}

/**
 * Parse a MIDI realtime message.
 * @param {number} status - Status byte
 * @returns {'start'|'stop'|'continue'|'clock'|'active'|'reset'|null}
 */
export function parseMidiRealtime(status) {
    switch (status) {
        case 0xfa:
            return 'start'
        case 0xfc:
            return 'stop'
        case 0xfb:
            return 'continue'
        case 0xf8:
            return 'clock'
        case 0xfe:
            return 'active'
        case 0xff:
            return 'reset'
        default:
            return null
    }
}

/**
 * Estimate BPM from MIDI clock pulse timestamps (in ms).
 * @param {number[]} pulseTimes - Array of performance.now() timestamps for clock pulses
 * @returns {number|null} Estimated BPM or null if insufficient data
 */
export function estimateBpmFromClockPulses(pulseTimes) {
    if (!pulseTimes || pulseTimes.length < 4) return null
    const intervals = []
    for (let i = 1; i < pulseTimes.length; i++) {
        intervals.push(pulseTimes[i] - pulseTimes[i - 1])
    }
    intervals.sort((a, b) => a - b)
    const median = intervals[Math.floor(intervals.length / 2)]
    if (median <= 0) return null
    // MIDI clock: 24 pulses per quarter note
    return Math.round(60000 / median / 24)
}

/**
 * Update clock pulse tracking array, keeping only recent pulses.
 * @param {number[]} pulseTimes - Existing pulse timestamps
 * @param {number} now - Current timestamp from performance.now()
 * @returns {number[]} Updated pulse times (last 32 pulses ≈ 0.7 s at 120 BPM)
 */
export function updateClockPulseTracking(pulseTimes, now) {
    const updated = [...pulseTimes, now]
    // Keep the last 32 pulses: a 24 PPQN clock delivers 48 pulses/s at
    // 120 BPM, so this spans ≈0.7 s of clock history.
    return updated.slice(-32)
}
