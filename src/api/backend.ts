/**
 * 后端适配层基建
 * ==============
 *
 * 对接本仓 Java（Spring Boot）后端：
 * - 成功：裸 DTO，无信封
 * - 失败：HTTP 状态码 + `ApiError{timestamp,status,error,message,path,details}`
 *
 * 这里把「拼地址 / 带 token / 抛错 / 401 刷新」统一收口到一处，
 * 业务文件（auth.ts / chat.ts）只描述各自的字段映射。
 *
 *   VITE_API_BASE_URL → 接口前缀（默认 /api/v1，经 Vite 代理转发）
 */

import { INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance, notifyInsufficientBalance } from '@/utils/balanceNotice'
import { confirmSessionPassword } from '@/utils/sessionPasswordPrompt'

/** 服务端要求补交登录密码（428 Precondition Required）。 */
export const SESSION_PASSWORD_REQUIRED_STATUS = 428

/** 接口前缀：环境变量优先，缺省 /api/v1 */
export const API_PREFIX = import.meta.env.VITE_API_BASE_URL || '/api/v1'

/**
 * 流式请求统一的 `Accept`。
 *
 * 只写 `text/event-stream` 时，后端在开流**之前**抛出的 4xx（401 令牌过期、
 * 404 智能体不存在/已下架、403 无权限）需要以 JSON 写错误体，而请求声明只接受 SSE，
 * 内容协商失败 → Spring 兜成 **500 空响应**。前端于是把「登录过期」显示成
 * 「生成失败：请求失败 500」，完全看不出原因（2026-10-28 实测）。
 *
 * 带上 application/json 后 4xx 能正常返回，也才走得到 fetchWithAuthResult 里
 * 「刷新令牌 → 重试一次」的逻辑。流式成功时响应仍是 text/event-stream，不受影响。
 *
 * 2026-11-09：后端已在 `GlobalExceptionHandler` 里给错误响应显式写了 JSON
 * `Content-Type`（跳过 Accept / `produces` 协商），只发 `text/event-stream` 也能拿到
 * 401 JSON。这里保留 application/json 只是为了兼容尚未升级的后端与中间层网关：
 * 两种都接受时，错误走 JSON、成功走 SSE，客户端不用猜。
 */
export const SSE_ACCEPT = 'text/event-stream, application/json'

/** 令牌在 localStorage 里的键（与 auth.ts 共用，避免循环依赖单独放这里） */
export const TOKEN_KEY = 'boundary_chat_token'
export const REFRESH_TOKEN_KEY = 'boundary_chat_refresh_token'
export const TOKEN_EXPIRES_AT_KEY = 'boundary_chat_token_expires_at'
export const REFRESH_TOKEN_EXPIRES_AT_KEY = 'boundary_chat_refresh_token_expires_at'
export const AUTH_SESSION_CHANGED_EVENT = 'boundary-auth-session-changed'
export const AUTH_REFRESH_LOCK = 'boundary-auth-refresh'

export interface AuthSessionTokens {
  accessToken: string
  expiresAt?: string
  refreshToken?: string
  refreshExpiresAt?: string
}

function notifyAuthSessionChanged() {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  window.dispatchEvent(new CustomEvent(AUTH_SESSION_CHANGED_EVENT))
}

export function setAuthSession(tokens: AuthSessionTokens) {
  localStorage.setItem(TOKEN_KEY, tokens.accessToken)
  if (tokens.expiresAt) localStorage.setItem(TOKEN_EXPIRES_AT_KEY, tokens.expiresAt)
  else localStorage.removeItem(TOKEN_EXPIRES_AT_KEY)

  if (tokens.refreshToken) localStorage.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken)
  else localStorage.removeItem(REFRESH_TOKEN_KEY)

  if (tokens.refreshExpiresAt) {
    localStorage.setItem(REFRESH_TOKEN_EXPIRES_AT_KEY, tokens.refreshExpiresAt)
  } else {
    localStorage.removeItem(REFRESH_TOKEN_EXPIRES_AT_KEY)
  }
  notifyAuthSessionChanged()
}

export function setToken(token: string) {
  if (token) localStorage.setItem(TOKEN_KEY, token)
  else localStorage.removeItem(TOKEN_KEY)
  notifyAuthSessionChanged()
}

export function clearAuthSession() {
  const hadSession = !!getToken() || !!getRefreshToken()
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(REFRESH_TOKEN_KEY)
  localStorage.removeItem(TOKEN_EXPIRES_AT_KEY)
  localStorage.removeItem(REFRESH_TOKEN_EXPIRES_AT_KEY)
  if (hadSession) notifyAuthSessionChanged()
}

/**
 * 登录失效统一处理。
 * Java 端靠 HTTP 401；登录/注册接口自身的 401 是「账号或密码错误」，不能触发跳转，故排除。
 */
export function redirectToLogin(): boolean {
  if (location.pathname.startsWith('/login')) return false
  if (location.pathname === '/admin' || location.pathname.startsWith('/admin/')) return false
  const current = `${location.pathname}${location.search}${location.hash}`
  location.href = `/login?redirect=${encodeURIComponent(current)}`
  return true
}

function handleUnauthorized(res: Response, path: string, redirectOnUnauthorized: boolean) {
  if (res.status !== 401) return
  if (path.startsWith('/auth/')) return
  if (!redirectOnUnauthorized) return
  clearAuthSession()
  redirectToLogin()
}

export function getToken(): string {
  return localStorage.getItem(TOKEN_KEY) || ''
}

export function getRefreshToken(): string {
  return localStorage.getItem(REFRESH_TOKEN_KEY) || ''
}

/** 组装请求头：JSON 内容类型 + Bearer 令牌 */
export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...(extra || {}) }
  const token = getToken()
  if (token) headers.Authorization = `Bearer ${token}`
  return headers
}

interface ErrorBody {
  message?: string
  details?: Record<string, unknown>
  /** 后端业务码（ErrorCode）；旧响应可能是状态码字符串。 */
  code?: string
}

/** 从错误响应体里取可读信息：Java ApiError{message, details} */
export function errorMessageOf(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const payload = body as ErrorBody
    const message = payload.message
    if (typeof message === 'string' && message) {
      const details = payload.details
      const firstMessage = Object.values(details ?? {}).find(
        (value) => typeof value === 'string' && value,
      )
      if (typeof firstMessage === 'string' && firstMessage) return `${message}：${firstMessage}`
      return message
    }
  }
  return fallback
}

/** 从错误响应体取业务码；没有或非字符串时返回 null。 */
export function errorCodeOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null
  const code = (body as ErrorBody).code
  return typeof code === 'string' && code.trim() ? code.trim() : null
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

interface RefreshTokenBody {
  accessToken?: string
  expiresIn?: number
  refreshToken?: string
  refreshExpiresIn?: number
}

let refreshTokenPromise: Promise<string> | null = null

async function performTokenRefresh(): Promise<string> {
  const refreshToken = getRefreshToken()
  if (!refreshToken) throw new Error('缺少刷新令牌')

  const res = await fetch(`${API_PREFIX}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
  const rawBody = await readBody(res)
  if (!res.ok) {
    throw new Error(errorMessageOf(rawBody, `刷新登录状态失败（HTTP ${res.status}）`))
  }

  const data = rawBody as RefreshTokenBody | null
  const accessToken = data?.accessToken
  if (!accessToken) throw new Error('刷新接口未返回访问令牌')

  const now = Date.now()
  const expiresAt = new Date(now + (data?.expiresIn ?? 1800) * 1000).toISOString()
  const refreshExpiresAt =
    typeof data?.refreshExpiresIn === 'number'
      ? new Date(now + data.refreshExpiresIn * 1000).toISOString()
      : localStorage.getItem(REFRESH_TOKEN_EXPIRES_AT_KEY) || ''

  setAuthSession({
    accessToken,
    expiresAt,
    refreshToken: data?.refreshToken || refreshToken,
    refreshExpiresAt,
  })
  return accessToken
}

function withAuthRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks?.request) {
    return task()
  }
  return navigator.locks.request(AUTH_REFRESH_LOCK, task)
}

function refreshAccessToken(expiredAccessToken = getToken()): Promise<string> {
  if (refreshTokenPromise) return refreshTokenPromise

  const pending = withAuthRefreshLock(async () => {
    /*
     * iframe、多个标签页共用同一组 localStorage 令牌。拿到跨页面锁后必须
     * 重新检查：另一个页面可能已经完成刷新，此时继续提交旧 refresh token
     * 会被后端判定为重放并撤销整个账号的会话。
     */
    const latestAccessToken = getToken()
    if (latestAccessToken && latestAccessToken !== expiredAccessToken) {
      return latestAccessToken
    }
    return performTokenRefresh()
  })
  refreshTokenPromise = pending
  void pending
    .finally(() => {
      if (refreshTokenPromise === pending) refreshTokenPromise = null
    })
    .catch(() => {
      // 调用方负责处理刷新失败，这里只负责释放单飞状态。
    })
  return pending
}

export interface AuthFetchOptions {
  /** 是否附带访问令牌，默认 true。 */
  auth?: boolean
  /** 访问令牌过期时是否尝试 refresh token，默认 true。 */
  refreshOnUnauthorized?: boolean
  /**
   * 收到 428（服务端本会话没有登录密码）时是否弹框补密码并自动重试一次，默认 true。
   * 兑换码接口自己管理密码交互，会显式关掉它。
   */
  promptForSessionPassword?: boolean
}

interface AuthFetchResult {
  response: Response
  refreshAttempted: boolean
  refreshSucceeded: boolean
}

function canReplayBody(body: BodyInit | null | undefined) {
  return !(body && typeof ReadableStream !== 'undefined' && body instanceof ReadableStream)
}

async function fetchWithAuthResult(
  input: string,
  init: RequestInit = {},
  options: AuthFetchOptions = {},
): Promise<AuthFetchResult> {
  const { auth = true, refreshOnUnauthorized = true, promptForSessionPassword = true } = options
  const headers = new Headers(init.headers)
  const hasFixedAuthorization = headers.has('Authorization')
  if (init.body && !headers.has('Content-Type') && !(init.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json')
  }

  const tokenUsed = auth && !hasFixedAuthorization ? getToken() : ''
  if (tokenUsed && !hasFixedAuthorization) {
    headers.set('Authorization', `Bearer ${tokenUsed}`)
  }

  const send = (token?: string) => {
    const requestHeaders = new Headers(headers)
    if (token) requestHeaders.set('Authorization', `Bearer ${token}`)
    return fetch(input, { ...init, headers: requestHeaders })
  }

  const first = await send()

  /*
   * 428 = 登录态有效，只是服务端本会话不再持有登录密码（进程重启 / 内存条目过期）。
   * 补一次密码就能继续，所以这里弹一次对话框、成功后原样重试 —— 令牌没有失效，
   * 走不到下面的 401 刷新分支，也不该让用户退出登录。
   */
  if (
    first.status === SESSION_PASSWORD_REQUIRED_STATUS &&
    promptForSessionPassword &&
    canReplayBody(init.body)
  ) {
    if (await confirmSessionPassword()) {
      return { response: await send(), refreshAttempted: false, refreshSucceeded: false }
    }
  }

  const canRefresh =
    auth &&
    refreshOnUnauthorized &&
    !hasFixedAuthorization &&
    !!getRefreshToken() &&
    canReplayBody(init.body)
  if (first.status !== 401 || !canRefresh) {
    return { response: first, refreshAttempted: false, refreshSucceeded: false }
  }

  // 并发请求可能在当前响应返回前已经完成刷新，直接使用新令牌重试即可。
  const latestToken = getToken()
  if (latestToken && latestToken !== tokenUsed) {
    const retried = await send(latestToken)
    if (retried.status === 401) clearAuthSession()
    return { response: retried, refreshAttempted: true, refreshSucceeded: true }
  }

  let accessToken: string
  try {
    accessToken = await refreshAccessToken(tokenUsed)
  } catch {
    clearAuthSession()
    return { response: first, refreshAttempted: true, refreshSucceeded: false }
  }

  // 刷新成功后若只是网络重试失败，不能把仍然有效的新会话清掉。
  const retried = await send(accessToken)
  if (retried.status === 401) clearAuthSession()
  return { response: retried, refreshAttempted: true, refreshSucceeded: true }
}

/**
 * 带 Bearer 令牌的 fetch。遇到 401 时会刷新令牌并重试一次，
 * 适用于 SSE、文件上传等不能走 requestJson 的请求。
 */
export async function fetchWithAuth(
  input: string,
  init: RequestInit = {},
  options: AuthFetchOptions = {},
): Promise<Response> {
  const result = await fetchWithAuthResult(input, init, options)
  // 402 = 余额/额度不足。SSE 与上传不走 requestJson，这里补上统一提示，
  // 否则对话页只会把它显示成「调用失败」。
  if (result.response.status === 402) notifyInsufficientBalance()
  return result.response
}

function isExpiredAccessTokenMessage(message: string) {
  return /access token (?:has )?expired|token (?:has )?expired|令牌(?:已)?(?:过期|失效)|登录(?:状态)?(?:已)?失效|未登录/i.test(
    message,
  )
}

/**
 * 统一 JSON 请求：成功返回裸 DTO，失败按 HTTP 状态抛 ApiError。
 *
 * @param path 以 `/` 开头的接口路径，如 `/auth/login`
 */
export interface RequestJsonOptions extends RequestInit {
  /** 是否附带本地访问令牌；公开接口应显式关闭。 */
  auth?: boolean
  /**
   * 401 时是否清空登录态并跳转登录页。
   * 默认仅写操作跳转；GET/HEAD 等只读请求可能是页面自动取数，不主动打断浏览。
   */
  redirectOnUnauthorized?: boolean
  /** 428 时是否弹框补密码后重试，默认 true；兑换码接口自己处理，会关闭它。 */
  promptForSessionPassword?: boolean
  /**
   * 本次请求的超时毫秒数，默认 {@link DEFAULT_REQUEST_TIMEOUT_MS}，传 0 表示不设超时。
   *
   * <p>同步等待产物的接口（图片生成）要显式传更长的值，否则会在出图前被本地掐断。</p>
   */
  timeoutMs?: number
}

/**
 * 普通 JSON 请求的默认超时。
 *
 * <p>{@code fetch} 自身没有超时，浏览器弃连可能要好几分钟。后端进程卡死但 TCP 未断时，
 * 用户会一直看转圈、只能刷新页面，所以这里必须自己兜一个上限。</p>
 */
export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000

/** 同步等待产物的接口（图片生成）用的超时；出图慢但正常的情况不能被误杀。 */
export const GENERATION_REQUEST_TIMEOUT_MS = 180_000

/** 带 HTTP 状态码的接口错误，供页面区分模型类型不匹配、资源失效等场景。 */
export class ApiError extends Error {
  readonly status: number
  /**
   * 限流响应（429）里的 `Retry-After`，单位秒；没有该头时为 null。
   *
   * 注册限流、邮箱验证码限流都由后端给出重试秒数，前端据此把按钮锁到倒计时结束，
   * 否则用户只能靠反复点击试出恢复时间。
   */
  readonly retryAfterSeconds: number | null
  /**
   * 后端 {@code ApiError.code} 业务码。
   *
   * <p>describeError 靠它做「码优先」归类；丢了码就只能回落文本正则，
   * 正常提示词里的 safety/blocked 泛词会被误判成审核。</p>
   */
  readonly code: string | null

  constructor(
    message: string,
    status: number,
    retryAfterSeconds: number | null = null,
    code: string | null = null,
  ) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
    this.code = code
  }
}

/** 读取响应头 `Retry-After`（只认秒数形式）；缺失或非数字返回 null。 */
function retryAfterSecondsOf(res: Response): number | null {
  const raw = res.headers.get('Retry-After')
  if (!raw) return null
  const seconds = Number(raw)
  return Number.isInteger(seconds) && seconds > 0 ? seconds : null
}

/** 从任意接口错误中读取 `Retry-After` 秒数；没有时返回 null。 */
export function retryAfterSecondsOfError(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const raw = (error as { retryAfterSeconds?: unknown }).retryAfterSeconds
  return typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null
}

/** 从任意接口错误中读取 HTTP 状态；没有状态时返回 null。 */
export function httpStatusOf(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null
  const raw = (error as { status?: unknown }).status
  const status =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim()
        ? Number(raw)
        : Number.NaN
  return Number.isInteger(status) && status > 0 ? status : null
}

/**
 * 给纯 JSON 请求套一层超时。
 *
 * <p>只用于 {@link requestJson}：SSE 与文件上传走 {@link fetchWithAuth}，那里的连接
 * 本来就应该长驻，套超时会把正常的流掐断。</p>
 *
 * <p>超时后抛中文而不是 {@code AbortError}：调用方看到 AbortError 会当成「用户主动取消」
 * 静默处理，那就真的变成转圈不结束了。</p>
 */
async function fetchJsonWithTimeout(
  input: string,
  init: RequestInit,
  options: AuthFetchOptions,
  timeoutMs: number,
): Promise<AuthFetchResult> {
  const externalSignal = init.signal
  const controller = new AbortController()
  let timedOut = false

  const forwardAbort = () => controller.abort(externalSignal?.reason)
  if (externalSignal) {
    if (externalSignal.aborted) forwardAbort()
    else externalSignal.addEventListener('abort', forwardAbort, { once: true })
  }

  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutMs)
      : undefined

  try {
    return await fetchWithAuthResult(input, { ...init, signal: controller.signal }, options)
  } catch (error) {
    if (timedOut) throw new Error('请求超时，请检查网络后重试')
    throw error
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    externalSignal?.removeEventListener('abort', forwardAbort)
  }
}

export async function requestJson<T>(path: string, options: RequestJsonOptions = {}): Promise<T> {
  const {
    auth = true,
    redirectOnUnauthorized,
    promptForSessionPassword = true,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
    ...init
  } = options
  const result = await fetchJsonWithTimeout(
    `${API_PREFIX}${path}`,
    init,
    {
      auth,
      refreshOnUnauthorized: !path.startsWith('/auth/login') && !path.startsWith('/auth/register'),
      promptForSessionPassword,
    },
    timeoutMs,
  )
  const res = result.response
  const body = await readBody(res)

  if (!res.ok) {
    const method = (init.method || 'GET').toUpperCase()
    const isReadRequest = method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
    const message = errorMessageOf(body, `请求失败（HTTP ${res.status}）`)
    const sessionExpired =
      res.status === 401 &&
      !path.startsWith('/auth/login') &&
      !path.startsWith('/auth/register') &&
      (result.refreshAttempted || isExpiredAccessTokenMessage(message))
    if (sessionExpired) {
      clearAuthSession()
      if (redirectOnUnauthorized ?? !isReadRequest) redirectToLogin()
      throw new ApiError('登录已失效，请重新登录', 401, null, 'AUTH_EXPIRED')
    }
    handleUnauthorized(res, path, redirectOnUnauthorized ?? !isReadRequest)
    /*
     * 428 走到这里说明密码确认被取消或没有可用弹窗。文案归一到中文，
     * 但状态码必须保留 428：兑换页靠它区分「要密码」与「兑换码无效」。
     */
    if (res.status === SESSION_PASSWORD_REQUIRED_STATUS) {
      throw new ApiError(
        '登录状态需要重新验证，请重新登录后再试',
        res.status,
        null,
        'CONFIRM_PASSWORD',
      )
    }
    /*
     * 余额不足是全站统一的「可操作」错误：既要弹一次带「去充值」的提示，
     * 也要把文案归一到 INSUFFICIENT_BALANCE_MESSAGE。
     * 否则各页面会用「生成失败」「请稍后重试」覆盖掉真实原因，用户只会反复重试。
     */
    const apiError = new ApiError(
      message,
      res.status,
      retryAfterSecondsOf(res),
      errorCodeOf(body),
    )
    if (notifyIfInsufficientBalance(apiError)) {
      apiError.message = INSUFFICIENT_BALANCE_MESSAGE
    }
    throw apiError
  }

  return body as T
}

/** 把后端可能返回的数字/数字字符串安全转成 number，无效时返回 undefined */
export function toNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return undefined
}

/** 后端时间字段统一成字符串（Java 用 LocalDateTime，序列化为 ISO 串） */
export function toTimeText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
