import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useAuthStore } from './auth'

const TOKEN_KEY = 'boundary_chat_token'
const REFRESH_TOKEN_KEY = 'boundary_chat_refresh_token'
const CACHED_SESSION_KEY = 'boundary_chat_session'

/**
 * 可控 localStorage：可以让某个 key 的 setItem 抛 QuotaExceededError，
 * 真实浏览器存储写满时就是这个形状。
 */
function stubStorage(throwOn?: (key: string) => boolean) {
  const data = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (throwOn?.(key)) {
        const error = new Error('QuotaExceededError')
        error.name = 'QuotaExceededError'
        throw error
      }
      data.set(key, String(value))
    },
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  })
  return data
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const LOGIN_BODY = {
  accessToken: 'access-1',
  expiresIn: 1800,
  refreshToken: 'refresh-1',
  refreshExpiresIn: 2_592_000,
  user: { id: 7, username: 'alice', nickname: 'Alice' },
}

function seedSession(data: Map<string, string>) {
  data.set(TOKEN_KEY, 'kept-access')
  data.set(REFRESH_TOKEN_KEY, 'kept-refresh')
}

beforeEach(() => setActivePinia(createPinia()))
afterEach(() => vi.unstubAllGlobals())

describe('登录态持久化', () => {
  it('登录成功：令牌、refresh token 与用户缓存都落盘，内存态完整', async () => {
    const data = stubStorage()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(LOGIN_BODY)),
    )

    const auth = useAuthStore()
    await auth.login('alice', 'pw')

    expect(auth.token).toBe('access-1')
    expect(auth.user?.username).toBe('alice')
    expect(auth.isLoggedIn).toBe(true)
    expect(auth.sessionVerified).toBe(true)
    expect(auth.bootstrapped).toBe(true)
    expect(data.get(TOKEN_KEY)).toBe('access-1')
    expect(data.get(REFRESH_TOKEN_KEY)).toBe('refresh-1')
    expect(JSON.parse(data.get(CACHED_SESSION_KEY) || '{}')).toMatchObject({ token: 'access-1' })
  })

  it('用户缓存写入失败（配额耗尽）：回滚令牌与内存态，并抛可读中文错误', async () => {
    const data = stubStorage((key) => key === CACHED_SESSION_KEY)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(LOGIN_BODY)),
    )

    const auth = useAuthStore()
    await expect(auth.login('alice', 'pw')).rejects.toThrow('登录信息保存失败')

    expect(auth.token).toBe('')
    expect(auth.user).toBeNull()
    expect(auth.isLoggedIn).toBe(false)
    expect(data.get(TOKEN_KEY)).toBeUndefined()
    expect(data.get(REFRESH_TOKEN_KEY)).toBeUndefined()
    expect(data.get(CACHED_SESSION_KEY)).toBeUndefined()
  })

  it('令牌本身写入失败同样不留半应用状态', async () => {
    const data = stubStorage((key) => key === TOKEN_KEY)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(LOGIN_BODY)),
    )

    const auth = useAuthStore()
    await expect(auth.login('alice', 'pw')).rejects.toThrow('登录信息保存失败')
    expect(auth.token).toBe('')
    expect(data.get(TOKEN_KEY)).toBeUndefined()
  })
})

describe('fetchProfile 错误分类', () => {
  it('502 不清会话：保留令牌与 refresh token，只把 sessionVerified 置 false', async () => {
    const data = stubStorage()
    seedSession(data)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: '网关异常' }, 502)),
    )

    const auth = useAuthStore()
    expect(await auth.fetchProfile()).toBeNull()

    expect(auth.token).toBe('kept-access')
    expect(auth.sessionVerified).toBe(false)
    expect(auth.bootstrapped).toBe(true)
    expect(data.get(TOKEN_KEY)).toBe('kept-access')
    expect(data.get(REFRESH_TOKEN_KEY)).toBe('kept-refresh')
  })

  it('断网同样保留会话', async () => {
    const data = stubStorage()
    seedSession(data)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )

    const auth = useAuthStore()
    expect(await auth.fetchProfile()).toBeNull()
    expect(auth.token).toBe('kept-access')
    expect(auth.sessionVerified).toBe(false)
    expect(data.get(REFRESH_TOKEN_KEY)).toBe('kept-refresh')
  })

  it('401 才算令牌失效：清掉本地会话', async () => {
    const data = stubStorage()
    seedSession(data)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: '登录已失效' }, 401)),
    )

    const auth = useAuthStore()
    expect(await auth.fetchProfile()).toBeNull()
    expect(auth.token).toBe('')
    expect(auth.user).toBeNull()
    expect(data.get(TOKEN_KEY)).toBeUndefined()
    expect(data.get(REFRESH_TOKEN_KEY)).toBeUndefined()
  })
})
