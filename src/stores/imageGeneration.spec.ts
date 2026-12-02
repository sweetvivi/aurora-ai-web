import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { setAuthSession } from '@/api/backend'
import { useImageGenerationStore } from './imageGeneration'

/**
 * 图片生成作品列表的口径。
 *
 * 这里守三件事：
 *  1. 列表来自服务端 `source=image_generation`，换设备也有图；
 *  2. 提示词从「按用户分开」的本地缓存补上，别人账号的提示词不会串过来；
 *  3. 删除真的调 `DELETE /files/{id}`（以前只清本地记录，文件一直留在服务端）。
 */

const storage = new Map<string, string>()
const TEST_USER_ID = 7

function jsonResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
}

function stubFetch(handler: (url: string, init?: RequestInit) => Response) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
    handler(String(input), init),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const STORED_FILES = {
  items: [
    {
      id: 6,
      url: '/api/v1/files/6/content',
      mimeType: 'image/png',
      assetType: 'generated',
      createdAt: '2026-11-02T10:00:00',
      originalName: 'generated-1.png',
    },
    {
      id: 5,
      url: '/api/v1/files/5/content',
      mimeType: 'image/png',
      assetType: 'generated',
      createdAt: '2026-11-01T10:00:00',
      originalName: 'generated-1.png',
    },
  ],
  total: 2,
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  setAuthSession({ accessToken: 'test-token' })
  // auth store 创建时会读这份缓存来恢复用户，作品缓存键据此按用户分开
  storage.set(
    'boundary_chat_session',
    JSON.stringify({ token: 'test-token', user: { id: TEST_USER_ID, username: 'tester' } }),
  )
  setActivePinia(createPinia())
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('imageGeneration store', () => {
  it('loads works from the server and fills prompts from the local cache', async () => {
    storage.set(
      `ig:prompts:v2:${TEST_USER_ID}`,
      JSON.stringify({ 'file:5': { prompt: '一只戴帽子的猫', modelName: 'GPT-Image-2.0' } }),
    )
    const fetchMock = stubFetch(() => jsonResponse(STORED_FILES))

    const store = useImageGenerationStore()
    await store.refresh()

    // V88 起读共用作品列表：别的页面产出的图在这里也要能看到
    expect(fetchMock.mock.calls[0]?.[0]).toContain('/files/works')
    expect(fetchMock.mock.calls[0]?.[0]).not.toContain('source=')
    expect(store.gallery.map((item) => item.fileId)).toEqual([6, 5])
    // 缓存里有提示词的那张补上了，没有的留空（页面显示「未记录提示词」）
    expect(store.gallery[0]?.prompt).toBe('')
    expect(store.gallery[1]?.prompt).toBe('一只戴帽子的猫')
    expect(store.gallery[1]?.modelName).toBe('GPT-Image-2.0')
  })

  it('never reuses another account prompt cache', async () => {
    storage.set(
      'ig:prompts:v2:99',
      JSON.stringify({ 'file:6': { prompt: '别人账号的提示词' } }),
    )
    stubFetch(() => jsonResponse(STORED_FILES))

    const store = useImageGenerationStore()
    await store.refresh()

    expect(store.gallery[0]?.prompt).toBe('')
  })

  it('deletes the attachment on the server before dropping the row', async () => {
    const fetchMock = stubFetch((_url, init) => {
      if (init?.method === 'DELETE') return new Response(null, { status: 204 })
      return jsonResponse(STORED_FILES)
    })

    const store = useImageGenerationStore()
    await store.refresh()
    const target = store.gallery[0]!

    const result = await store.removeItems([target])

    expect(result).toEqual({ deleted: 1, failed: 0 })
    const deleteCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'DELETE')
    expect(String(deleteCall?.[0])).toContain('/files/6')
    expect(store.gallery.map((item) => item.fileId)).toEqual([5])
  })

  it('keeps the row when the server refuses the delete', async () => {
    stubFetch((_url, init) => {
      if (init?.method === 'DELETE') {
        return new Response(JSON.stringify({ message: '附件不存在或不属于当前账号' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return jsonResponse(STORED_FILES)
    })

    const store = useImageGenerationStore()
    await store.refresh()
    const result = await store.removeItems([store.gallery[0]!])

    expect(result).toEqual({ deleted: 0, failed: 1 })
    expect(store.gallery).toHaveLength(2)
  })

  it('pages through works so the 25th onward do not disappear', async () => {
    // 之前写死只拉 60 张，第 61 张起在页面上「凭空消失」。服务端一直支持分页，缺的是这个入口。
    const all = Array.from({ length: 30 }, (_, index) => ({
      id: 100 - index,
      url: `/api/v1/files/${100 - index}/content`,
      mimeType: 'image/png',
      assetType: 'generated',
      createdAt: `2026-11-02T10:${String(index).padStart(2, '0')}:00`,
      originalName: 'generated.png',
    }))
    const requestedPages: string[] = []
    stubFetch((url) => {
      requestedPages.push(url)
      const page = Number(new URL(url, 'http://localhost').searchParams.get('page') ?? '0')
      const size = Number(new URL(url, 'http://localhost').searchParams.get('size') ?? '24')
      return jsonResponse({
        items: all.slice(page * size, (page + 1) * size),
        total: all.length,
      })
    })

    const store = useImageGenerationStore()
    await store.refresh()
    expect(store.gallery).toHaveLength(24)
    expect(store.hasMore).toBe(true)

    await store.loadMore()
    expect(store.gallery).toHaveLength(30)
    expect(store.hasMore).toBe(false)
    expect(requestedPages.some((url) => url.includes('page=1'))).toBe(true)

    // 已经没有下一页时再点不会发请求
    const callsBefore = requestedPages.length
    await store.loadMore()
    expect(requestedPages.length).toBe(callsBefore)
  })

  it('uploads the reference image once for all generated pictures', async () => {
    // 以前每个请求都带 images: blobs，等于「生成 4 张」把同一批参考图传 4 遍。
    // 现在先传一次拿地址，各请求只带 referenceUrls。
    const calls: string[] = []
    const canvasBodies: FormData[] = []
    stubFetch((url, init) => {
      calls.push(`${init?.method || 'GET'} ${url}`)
      if (url.includes('/files') && init?.method === 'POST') {
        return jsonResponse({
          id: 21,
          url: '/api/v1/files/21/content',
          mimeType: 'image/png',
          originalName: 'ref.png',
        })
      }
      if (url.includes('/images/generations')) {
        canvasBodies.push(init?.body as FormData)
        return jsonResponse({ url: '/api/v1/files/30/content' })
      }
      // 出图后的画布素材同步会回读这张图，给它一个图片响应，别让日志里出现误报
      if (url.includes('/content')) {
        return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 })
      }
      return jsonResponse({})
    })

    const store = useImageGenerationStore()
    const result = await store.generate({
      prompt: '把背景换成海边',
      modelValue: 'gpt-image-2',
      selectedModelLabel: 'GPT Image 2',
      resolution: '1K',
      count: 2,
      references: [{ file: new File(['a'], 'ref.png', { type: 'image/png' }) }],
    })

    expect(result.ok).toBe(true)
    const attachments = calls.filter((call) => call.startsWith('POST') && call.includes('/files'))
    expect(attachments).toHaveLength(1)
    expect(canvasBodies).toHaveLength(2)
    for (const body of canvasBodies) {
      expect(body.getAll('images')).toHaveLength(0)
      expect(String(body.get('referenceUrls'))).toContain('/api/v1/files/21/content')
    }
  })

  it.each([400, 422])('preserves moderation feedback on text-to-image HTTP %s', async (status) => {
    stubFetch((url) => {
      if (url.includes('/images/generations')) {
        return new Response(JSON.stringify({ code: 'CONTENT_BLOCKED', message: '内容未通过审核，请修改提示词或更换参考图后重试' }), {
          status,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return jsonResponse({})
    })

    const store = useImageGenerationStore()
    const result = await store.generate({
      prompt: '测试提示词',
      modelValue: 'gpt-image-2',
      selectedModelLabel: 'GPT Image 2',
      resolution: '1K',
      count: 1,
      references: [],
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected moderation failure')
    expect(result.status).toBe(status)
    expect(result.message).toContain('内容未通过审核')
    expect(store.generating).toBe(false)
  })

  it('preserves moderation feedback for image-to-image', async () => {
    stubFetch((url, init) => {
      if (url.includes('/files') && init?.method === 'POST') {
        return jsonResponse({ id: 21, url: '/api/v1/files/21/content', mimeType: 'image/png' })
      }
      if (url.includes('/images/generations')) {
        return new Response(JSON.stringify({ code: 'CONTENT_BLOCKED', message: '内容未通过审核，请修改提示词或更换参考图后重试' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      return jsonResponse({})
    })

    const store = useImageGenerationStore()
    const result = await store.generate({
      prompt: '测试提示词',
      modelValue: 'gpt-image-2',
      selectedModelLabel: 'GPT Image 2',
      resolution: '1K',
      count: 1,
      references: [{ file: new File(['a'], 'ref.png', { type: 'image/png' }) }],
    })

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected moderation failure')
    expect(result.message).toContain('内容未通过审核')
    expect(store.generating).toBe(false)
  })

  it('does not show the same file twice when a refresh lands during generation', async () => {
    // 实测过的偶发：生成期间正好有一次 refresh() 在飞，它先把服务端那张（ISO 时间）落进列表，
    // 生成回来时 prependImages 又补一张本地卡（"YYYY-MM-DD HH:mm:ss"）。
    // 以前 cardKey 拼了 createdAt，同一张图算出两个 key，画廊里就成了两张一样的图。
    const isoCreatedAt = '2026-11-06T08:40:12.000Z'
    stubFetch((url) => {
      if (url.includes('/files/works')) {
        return jsonResponse({
          items: [
            {
              id: 42,
              url: '/api/v1/files/42/content',
              mimeType: 'image/png',
              assetType: 'generated',
              createdAt: isoCreatedAt,
              originalName: 'generated-1.png',
            },
          ],
          total: 1,
        })
      }
      if (url.includes('/images/generations')) {
        return jsonResponse({
          images: [
            {
              fileId: 42,
              url: '/api/v1/files/42/content',
              owned: true,
              mimeType: 'image/png',
              assetType: 'generated',
              revisedPrompt: '一只戴帽子的猫',
            },
          ],
        })
      }
      if (url.includes('/content')) {
        return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 })
      }
      return jsonResponse({})
    })

    const store = useImageGenerationStore()
    await store.refresh()
    expect(store.gallery).toHaveLength(1)

    const result = await store.generate({
      prompt: '一只戴帽子的猫',
      modelValue: 'gpt-image-2',
      selectedModelLabel: 'GPT Image 2',
      resolution: '1K',
      count: 1,
      references: [],
    })

    expect(result.ok).toBe(true)
    // 同一个 fileId，不管 createdAt 两种格式，都只能是一张卡
    expect(store.gallery).toHaveLength(1)
    expect(store.gallery[0]?.fileId).toBe(42)
  })
})

