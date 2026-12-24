import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const TOKEN = '__BUILD_ID__'
const RELEASE_FLAG = 'const RELEASE_BUILD = false'
const RELEASE_FLAG_STAMPED = 'const RELEASE_BUILD = true'
const BUNDLE_LIST = 'const BUNDLE_FILES = []'
/**
 * What the app needs to start, with its characters and the logo of the splash: a first visit
 * shows some of them before the worker is there to cache them. Kits, data and other images are cached when used.
 */
const BUNDLE_FILE = /\.(js|css|woff2)$|\/(dj|drummer|guitarist|crew|logo2)\.[\w-]{8}\.png$/

export function computeBuildId(content) {
    return createHash('sha256').update(content).digest('hex').slice(0, 8)
}

/** @param {string} distPath @returns {string[]} the bundle files, relative to the worker, in a stable order */
function listBundleFiles(distPath) {
    const assetsPath = resolve(distPath, 'assets')
    if (!existsSync(assetsPath)) return []
    return readdirSync(assetsPath, { recursive: true })
        .map((file) => `./assets/${String(file).replaceAll('\\', '/')}`)
        .filter((file) => BUNDLE_FILE.test(file))
        .sort()
}

/**
 * Writes <distDir>/sw.js from the sw.js source, stamping the cache name with a
 * build id derived from dist/index.html (which references the hashed bundles) and
 * flipping RELEASE_BUILD so the worker uses its release cache strategy, and listing the
 * bundle files so that it caches them when it installs.
 * Each deploy therefore gets a unique CACHE_NAME and old caches are purged on activate.
 */
export function buildSw({ root = process.cwd(), distDir = 'dist', swSource = 'sw.js' } = {}) {
    const distPath = resolve(root, distDir)
    const htmlPath = resolve(distPath, 'index.html')
    if (!existsSync(htmlPath)) {
        throw new Error(`sw build: missing ${htmlPath} (run vite build first)`)
    }

    const sourcePath = resolve(root, swSource)
    const source = readFileSync(sourcePath, 'utf8')
    if (!source.includes(TOKEN)) {
        throw new Error(`sw build: ${sourcePath} does not contain the ${TOKEN} token`)
    }
    if (!source.includes(RELEASE_FLAG)) {
        throw new Error(`sw build: ${sourcePath} does not contain "${RELEASE_FLAG}"`)
    }

    if (!source.includes(BUNDLE_LIST)) {
        throw new Error(`sw build: ${sourcePath} does not contain "${BUNDLE_LIST}"`)
    }

    const buildId = computeBuildId(readFileSync(htmlPath))
    const outFile = resolve(distPath, 'sw.js')
    mkdirSync(dirname(outFile), { recursive: true })
    const stamped = source
        .split(TOKEN)
        .join(buildId)
        .replace(RELEASE_FLAG, RELEASE_FLAG_STAMPED)
        .replace(BUNDLE_LIST, `const BUNDLE_FILES = ${JSON.stringify(listBundleFiles(distPath))}`)
    writeFileSync(outFile, stamped)

    return { buildId, outFile }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const { buildId, outFile } = buildSw()
    console.log(`sw build: ${outFile} (build id ${buildId})`)
}
