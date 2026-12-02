import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, setAuthSession } from './backend'
import { streamAgentChat } from './agent'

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

describe('streamAgentChat', () => {
  it('sends workspace only when explicitly provided', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body))
      expect(body.workspace).toBe('ai-education')
      return jsonResponse({}, 400)
    })
    vi.stubGlobal('fetch', fetchMock)

    await streamAgentChat({
      agentSn: 'education-agent',
      workspace: 'ai-education',
      messages: [{ role: 'user', content: '你好' }],
      onDelta: vi.fn(),
    }).catch(() => undefined)

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not send workspace by default', async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).not.toHaveProperty('workspace')
      return jsonResponse({}, 400)
    })
    vi.stubGlobal('fetch', fetchMock)

    await streamAgentChat({
      agentSn: 'agent-1',
      messages: [{ role: 'user', content: '你好' }],
      onDelta: vi.fn(),
    }).catch(() => undefined)
  })

  it.each([400, 404])('preserves HTTP %i when the model group is rejected', async (status) => {
    const fetchMock = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({ model: 'agent-group' })
      return jsonResponse({ message: '模型不可用' }, status)
    })
    vi.stubGlobal('fetch', fetchMock)

    const error = await streamAgentChat({
      agentSn: 'agent-1',
      model: 'agent-group',
      messages: [{ role: 'user', content: '你好' }],
      onDelta: vi.fn(),
    }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ status, message: '模型不可用' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
