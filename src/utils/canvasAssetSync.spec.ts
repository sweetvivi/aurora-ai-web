import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchWithAuth = vi.fn()
let token = 'test-token'

vi.mock('@/api/backend', () => ({
  API_PREFIX: '/api/v1',
  getToken: () => token,
  fetchWithAuth: (...args: unknown[]) => fetchWithAuth(...args),
}))

const store = new Map<string, string>()

vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => {
    store.set(key, value)
  },
  removeItem: (key: string) => {
    store.delete(key)
  },
})

async function loadModule() {
  vi.resetModules()
  return import('./canvasAssetSync')
}

function okJson() {
  return new Response(JSON.stringify({ key: 'asset-1' }), { status: 200 })
}

describe('canvasAssetSync', () => {
  beforeEach(() => {
    store.clear()
    token = 'test-token'
    fetchWithAuth.mockReset()
  })

  it('只接受平台附件地址，跳过本地临时地址、画布素材与外部直链', async () => {
    const { isLinkableAttachmentUrl } = await loadModule()

    expect(isLinkableAttachmentUrl('/api/v1/files/12/content')).toBe(true)
    expect(isLinkableAttachmentUrl('https://hub.example.com/api/v1/files/12/content')).toBe(true)
    expect(isLinkableAttachmentUrl('blob:http://localhost/abc')).toBe(false)
    expect(isLinkableAttachmentUrl('data:image/png;base64,AAAA')).toBe(false)
    expect(isLinkableAttachmentUrl('idb:asset-1')).toBe(false)
    expect(isLinkableAttachmentUrl('/api/v1/ai-canvas/assets/asset-1/content')).toBe(false)
    // 外部直链没有可指向的附件行，只存引用做不到，跳过而不是复制一份字节
    expect(isLinkableAttachmentUrl('https://cdn.example.com/a.png')).toBe(false)
    expect(isLinkableAttachmentUrl('')).toBe(false)
  })

  it('能从地址里取到附件 ID', async () => {
    const { attachmentIdFromUrl } = await loadModule()

    expect(attachmentIdFromUrl('/api/v1/files/7/content')).toBe(7)
    expect(attachmentIdFromUrl('https://hub.example.com/api/v1/files/8/content?v=2')).toBe(8)
    expect(attachmentIdFromUrl('https://cdn.example.com/a.png')).toBeNull()
    expect(attachmentIdFromUrl('/api/v1/files/0/content')).toBeNull()
  })

  it('素材名带提示词摘要与时间戳，扩展名留给后端补', async () => {
    const { canvasAssetName } = await loadModule()

    expect(canvasAssetName({ prompt: '一只橘猫 坐在窗台' })).toMatch(
      /^一只橘猫 坐在窗台-\d{8}-\d{6}$/,
    )
    expect(canvasAssetName({ label: '智能修图' })).toMatch(/^智能修图-\d{8}-\d{6}$/)
  })

  it('未登录时不同步', async () => {
    const { syncImagesToCanvasLibrary } = await loadModule()
    token = ''

    const count = await syncImagesToCanvasLibrary(['/api/v1/files/1/content'])

    expect(count).toBe(0)
    expect(fetchWithAuth).not.toHaveBeenCalled()
  })

  it('把生成结果建成引用而不是上传字节，并且不会重复建同一条', async () => {
    const { syncImagesToCanvasLibrary } = await loadModule()
    fetchWithAuth.mockImplementation(async () => okJson())

    const first = await syncImagesToCanvasLibrary(['/api/v1/files/7/content'], {
      prompt: '一只猫',
      label: '图片生成',
      model: 'gpt-image-2.0',
    })
    const second = await syncImagesToCanvasLibrary(['/api/v1/files/7/content'], {
      prompt: '一只猫',
    })

    expect(first).toBe(1)
    expect(second).toBe(0)
    // 只打一次请求，而且不是下载图片：旧写法这里会有 GET 字节 + multipart 上传两次
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)

    const [url, init] = fetchWithAuth.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/v1/ai-canvas/assets/link')
    expect(init.method).toBe('POST')
    expect(init.body).not.toBeInstanceOf(FormData)

    const body = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(body.fileId).toBe(7)
    expect(body.category).toBe('other')
    expect(body.prompt).toBe('一只猫')
    expect(body.model).toBe('gpt-image-2.0')
    expect(String(body.name)).toMatch(/^一只猫-\d{8}-\d{6}$/)
  })

  it('建引用失败时不记录已同步，下次仍可重试', async () => {
    const { syncImagesToCanvasLibrary } = await loadModule()
    let posted = 0
    fetchWithAuth.mockImplementation(async () => {
      posted += 1
      if (posted === 1) return new Response('{"message":"quota"}', { status: 413 })
      return okJson()
    })

    await syncImagesToCanvasLibrary(['/api/v1/files/9/content'])
    await syncImagesToCanvasLibrary(['/api/v1/files/9/content'])

    expect(posted).toBe(2)
  })
})
