/**
 * apiClient.ts
 *
 * Aurora AI 后端（`/api/v1/ai-canvas/**`）统一访问层。
 *
 * 子站与前台同源，登录态直接读取前台写入的 localStorage `boundary_chat_token`，
 * 所有请求带上 `Authorization: Bearer <token>`。后端除 `public-workflows` 外都要求
 * 鉴权，因此不要绕过这里直接用裸 `fetch('/api/...')`。
 *
 * 另外：后端返回的素材/文件地址（`/api/v1/ai-canvas/assets/{key}/content`、
 * `/api/v1/files/{id}/content`）同样需要 Bearer，`<img src>` 无法携带请求头，
 * 所以这里提供 blob 化方案（见 `installAuthedMediaObserver` / `resolveMediaUrl`）。
 */

export const CANVAS_API = '/api/v1/ai-canvas'
export const API_BASE = '/api/v1'
export const TOKEN_STORAGE_KEY = 'boundary_chat_token'
export const REFRESH_TOKEN_STORAGE_KEY = 'boundary_chat_refresh_token'
export const TOKEN_EXPIRES_AT_STORAGE_KEY = 'boundary_chat_token_expires_at'
export const REFRESH_TOKEN_EXPIRES_AT_STORAGE_KEY = 'boundary_chat_refresh_token_expires_at'
export const AUTH_REFRESH_LOCK = 'boundary-auth-refresh'
export const LOGIN_REQUIRED_MESSAGE = 'boundary:login-required'
/**
 * 余额不足时通知父页面（同源 iframe，见 `TwitCanvaView.vue`）。
 *
 * 画布是 iframe 子站，自己只有 alert 级别的提示能力；统一交给前台弹带「去充值」的
 * 提示，用户才不会在画布里看到一句英文就卡住。
 */
export const INSUFFICIENT_BALANCE_EVENT = 'boundary:insufficient-balance'

/** 余额不足的统一文案（与前台 `utils/backendError.ts` 保持一致） */
const INSUFFICIENT_BALANCE_MESSAGE = '余额不足，请充值后再试'
const INSUFFICIENT_BALANCE_PATTERN =
  /余额\s*(?:不足|不够)|额度\s*不足|配额\s*不足|insufficient[\s_-]*(?:user[\s_-]*)?(?:quota|balance|credit|funds)|(?:account |user )?quota[\s_-]*(?:exceeded|exhausted)|exceeded your current quota|payment required/i

function isInsufficientBalance(status: number, message: string): boolean {
  return status === 402 || INSUFFICIENT_BALANCE_PATTERN.test(message)
}

/** 内容审核拦截的统一文案（与前台 `utils/backendError.ts` 的 CONTENT_MODERATION_MESSAGE 逐字一致） */
const CONTENT_MODERATION_MESSAGE = '图片没有通过内容审核，请修改描述或更换参考图后重试'
/**
 * 审核拦截的特征。
 *
 * 上游语言不固定（英/中/葡/西都见过），只能按词根匹配。规则与前台
 * `isContentModerationError` 保持同一套，避免同一句拦截在图片生成页是中文、
 * 到画布节点上又变回英文原文。
 */
const CONTENT_MODERATION_PATTERN =
  /nud|sexual|er[oó]ti[ck]|pornograph|guardrail|content polic|inappropriat|upstream_text_reply|内容审核|裸露|色情|情色|低俗/i

/**
 * 生成失败文案归一：命中审核拦截给统一中文，其余原样返回。
 *
 * 视频任务是在轮询接口里失败的，那条路径不经过 `toApiError`，
 * 所以把判断抽成函数供 `generationService` 复用。
 */
export function toReadableGenerationError(message: string): string {
  return CONTENT_MODERATION_PATTERN.test(message) ? CONTENT_MODERATION_MESSAGE : message
}

function notifyParentInsufficientBalance(): void {
  try {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ type: INSUFFICIENT_BALANCE_EVENT }, window.location.origin)
    }
  } catch {
    /* 被沙箱或跨域限制时忽略：子站仍会显示统一文案 */
  }
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** 读取当前登录 token（同源 iframe 可直接访问前台 localStorage）。 */
export function getAccessToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

export function getRefreshToken(): string {
  try {
    return localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

interface AuthSessionTokens {
  accessToken: string
  expiresAt?: string
  refreshToken?: string
  refreshExpiresAt?: string
}

function setAuthSession(tokens: AuthSessionTokens): void {
  localStorage.setItem(TOKEN_STORAGE_KEY, tokens.accessToken)
  if (tokens.expiresAt) localStorage.setItem(TOKEN_EXPIRES_AT_STORAGE_KEY, tokens.expiresAt)
  else localStorage.removeItem(TOKEN_EXPIRES_AT_STORAGE_KEY)

  if (tokens.refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, tokens.refreshToken)
  } else {
    localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY)
  }

  if (tokens.refreshExpiresAt) {
    localStorage.setItem(REFRESH_TOKEN_EXPIRES_AT_STORAGE_KEY, tokens.refreshExpiresAt)
  } else {
    localStorage.removeItem(REFRESH_TOKEN_EXPIRES_AT_STORAGE_KEY)
  }
}

function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_STORAGE_KEY)
  localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY)
  localStorage.removeItem(TOKEN_EXPIRES_AT_STORAGE_KEY)
  localStorage.removeItem(REFRESH_TOKEN_EXPIRES_AT_STORAGE_KEY)
}

/**
 * 画布允许匿名浏览，但上传、生成、保存、删除等主动操作必须登录。
 * 子站在 iframe 内，登录跳转交给父页面处理，避免只把 iframe 自己带到登录页。
 */
export function requestCanvasLogin(force = false): void {
  if (typeof window === 'undefined') {
    return
  }
  if (!force && getAccessToken()) {
    return
  }
  if (window.parent !== window) {
    window.parent.postMessage({ type: LOGIN_REQUIRED_MESSAGE }, window.location.origin)
    return
  }
  const redirect = `${window.location.pathname}${window.location.search}${window.location.hash}`
  window.location.assign(`/login?redirect=${encodeURIComponent(redirect)}`)
}

function isWriteRequest(init: RequestInit): boolean {
  const method = (init.method || 'GET').toUpperCase()
  return !['GET', 'HEAD', 'OPTIONS'].includes(method)
}

/** 把画布相对路径补全为后端路径；已是 `/api/...` 或绝对 http(s) 地址则原样返回。 */
export function canvasUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) {
    return path
  }
  if (path.startsWith('/api/')) {
    return path
  }
  return `${CANVAS_API}${path.startsWith('/') ? path : `/${path}`}`
}

export function authHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra)
  const token = getAccessToken()
  headers.delete('Authorization')
  if (token) headers.set('Authorization', `Bearer ${token}`)
  return headers
}

function canReplayBody(body: BodyInit | null | undefined): boolean {
  return !(body && typeof ReadableStream !== 'undefined' && body instanceof ReadableStream)
}

interface RefreshTokenBody {
  accessToken?: string
  expiresIn?: number
  refreshToken?: string
  refreshExpiresIn?: number
}

async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

function errorMessageOf(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const message =
      (body as { message?: unknown; msg?: unknown }).message ||
      (body as { message?: unknown; msg?: unknown }).msg
    if (typeof message === 'string' && message) return message
  }
  return fallback
}

async function performTokenRefresh(): Promise<string> {
  const refreshToken = getRefreshToken()
  if (!refreshToken) throw new Error('缺少刷新令牌')

  const response = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  })
  const rawBody = await readResponseBody(response)
  if (!response.ok) {
    throw new ApiError(
      errorMessageOf(rawBody, `刷新登录状态失败（HTTP ${response.status}）`),
      response.status,
    )
  }

  const data = rawBody as RefreshTokenBody | null
  const accessToken = data?.accessToken
  if (!accessToken) throw new Error('刷新接口未返回访问令牌')

  const now = Date.now()
  const expiresAt = new Date(now + (data?.expiresIn ?? 1800) * 1000).toISOString()
  const refreshExpiresAt =
    typeof data?.refreshExpiresIn === 'number'
      ? new Date(now + data.refreshExpiresIn * 1000).toISOString()
      : localStorage.getItem(REFRESH_TOKEN_EXPIRES_AT_STORAGE_KEY) || ''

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

let refreshTokenPromise: Promise<string> | null = null

function refreshAccessToken(expiredAccessToken = getAccessToken()): Promise<string> {
  if (refreshTokenPromise) return refreshTokenPromise

  const pending = withAuthRefreshLock(async () => {
    // 与主站、其他 iframe 共用锁；锁内发现令牌已更新时直接复用，避免 refresh token 重放。
    const latestAccessToken = getAccessToken()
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
      // 由调用方统一清理会话并提示重新登录。
    })
  return pending
}

async function toApiError(response: Response): Promise<ApiError> {
  let message = response.statusText
  try {
    const data = await response.json()
    /*
     * 后端统一错误体 ApiError 同时带 `error`（HTTP 状态短语，如 Service Unavailable）
     * 与 `message` / `msg`（可读描述，如「视频生成服务未配置：…」）。
     * 业务描述必须优先，否则画布上只能看到英文状态短语。
     */
    message = data?.message || data?.msg || data?.error || message
  } catch {
    /* 非 JSON 错误体，保留 statusText */
  }
  const error = new ApiError(message || `请求失败（${response.status}）`, response.status)
  // 余额不足：文案归一，并让父页面弹出「去充值」提示（画布自己弹不了带操作的提示）。
  if (isInsufficientBalance(response.status, error.message)) {
    notifyParentInsufficientBalance()
    error.message = INSUFFICIENT_BALANCE_MESSAGE
  } else {
    // 内容审核拦截：与图片生成页同一句中文，否则画布节点上只会显示上游的英文原话。
    error.message = toReadableGenerationError(error.message)
  }
  return error
}

/** 带鉴权的 fetch（返回原始 Response，供需要自定义处理的场景使用）。 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const url = canvasUrl(path)
  const writeRequest = isWriteRequest(init)
  const hadSession = Boolean(getAccessToken() || getRefreshToken())
  let tokenUsed = getAccessToken()

  if (!tokenUsed && getRefreshToken()) {
    try {
      tokenUsed = await refreshAccessToken('')
    } catch {
      clearAuthSession()
      if (writeRequest || hadSession) requestCanvasLogin(true)
      throw new ApiError('登录状态已失效，请重新登录', 401)
    }
  }

  if (!tokenUsed && writeRequest) {
    requestCanvasLogin()
    throw new ApiError('请先登录后继续操作', 401)
  }

  const send = (token: string) => {
    const headers = authHeaders(init.headers)
    if (token) headers.set('Authorization', `Bearer ${token}`)
    else headers.delete('Authorization')
    return fetch(url, { ...init, headers })
  }

  let response = await send(tokenUsed)
  if (response.status !== 401 || !canReplayBody(init.body)) {
    return response
  }

  const latestAccessToken = getAccessToken()
  let nextAccessToken =
    latestAccessToken && latestAccessToken !== tokenUsed ? latestAccessToken : ''
  if (!nextAccessToken && getRefreshToken()) {
    try {
      nextAccessToken = await refreshAccessToken(tokenUsed)
    } catch {
      clearAuthSession()
      if (writeRequest || hadSession) requestCanvasLogin(true)
      return response
    }
  }

  if (nextAccessToken) {
    response = await send(nextAccessToken)
  }
  if (response.status === 401) {
    clearAuthSession()
    if (writeRequest || hadSession) requestCanvasLogin(true)
  }
  return response
}

/** 带鉴权的 JSON 请求；非 2xx 抛出 ApiError，204 返回 undefined。 */
export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await apiFetch(path, init)
  if (!response.ok) {
    if (response.status === 401) {
      throw new ApiError('登录状态已失效，请重新登录', 401)
    }
    throw await toApiError(response)
  }
  if (response.status === 204) {
    return undefined as T
  }
  return (await response.json()) as T
}

/** JSON body 请求的便捷封装。 */
export function apiSend<T>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT',
  body?: unknown,
): Promise<T> {
  return apiJson<T>(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

/** multipart 表单请求。不要手动设置 Content-Type，交给浏览器写 boundary。 */
export function apiForm<T>(path: string, form: FormData): Promise<T> {
  return apiJson<T>(path, { method: 'POST', body: form })
}

// ============================================================================
// 分类映射：TwitCanva 展示用分类 <-> 后端枚举
// ============================================================================

/**
 * 展示用分类 -> 后端枚举。
 * 后端仅接受 character / scene / object / style / sound / other，
 * 这里同时兼容中文标签与历史英文标签。
 */
export function toApiCategory(category?: string): string {
  switch ((category || '').trim().toLowerCase()) {
    case 'character':
    case '角色':
      return 'character'
    case 'scene':
    case '场景':
      return 'scene'
    case 'item':
    case 'object':
    case '道具':
    case '物品':
      return 'object'
    case 'style':
    case '风格':
      return 'style'
    case 'sound effect':
    case 'sound':
    case '音效':
      return 'sound'
    default:
      return 'other'
  }
}

/** 后端枚举 -> 展示用中文分类。 */
export function fromApiCategory(category?: string): string {
  switch ((category || '').trim().toLowerCase()) {
    case 'character':
      return '角色'
    case 'scene':
      return '场景'
    case 'object':
      return '道具'
    case 'style':
      return '风格'
    case 'sound':
      return '音效'
    default:
      return '其他'
  }
}

// ============================================================================
// 素材（/assets）
// ============================================================================

/** 后端素材响应。字段与 TwitCanva 旧的 library 结构不同，使用处需要做映射。 */
export interface CanvasAsset {
  key: string
  name?: string
  category: string
  type: string // image | video | audio
  prompt?: string
  model?: string
  mimeType?: string
  sizeBytes?: number
  createdAt?: string
  /** 形如 `/api/v1/ai-canvas/assets/{key}/content`，读取需要 Bearer。 */
  url: string
}

/** 列出当前用户的素材；category 传后端枚举（character/scene/object/style/sound/other）。 */
export async function listCanvasAssets(category?: string): Promise<CanvasAsset[]> {
  const path = category ? `/assets?category=${encodeURIComponent(category)}` : '/assets'
  return apiJson<CanvasAsset[]>(path)
}

/** 删除素材（按 key）。 */
export function deleteCanvasAsset(key: string): Promise<void> {
  return apiJson<void>(`/assets/${encodeURIComponent(key)}`, { method: 'DELETE' })
}

/** 把 data URL 转成 File，用于 multipart 上传。 */
export function dataUrlToFile(dataUrl: string, filename: string): File {
  const [meta, payload] = dataUrl.split(',')
  const mime = /data:([^;]+)/.exec(meta)?.[1] || 'application/octet-stream'
  const binary = atob(payload || '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return new File([bytes], filename, { type: mime })
}

function extensionForMime(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/webp':
      return 'webp'
    case 'image/gif':
      return 'gif'
    case 'image/bmp':
      return 'bmp'
    case 'video/webm':
      return 'webm'
    case 'video/quicktime':
      return 'mov'
    case 'video/mp4':
      return 'mp4'
    case 'audio/mpeg':
      return 'mp3'
    case 'audio/wav':
      return 'wav'
    case 'audio/ogg':
      return 'ogg'
    default:
      return 'png'
  }
}

function filenameForUrl(url: string, fallbackExtension = 'png'): string {
  const clean = url.split('?')[0].split('#')[0]
  const last = clean.substring(clean.lastIndexOf('/') + 1)
  if (last && last.includes('.')) {
    return last
  }
  return `canvas-asset.${fallbackExtension}`
}

/** 把任意地址（data URL / 受保护地址 / 公网 http(s)）读成 File。 */
export async function fileFromUrl(url: string, filename?: string): Promise<File> {
  if (url.startsWith('data:')) {
    const mime = /data:([^;]+)/.exec(url)?.[1] || 'application/octet-stream'
    return dataUrlToFile(url, filename || `canvas-asset.${extensionForMime(mime)}`)
  }
  const response = await apiFetch(url)
  if (!response.ok) {
    throw await toApiError(response)
  }
  const blob = await response.blob()
  const name = filename || filenameForUrl(url, extensionForMime(blob.type || ''))
  return new File([blob], name, { type: blob.type || 'application/octet-stream' })
}

export interface UploadAssetOptions {
  category?: string
  name?: string
  prompt?: string
  model?: string
}

/** 以 multipart 上传素材（POST /assets）。 */
export function uploadCanvasAsset(
  file: File,
  options: UploadAssetOptions = {},
): Promise<CanvasAsset> {
  const form = new FormData()
  form.append('file', file)
  form.append('category', toApiCategory(options.category))
  if (options.name) {
    form.append('name', options.name)
  }
  if (options.prompt) {
    form.append('prompt', options.prompt)
  }
  if (options.model) {
    form.append('model', options.model)
  }
  return apiForm<CanvasAsset>('/assets', form)
}

/** 把地址（生成结果 / 公网链接 / data URL）读成 File 后上传到素材库。 */
export async function uploadCanvasAssetFromUrl(
  url: string,
  options: UploadAssetOptions = {},
): Promise<CanvasAsset> {
  const file = await fileFromUrl(url, options.name)
  return uploadCanvasAsset(file, options)
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => resolve(reader.result as string)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/**
 * 视频裁剪接口只接受 base64 视频 Data URL 或公网 http(s) 地址。
 * 受保护的画布/平台地址先取回字节再转成 Data URL。
 */
export async function resolveVideoDataSource(url: string): Promise<string> {
  if (!url || url.startsWith('data:') || /^https?:\/\//i.test(url)) {
    return url
  }
  const response = await apiFetch(url)
  if (!response.ok) {
    throw await toApiError(response)
  }
  return blobToDataUrl(await response.blob())
}

/** 触发浏览器下载；受保护地址会自动带上 Bearer。 */
export async function downloadMedia(url: string, filename: string): Promise<void> {
  if (isProtectedMediaUrl(url) && !getAccessToken()) {
    requestCanvasLogin()
    throw new ApiError('请先登录后下载', 401)
  }

  let href = url
  let revoke = false
  if (isProtectedMediaUrl(url)) {
    const response = await apiFetch(url)
    if (response.status === 401) {
      requestCanvasLogin(true)
    }
    if (!response.ok) {
      throw await toApiError(response)
    }
    href = URL.createObjectURL(await response.blob())
    revoke = true
  }
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  if (revoke) {
    URL.revokeObjectURL(href)
  }
}

// ============================================================================
// 鉴权媒体（图片 / 视频 / 音频）
// ============================================================================

const mediaUrlCache = new Map<string, Promise<string>>()

/** 判断一个地址是否是需要 Bearer 才能读取的后端受保护资源。 */
export function isProtectedMediaUrl(url?: string | null): boolean {
  if (!url) {
    return false
  }
  if (/^(https?:|data:|blob:)/i.test(url)) {
    return false
  }
  return url.startsWith('/api/')
}

async function fetchMediaObjectUrl(url: string): Promise<string> {
  const response = await apiFetch(url)
  if (!response.ok) {
    throw await toApiError(response)
  }
  const blob = await response.blob()
  return URL.createObjectURL(blob)
}

/**
 * 把受保护地址转换成浏览器可直接使用的 blob URL（结果带缓存）。
 * 非受保护地址（http(s) / data / blob）原样返回。
 */
export function resolveMediaUrl(url?: string | null): Promise<string> {
  if (!url) {
    return Promise.resolve('')
  }
  if (!isProtectedMediaUrl(url)) {
    return Promise.resolve(url)
  }
  const cached = mediaUrlCache.get(url)
  if (cached) {
    return cached
  }
  const pending = fetchMediaObjectUrl(url).catch((error) => {
    mediaUrlCache.delete(url)
    throw error
  })
  mediaUrlCache.set(url, pending)
  return pending
}

const MEDIA_OBSERVER_FLAG = '__aiCanvasMediaObserverInstalled'

function rewriteElementMedia(element: Element): void {
  for (const attribute of ['src', 'poster'] as const) {
    const value = element.getAttribute(attribute)
    if (!value || !isProtectedMediaUrl(value)) {
      continue
    }
    resolveMediaUrl(value)
      .then((objectUrl) => {
        // 只有当属性没被 React 重新写回时才替换，避免竞态覆盖新值。
        if (element.getAttribute(attribute) === value) {
          element.setAttribute(attribute, objectUrl)
        }
      })
      .catch(() => {
        /* 读取失败时保持原样，交给渲染层展示错误态 */
      })
  }
}

/**
 * 全局把受保护的媒体地址替换为 blob URL。
 *
 * `<img>` / `<video>` 无法携带 Authorization 头，而画布里的素材与生成结果基本都是
 * 受保护地址；与其在每个渲染点手写一遍，这里用一个 MutationObserver 统一处理，
 * 让既有组件继续按普通 URL 渲染即可。
 */
export function installAuthedMediaObserver(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return
  }
  const globalWindow = window as unknown as Record<string, unknown>
  if (globalWindow[MEDIA_OBSERVER_FLAG]) {
    return
  }
  globalWindow[MEDIA_OBSERVER_FLAG] = true

  const scan = (root: ParentNode) => {
    if (root instanceof Element) {
      rewriteElementMedia(root)
    }
    root.querySelectorAll('img, video, audio, source').forEach(rewriteElementMedia)
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes' && mutation.target instanceof Element) {
        rewriteElementMedia(mutation.target)
      }
      mutation.addedNodes.forEach((node) => {
        if (node instanceof Element) {
          scan(node)
        }
      })
    }
  })

  const start = () => {
    scan(document)
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'poster'],
    })
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
}
