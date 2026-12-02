import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAuthSession } from './backend'
import { generateCanvasImage } from './aiCanvas'

const storage = new Map<string, string>()

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  setAuthSession({ accessToken: 'test-token' })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('generateCanvasImage compatibility fallback', () => {
  it.each([404, 502])('does not issue a second generation request for HTTP %i', async (status) => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'generation failed' }, status))
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateCanvasImage({
        prompt: '生成一张海报',
        imageModel: 'image-group',
      }),
    ).rejects.toMatchObject({ status })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not retry after the canvas request is unreachable', async () => {
    const fetchMock = vi.fn(async () => {
      throw new TypeError('network failed')
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateCanvasImage({
        prompt: '生成一张海报',
        imageModel: 'image-group',
      }),
    ).rejects.toMatchObject({ status: 0 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([405, 501])('uses the local image endpoint only for HTTP %i', async (status) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'not implemented' }, status))
      .mockResolvedValueOnce(
        jsonResponse({ images: [{ url: 'https://cdn.example.test/result.png' }] }),
      )
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      generateCanvasImage({
        prompt: '生成一张海报',
        imageModel: 'image-group',
        aspectRatio: '1:1',
        resolution: '1K',
      }),
    ).resolves.toEqual({ url: 'https://cdn.example.test/result.png' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
