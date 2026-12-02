import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearModelCatalogCache, fetchModelCatalog, fetchModelFamilies } from './modelCatalog'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const storage = new Map<string, string>()

beforeEach(() => {
  clearModelCatalogCache()
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearModelCatalogCache()
})

describe('公开模型目录', () => {
  it('使用站点 app-name 请求并按类型缓存版本组', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/app/config')) {
        return jsonResponse({ siteKey: 'aurora', appName: 'Aurora' })
      }
      expect(url).toContain('/models?type=CHAT')
      return jsonResponse({
        groups: [{ groupKey: 'chat-group', label: 'Chat Group', company: 'OpenAI', modelCount: 1 }],
        models: [
          {
            modelKey: 'chat-group',
            modelName: 'Chat Group',
            modelType: 'CHAT',
            groupKey: 'chat-group',
            tags: ['对话'],
            thinking: true,
          },
        ],
        totalModels: 1,
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const first = await fetchModelCatalog('CHAT')
    const second = await fetchModelCatalog('CHAT')

    expect(first).toBe(second)
    expect(first.models[0]).toMatchObject({
      modelKey: 'chat-group',
      modelName: 'Chat Group',
      thinking: true,
    })
    const catalogCall = fetchMock.mock.calls.find(([input]) => String(input).includes('/models?'))
    expect(new Headers(catalogCall?.[1]?.headers).get('app-name')).toBe('aurora')
    expect(
      fetchMock.mock.calls.filter(([input]) => String(input).includes('/models?')),
    ).toHaveLength(1)
  })

  it('force 会绕过缓存重新拉取空目录', async () => {
    let catalogCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith('/app/config')) return jsonResponse({ siteKey: 'default' })
        catalogCalls += 1
        return jsonResponse({ groups: [], models: [], totalModels: 0 })
      }),
    )

    await expect(fetchModelCatalog('IMAGE')).resolves.toEqual({
      groups: [],
      models: [],
      totalModels: 0,
    })
    await fetchModelCatalog('IMAGE', { force: true })
    expect(catalogCalls).toBe(2)
  })

  it('厂商家族视图只使用接口返回的组 key', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        if (String(input).endsWith('/app/config')) return jsonResponse({ siteKey: 'default' })
        return jsonResponse({
          families: [
            {
              familyKey: 'openai',
              displayName: 'OpenAI',
              modelCount: 1,
              models: [
                {
                  modelKey: 'image-group',
                  modelName: 'Image Group',
                  modelType: 'IMAGE',
                  groupKey: 'image-group',
                },
              ],
            },
          ],
          totalFamilies: 1,
          totalModels: 1,
        })
      }),
    )

    const catalog = await fetchModelFamilies('IMAGE')
    expect(catalog.families[0]?.models[0]).toMatchObject({
      modelKey: 'image-group',
      groupKey: 'image-group',
    })
  })
})
