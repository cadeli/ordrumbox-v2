import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NOTE_DEFAULTS } from '../src/core/note_schema.js'
import { PATTERN_DEFAULTS } from '../src/model/pattern_schema.js'
import { TRACK_DEFAULTS } from '../src/model/track_schema.js'
import { validatePatternJson } from '../src/logic/commands/pattern_import.js'
import { fixPattern } from '../src/patterns/fixer.js'
import { patternFromFile, patternToFile } from '../src/patterns/file_format.js'
import { tools } from '../ordrumboxMcpserver.mjs'

const read = (...path) => readFileSync(join(import.meta.dirname, '..', ...path), 'utf8')
const spec = read('docs', 'pattern-json-format.md')

/** File key → runtime key, from every "File key | Runtime key" table of the spec. */
const documented = new Map(
    [...spec.matchAll(/^\| `(\w+)`\s*\| (?:`(\w+)`|same)\s*\|/gm)].map(([, file, runtime]) => [file, runtime ?? file]),
)
const example = JSON.parse([...spec.matchAll(/```json\n([\s\S]*?)```/g)].at(-1)[1])

describe('docs stay aligned with the code', () => {
    it('the pattern spec lists every key under the name a file holds', () => {
        const track = { ...TRACK_DEFAULTS, notes: [{ ...NOTE_DEFAULTS }] }
        const file = patternToFile({ ...PATTERN_DEFAULTS, tracks: [track] })
        const keys = [file, file.tracks[0], file.tracks[0].notes[0]].flatMap(Object.keys)
        expect(keys.filter((key) => !documented.has(key))).toEqual([])
    })

    it('the example of the pattern spec is a valid file using file names only', () => {
        expect(validatePatternJson(example)).toEqual({ ok: true })
        expect(patternToFile(example)).toEqual(example)

        const { tracks } = fixPattern(patternFromFile(example))
        expect(tracks.map((t) => t.notes.length)).toEqual([3, 2, 3])
        expect(tracks[1].notes[1]).toMatchObject({ beat: 3, beatStep: 2, every: 4, retriggerCount: 3, pos: 1 })
        const keys = tracks.flatMap((t) => [t, ...t.notes]).flatMap(Object.keys)
        const known = new Set([...Object.keys(TRACK_DEFAULTS), ...Object.keys(NOTE_DEFAULTS), 'stepPercent'])
        expect(keys.filter((key) => !known.has(key))).toEqual([])
    })

    it('MCP_TOOLS.md documents every tool and every updateTrack property', () => {
        const doc = read('MCP_TOOLS.md')
        for (const { name } of tools) expect(doc, name).toContain(`### ${name}\n`)
        const { updates, noteUpdates } = tools.find((t) => t.name === 'updateTrack').inputSchema.properties
        for (const key of [...Object.keys(updates.properties), ...Object.keys(noteUpdates.properties)]) {
            expect(doc, key).toContain(`\`${key}\``)
        }
    })
})
