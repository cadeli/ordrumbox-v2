/**
 * @vitest-environment jsdom
 *
 * The bundled font: its file, its licence notice, and the link that gives it to the splash.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const root = resolve(__dirname, '..')
const read = (p) => readFileSync(resolve(root, p), 'utf-8')
const readBytes = (p) => readFileSync(resolve(root, p))

const WOFF2_MAGIC = [0x77, 0x4f, 0x46, 0x32] // 'wOF2'

describe('bundled font assets', () => {
    it('links fonts.css from index.html (splash loads before styles.css)', () => {
        const html = read('index.html')
        expect(html).toMatch(/<link rel="stylesheet" href="\.\/src\/ui\/fonts\.css" \/>/)
    })
})

describe('Maple Mono', () => {
    it('ships the font with its OFL notice and draws the splash with it', () => {
        const bytes = readBytes('src/ui/fonts/MapleMonoNL-Bold.woff2')
        expect([...bytes.subarray(0, 4)]).toEqual(WOFF2_MAGIC)
        expect(read('src/ui/fonts/OFL-MapleMono.txt')).toMatch(/SIL OPEN FONT LICENSE/i)
        expect(read('src/ui/fonts.css')).toContain("url('./fonts/MapleMonoNL-Bold.woff2')")
        expect(read('index.html')).toMatch(/font-family:\s*'MapleMono'/)
    })
})

describe('licence mentions', () => {
    it('credits the font in the README licence section', () => {
        const readme = read('README.md')
        expect(readme).toContain('SIL Open Font License')
        expect(readme).toContain('OFL-MapleMono.txt')
    })
})
