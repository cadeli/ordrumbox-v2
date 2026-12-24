// e2e/helpers/ui_session.js
// What a spec waits for in the browser's storage.

import { expect } from '@playwright/test'

/**
 * Triggers the debounced pattern write (resourcesLoader.persistPatterns,
 * 500ms debounce) and waits until IndexedDB actually holds the in-memory
 * state. Compares content instead of sleeping: the test only continues once
 * what it is about to snapshot is exactly what a reload would read back.
 */
export async function waitForPatternsPersisted(page) {
    await page.evaluate(() => window.__e2e.serviceRegistry.resourcesLoader.persistPatterns())
    await expect
        .poll(
            () =>
                page.evaluate(async () => {
                    const { getCachedPatterns } = await import('/src/cache/idb_cache.js')
                    const cached = await getCachedPatterns()
                    const { appState } = window.__e2e
                    // Must mirror what persistPatterns() writes: infos, patterns
                    // and the arrangements (songs).
                    const expected = {
                        infos: appState.songInfos ?? {},
                        patterns: appState.patterns,
                        songs: appState.songs ?? [],
                    }
                    return JSON.stringify(cached ?? null) === JSON.stringify(expected)
                }),
            { timeout: 15_000 },
        )
        .toBe(true)
}
