/**
 * @vitest-environment jsdom
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { downloadBlob, downloadJson } from '../src/ui/components/download.js'

describe('file downloads', () => {
    /** @type {{href: string, name: string}[]} */
    let clicked

    beforeEach(() => {
        clicked = []
        vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() })
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click() {
            clicked.push({ href: this.href, name: this.download })
        })
    })

    afterEach(() => {
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    it('saves a blob under the given name, then frees its URL', () => {
        downloadBlob(new Blob(['x']), 'file.wav')

        expect(clicked).toEqual([{ href: 'blob:mock', name: 'file.wav' }])
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock')
    })

    it('saves data as a JSON file', async () => {
        downloadJson({ a: 1 }, 'file.json')

        expect(clicked).toEqual([{ href: 'blob:mock', name: 'file.json' }])
        const [blob] = vi.mocked(URL.createObjectURL).mock.calls[0]
        expect(blob.type).toBe('application/json')
        expect(JSON.parse(await blob.text())).toEqual({ a: 1 })
    })
})
