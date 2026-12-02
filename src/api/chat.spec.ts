import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activateChatMessage,
  ChatStreamFailedError,
  isNetworkChatError,
  isRetryableChatError,
  listChatSessions,
  shouldBackfillFailedChatTurn,
  streamChat,
} from './chat'
import { ApiError } from './backend'

function eventStream(events: { event: string; data: Record<string, unknown> }[]) {
  const body = events
    .map(({ event, data }) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
    .join('')
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(body, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }),
    ),
  )
}

describe('chat stream events', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'test-token',
      setItem: vi.fn(),
      removeItem: vi.fn(),
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('forwards the thinking flag and reasoning/search metadata to callbacks', async () => {
    eventStream([
      { event: 'message.created', data: { conversationId: 12, requestId: 'request-1' } },
      { event: 'message.thinking', data: { content: 'reasoning chunk' } },
      {
        event: 'tool.result',
        data: {
          id: 'tool-1',
          name: 'web_search',
          success: true,
          content: 'result text',
          meta: {
            query: 'query',
            results: [{ title: 'Source', url: 'https://example.test', snippet: 'Summary' }],
          },
        },
      },
      { event: 'message.delta', data: { content: 'answer' } },
      { event: 'message.completed', data: { content: 'answer' } },
    ])
    const onThinking = vi.fn()
    const onToolResult = vi.fn()
    const onDelta = vi.fn()

    await streamChat({
      model: 'reasoning-model',
      messages: [{ role: 'user', content: 'question' }],
      thinking: true,
      onThinking,
      onToolResult,
      onDelta,
    })

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(JSON.parse(String(init?.body))).toMatchObject({ thinking: true })
    expect(onThinking).toHaveBeenCalledWith('reasoning chunk')
    expect(onToolResult).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'web_search',
        meta: expect.objectContaining({ query: 'query' }),
      }),
    )
    expect(onDelta).toHaveBeenCalledWith('answer')
  })

  it('notifies onCreated when message.created arrives', async () => {
    eventStream([
      { event: 'message.created', data: { conversationId: 9, requestId: 'req-9', messageId: 3 } },
      { event: 'message.delta', data: { content: 'hi' } },
      { event: 'message.completed', data: { content: 'hi' } },
    ])
    const onCreated = vi.fn()
    await streamChat({
      model: 'm',
      messages: [{ role: 'user', content: 'q' }],
      onCreated,
      onDelta: vi.fn(),
    })
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 9,
        requestId: 'req-9',
        messageId: 3,
        // created 仅有 messageId 时，也要回填 userMessageId，供前端回写本地气泡
        userMessageId: 3,
      }),
    )
  })
  /*
   * 只声明 text/event-stream 时，后端在开流前抛的 401/404 写不出 JSON 错误体，
   * 会被内容协商兜成 500 空响应 —— 用户看到的是「请求失败 500」，与真实原因无关。
   * 这条锁住 Accept 必须同时接受 application/json。
   */
  it('accepts JSON alongside SSE so pre-stream 4xx can carry a body', async () => {
    eventStream([{ event: 'message.completed', data: { content: 'ok' } }])

    await streamChat({ model: 'm', messages: [{ role: 'user', content: 'q' }], onDelta: vi.fn() })

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    const accept = new Headers(init?.headers).get('Accept') || ''
    expect(accept).toContain('text/event-stream')
    expect(accept).toContain('application/json')
  })

  it('sends imageModel, imageCount, imageSize and focusFileIds in the stream request body', async () => {
    eventStream([
      { event: 'message.created', data: { conversationId: 3, requestId: 'img-1' } },
      { event: 'message.delta', data: { content: 'done' } },
      { event: 'message.completed', data: { content: 'done' } },
    ])

    await streamChat({
      model: 'chat-model',
      conversationId: 3,
      messages: [{ role: 'user', content: '画一只猫' }],
      imageModel: 'gpt-image-2',
      imageCount: 2,
      imageSize: '1792x1024',
      focusFileIds: [88, 89],
      onDelta: vi.fn(),
    })

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(JSON.parse(String(init?.body))).toMatchObject({
      conversationId: 3,
      imageModel: 'gpt-image-2',
      imageCount: 2,
      imageSize: '1792x1024',
      focusFileIds: [88, 89],
      focusFileId: 88,
    })
  })

  it('sends regenerateOfMessageId in the stream request body', async () => {
    eventStream([
      {
        event: 'message.created',
        data: {
          conversationId: 12,
          requestId: 'regen-1',
          userMessageId: 40,
          assistantTurnGroupId: 88,
        },
      },
      { event: 'message.delta', data: { content: 'v2' } },
      {
        event: 'message.completed',
        data: { content: 'v2', messageId: 99, turnGroupId: 88, version: 2 },
      },
    ])
    const onCreated = vi.fn()
    const onCompleted = vi.fn()

    const result = await streamChat({
      model: 'm',
      conversationId: 12,
      messages: [{ role: 'user', content: 'hi' }],
      regenerateOfMessageId: 55,
      onCreated,
      onCompleted,
      onDelta: vi.fn(),
    })

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(JSON.parse(String(init?.body))).toMatchObject({
      conversationId: 12,
      regenerateOfMessageId: 55,
    })
    expect(JSON.parse(String(init?.body)).editOfMessageId).toBeUndefined()
    expect(onCreated).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: 12,
        userMessageId: 40,
        turnGroupId: 88,
      }),
    )
    expect(onCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 99, turnGroupId: 88, version: 2 }),
    )
    expect(result).toMatchObject({ messageId: 99, turnGroupId: 88, version: 2 })
  })

  it('sends editOfMessageId in the stream request body', async () => {
    eventStream([
      { event: 'message.created', data: { conversationId: 12, requestId: 'edit-1', messageId: 200 } },
      { event: 'message.delta', data: { content: '新回答' } },
      {
        event: 'message.completed',
        data: { content: '新回答', messageId: 201, turnGroupId: 201, version: 1 },
      },
    ])

    await streamChat({
      model: 'm',
      conversationId: 12,
      messages: [{ role: 'user', content: '改过的提问' }],
      editOfMessageId: 44,
      onDelta: vi.fn(),
    })

    const [, init] = vi.mocked(fetch).mock.calls[0]!
    expect(JSON.parse(String(init?.body))).toMatchObject({
      conversationId: 12,
      editOfMessageId: 44,
    })
    expect(JSON.parse(String(init?.body)).regenerateOfMessageId).toBeUndefined()
  })

  it('throws ChatStreamFailedError with version ids from message.failed', async () => {
    eventStream([
      { event: 'message.created', data: { conversationId: 12, requestId: 'fail-1' } },
      {
        event: 'message.failed',
        data: {
          message: '上游超时',
          messageId: 77,
          turnGroupId: 88,
          version: 2,
        },
      },
    ])
    const onCompleted = vi.fn()

    await expect(
      streamChat({
        model: 'm',
        messages: [{ role: 'user', content: 'q' }],
        onCompleted,
        onDelta: vi.fn(),
      }),
    ).rejects.toMatchObject({
      name: 'ChatStreamFailedError',
      message: '上游超时',
      persisted: true,
      messageId: 77,
      turnGroupId: 88,
      version: 2,
    })
    expect(onCompleted).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 77, turnGroupId: 88, version: 2 }),
    )
  })
})

describe('activateChatMessage', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'test-token',
      setItem: vi.fn(),
      removeItem: vi.fn(),
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('POSTs activate and maps version fields', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            id: 41,
            role: 'user',
            content: '第一版提问',
            status: 'COMPLETED',
            turnGroupId: 40,
            version: 1,
            active: true,
            versionCount: 2,
            createdAt: '2026-10-29T10:00:00',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )

    const message = await activateChatMessage(12, 41)

    const [url, init] = vi.mocked(fetch).mock.calls[0]!
    expect(String(url)).toContain('/conversations/12/messages/41/activate')
    expect(init?.method).toBe('POST')
    expect(message).toMatchObject({
      id: 41,
      sessionId: 12,
      turnGroupId: 40,
      version: 1,
      active: true,
      versionCount: 2,
      content: '第一版提问',
    })
  })
})

describe('stream request failures', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'test-token',
      setItem: vi.fn(),
      removeItem: vi.fn(),
    })
  })

  afterEach(() => vi.unstubAllGlobals())

  it('preserves HTTP status when the stream request is rejected', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ message: '模型类型不匹配' }), { status: 400 }),
      ),
    )

    const error = await streamChat({
      model: 'image-model',
      messages: [{ role: 'user', content: 'q' }],
      onDelta: vi.fn(),
    }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status: 400, message: '模型类型不匹配' })
  })

  it('fails once on message.failed without issuing another request', async () => {
    eventStream([
      { event: 'message.created', data: { conversationId: 9, requestId: 'req-9' } },
      { event: 'message.failed', data: { message: '上游失败' } },
    ])

    await expect(
      streamChat({
        model: 'group-key',
        messages: [{ role: 'user', content: 'q' }],
        onDelta: vi.fn(),
      }),
    ).rejects.toBeInstanceOf(ChatStreamFailedError)
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
  })
})

describe('isRetryableChatError', () => {
  it('retries network and 5xx failures', () => {
    expect(isRetryableChatError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isRetryableChatError(new Error('请求失败 503'))).toBe(true)
    expect(isRetryableChatError(new Error('Model gateway returned HTTP 502: bad'))).toBe(true)
    expect(isRetryableChatError(new Error('请求超时，请稍后再试'))).toBe(true)
  })

  it('does not retry auth, balance, persisted, or abort errors', () => {
    expect(isRetryableChatError(new ChatStreamFailedError('发生错误，请稍后重试'))).toBe(false)
    expect(isRetryableChatError(new Error('登录已失效，请重新登录'))).toBe(false)
    expect(isRetryableChatError(new Error('余额不足，请充值后再试'))).toBe(false)
    expect(isRetryableChatError(new Error('请求失败 401'))).toBe(false)
    expect(isRetryableChatError(new Error('请求失败 402'))).toBe(false)
    const aborted = new Error('Aborted')
    aborted.name = 'AbortError'
    expect(isRetryableChatError(aborted)).toBe(false)
    expect(isRetryableChatError(new Error('该模型不可用'))).toBe(false)
  })
})

describe('isNetworkChatError', () => {
  it('detects browser disconnect style failures', () => {
    expect(isNetworkChatError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isNetworkChatError(new Error('NetworkError when attempting to fetch resource.'))).toBe(
      true,
    )
    expect(isNetworkChatError(new Error('请求失败 503'))).toBe(false)
    expect(isNetworkChatError(new ChatStreamFailedError('发生错误，请稍后重试'))).toBe(false)
  })
})

describe('shouldBackfillFailedChatTurn', () => {
  it('skips backfill when unloading or turn already on server', () => {
    expect(shouldBackfillFailedChatTurn({ turnOnServer: false })).toBe(true)
    expect(shouldBackfillFailedChatTurn({ turnOnServer: true })).toBe(false)
    expect(shouldBackfillFailedChatTurn({ turnOnServer: false, pageUnloading: true })).toBe(false)
    expect(
      shouldBackfillFailedChatTurn({ turnOnServer: false, streamFailedPersisted: true }),
    ).toBe(false)
  })
})

describe('listChatSessions', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: () => 'test-token',
      setItem: vi.fn(),
      removeItem: vi.fn(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('只查 CHAT 类型：绘画的作品容器不进对话记录', async () => {
    const requested: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        requested.push(String(input))
        return new Response(JSON.stringify({ items: [], total: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }),
    )

    await listChatSessions(30)

    expect(requested).toHaveLength(1)
    expect(requested[0]).toContain('/conversations')
    expect(requested[0]).toContain('type=CHAT')
    expect(requested[0]).toContain('size=30')
  })
})
