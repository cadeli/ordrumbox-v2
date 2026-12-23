// src/patterns/kit_merge.js
// Merges the kits of a new release with the kits stored in the browser.

/** @typedef {{name: string, isEdited?: boolean, instruments: Array<{url: string}>}} Kit */

/**
 * The shipped kits are refreshed, except the ones the user edited; the kits the user
 * imported are kept. An edited kit loses only the shipped samples that no longer exist.
 * @param {Kit[]} shipped
 * @param {Kit[]} previous
 * @returns {Kit[]}
 */
export function mergeKits(shipped, previous) {
    const shippedNames = new Set(shipped.map((kit) => kit.name))
    const shippedUrls = new Set(shipped.flatMap((kit) => (kit.instruments ?? []).map(({ url }) => url)))
    // an imported sample is a bare file name, a shipped one lives in a kit folder
    const isAvailable = ({ url }) => !url.includes('/') || shippedUrls.has(url)

    const refreshed = shipped.map((kit) => {
        const edited = previous.find(({ name, isEdited }) => isEdited && name === kit.name)
        return edited ? { ...edited, instruments: edited.instruments.filter(isAvailable) } : kit
    })
    return [...refreshed, ...previous.filter(({ name }) => !shippedNames.has(name))]
}
