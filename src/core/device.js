// src/core/device.js
// Device-class detection (user agent) + orientation watching.
// Pure module: no imports outside core — see tests/module_graph.test.js.

/**
 * Device class derived from the user agent.
 * Size is deliberately NOT part of this classification: a narrow desktop
 * window is still a desktop, and a large tablet is still a tablet.
 * @returns {'phone' | 'tablet' | 'desktop'}
 */
export function detectDeviceClass() {
    if (typeof navigator === 'undefined') return 'desktop'
    const userAgent = navigator.userAgent || ''
    const platform = navigator.platform || ''

    // iPadOS 13+ masquerades as desktop Safari (Macintosh + multi-touch)
    if (/iPad/.test(userAgent) || (platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)) {
        return 'tablet'
    }
    // Windows Phone UAs may embed an "Android" compat token → check first
    if (/Windows Phone|IEMobile|Opera Mini|webOS|BlackBerry|BB10/i.test(userAgent)) {
        return 'phone'
    }
    // Android: phones carry "Mobi"/"Mobile", tablets do not
    if (/Android/.test(userAgent)) {
        return /Mobi|Mobile/i.test(userAgent) ? 'phone' : 'tablet'
    }
    if (/iPhone|iPod/i.test(userAgent)) {
        return 'phone'
    }
    if (/Tablet|Kindle|Silk/i.test(userAgent)) {
        return 'tablet'
    }
    if (/Mobi|Mobile|Phone/i.test(userAgent)) {
        return 'phone'
    }
    return 'desktop'
}

/** True when the device itself is a phone or a tablet (regardless of window size). */
export function isCompactDevice() {
    return detectDeviceClass() !== 'desktop'
}
