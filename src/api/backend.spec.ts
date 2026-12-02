import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  AUTH_REFRESH_LOCK,
  fetchWithAuth,
  REFRESH_TOKEN_EXPIRES_AT_KEY,
  REFRESH_TOKEN_KEY,
  requestJson,
  setAuthSession,
  TOKEN_EXPIRES_AT_KEY,
  TOKEN_KEY,
} from './backend'
import { registerSessionPasswordPrompt } from '@/utils/sessionPasswordPrompt'

const storage = new Map<string, string>()

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function authorizationOf(init?: RequestInit) {
  return new Headers(init?.headers).get('Authorization')
}

function stubRefreshLockThatUpdatesToken(token: string) {
  const request = vi.fn(async (_name: string, task: () => Promise<string | undefined>) => {
    storage.set(TOKEN_KEY, token)
    return task()
  })
  vi.stubGlobal('navigator', { locks: { request } })
  return request
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  setAuthSession({
    accessToken: 'expired-access-token',
    expiresAt: '2026-10-26T00:00:00.000Z',
    refreshToken: 'first-refresh-token',
    refreshExpiresAt: '2026-11-25T00:00:00.000Z',
  })
})

afterEach(() => {
  registerSessionPasswordPrompt(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('访问令牌自动续期', () => {
  it('401 后刷新令牌、保存轮换令牌并重试原请求', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) {
        expect(JSON.parse(String(init?.body))).toEqual({ refreshToken: 'first-refresh-token' })
        return jsonResponse({
          accessToken: 'fresh-access-token',
          expiresIn: 1800,
          refreshToken: 'rotated-refresh-token',
          refreshExpiresIn: 2592000,
        })
      }

      const authorization = authorizationOf(init)
      if (authorization === 'Bearer expired-access-token') {
        return jsonResponse({ message: 'Access token has expired' }, 401)
      }
      if (authorization === 'Bearer fresh-access-token') {
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ message: 'Unexpected authorization' }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestJson<{ ok: boolean }>('/protected', { redirectOnUnauthorized: false }),
    ).resolves.toEqual({ ok: true })

    expect(storage.get(TOKEN_KEY)).toBe('fresh-access-token')
    expect(storage.get(REFRESH_TOKEN_KEY)).toBe('rotated-refresh-token')
    expect(storage.get(TOKEN_EXPIRES_AT_KEY)).toBeTruthy()
    expect(storage.get(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('多个并发 401 共用一次刷新请求', async () => {
    let refreshCalls = 0
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1
        await new Promise((resolve) => setTimeout(resolve, 10))
        return jsonResponse({
          accessToken: 'fresh-access-token',
          expiresIn: 1800,
          refreshToken: 'rotated-refresh-token',
          refreshExpiresIn: 2592000,
        })
      }

      if (authorizationOf(init) === 'Bearer expired-access-token') {
        return jsonResponse({ message: 'Access token has expired' }, 401)
      }
      return jsonResponse({ ok: true })
    })
    vi.stubGlobal('fetch', fetchMock)

    const results = await Promise.all([
      requestJson<{ ok: boolean }>('/protected/a', { redirectOnUnauthorized: false }),
      requestJson<{ ok: boolean }>('/protected/b', { redirectOnUnauthorized: false }),
    ])

    expect(results).toEqual([{ ok: true }, { ok: true }])
    expect(refreshCalls).toBe(1)
    expect(fetchMock).toHaveBeenCalledTimes(5)
  })

  it('刷新失败时清理全部令牌并返回可读的登录失效提示', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input)
        if (url.endsWith('/auth/refresh')) {
          return jsonResponse({ message: 'Refresh token has expired' }, 401)
        }
        return jsonResponse({ message: 'Access token has expired' }, 401)
      }),
    )

    await expect(
      requestJson('/protected', { method: 'POST', redirectOnUnauthorized: false }),
    ).rejects.toThrow('登录已失效，请重新登录')

    expect(storage.has(TOKEN_KEY)).toBe(false)
    expect(storage.has(REFRESH_TOKEN_KEY)).toBe(false)
    expect(storage.has(TOKEN_EXPIRES_AT_KEY)).toBe(false)
    expect(storage.has(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBe(false)
  })

  it('跨页面刷新锁内发现令牌已更新时不再提交旧 refresh token', async () => {
    const lockRequest = stubRefreshLockThatUpdatesToken('page-b-access-token')
    let refreshCalls = 0
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) {
        refreshCalls += 1
        return jsonResponse({ message: 'Old refresh token was replayed' }, 401)
      }
      if (authorizationOf(init) === 'Bearer page-b-access-token') {
        return jsonResponse({ ok: true })
      }
      return jsonResponse({ message: 'Access token has expired' }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestJson<{ ok: boolean }>('/protected', { redirectOnUnauthorized: false }),
    ).resolves.toEqual({ ok: true })

    expect(lockRequest).toHaveBeenCalledWith(AUTH_REFRESH_LOCK, expect.any(Function))
    expect(refreshCalls).toBe(0)
    expect(storage.get(TOKEN_KEY)).toBe('page-b-access-token')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('刷新成功但重试仍返回 401 时清理完整会话', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse({
          accessToken: 'fresh-access-token',
          expiresIn: 1800,
          refreshToken: 'rotated-refresh-token',
          refreshExpiresIn: 2592000,
        })
      }
      return jsonResponse({ message: 'Access token has expired' }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)

    await expect(
      requestJson('/protected', { method: 'POST', redirectOnUnauthorized: false }),
    ).rejects.toThrow('登录已失效，请重新登录')

    expect(storage.has(TOKEN_KEY)).toBe(false)
    expect(storage.has(REFRESH_TOKEN_KEY)).toBe(false)
    expect(storage.has(TOKEN_EXPIRES_AT_KEY)).toBe(false)
    expect(storage.has(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('复用其他页面新令牌后重试仍返回 401 时也清理完整会话', async () => {
    stubRefreshLockThatUpdatesToken('page-b-access-token')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse({ message: 'Unexpected refresh call' }, 500)
      }
      return jsonResponse({ message: 'Access token has expired' }, 401)
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = await fetchWithAuth('/api/v1/protected', {
      method: 'POST',
      body: JSON.stringify({ value: 1 }),
    })

    expect(response.status).toBe(401)
    expect(storage.has(TOKEN_KEY)).toBe(false)
    expect(storage.has(REFRESH_TOKEN_KEY)).toBe(false)
    expect(storage.has(TOKEN_EXPIRES_AT_KEY)).toBe(false)
    expect(storage.has(REFRESH_TOKEN_EXPIRES_AT_KEY)).toBe(false)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('FormData 请求刷新后会用同一份表单重试', async () => {
    const form = new FormData()
    form.append('file', new Blob(['avatar']), 'avatar.txt')
    const protectedBodies: BodyInit[] = []
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/auth/refresh')) {
        return jsonResponse({
          accessToken: 'fresh-access-token',
          expiresIn: 1800,
          refreshToken: 'rotated-refresh-token',
          refreshExpiresIn: 2592000,
        })
      }

      protectedBodies.push(init?.body as BodyInit)
      expect(new Headers(init?.headers).has('Content-Type')).toBe(false)
      if (authorizationOf(init) === 'Bearer expired-access-token') {
        return jsonResponse({ message: 'Access token has expired' }, 401)
      }
      return jsonResponse({ ok: true })
    })
    vi.stubGlobal('fetch', fetchMock)

    const response = await fetchWithAuth('/api/v1/files', {
      method: 'POST',
      body: form,
    })

    expect(response.ok).toBe(true)
    expect(protectedBodies).toEqual([form, form])
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('刷新成功后的重试网络异常不会清理新会话', async () => {
    let protectedCalls = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input)
        if (url.endsWith('/auth/refresh')) {
          return jsonResponse({
            accessToken: 'fresh-access-token',
            expiresIn: 1800,
            refreshToken: 'rotated-refresh-token',
            refreshExpiresIn: 2592000,
          })
        }

        protectedCalls += 1
        if (protectedCalls === 1) {
          return jsonResponse({ message: 'Access token has expired' }, 401)
        }
        throw new TypeError('Network connection lost')
      }),
    )

    await expect(requestJson('/protected')).rejects.toThrow('Network connection lost')

    expect(storage.get(TOKEN_KEY)).toBe('fresh-access-token')
    expect(storage.get(REFRESH_TOKEN_KEY)).toBe('rotated-refresh-token')
  })
})

describe('接口错误状态码', () => {
  it('保留 HTTP 状态码并继续兼容 Error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: '模型类型不匹配', code: 'INVALID_INPUT' }, 400)),
    )

    const error = await requestJson('/models?type=CHAT', {
      auth: false,
      redirectOnUnauthorized: false,
    }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toBeInstanceOf(Error)
    expect(error).toMatchObject({
      status: 400,
      message: '模型类型不匹配',
      code: 'INVALID_INPUT',
    })
  })

  it('码优先：MODEL_UNAVAILABLE + guardrails 泛词不能落成审核', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          jsonResponse(
            {
              message: 'request blocked by safety guardrails',
              code: 'MODEL_UNAVAILABLE',
            },
            502,
          ),
      ),
    )

    const error = await requestJson('/images/generations', {
      method: 'POST',
      auth: false,
      redirectOnUnauthorized: false,
    }).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 502,
      code: 'MODEL_UNAVAILABLE',
      message: 'request blocked by safety guardrails',
    })
  })

  it('成功响应直接返回裸 DTO，不解信封', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ id: 1, name: 'demo' })),
    )

    await expect(
      requestJson<{ id: number; name: string }>('/models/1', { redirectOnUnauthorized: false }),
    ).resolves.toEqual({ id: 1, name: 'demo' })
  })
})

describe('会话密码确认（428）', () => {
  it('428 后确认密码并自动重试原请求', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'confirm the account password' }, 428))
      .mockResolvedValueOnce(jsonResponse({ ok: true }))
    vi.stubGlobal('fetch', fetchMock)

    const prompt = vi.fn(async () => true)
    registerSessionPasswordPrompt(prompt)

    const result = await requestJson<{ ok: boolean }>('/redemptions/redeem', {
      method: 'POST',
      body: JSON.stringify({ code: 'ABCD1234' }),
    })

    expect(result).toEqual({ ok: true })
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('取消确认时保留 428，不重试', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'confirm the account password' }, 428),
    )
    vi.stubGlobal('fetch', fetchMock)

    registerSessionPasswordPrompt(async () => false)

    await expect(
      requestJson('/redemptions/redeem', {
        method: 'POST',
        body: JSON.stringify({ code: 'ABCD1234' }),
      }),
    ).rejects.toMatchObject({ status: 428 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('显式关闭时（兑换自己管密码）不弹窗', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'confirm' }, 428))
    vi.stubGlobal('fetch', fetchMock)

    const prompt = vi.fn(async () => true)
    registerSessionPasswordPrompt(prompt)

    await expect(
      requestJson('/redemptions/redeem', {
        method: 'POST',
        body: JSON.stringify({ code: 'ABCD1234' }),
        promptForSessionPassword: false,
      }),
    ).rejects.toMatchObject({ status: 428 })
    expect(prompt).not.toHaveBeenCalled()
  })
})

describe('请求超时', () => {
  /** 模拟一个永远不返回的接口，只响应 abort。 */
  function hangingFetch() {
    return vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('The operation was aborted.')
            error.name = 'AbortError'
            reject(error)
          })
        }),
    )
  }

  it('超过 timeoutMs 抛中文超时，而不是无限等待', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', hangingFetch())

      const settled = requestJson('/slow', { auth: false, timeoutMs: 1000 }).then(
        () => ({ ok: true as const, message: '' }),
        (error: Error) => ({ ok: false as const, message: error.message }),
      )
      await vi.advanceTimersByTimeAsync(1000)

      const result = await settled
      expect(result.ok).toBe(false)
      // 必须是中文：AbortError 会被调用方当成「用户主动取消」静默处理，那就真的转圈不结束了。
      expect(result.message).toBe('请求超时，请检查网络后重试')
    } finally {
      vi.useRealTimers()
    }
  })

  it('未到超时时间就返回的请求不受影响', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({ ok: true })))

    await expect(requestJson('/fast', { auth: false, timeoutMs: 1000 })).resolves.toEqual({
      ok: true,
    })
  })

  it('调用方主动取消仍抛 AbortError，不被改写成超时', async () => {
    vi.stubGlobal('fetch', hangingFetch())
    const controller = new AbortController()

    const pending = requestJson('/slow', {
      auth: false,
      timeoutMs: 5000,
      signal: controller.signal,
    })
    controller.abort()

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  })
})
