import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { streamComposeTool } from './eCommerce'

function mockEventStream(events: { event: string; data: Record<string, unknown> }[]) {
  const body = events.map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('')
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })),
  )
}

function options(onToolResult?: (result: { success: boolean; error: string }) => void) {
  return {
    toolKey: 'background-replacer',
    files: [new File(['image'], 'product.png', { type: 'image/png' })],
    prompt: '生成商品图',
    onToolResult,
  }
}

describe('电商工具 SSE 图片结果', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', { getItem: () => 'test-token', removeItem: vi.fn() })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('从成功的 tool.result 中读取图片地址', async () => {
    mockEventStream([
      {
        event: 'tool.result',
        data: {
          id: 'call-1',
          success: true,
          meta: { images: [{ url: '/api/v1/files/123/content' }] },
        },
      },
      { event: 'message.completed', data: { content: '' } },
    ])

    await expect(streamComposeTool(options())).resolves.toMatchObject({
      images: ['/api/v1/files/123/content'],
    })
  })

  it('将后端工具失败原因透传给调用方，而不是提示用户改提示词', async () => {
    const onToolResult = vi.fn()
    mockEventStream([
      {
        event: 'tool.result',
        data: {
          id: 'call-1',
          success: false,
          content: '图片供应商没有启用该模型',
          meta: {},
        },
      },
      { event: 'message.completed', data: { content: '' } },
    ])

    await expect(streamComposeTool(options(onToolResult))).rejects.toThrow(
      '图片供应商没有启用该模型',
    )
    expect(onToolResult).toHaveBeenCalledWith(
      expect.objectContaining({ success: false, error: '图片供应商没有启用该模型' }),
    )
  })

  it('将可选补充要求作为独立 multipart 字段发送', async () => {
    // 本用例只关心 multipart 字段，但流程必须走完：没有 tool.result 时
    // streamComposeTool 会按「没收到图片」抛错，断言就轮不到执行。
    mockEventStream([
      {
        event: 'tool.result',
        data: { id: 'call-1', success: true, meta: { images: [{ url: '/api/v1/files/123/content' }] } },
      },
      { event: 'message.completed', data: { content: '' } },
    ])

    await streamComposeTool({ ...options(), extra: '保留包装上的文字' })

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(init?.body).toBeInstanceOf(FormData)
    expect((init?.body as FormData).get('extra')).toBe('保留包装上的文字')
  })

  it('成功事件缺少图片 URL 时报告 SSE 返回结构异常', async () => {
    mockEventStream([
      { event: 'tool.result', data: { id: 'call-1', success: true, meta: {} } },
      { event: 'message.completed', data: { content: '' } },
    ])

    await expect(streamComposeTool(options())).rejects.toThrow(
      '服务端报告生成成功，但没有返回可展示的图片地址',
    )
  })

  it('Accept 同时接受 JSON：否则开流前的 401 会被协商成 500', async () => {
    mockEventStream([
      { event: 'tool.result', data: { id: 'c', success: true, meta: { images: [{ url: '/a.png' }] } } },
      { event: 'message.completed', data: { content: '' } },
    ])

    await streamComposeTool(options())

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    const accept = new Headers(init?.headers).get('Accept') || ''
    expect(accept).toContain('text/event-stream')
    expect(accept).toContain('application/json')
  })

  it('令牌过期时说清是登录问题，而不是「生成失败」', async () => {
    vi.stubGlobal('location', { pathname: '/e-commerce', search: '', hash: '', href: '' })
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ message: 'Authentication is required' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    )

    await expect(streamComposeTool(options())).rejects.toThrow('登录已失效，请重新登录')
  })
})
