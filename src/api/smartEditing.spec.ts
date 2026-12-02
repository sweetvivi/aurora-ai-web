import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, setAuthSession } from './backend'
import { composeImages, fetchPhotoModels } from './smartEditing'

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

describe('composeImages', () => {
  it('以 multipart 提交全部参考图和图像模型参数，并携带登录令牌', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toMatch(/\/smart-editing\/compose$/)
      expect(init?.method).toBe('POST')
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-token')

      const form = init?.body
      expect(form).toBeInstanceOf(FormData)
      const body = form as FormData
      const images = body.getAll('images')
      expect(images).toHaveLength(2)
      expect(images.every((image) => image instanceof Blob)).toBe(true)
      expect(body.get('prompt')).toBe('保留人物，合成两张参考图的风格')
      expect(body.get('model')).toBe('seedream-4')
      expect(body.get('size')).toBe('2048x2048')

      return jsonResponse({ url: '/api/v1/files/9/content' })
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      composeImages({
        images: [
          new Blob(['first'], { type: 'image/png' }),
          new Blob(['second'], { type: 'image/jpeg' }),
        ],
        prompt: '保留人物，合成两张参考图的风格',
        model: 'seedream-4',
        size: '2048x2048',
      }),
    ).resolves.toBe('/api/v1/files/9/content')

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('preserves the HTTP status when the image group is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: '模型版本组不存在或不可见' }, 404)),
    )

    const error = await composeImages({
      images: [new Blob(['first'], { type: 'image/png' })],
      prompt: '合成参考图',
      model: 'missing-image-group',
      size: '1024x1024',
    }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 404,
      message: '模型版本组不存在或不可见',
    })
  })
})

describe('fetchPhotoModels', () => {
  it('目录接口失败时返回空列表，不再回退写死的模型', async () => {
    // 以前这里会吐出 6 个上游模型（model 是 `huoshan/xxx` 这种路由名），
    // 后端按 modelKey 查不到，选中后要么绕开目录透传、要么直接 400。
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ code: 500, msg: '目录不可用' }, 500)),
    )

    await expect(fetchPhotoModels()).resolves.toEqual([])
  })

  it('按后端目录映射模型规格，并丢掉非修图模型与无 key 的条目', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        expect(String(input)).toMatch(/\/smart-editing\/models$/)
        return jsonResponse([
          {
            key: 'seedream-4',
            name: 'Seedream-4.0',
            model: 'huoshan/doubao-seedream-4-0-250828',
            company: '字节跳动',
            consume_points: 3,
            draw: {
              size: ['1024x1024'],
              dpi: [{ key: '高清2K', val: '2k', points: 2 }],
              custom_size_min: 512,
              custom_size_max: 2048,
              image_max: 4,
              max_number: 1,
            },
            other: { photoshop_model: true },
          },
          { key: 'chat-model', name: '对话模型', other: { photoshop_model: false } },
          { name: '没有 key 的行' },
        ])
      }),
    )

    const models = await fetchPhotoModels()

    expect(models).toHaveLength(1)
    expect(models[0]).toMatchObject({
      key: 'seedream-4',
      model: 'huoshan/doubao-seedream-4-0-250828',
      consumePoints: 3,
    })
    expect(models[0]!.draw.dpi).toEqual([{ key: '高清2K', val: '2k', points: 2 }])
  })
})
