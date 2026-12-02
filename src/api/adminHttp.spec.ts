import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ADMIN_UNAUTHORIZED_EVENT, AdminApiError, adminRequest } from './adminHttp'
import { ADMIN_API_KEY_STORAGE, LEGACY_ADMIN_TOKEN_KEY } from './adminSession'

const sessionStorageData = new Map<string, string>()
const localStorageData = new Map<string, string>()

function memoryStorage(data: Map<string, string>): Storage {
  return {
    get length() {
      return data.size
    },
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    removeItem: (key: string) => {
      data.delete(key)
    },
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  sessionStorageData.clear()
  localStorageData.clear()
  sessionStorageData.set(ADMIN_API_KEY_STORAGE, 'expired-admin-key')
  localStorageData.set(ADMIN_API_KEY_STORAGE, 'legacy-expired-admin-key')
  localStorageData.set(LEGACY_ADMIN_TOKEN_KEY, 'legacy-token')
  vi.stubGlobal('sessionStorage', memoryStorage(sessionStorageData))
  vi.stubGlobal('localStorage', memoryStorage(localStorageData))
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('后台管理请求鉴权', () => {
  it('401 时清理管理会话并广播登录失效事件', async () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'Admin API key is required' }, 401)),
    )

    await expect(adminRequest('/models')).rejects.toEqual(
      new AdminApiError('管理密钥已失效或未填写，请重新登录管理端', 401),
    )

    expect(sessionStorageData.has(ADMIN_API_KEY_STORAGE)).toBe(false)
    expect(localStorageData.has(ADMIN_API_KEY_STORAGE)).toBe(false)
    expect(localStorageData.has(LEGACY_ADMIN_TOKEN_KEY)).toBe(false)
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    expect(dispatchEvent.mock.calls[0]?.[0]).toMatchObject({
      type: ADMIN_UNAUTHORIZED_EVENT,
    })
  })

  it('非鉴权错误保留后端原始消息且不清除会话', async () => {
    const dispatchEvent = vi.fn()
    vi.stubGlobal('window', { dispatchEvent })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ message: 'New API is unavailable' }, 502)),
    )

    await expect(adminRequest('/models')).rejects.toEqual(
      new AdminApiError('New API is unavailable', 502),
    )

    expect(sessionStorageData.get(ADMIN_API_KEY_STORAGE)).toBe('expired-admin-key')
    expect(dispatchEvent).not.toHaveBeenCalled()
  })
})
