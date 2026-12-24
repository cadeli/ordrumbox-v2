/**
 * Copies the shared assets of the orDrumbox Rust app into this one:
 *
 *   node scripts/sync_rust_assets.mjs [path to ordrumbox-v2-r]
 *
 * - `kits/` and `data/kits.json`, `data/library.json`, `data/demos/*.json`: copied as they are;
 * - `images/dj.png`, `images/drummer.png`, `images/guitarist.png`: the DJ of the Cartoon scheme
 *   and his two musicians, eight poses each, one under the other;
 * - `images/crew.png`: the nine faces of the Breed screen, one under the other;
 * - `data/patterns/<id>.json`: one file per pattern of the starter library;
 * - `data/demos/index.json`: written here, the list the demo browser opens with.
 *
 * - `data/synth_presets.json`: only the presets this app already ships, by name.
 *
 * A preset that changes must reach the users who never touched it: list its former
 * fingerprint in src/patterns/former_presets.js and bump PRESETS_REVISION.
 *
 * Bump ASSETS_REVISION (src/core/constants.js) after a sync that changes a kit.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const INDEX_FILE = 'index.json'

const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))

/** Names of the demo files of a folder, in display order, without the index. */
export function demoFileNames(demosDir) {
    return readdirSync(demosDir)
        .filter((name) => name.endsWith('.json') && name !== INDEX_FILE)
        .sort()
}

/** The demo browser's list: every style with the names of its songs and patterns. */
export function buildDemoIndex(demosDir) {
    const entry = ({ id, name }) => ({ id, name })
    return demoFileNames(demosDir).map((file) => {
        const { info, songs = [], patterns = [] } = readJson(join(demosDir, file))
        return {
            file,
            name: info.name,
            description: info.description,
            songs: songs.map(entry),
            patterns: patterns.map(entry),
        }
    })
}

function syncAssets(rustRoot) {
    const source = join(rustRoot, 'assets')
    const target = join(ROOT, 'assets')
    if (!existsSync(join(source, 'data', 'demos'))) throw new Error(`No orDrumbox Rust assets in ${source}`)

    const filter = (path) => !path.endsWith('.DS_Store')
    for (const folder of ['kits', 'data/demos', 'data/patterns']) {
        rmSync(join(target, folder), { recursive: true, force: true })
    }
    for (const path of [
        'kits',
        'data/demos',
        'data/kits.json',
        'data/library.json',
        'images/dj.png',
        'images/drummer.png',
        'images/guitarist.png',
        'images/crew.png',
    ]) {
        cpSync(join(source, path), join(target, path), { recursive: true, filter })
    }

    const presetsPath = join(target, 'data', 'synth_presets.json')
    const presets = readJson(join(source, 'data', 'synth_presets.json'))
    const shipped = Object.keys(readJson(presetsPath)).map((name) => [name, presets[name]])
    writeFileSync(presetsPath, JSON.stringify(Object.fromEntries(shipped), null, 2) + '\n')

    const patternsDir = join(target, 'data', 'patterns')
    mkdirSync(patternsDir)
    for (const pattern of readJson(join(target, 'data', 'library.json')).patterns) {
        writeFileSync(join(patternsDir, `${pattern.id}.json`), JSON.stringify(pattern, null, 2) + '\n')
    }

    const demosDir = join(target, 'data', 'demos')
    writeFileSync(join(demosDir, INDEX_FILE), JSON.stringify(buildDemoIndex(demosDir), null, 2) + '\n')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    syncAssets(resolve(process.argv[2] ?? join(ROOT, '..', 'ordrumbox-v2-r')))
}
