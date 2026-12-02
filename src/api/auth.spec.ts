import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchRegistrationOptionsApi, loginApi, registerApi, sendEmailCodeApi } from './auth'
import { retryAfterSecondsOfError } from './backend'

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
}

const storage = new Map<string, string>()

beforeEach(() => {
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
})

/** 取出最后一次 fetch 的请求体 */
function lastRequestBody(fetchMock: ReturnType<typeof vi.fn>) {
  const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit]
  return JSON.parse(String(init.body))
}

describe('注册邮箱验证', () => {
  it('注册表单能力取自 GET /auth/registration-options（无需登录）', async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          emailVerificationRequired: true,
          emailCodeAvailable: true,
          captchaRequired: true,
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const options = await fetchRegistrationOptionsApi()
    expect(options).toEqual({
      emailVerificationRequired: true,
      emailCodeAvailable: true,
      captchaRequired: true,
    })

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/registration-options')
    expect(init.method ?? 'GET').toBe('GET')
    expect(new Headers(init.headers).has('Authorization')).toBe(false)
  })

  it('老后端没有该接口时 404，页面据此保持「按需展开」', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ message: 'Not Found' }, 404)))

    await expect(fetchRegistrationOptionsApi()).rejects.toMatchObject({ status: 404 })
  })

  it('发码走 POST /auth/email-code，204 空响应视为成功', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(sendEmailCodeApi('alice@example.com')).resolves.toBeUndefined()

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toContain('/auth/email-code')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toEqual({ email: 'alice@example.com' })
  })

  it('404 表示上游未开启邮箱验证，页面据此隐藏邮箱字段', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: '邮箱验证未启用' }, 404)),
    )

    await expect(sendEmailCodeApi('alice@example.com')).rejects.toMatchObject({
      status: 404,
      message: '邮箱验证未启用',
    })
  })

  it('429 把 Retry-After 带进错误，页面用它做倒计时', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({ message: '操作过于频繁' }, 429, { 'Retry-After': '42' }),
      ),
    )

    const error = await sendEmailCodeApi('alice@example.com').catch((e) => e)
    expect(error.status).toBe(429)
    expect(retryAfterSecondsOfError(error)).toBe(42)
  })

  it('409 区分邮箱占用（后端 message 里带「邮箱」）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(jsonResponse({ message: '该邮箱已被其他账号使用' }, 409)),
    )

    await expect(sendEmailCodeApi('alice@example.com')).rejects.toMatchObject({
      status: 409,
      message: '该邮箱已被其他账号使用',
    })
  })

  it('注册带上邮箱与验证码；空值不下发，避免把「没填」写成「填了空」', async () => {
    // 每次调用都要新的 Response：同一个对象读第二次会抛 Body is unusable
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        jsonResponse({
          accessToken: 'token',
          expiresIn: 1800,
          refreshToken: 'refresh',
          refreshExpiresIn: 2592000,
          user: { id: 3, username: 'alice', email: 'alice@example.com', emailVerified: true },
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)

    const result = await registerApi({
      username: 'alice',
      password: 'correct-horse-battery',
      email: 'alice@example.com',
      emailCode: '483920',
    })
    expect(lastRequestBody(fetchMock)).toMatchObject({
      email: 'alice@example.com',
      emailCode: '483920',
    })
    expect(result.user.emailVerified).toBe(true)

    await registerApi({ username: 'bob', password: 'correct-horse-battery' })
    const withoutEmail = lastRequestBody(fetchMock)
    expect(withoutEmail.email).toBeUndefined()
    expect(withoutEmail.emailCode).toBeUndefined()
  })

  it('登录返回的 emailVerified 缺失时按 false 处理', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse({
          accessToken: 'token',
          user: { id: 7, username: 'carol', email: 'carol@example.com' },
        }),
      ),
    )

    const result = await loginApi('carol', 'correct-horse-battery')
    expect(result.user.emailVerified).toBe(false)
  })
})
