import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import {
  AUTH_SESSION_CHANGED_EVENT,
  clearToken,
  getToken,
  loginApi,
  logoutApi,
  meApi,
  registerApi,
  setAuthSession,
  TOKEN_KEY,
  updateProfileApi,
  uploadAvatarApi,
  type RegisterPayload,
  type UserProfile,
} from '@/api/auth'
import { httpStatusOf } from '@/api/backend'
import { AUTO_LOGIN_ENABLED, AUTO_LOGIN_PASSWORD, AUTO_LOGIN_USERNAME } from '@/config/runtime'
import { clearProtectedMediaCache } from '@/utils/protectedMedia'

const CACHED_SESSION_KEY = 'boundary_chat_session'

interface CachedSession {
  token: string
  user: UserProfile
}

function readCachedUser(token: string): UserProfile | null {
  if (!token) return null
  try {
    const raw = localStorage.getItem(CACHED_SESSION_KEY)
    if (!raw) return null
    const cached = JSON.parse(raw) as CachedSession
    return cached.token === token && cached.user ? cached.user : null
  } catch {
    localStorage.removeItem(CACHED_SESSION_KEY)
    return null
  }
}

/**
 * 写入本地会话缓存。
 *
 * <p>localStorage 写满（QuotaExceededError）或在隐私模式下被禁用时 setItem 会抛错，
 * 这里必须兜住：调用方据返回值决定是否回滚，异常不能从缓存路径冒出去打乱登录流程。</p>
 *
 * @returns 是否真的写进了 localStorage
 */
function cacheSession(token: string, user: UserProfile): boolean {
  try {
    localStorage.setItem(CACHED_SESSION_KEY, JSON.stringify({ token, user }))
    return true
  } catch {
    return false
  }
}

function clearCachedSession() {
  localStorage.removeItem(CACHED_SESSION_KEY)
}

/** 登录态持久化失败时给用户看的可读文案。 */
const AUTH_STORAGE_FAILED_MESSAGE = '登录信息保存失败：浏览器本地存储已满或被禁用，请清理后重试'

/**
 * 错误是否说明「令牌真的失效」。
 *
 * <p>只有 401 / AUTH_EXPIRED 才够格清会话；断网、超时、5xx、502 都说明不了令牌有问题，
 * 而路由每次切换都会调 {@code ensurePublicSession}，按错误一律清令牌等于一次抖动就登出。</p>
 */
function isSessionInvalidError(error: unknown): boolean {
  if (httpStatusOf(error) === 401) return true
  const code = (error as { code?: unknown } | null | undefined)?.code
  if (typeof code === 'string' && /AUTH_EXPIRED|TOKEN_(?:INVALID|EXPIRED)/i.test(code)) return true
  const message = error instanceof Error ? error.message : String(error ?? '')
  return /登录已(?:失效|过期)|请重新登录|未登录|令牌.{0,6}(?:失效|过期|无效)/i.test(message)
}

export const useAuthStore = defineStore('auth', () => {
  const initialToken = getToken()
  const token = ref(initialToken)
  const user = ref<UserProfile | null>(readCachedUser(initialToken))
  const bootstrapped = ref(false)
  const sessionVerified = ref(false)

  function syncSessionFromStorage() {
    const latestToken = getToken()
    if (!latestToken) {
      token.value = ''
      user.value = null
      sessionVerified.value = false
      clearCachedSession()
      clearProtectedMediaCache()
      return
    }
    token.value = latestToken
    if (user.value) cacheSession(latestToken, user.value)
  }

  if (typeof window !== 'undefined') {
    window.addEventListener(AUTH_SESSION_CHANGED_EVENT, syncSessionFromStorage)
    window.addEventListener('storage', (event) => {
      // 同源 iframe 刷新令牌后会写入 localStorage，父窗口通过 storage 事件同步 Pinia。
      if (event.key === TOKEN_KEY || event.key === null) syncSessionFromStorage()
    })
  }

  /** “已登录”必须同时具备令牌和已确认的用户资料，避免失效令牌触发私有请求。 */
  const isLoggedIn = computed(() => !!token.value && !!user.value)

  async function tryAutoLogin() {
    if (!AUTO_LOGIN_ENABLED) return false
    try {
      await login(AUTO_LOGIN_USERNAME, AUTO_LOGIN_PASSWORD)
      return true
    } catch {
      return false
    }
  }

  /**
   * 应用登录态。
   *
   * <p>顺序必须是「先落盘、成功后才改内存」：setAuthSession / cacheSession 都可能因配额耗尽
   * 或禁用存储而失败，若先把 {@code token.value} 写上，失败后就会留下「有令牌、无用户」的
   * 野状态——界面提示登录失败，内存里却带着令牌继续发私有请求。落盘失败一律回滚并抛出
   * 可读中文错误，由登录页按登录失败展示。</p>
   */
  function applyAuth(res: {
    token: string
    expiresAt: string
    refreshToken: string
    refreshExpiresAt: string
    user: UserProfile
  }) {
    let persisted = false
    try {
      setAuthSession({
        accessToken: res.token,
        expiresAt: res.expiresAt,
        refreshToken: res.refreshToken,
        refreshExpiresAt: res.refreshExpiresAt,
      })
      persisted = cacheSession(res.token, res.user)
    } catch {
      // setAuthSession 自己写 localStorage 时也可能抛（配额/禁用存储），与缓存失败同等处理
      persisted = false
    }
    if (!persisted) {
      // 回滚：已写进 localStorage 的令牌键与用户缓存全部清掉，内存态也保持匿名
      clearToken()
      clearCachedSession()
      token.value = ''
      user.value = null
      sessionVerified.value = false
      bootstrapped.value = true
      throw new Error(AUTH_STORAGE_FAILED_MESSAGE)
    }
    token.value = res.token
    user.value = res.user
    sessionVerified.value = true
    bootstrapped.value = true
  }

  async function login(username: string, password: string) {
    const res = await loginApi(username, password)
    applyAuth(res)
    return res
  }

  async function register(payload: RegisterPayload) {
    const res = await registerApi(payload)
    applyAuth(res)
    return res
  }

  async function fetchProfile() {
    if (!token.value) {
      user.value = null
      sessionVerified.value = false
      bootstrapped.value = true
      return null
    }
    try {
      user.value = await meApi()
      cacheSession(token.value, user.value)
      sessionVerified.value = true
      return user.value
    } catch (error) {
      if (isSessionInvalidError(error)) {
        // 令牌真的失效了：清掉本地会话，下次走登录
        token.value = ''
        user.value = null
        sessionVerified.value = false
        clearToken()
        clearCachedSession()
        return null
      }
      // 断网 / 超时 / 5xx：令牌与 refresh token 一律保留，只标记本轮没校验成功。
      // 路由每次切换都会走到这里，清会话会把一次 502 变成强制重新登录。
      sessionVerified.value = false
      return user.value
    } finally {
      bootstrapped.value = true
    }
  }

  async function updateProfile(nickname: string, email: string, phone: string) {
    const profile = await updateProfileApi(nickname, email, phone)
    user.value = profile
    sessionVerified.value = true
    if (token.value) cacheSession(token.value, profile)
    return profile
  }

  async function updateAvatar(file: File) {
    const profile = await uploadAvatarApi(file)
    user.value = profile
    sessionVerified.value = true
    if (token.value) cacheSession(token.value, profile)
    return profile
  }

  /** 关闭登录演示模式的静默会话；未显式配置账号口令时保持匿名。 */
  async function ensureSession() {
    if (token.value && (!user.value || !sessionVerified.value)) {
      await fetchProfile()
    }
    if (!token.value) await tryAutoLogin()
    bootstrapped.value = true
    return isLoggedIn.value
  }

  /**
   * 公开页默认不主动校验缓存令牌；本地自动登录模式会先验证一次，
   * 以便切换后端后清理旧令牌并在同一次启动中恢复演示账号。
   */
  async function ensurePublicSession() {
    if (AUTO_LOGIN_ENABLED && token.value && !sessionVerified.value) {
      await fetchProfile()
    }
    if (!token.value) await tryAutoLogin()
    bootstrapped.value = true
    return isLoggedIn.value
  }

  function clearLocalSession() {
    token.value = ''
    user.value = null
    sessionVerified.value = false
    clearToken()
    clearCachedSession()
    clearProtectedMediaCache()
  }

  /** 先尽量撤销服务端会话，无论成败都清本地登录态。 */
  async function logout() {
    if (token.value) {
      try {
        await logoutApi()
      } catch {
        // keep clearing local session even if the server revoke fails
      }
    }
    clearLocalSession()
  }

  return {
    token,
    user,
    bootstrapped,
    sessionVerified,
    isLoggedIn,
    login,
    register,
    fetchProfile,
    updateProfile,
    updateAvatar,
    ensureSession,
    ensurePublicSession,
    logout,
  }
})
