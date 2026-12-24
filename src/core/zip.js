// src/core/zip.js
//
// Several files in one: a ZIP archive without compression, which WAV files would
// hardly gain from.

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let bit = 0; bit < 8; bit++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1
    return c
})

/** @param {Uint8Array} bytes */
function crc32(bytes) {
    // Tens of megabytes of audio: a plain loop
    let crc = 0xffffffff
    for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
}

const VERSION = 20
/** File names are UTF-8. */
const FLAGS = 0x0800
/** 1 January 1980, the first day the format knows. */
const DATE = 0x0021

/** Little-endian fields: `[size in bytes, value]`. @param {Array<[2|4, number]>} fields */
function record(fields) {
    const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)))
    let at = 0
    for (const [size, value] of fields) {
        if (size === 2) view.setUint16(at, value, true)
        else view.setUint32(at, value, true)
        at += size
    }
    return new Uint8Array(view.buffer)
}

/**
 * @param {Array<{name: string, blob: Blob}>} files
 * @returns {Promise<Blob>}
 */
export async function zipFiles(files) {
    const parts = []
    const directory = []
    let offset = 0
    for (const { name, blob } of files) {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const fileName = new TextEncoder().encode(name)
        /** @type {Array<[2|4, number]>} what both headers of a file say */
        const common = [
            [2, VERSION],
            [2, FLAGS],
            [2, 0],
            [2, 0],
            [2, DATE],
            [4, crc32(bytes)],
            [4, bytes.length],
            [4, bytes.length],
            [2, fileName.length],
            [2, 0],
        ]
        const header = record([[4, 0x04034b50], ...common])
        parts.push(header, fileName, bytes)
        directory.push(
            record([[4, 0x02014b50], [2, VERSION], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]),
            fileName,
        )
        offset += header.length + fileName.length + bytes.length
    }
    const directorySize = directory.reduce((sum, { length }) => sum + length, 0)
    const end = record([
        [4, 0x06054b50],
        [2, 0],
        [2, 0],
        [2, files.length],
        [2, files.length],
        [4, directorySize],
        [4, offset],
        [2, 0],
    ])
    return new Blob([...parts, ...directory, end], { type: 'application/zip' })
}
