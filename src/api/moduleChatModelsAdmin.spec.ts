import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_API_KEY_STORAGE } from './adminSession'
import { fetchModuleChatModels, updateModuleChatModels } from './moduleChatModelsAdmin'

const storage = new Map<string, string>()

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  storage.clear()
  storage.set(ADMIN_API_KEY_STORAGE, 'test-admin-key')
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
    configured: { 'super-agent': 'chat-a', 'ai-education': null, commerce: 'chat-b' },
  })))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('模块默认 CHAT 模型 API', () => {
  it('读取模块配置', async () => {
    await expect(fetchModuleChatModels()).resolves.toEqual({
      configured: { 'super-agent': 'chat-a', 'ai-education': null, commerce: 'chat-b' },
    })
    expect(String(vi.mocked(fetch).mock.calls[0]?.[0])).toContain('/site-settings/module-chat-models')
  })

  it('以 PUT 提交配置对象', async () => {
    const models = { 'super-agent': null, 'ai-education': 'chat-a', commerce: 'chat-b' }
    await updateModuleChatModels(models)
    const [url, init] = vi.mocked(fetch).mock.calls[0] ?? []
    expect(String(url)).toContain('/site-settings/module-chat-models')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ models })
  })
})
