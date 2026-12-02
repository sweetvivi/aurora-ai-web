/**
 * AI 画布接口适配层
 * ==================
 *
 * TwitCanva 画布适配层。本项目统一收敛到 `VITE_AI_CANVAS_API_BASE`
 * （缺省 `/api/v1/ai-canvas`，由 Vite 代理转发）。
 *
 * 后端需要补齐的接口清单与字段定义见 `docs/aiCanvasApi.md`。本文件分成四组：
 *
 * 1. 鉴权与会话：`auth-headers` 与错误码映射；
 * 2. 工作流 / 素材 / 灵感画板：服务端优先，接口缺失时回退 localStorage + IndexedDB；
 * 3. 生成能力：图像、视频、裁剪、提示词优化、图像描述；
 * 4. 分镜与本地模型：「分镜生成器」和「本地（开源）模型」链路。
 *
 * 约定：
 * - 成功响应是裸 DTO；失败是 `{code, msg|error, title?}`，`code` 可能与 HTTP 状态不一致；
 * - 生成类接口可能返回 `{taskId, status:'running'}`（异步）或 `{dataUrl|url}`（同步）；
 * - 异步任务轮询间隔 5s、总超时 25 分钟、连续失败 10 次判为「查询持续失败」。
 */

import { API_PREFIX, fetchWithAuth, getToken, httpStatusOf } from './backend'
import { generateImage as generateImageViaLocalBackend, streamChat } from './chat'
import { fetchModelCatalog } from './modelCatalog'
import { FALLBACK_PUBLIC_WORKFLOWS, createSampleWorkflow } from '@/views/ai-canvas/data'
import {
  createLocalChatSession,
  deleteAsset,
  deleteLocalChatSession,
  deleteWorkflowRecord,
  getAssetBlob,
  listAssets,
  listLocalChatSessions,
  listWorkflowRecords,
  putAssetBlob,
  readLocalChatMessages,
  readWorkflowRecord,
  renameWorkflowRecord,
  saveWorkflowRecord,
  setWorkflowCoverRecord,
  workflowStorageKey,
} from '@/views/ai-canvas/storage'
import type {
  CanvasAsset,
  CanvasAssetCategory,
  CanvasChatMessage,
  CanvasChatSession,
  CanvasNode,
  CanvasPublicWorkflow,
  CanvasWorkflow,
  CanvasWorkflowSummary,
} from '@/views/ai-canvas/types'

/** 画布接口前缀，可用环境变量覆盖 */
export const AI_CANVAS_PREFIX = import.meta.env.VITE_AI_CANVAS_API_BASE || `${API_PREFIX}/ai-canvas`

/* ==========================================================================
 * 一、鉴权与错误码
 * ======================================================================== */

/** 画布会话：与参考站从 URL 参数解析出的登录信息同构 */
export interface CanvasSession {
  /** 用户 ID，同时作为 localStorage 工作流的键后缀 */
  uid?: string
  /** 父站下发的 token */
  token?: string
  /** 父站下发的 access_token */
  accessToken?: string
  /** 站点标识 */
  appId?: string
  appName?: string
}

let canvasSession: CanvasSession = {}

/** 由画布页在拿到本机登录信息后写入；同时也更新本地存储的用户维度 */
export function setCanvasSession(session: CanvasSession): void {
  canvasSession = { ...canvasSession, ...session }
}

export function getCanvasSession(): CanvasSession {
  return canvasSession
}

/**
 * 画布请求头。
 *
 * 参考站按 `{"access-token": accessToken, uid: id, appid: appid, token: token}`
 * 组装请求头（见 `docs/aiCanvasApi.md` 的「鉴权」小节）；本机后端走的是平台
 * 统一的 `Authorization: Bearer`，因此这里两种都带上，后端按需取用。
 */
export function canvasAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers = { ...(extra || {}) }
  delete headers.Authorization
  delete headers.authorization
  if (canvasSession.uid) headers.uid = canvasSession.uid
  if (canvasSession.token) headers.token = canvasSession.token
  const accessToken = getToken() || canvasSession.accessToken
  if (accessToken) headers['access-token'] = accessToken
  if (canvasSession.appId) headers.appid = canvasSession.appId
  if (canvasSession.appName) headers['app-name'] = canvasSession.appName
  return headers
}

export type CanvasErrorCode =
  /** 未登录 / token 失效（上游 401、4005、TOKEN_INVALID） */
  | 'NEED_LOGIN'
  /** 需要绑定手机号（上游 4006、PHONE_NOT_BOUND） */
  | 'NEED_BIND_PHONE'
  /** 积分不足（上游 4007、POINTS_NOT_ENOUGH） */
  | 'POINTS_NOT_ENOUGH'
  /** 资源不存在 */
  | 'NOT_FOUND'
  /** 接口未实现 / 服务不可用 → 页面走本地兜底 */
  | 'UNAVAILABLE'
  /** 用户主动取消 */
  | 'ABORTED'
  /** 生成超时 */
  | 'TIMEOUT'
  /** 状态轮询连续失败 */
  | 'POLL_STALLED'
  /** 生成失败 */
  | 'GENERATION_FAILED'
  | 'UNKNOWN'

export class CanvasApiError extends Error {
  code: CanvasErrorCode
  status: number
  title?: string

  constructor(code: CanvasErrorCode, message: string, status = 0, title?: string) {
    super(message)
    this.name = 'CanvasApiError'
    this.code = code
    this.status = status
    this.title = title
  }
}

export function isUnavailable(error: unknown): boolean {
  return error instanceof CanvasApiError && error.code === 'UNAVAILABLE'
}

/** 上游业务码 → 前端错误码 */
function mapBusinessCode(code: unknown, status: number): CanvasErrorCode {
  if (code === 'NEED_LOGIN' || code === 401 || code === 4005 || code === 'TOKEN_INVALID') {
    return 'NEED_LOGIN'
  }
  if (code === 'NEED_BIND_PHONE' || code === 'PHONE_NOT_BOUND' || code === 4006) {
    return 'NEED_BIND_PHONE'
  }
  if (code === 'POINTS_NOT_ENOUGH' || code === 4007) return 'POINTS_NOT_ENOUGH'
  if (code === 'NOT_FOUND' || status === 404) return 'NOT_FOUND'
  return status >= 400 ? 'GENERATION_FAILED' : 'UNKNOWN'
}

/**
 * 这些状态码代表「后端还没实现这条路」，页面据此回退本地能力。
 *
 * <p>502 曾经在这个集合里，导致上游一句「这张图违反内容政策」被当成"接口不存在"：
 * 先是抛「画布接口未就绪（HTTP 502）」，再触发降级重试（有参考图时还会报「后端未提供支持
 * 参考图的画布生成接口」）。现在后端已把内容审核这类 4xx 原样透传，502 只剩"真·网关故障"
 * 一种含义——它也绝不该触发降级，因为重试同一个被拒绝的请求只会再被拒绝一次。</p>
 */
const UNAVAILABLE_STATUS = new Set([0, 404, 405, 501, 503, 504])

interface CanvasRequestInit extends RequestInit {
  /** 静默请求：401 / 404 不弹全局提示（素材库、历史记录等轮询接口用） */
  silent?: boolean
}

/** 统一的画布请求：返回解析后的 JSON，失败抛 CanvasApiError */
async function canvasFetch<T>(path: string, init?: CanvasRequestInit): Promise<T> {
  const { silent: _silent, ...requestInit } = init ?? {}
  const headers = canvasAuthHeaders({
    ...(requestInit.body && typeof requestInit.body === 'string'
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...(requestInit.headers as Record<string, string> | undefined),
  })

  let response: Response
  try {
    response = await fetchWithAuth(`${AI_CANVAS_PREFIX}${path}`, { ...requestInit, headers })
  } catch (error) {
    throw new CanvasApiError(
      'UNAVAILABLE',
      error instanceof Error ? error.message : '画布接口不可达',
      0,
    )
  }

  const body = (await response.json().catch(() => null)) as {
    message?: string
    error?: string
    title?: string
  } | null

  if (UNAVAILABLE_STATUS.has(response.status)) {
    // 404/405/501 视为「接口未实现」，保持 UNAVAILABLE 让调用方回退本地能力；
    // 502/503/504 多为网关转发失败，body 里带真实原因（如内容审核拦截），不能吞掉。
    const readable =
      response.status >= 502
        ? [body?.message, body?.error].find(
            (value): value is string =>
              typeof value === 'string' &&
              value.trim() !== '' &&
              !value.trimStart().startsWith('<'),
          )
        : undefined
    if (readable) {
      throw new CanvasApiError('GENERATION_FAILED', readable, response.status, body?.title)
    }
    throw new CanvasApiError(
      'UNAVAILABLE',
      `画布接口未就绪（HTTP ${response.status}）`,
      response.status,
    )
  }

  if (!response.ok) {
    const code = mapBusinessCode(response.status, response.status)
    throw new CanvasApiError(
      code,
      body?.message || body?.error || `请求失败（HTTP ${response.status}）`,
      response.status,
      body?.title,
    )
  }

  return body as T
}

/* ==========================================================================
 * 二、工作流（服务端优先，localStorage 兜底）
 * ======================================================================== */

/** `GET /workflows`：当前用户的工作流列表 */
export async function fetchWorkflowSummaries(): Promise<CanvasWorkflowSummary[]> {
  try {
    return await canvasFetch<CanvasWorkflowSummary[]>('/workflows')
  } catch (error) {
    if (isUnavailable(error)) return listWorkflowRecords()
    throw error
  }
}

/** `GET /workflows/{id}`：工作流详情；示例工作流走 `public:` 前缀 */
export async function fetchWorkflow(id: string): Promise<CanvasWorkflow | null> {
  if (id.startsWith('public:')) return fetchPublicWorkflow(id.slice('public:'.length))
  try {
    return await canvasFetch<CanvasWorkflow>(`/workflows/${encodeURIComponent(id)}`)
  } catch (error) {
    if (isUnavailable(error)) return readWorkflowRecord(id)
    if (error instanceof CanvasApiError && error.code === 'NOT_FOUND') return null
    throw error
  }
}

/**
 * `POST /workflows`（新建）或 `PUT /workflows/{id}`（覆盖）：保存工作流。
 * 返回工作流 ID。
 */
export async function persistWorkflow(workflow: CanvasWorkflow): Promise<string> {
  const payload = { ...workflow, updatedAt: new Date().toISOString() }
  try {
    const saved = await canvasFetch<{ id?: string }>('/workflows', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    return saved?.id || workflow.id
  } catch (error) {
    if (isUnavailable(error)) return saveWorkflowRecord(payload)
    throw error
  }
}

/** `DELETE /workflows/{id}` */
export async function removeWorkflow(id: string): Promise<void> {
  try {
    await canvasFetch<null>(`/workflows/${encodeURIComponent(id)}`, { method: 'DELETE' })
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  deleteWorkflowRecord(id)
}

/** `PATCH /workflows/{id}`：重命名 */
export async function renameWorkflow(id: string, title: string): Promise<void> {
  try {
    await canvasFetch<null>(`/workflows/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ title }),
    })
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  renameWorkflowRecord(id, title)
}

/** `POST /workflows/{id}/cover`：设置封面（素材库里的素材键） */
export async function setWorkflowCover(id: string, coverKey: string): Promise<void> {
  try {
    await canvasFetch<null>(`/workflows/${encodeURIComponent(id)}/cover`, {
      method: 'POST',
      body: JSON.stringify({ coverKey }),
    })
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  setWorkflowCoverRecord(id, coverKey)
}

/** `GET /public-workflows`：示例工作流目录（无需登录） */
export async function fetchPublicWorkflows(): Promise<CanvasPublicWorkflow[]> {
  try {
    return await canvasFetch<CanvasPublicWorkflow[]>('/public-workflows')
  } catch (error) {
    if (isUnavailable(error)) return FALLBACK_PUBLIC_WORKFLOWS
    throw error
  }
}

/** `GET /public-workflows/{id}`：示例工作流详情 */
export async function fetchPublicWorkflow(id: string): Promise<CanvasWorkflow | null> {
  try {
    return await canvasFetch<CanvasWorkflow>(`/public-workflows/${encodeURIComponent(id)}`)
  } catch (error) {
    if (isUnavailable(error)) {
      return id === 'cat-demo' ? createSampleWorkflow() : null
    }
    if (error instanceof CanvasApiError && error.code === 'NOT_FOUND') return null
    throw error
  }
}

/** 本地工作流存储键（页面「保存在本机」提示里展示） */
export function localWorkflowKey(): string {
  return workflowStorageKey()
}

/* ==========================================================================
 * 三、素材库（服务端优先，IndexedDB 兜底）
 * ======================================================================== */

/** `GET /assets`：素材列表；`category` 为空表示「全部」 */
export async function fetchAssets(category?: CanvasAssetCategory): Promise<CanvasAsset[]> {
  const query = category ? `?category=${encodeURIComponent(category)}` : ''
  try {
    const assets = await canvasFetch<CanvasAsset[]>(`/assets${query}`, { silent: true })
    if (Array.isArray(assets)) return assets
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  const local = await listAssets()
  return category ? local.filter((asset) => asset.category === category) : local
}

/**
 * `POST /assets`：上传素材（`multipart/form-data`，字段名 `file`）。
 * 本地素材会同时写入 IndexedDB，接口不可用时不报错，直接返回本地记录。
 */
export async function uploadAsset(
  file: File,
  options: { category: CanvasAssetCategory; name?: string; prompt?: string; model?: string },
): Promise<CanvasAsset> {
  const form = new FormData()
  form.append('file', file)
  form.append('category', options.category)
  if (options.name) form.append('name', options.name)
  if (options.prompt) form.append('prompt', options.prompt)
  if (options.model) form.append('model', options.model)

  const localKey = await putAssetBlob(file, {
    name: options.name || file.name || '未命名素材',
    category: options.category,
    type: assetTypeOfFile(file),
    prompt: options.prompt,
    model: options.model,
  })

  try {
    const uploaded = await canvasFetch<CanvasAsset>('/assets', { method: 'POST', body: form })
    if (uploaded?.key) return { ...uploaded, url: uploaded.url || URL.createObjectURL(file) }
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }

  return {
    key: localKey,
    name: options.name || file.name || '未命名素材',
    category: options.category,
    type: assetTypeOfFile(file),
    prompt: options.prompt,
    model: options.model,
    createdAt: new Date().toISOString(),
    url: URL.createObjectURL(file),
  }
}

/** `DELETE /assets/{key}` */
export async function removeAsset(key: string): Promise<void> {
  try {
    await canvasFetch<null>(`/assets/${encodeURIComponent(key)}`, { method: 'DELETE' })
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  await deleteAsset(key)
}

/**
 * 把任意地址（生成结果、素材、blob:、idb:）读成 Blob。
 * 生成结果要写进素材库、编辑器要读源视频，都走这里。
 */
export async function readResultBlob(url: string): Promise<Blob | null> {
  if (!url) return null
  if (url.startsWith('idb:')) return getAssetBlob(url.slice(4))
  try {
    const sameOrigin = isSameOriginHttpUrl(url)
    const response = await fetchWithAuth(
      url,
      sameOrigin ? { headers: canvasAuthHeaders() } : undefined,
    )
    if (!response.ok) return null
    return await response.blob()
  } catch {
    return null
  }
}

function isSameOriginHttpUrl(url: string): boolean {
  try {
    const target = new URL(url, window.location.origin)
    return target.origin === window.location.origin && /^https?:$/.test(target.protocol)
  } catch {
    return false
  }
}

/**
 * 读取图片 Blob，专门给 WebGL / canvas 当纹理用。
 *
 * 与 `readResultBlob` 的区别：跨域且没有 CORS 头的图片在浏览器里读不出来，
 * 这里改走后端同源代理 `GET /api/v1/ai-canvas/image-proxy?url=...`；
 * blob: / idb: / data: / 同源地址仍然直读，避免多一次网络往返。
 */
export async function readCanvasImageBlob(url: string): Promise<Blob | null> {
  if (!url) return null
  if (url.startsWith('idb:')) return getAssetBlob(url.slice(4))

  const direct = await readResultBlob(url)
  if (direct) return direct

  let target: URL
  try {
    target = new URL(url, window.location.origin)
  } catch {
    return null
  }
  if (!/^https?:$/.test(target.protocol)) return null

  try {
    const response = await fetchWithAuth(
      `${AI_CANVAS_PREFIX}/image-proxy?url=${encodeURIComponent(target.href)}`,
      { headers: canvasAuthHeaders() },
    )
    if (!response.ok) return null
    const blob = await response.blob()
    return blob.type.startsWith('image/') ? blob : null
  } catch {
    return null
  }
}

/** 下载结果：`blob:` / `idb:` 先转 Blob 再触发保存，跨域地址退化为新窗口打开 */
export async function downloadResult(url: string, filename: string): Promise<void> {
  const blob = await readResultBlob(url)
  if (!blob) {
    window.open(url, '_blank', 'noopener')
    return
  }
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = filename
  anchor.click()
  URL.revokeObjectURL(objectUrl)
}

function assetTypeOfFile(file: File): CanvasAsset['type'] {
  if (file.type.startsWith('video/')) return 'video'
  if (file.type.startsWith('audio/')) return 'audio'
  return 'image'
}

/* ==========================================================================
 * 四、生成能力
 * ======================================================================== */

/** 轮询参数：与参考站一致（5s / 25min / 连续失败 10 次） */
export const POLL_INTERVAL_MS = 5000
export const POLL_TIMEOUT_MS = 25 * 60 * 1000
export const POLL_MAX_STALLS = 10

export interface PollOptions {
  signal?: AbortSignal
  onTick?: (attempt: number) => void
}

/** 异步任务状态：`GET /tasks/{taskId}` */
export interface CanvasTaskStatus {
  status: 'running' | 'succeeded' | 'failed' | string
  /** 图片任务成功时返回 */
  url?: string
  /** 视频任务成功时返回 */
  videoUrl?: string
  error?: string
  progress?: number
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CanvasApiError('ABORTED', '生成已取消'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(new CanvasApiError('ABORTED', '生成已取消'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * 轮询异步生成任务，直到拿到结果地址。
 *
 * 参考站的图片与视频共用同一个状态接口（`/api/video-status/{taskId}`），
 * 这里统一成 `GET {prefix}/tasks/{taskId}`，字段同时兼容 `url` 与 `videoUrl`。
 */
export async function pollTask(taskId: string, options: PollOptions = {}): Promise<string> {
  const startedAt = Date.now()
  let stalls = 0
  let attempt = 0

  while (Date.now() - startedAt < POLL_TIMEOUT_MS) {
    if (options.signal?.aborted) throw new CanvasApiError('ABORTED', '生成已取消')
    attempt += 1
    options.onTick?.(attempt)

    let status: CanvasTaskStatus
    try {
      status = await canvasFetch<CanvasTaskStatus>(`/tasks/${encodeURIComponent(taskId)}`, {
        silent: true,
      })
      stalls = 0
    } catch (error) {
      if (error instanceof CanvasApiError && error.code === 'NOT_FOUND') {
        throw new CanvasApiError('NOT_FOUND', '任务不存在或已过期，请重新生成', 404)
      }
      stalls += 1
      if (stalls >= POLL_MAX_STALLS) {
        throw new CanvasApiError(
          'POLL_STALLED',
          '状态查询持续失败，任务可能仍在后台，请刷新页面续接',
        )
      }
      await sleep(POLL_INTERVAL_MS, options.signal)
      continue
    }

    if (status.status === 'succeeded') {
      const url = status.url || status.videoUrl
      if (url) return url
      throw new CanvasApiError('GENERATION_FAILED', '任务已完成但没有返回结果地址')
    }
    if (status.status === 'failed') {
      throw new CanvasApiError('GENERATION_FAILED', status.error || '生成失败')
    }
    await sleep(POLL_INTERVAL_MS, options.signal)
  }

  throw new CanvasApiError('TIMEOUT', '生成超时，请稍后重试')
}

/** 生成接口的返回体 */
interface CanvasGenerationResponse {
  async?: boolean
  taskId?: string
  status?: string
  dataUrl?: string
  url?: string
  videoUrl?: string
}

export interface CanvasGenerationResult {
  url: string
  /** 结果宽高比，如 `16/9`；上游没给时由页面按图片/视频真实尺寸兜底 */
  aspectRatio?: string
}

function pickResultUrl(body: CanvasGenerationResponse | null): string | undefined {
  return body?.url || body?.videoUrl || body?.dataUrl
}

/** 生成后的统一收口：同步直出地址，异步转轮询 */
async function resolveGeneration(
  body: CanvasGenerationResponse | null,
  options: PollOptions,
): Promise<CanvasGenerationResult> {
  if (body?.taskId && (body.async || body.status === 'running')) {
    const url = await pollTask(body.taskId, options)
    return { url }
  }
  const url = pickResultUrl(body)
  if (!url) throw new CanvasApiError('GENERATION_FAILED', '生成失败')
  return { url }
}

export interface CanvasImagePayload {
  prompt: string
  /** 图像模型 key */
  imageModel?: string
  aspectRatio?: string
  resolution?: string
  /** 参考图（图生图 / 多图参考），0~4 张 */
  images?: Blob[]
  /** 参考图 URL；浏览器因 CORS 无法读取时由后端代为下载，0~4 张 */
  referenceUrls?: string[]
  /** 首帧（视频节点转图时用） */
  imageBase64?: string
  /**
   * 产出该图的功能（canvas / image_generation …）。
   * 画布接口被图片生成页复用做图生图，缺省时后端按 canvas 记录归属。
   */
  source?: string
}

/** `POST /images/generations`：文生图 / 图生图 */
export async function generateCanvasImage(
  payload: CanvasImagePayload,
  options: PollOptions = {},
): Promise<CanvasGenerationResult> {
  const form = new FormData()
  form.append('prompt', payload.prompt)
  if (payload.imageModel) form.append('imageModel', payload.imageModel)
  if (payload.aspectRatio) form.append('aspectRatio', payload.aspectRatio)
  if (payload.resolution) form.append('resolution', payload.resolution)
  if (payload.imageBase64) form.append('imageBase64', payload.imageBase64)
  if (payload.source) form.append('source', payload.source)
  ;(payload.images ?? []).forEach((blob, index) => {
    form.append('images', blob, `images-${index}.${extensionOf(blob.type)}`)
  })
  ;(payload.referenceUrls ?? []).forEach((url) => {
    if (url) form.append('referenceUrls', url)
  })

  try {
    const body = await canvasFetch<CanvasGenerationResponse>('/images/generations', {
      method: 'POST',
      body: form,
      signal: options.signal,
    })
    return await resolveGeneration(body, options)
  } catch (error) {
    // 只有明确的“接口未实现”才可走本地兜底；404/502 等业务或上游失败不得二次生成。
    const status = httpStatusOf(error)
    if (!isUnavailable(error) || (status !== 405 && status !== 501)) throw error
    return generateImageViaLocalBackendFallback(payload, options)
  }
}

/**
 * 画布接口缺失时退回平台已有的文生图能力（`POST /api/v1/images/generations`）。
 *
 * 注意：平台这套接口只接受文本提示词，没有 img2img 入参，参考图会被忽略；
 * 页面在节点上已有「参考图不参与生成」的提示文案。
 */
async function generateImageViaLocalBackendFallback(
  payload: CanvasImagePayload,
  options: PollOptions,
): Promise<CanvasGenerationResult> {
  if (payload.images?.length || payload.referenceUrls?.length) {
    throw new CanvasApiError(
      'UNAVAILABLE',
      '当前不支持带参考图生成，请去掉参考图后重试',
    )
  }
  if (!payload.imageModel) {
    throw new CanvasApiError('UNAVAILABLE', '暂无可用图片模型，请重新选择')
  }
  const result = await generateImageViaLocalBackend({
    model: payload.imageModel,
    prompt: payload.prompt,
    size: sizeOf(payload.aspectRatio, payload.resolution),
    count: 1,
    signal: options.signal,
  })
  const url = result.images[0]
  if (!url) throw new CanvasApiError('GENERATION_FAILED', '生成失败')
  return { url }
}

export interface CanvasVideoPayload {
  prompt: string
  videoModel?: string
  aspectRatio?: string
  resolution?: string
  duration?: number
  /** 首帧图片 */
  imageBase64?: string
  /** 尾帧图片（首尾帧模式） */
  lastFrameBase64?: string
  /** 动作参考视频地址 */
  motionReferenceUrl?: string
}

/** `POST /videos/generations`：文生视频 / 图生视频 / 首尾帧 */
export async function generateCanvasVideo(
  payload: CanvasVideoPayload,
  options: PollOptions = {},
): Promise<CanvasGenerationResult> {
  const body = await canvasFetch<CanvasGenerationResponse>('/videos/generations', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal: options.signal,
  })
  return resolveGeneration(body, options)
}

/** `POST /videos/trim`：裁剪视频片段 */
export async function trimCanvasVideo(payload: {
  videoDataUrl: string
  startTime: number
  endTime: number
}): Promise<string> {
  const body = await canvasFetch<CanvasGenerationResponse>('/videos/trim', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  const url = pickResultUrl(body)
  if (!url) throw new CanvasApiError('GENERATION_FAILED', '裁剪失败')
  return url
}

/** `GET /video-tasks`：视频任务历史（素材库「视频」分类 + 历史记录） */
export async function fetchVideoTasks(): Promise<CanvasAsset[]> {
  try {
    const body = await canvasFetch<{
      tasks?: Array<{
        taskId?: string
        prompt?: string
        createdAt?: string
        videoUrl?: string
        model?: string
        status?: string
        errorMessage?: string
      }>
    }>('/video-tasks', { silent: true })
    return (body?.tasks ?? []).map((task) => ({
      key: task.taskId || `video-${Math.random().toString(36).slice(2, 8)}`,
      name: task.prompt ? task.prompt.slice(0, 20) : (task.taskId || '').slice(0, 8),
      category: 'other' as CanvasAssetCategory,
      type: 'video' as const,
      prompt: task.prompt,
      model: task.model,
      status: task.status,
      errorMessage: task.errorMessage,
      createdAt: task.createdAt || new Date().toISOString(),
      url: task.videoUrl,
    }))
  } catch (error) {
    if (isUnavailable(error)) return []
    throw error
  }
}

/* ------------------------------------------------------------------ *
 * 提示词能力
 * ------------------------------------------------------------------ */

/** `POST /prompt/optimize`：用 AI 优化提示词 */
export async function optimizePrompt(prompt: string): Promise<string> {
  try {
    const body = await canvasFetch<{ optimizedPrompt?: string }>('/prompt/optimize', {
      method: 'POST',
      body: JSON.stringify({ prompt }),
    })
    if (body?.optimizedPrompt) return body.optimizedPrompt
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  // 兜底：走平台对话模型，用固定系统提示词做改写
  const model = await resolveChatModel()
  let text = ''
  await streamChat({
    model,
    messages: [
      {
        role: 'system',
        content:
          '你是图像/视频生成提示词工程师。把用户给的描述改写成一条更具体、可直接用于生图的提示词，' +
          '补充主体、构图、光线、材质与风格，不要解释，不要添加前后缀，只输出改写后的提示词。',
      },
      { role: 'user', content: prompt },
    ],
    onDelta: (delta) => {
      text += delta
    },
  })
  return text.trim() || prompt
}

/** `POST /prompt/describe-image`：读取图片内容，产出可直接用的提示词 */
export async function describeImage(imageUrl: string, prompt?: string): Promise<string> {
  try {
    const body = await canvasFetch<{ description?: string }>('/prompt/describe-image', {
      method: 'POST',
      body: JSON.stringify({ imageUrl, prompt }),
    })
    if (body?.description) return body.description
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  const model = await resolveChatModel()
  let text = ''
  await streamChat({
    model,
    messages: [
      {
        role: 'system',
        content: '你是图像描述助手。用中文描述这张图片的画面内容，并给出可直接用于生图的提示词。',
      },
      {
        role: 'user',
        content: [
          { type: 'text', text: prompt || '描述这张图片，并给出可复用的生图提示词。' },
          { type: 'image_url', image_url: { url: imageUrl } },
        ],
      },
    ],
    onDelta: (delta) => {
      text += delta
    },
  })
  return text.trim()
}

/* ==========================================================================
 * 五、灵感画板（chat）
 * ======================================================================== */

/** `GET /chat/sessions` */
export async function fetchChatSessions(): Promise<CanvasChatSession[]> {
  try {
    const sessions = await canvasFetch<CanvasChatSession[]>('/chat/sessions', { silent: true })
    if (Array.isArray(sessions)) return sessions
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  return listLocalChatSessions()
}

/** `GET /chat/sessions/{id}`：会话消息 */
export async function fetchChatSessionMessages(sessionId: string): Promise<CanvasChatMessage[]> {
  try {
    const body = await canvasFetch<CanvasChatMessage[] | { messages?: CanvasChatMessage[] }>(
      `/chat/sessions/${encodeURIComponent(sessionId)}`,
      { silent: true },
    )
    if (Array.isArray(body)) return body
    if (Array.isArray(body?.messages)) return body.messages
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  return readLocalChatMessages(sessionId)
}

/** 新建会话（本地兜底始终可用） */
export async function createCanvasChatSession(): Promise<CanvasChatSession> {
  try {
    const session = await canvasFetch<CanvasChatSession>('/chat/sessions', { method: 'POST' })
    if (session?.id) return session
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  return createLocalChatSession()
}

/** `DELETE /chat/sessions/{id}` */
export async function removeCanvasChatSession(sessionId: string): Promise<void> {
  try {
    await canvasFetch<null>(`/chat/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE' })
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  deleteLocalChatSession(sessionId)
}

export interface CanvasChatReply {
  content: string
  /** 由对话内容反推的会话标题 */
  topic?: string
}

/**
 * `POST /chat`：发一条消息并取回回复。
 *
 * 参考站的入参是 `{sessionId, message, media}`，其中 `media[].base64` 是节点内容；
 * 本地兜底走平台对话模型的流式接口，`onDelta` 用于边生成边渲染。
 */
export async function sendCanvasChatMessage(
  payload: {
    sessionId: string
    message: string
    media?: Array<{ type: string; base64?: string; url?: string }>
  },
  onDelta?: (text: string) => void,
): Promise<CanvasChatReply> {
  try {
    const body = await canvasFetch<{ response?: string; topic?: string }>('/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    if (body?.response) return { content: body.response, topic: body.topic }
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }

  const model = await resolveChatModel()
  const parts: Array<
    { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }
  > = [
    {
      type: 'text',
      text:
        `${payload.message}\n\n` +
        '你是画布创作助手「灵感画板」，围绕用户的画布节点给出可执行的创作建议：' +
        '画面主体、镜头语言、提示词写法、上下游节点该怎么接。回答用中文，简短直接。',
    },
  ]
  for (const media of payload.media ?? []) {
    const url = media.url || media.base64
    if (url) parts.push({ type: 'image_url', image_url: { url } })
  }

  let text = ''
  await streamChat({
    model,
    messages: [{ role: 'user', content: parts }],
    onDelta: (delta) => {
      text += delta
      onDelta?.(delta)
    },
  })
  return { content: text.trim() }
}

/* ==========================================================================
 * 六、分镜生成器
 * ======================================================================== */

export interface CanvasCharacterRef {
  name: string
  description?: string
  category?: string
  url?: string
}

/** `POST /storyboard/brainstorm-story`：用 AI 构思故事 */
export async function brainstormStory(payload: {
  characterDescriptions: CanvasCharacterRef[]
  referenceImages: CanvasCharacterRef[]
}): Promise<string> {
  const body = await canvasFetch<{ story?: string }>('/storyboard/brainstorm-story', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return body?.story || ''
}

/** `POST /storyboard/optimize-story`：润色故事 */
export async function optimizeStory(payload: {
  story: string
  characterNames: string[]
}): Promise<string> {
  const body = await canvasFetch<{ story?: string }>('/storyboard/optimize-story', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return body?.story || ''
}

export interface CanvasStoryboardScript {
  sceneNumber?: number
  description?: string
  cameraAngle?: string
  mood?: string
  prompt?: string
}

/** `POST /storyboard/generate-scripts`：故事 → 分镜脚本 */
export async function generateStoryboardScripts(payload: {
  story: string
  characterDescriptions: CanvasCharacterRef[]
  sceneCount: number
  referenceImages: CanvasCharacterRef[]
}): Promise<{
  scripts: CanvasStoryboardScript[]
  styleAnchor?: string
  characterDNA?: unknown
}> {
  const body = await canvasFetch<{
    scripts?: CanvasStoryboardScript[]
    styleAnchor?: string
    characterDNA?: unknown
  }>('/storyboard/generate-scripts', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return {
    scripts: body?.scripts ?? [],
    styleAnchor: body?.styleAnchor,
    characterDNA: body?.characterDNA,
  }
}

/** `POST /storyboard/generate-composite`：分镜合成图 */
export async function generateStoryboardComposite(payload: {
  scripts: CanvasStoryboardScript[]
  styleAnchor?: string
  characterDNA?: unknown
  sceneCount: number
  referenceImages: CanvasCharacterRef[]
}): Promise<string> {
  const body = await canvasFetch<{ imageUrl?: string }>('/storyboard/generate-composite', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return body?.imageUrl || ''
}

/* ==========================================================================
 * 七、本地（开源）模型
 * ======================================================================== */

export interface CanvasLocalModel {
  id: string
  name: string
  type: 'image' | 'video'
  description?: string
}

/** `GET /local-models`：本地部署的开源模型目录 */
export async function fetchLocalModels(): Promise<CanvasLocalModel[]> {
  try {
    const models = await canvasFetch<CanvasLocalModel[]>('/local-models', { silent: true })
    if (Array.isArray(models)) return models
  } catch (error) {
    if (!isUnavailable(error)) throw error
  }
  return []
}

/** `POST /local-models/generate`：调用本地模型出图 / 出视频 */
export async function generateWithLocalModel(payload: {
  model: string
  prompt: string
  aspectRatio?: string
  resolution?: string
}): Promise<CanvasGenerationResult> {
  const body = await canvasFetch<CanvasGenerationResponse>('/local-models/generate', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return resolveGeneration(body, {})
}

/* ==========================================================================
 * 八、模型目录与尺寸换算
 * ======================================================================== */

export interface CanvasModelOption {
  id: string
  name: string
}

export interface FetchCanvasModelOptions {
  force?: boolean
}

/** 图像版本组目录；空目录由页面展示为空，不再补本地模型。 */
export async function fetchCanvasImageModels(
  options: FetchCanvasModelOptions = {},
): Promise<CanvasModelOption[]> {
  const catalog = await fetchModelCatalog('IMAGE', { force: options.force })
  return catalog.models.map((model) => ({ id: model.modelKey, name: model.modelName }))
}

/** 视频版本组目录；空目录由页面展示为空。 */
export async function fetchCanvasVideoModels(
  options: FetchCanvasModelOptions = {},
): Promise<CanvasModelOption[]> {
  const catalog = await fetchModelCatalog('VIDEO', { force: options.force })
  return catalog.models.map((model) => ({ id: model.modelKey, name: model.modelName }))
}

/** 解析平台默认对话模型，用于提示词优化与灵感画板兜底 */
async function resolveChatModel(): Promise<string> {
  const catalog = await fetchModelCatalog('CHAT')
  const model = catalog.models[0]?.modelKey
  if (!model) {
    throw new CanvasApiError('UNAVAILABLE', '暂无可用对话模型，请联系管理员检查版本组配置')
  }
  return model
}

/**
 * 画面比例 + 清晰度 → 平台生图接口的 `size` 参数。
 *
 * 只在「画布接口不可用、降级到本地后端」时用。口径必须与后端
 * `AiCanvasGenerationService.imageSize` 一致（1K/2K/4K = 1024/2048/4096），
 * 否则同一次生成走降级会悄悄降一档画质 —— 原来 2K 和 4K 都返回 1536。
 */
export function sizeOf(aspectRatio?: string, resolution?: string): string {
  const ratio = aspectRatio && aspectRatio !== 'Auto' ? aspectRatio : '1:1'
  const scale = resolution === '4K' ? 4 : resolution === '2K' ? 2 : 1
  const base: Record<string, { width: number; height: number }> = {
    '1:1': { width: 1024, height: 1024 },
    '16:9': { width: 1536, height: 864 },
    '9:16': { width: 864, height: 1536 },
    '4:3': { width: 1152, height: 864 },
    '3:4': { width: 864, height: 1152 },
  }
  const entry = base[ratio] ?? base['1:1']!
  return `${entry.width * scale}x${entry.height * scale}`
}

function extensionOf(mime: string): string {
  if (mime === 'image/jpeg') return 'jpg'
  if (mime === 'image/webp') return 'webp'
  if (mime === 'image/gif') return 'gif'
  return 'png'
}

/* ==========================================================================
 * 九、页面用的小工具
 * ======================================================================== */

/** 节点数组 → 补全 `childIds`（参考站只存 `parentIds`，子节点在内存里反推） */
export function withChildIds(nodes: CanvasNode[]): CanvasNode[] {
  const children = new Map<string, string[]>()
  for (const node of nodes) {
    for (const parentId of node.parentIds ?? []) {
      const list = children.get(parentId) ?? []
      list.push(node.id)
      children.set(parentId, list)
    }
  }
  return nodes.map((node) => ({ ...node, childIds: children.get(node.id) ?? [] }))
}

/** 中止信号 + 取消函数，节点上的「取消生成」用 */
export function createAbortHandle(): { signal: AbortSignal; abort: () => void } {
  const controller = new AbortController()
  return { signal: controller.signal, abort: () => controller.abort() }
}
