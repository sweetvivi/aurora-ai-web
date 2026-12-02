import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAuthSession } from './backend'
import { createImageTask } from './imageGeneration'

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

describe('createImageTask', () => {
  it('keeps the HTTP status for model fallback handling', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: '模型版本组不存在' }, 404))
    vi.stubGlobal('fetch', fetchMock)

    const task = await createImageTask({
      prompt: '生成一张海报',
      model: 'missing-image-group',
      size: '1024x1024',
    })

    expect(task.status).toBe('failed')
    expect(task.errorStatus).toBe(404)
    expect(task.errorMessage).toContain('模型版本组不存在')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
