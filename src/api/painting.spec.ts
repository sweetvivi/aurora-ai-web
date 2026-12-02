import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAuthSession } from './backend'
import { createPainting, fetchPaintingGallery } from './painting'

/**
 * 绘画作品广场的取数口径。
 *
 * V88 起四个页面共用同一份作品数据（`/files/works`），所以这里守住的是：
 *  1. 走共用端点，不再按 `source` 划分可见范围（在别的页面产出的图，绘画页也要能看到）；
 *  2. 本地再兜一层：参考图（reference）不算作品。
 */

const storage = new Map<string, string>()

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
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

describe('fetchPaintingGallery', () => {
  it('reads the shared work list and keeps reference images out', async () => {
    const requested: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        requested.push(url)
        if (url.includes('/conversations')) {
          return jsonResponse({
            items: [{ id: 11, title: 'AI绘画：一只戴帽子的猫', updatedAt: '2026-11-01T10:00:00' }],
            total: 1,
          })
        }
        return jsonResponse({
          items: [
            {
              id: 5,
              url: '/api/v1/files/5/content',
              mimeType: 'image/png',
              assetType: 'generated',
              conversationId: 11,
              originalName: 'generated-1.png',
              createdAt: '2026-11-01T10:00:00',
            },
            {
              // 参考图不是作品，即便它挂在同一个会话上
              id: 6,
              url: '/api/v1/files/6/content',
              mimeType: 'image/png',
              assetType: 'reference',
              conversationId: 11,
              originalName: 'reference.png',
              createdAt: '2026-11-01T10:00:00',
            },
          ],
          total: 2,
        })
      }),
    )

    const page = await fetchPaintingGallery()

    const filesRequest = requested.find((url) => url.includes('/files/works'))
    expect(filesRequest).toBeDefined()
    // 共用列表：带上 source 反而会把别的页面产出的作品筛掉
    expect(filesRequest).not.toContain('source=')

    expect(page.items.map((item) => item.fileId)).toEqual([5])
    // 提示词来自绘画会话标题，而不是文件名
    expect(page.items[0]?.prompt).toBe('一只戴帽子的猫')
    // 只查绘画会话：聊天侧只查 CHAT，两边历史彻底分开
    const conversationsRequest = requested.find((url) => url.includes('/conversations'))
    expect(conversationsRequest).toContain('type=PAINTING')
    // 2 张 < 每页 24 张，没有下一页
    expect(page.hasMore).toBe(false)
  })

  it('pages the attachment list without paging the conversations that supply prompts', async () => {
    // 会话只是提示词字典：跟着页码翻的话，第 2 页的图会全部对不上会话，卡片说明退化成文件名。
    const requested: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        requested.push(url)
        if (url.includes('/conversations')) {
          return jsonResponse({ items: [], total: 0 })
        }
        return jsonResponse({ items: [], total: 61 })
      }),
    )

    const page = await fetchPaintingGallery(2, 24)

    const filesRequest = requested.find((url) => url.includes('/files/works'))
    expect(filesRequest).toContain('page=2')
    expect(filesRequest).toContain('size=24')
    const conversationsRequest = requested.find((url) => url.includes('/conversations'))
    expect(conversationsRequest).toContain('page=0')
    // 第 3 页（page=2）之后还有 61 - 72 < 0 → 没有更多
    expect(page.hasMore).toBe(false)

    const page0 = await fetchPaintingGallery(0, 24)
    expect(page0.hasMore).toBe(true)
  })
})

describe('createPainting', () => {
  it('建会话时声明 PAINTING 类型，作品容器不进聊天历史', async () => {
    const calls: Array<{ url: string; body: string }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        calls.push({ url, body: String(init?.body ?? '') })
        if (url.endsWith('/conversations')) {
          return jsonResponse({ id: 77, title: 'AI绘画：一只猫' })
        }
        if (url.includes('/messages')) {
          return jsonResponse({ id: 1, role: 'user', content: '一只猫' })
        }
        return jsonResponse({
          created: '2026-11-06T03:00:00Z',
          model: 'flux',
          count: 1,
          images: [{ fileId: 9, url: '/api/v1/files/9/content', mimeType: 'image/png' }],
        })
      }),
    )

    const painting = await createPainting({ prompt: '一只猫', model: 'flux' })

    const createCall = calls.find((call) => call.url.endsWith('/conversations'))
    expect(createCall).toBeDefined()
    expect(JSON.parse(createCall!.body)).toEqual({
      title: 'AI绘画：一只猫',
      conversationType: 'PAINTING',
    })

    // 图片挂在声明过的那个会话下，作品广场据此补提示词
    const generationCall = calls.find((call) => call.url.includes('/images/generations'))
    expect(JSON.parse(generationCall!.body).conversationId).toBe(77)
    expect(painting.images.map((image) => image.fileId)).toEqual([9])
  })

  it('文字生成按选择张数逐张请求并挂到同一会话', async () => {
    const generationBodies: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        if (url.endsWith('/conversations')) return jsonResponse({ id: 88 })
        if (url.includes('/messages')) return jsonResponse({ id: 1 })
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        generationBodies.push(body)
        const fileId = generationBodies.length
        return jsonResponse({
          created: '2026-11-06T03:00:00Z',
          model: 'flux',
          count: 1,
          images: [{ fileId, url: '/api/v1/files/' + fileId + '/content', mimeType: 'image/png' }],
        })
      }),
    )

    const painting = await createPainting({ prompt: '一只猫', model: 'flux', count: 3 })

    expect(generationBodies).toHaveLength(3)
    expect(generationBodies.map((body) => body.count)).toEqual([1, 1, 1])
    expect(generationBodies.map((body) => body.conversationId)).toEqual([88, 88, 88])
    expect(painting.images.map((image) => image.fileId)).toEqual([1, 2, 3])
    expect(painting.count).toBe(3)
    expect(painting.failedCount).toBe(0)
  })

  it('returns successful images and a partial failure count', async () => {
    let generated = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.endsWith('/conversations')) return jsonResponse({ id: 89 })
        if (url.includes('/messages')) return jsonResponse({ id: 1 })
        generated += 1
        if (generated === 2) {
          return new Response(JSON.stringify({ message: 'provider failure' }), {
            status: 502,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return jsonResponse({
          created: '2026-11-06T03:00:00Z',
          images: [{ fileId: generated, url: '/api/v1/files/' + generated + '/content' }],
        })
      }),
    )

    const painting = await createPainting({ prompt: '一只猫', count: 3 })

    expect(painting.images).toHaveLength(2)
    expect(painting.count).toBe(2)
    expect(painting.failedCount).toBe(1)
  })

  it('does not submit further billed requests after an account change', async () => {
    let ownerIsCurrent = true
    let generated = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations')) return jsonResponse({ id: 90 })
      if (url.includes('/messages')) return jsonResponse({ id: 1 })
      generated += 1
      ownerIsCurrent = false
      return jsonResponse({ images: [{ fileId: 1, url: '/api/v1/files/1/content' }] })
    }))
    const painting = await createPainting({ prompt: '一只猫', count: 3 }, {
      isCurrentOwner: () => ownerIsCurrent,
    })
    expect(generated).toBe(1)
    expect(painting.failedCount).toBe(2)
  })

  it('stops after a rate limit response and preserves earlier results', async () => {
    let generated = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations')) return jsonResponse({ id: 91 })
      if (url.includes('/messages')) return jsonResponse({ id: 1 })
      generated += 1
      if (generated === 2) return new Response('{}', { status: 429 })
      return jsonResponse({ images: [{ fileId: 1, url: '/api/v1/files/1/content' }] })
    }))
    const painting = await createPainting({ prompt: '一只猫', count: 4 })
    expect(generated).toBe(2)
    expect(painting.images).toHaveLength(1)
    expect(painting.failedCount).toBe(3)
  })

  it('records every model the gateway reports so channel switching is visible', async () => {
    let generated = 0
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/conversations')) return jsonResponse({ id: 92 })
      if (url.includes('/messages')) return jsonResponse({ id: 1 })
      generated += 1
      // 第二个请求换了模型：网关多渠道轮询的典型表现
      return jsonResponse({
        model: generated === 2 ? 'dall-e-3' : 'gpt-image-2',
        images: [{ fileId: generated, url: '/api/v1/files/' + generated + '/content' }],
      })
    }))
    const painting = await createPainting({ prompt: '数字 9', count: 2 })
    expect(painting.servedModels).toEqual(['gpt-image-2', 'dall-e-3'])
  })
})
