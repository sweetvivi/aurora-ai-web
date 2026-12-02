/**
 * 智能修图接口适配层
 * ==================
 *
 * 智能修图适配层：一套「记录(record) + 画布(canvas) + 对话(messages)」的自由画板模型，
 * 详见 `docs/smartEditApi.md`。
 *
 * 本文件的函数分成三组：
 *
 * 1. 纯前端常量 / 计算：模型目录兜底、存储档位、文件校验。
 * 2. 画板记录：records_lists / records_details / add_records / update_canvas / delete_records。
 * 3. 图像能力：upload / matting / matting2 / enhance / removal / retouch（对话）。
 *
 * 本项目统一收敛到 `VITE_SMART_EDIT_API_BASE`（缺省 `/api/v1/smart-editing`，由 Vite 代理转发），
 * 后端需要按 `docs/smartEditApi.md` 的「接口需求」小节补齐。
 *
 * 响应信封：`{ code, data, msg }`，`code === 0 | 200` 视为成功。
 */

import { ApiError, API_PREFIX, errorCodeOf, errorMessageOf, fetchWithAuth } from './backend'
import { INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance } from '@/utils/balanceNotice'

/** 智能修图接口前缀，可用环境变量覆盖 */
export const SMART_EDIT_PREFIX =
  import.meta.env.VITE_SMART_EDIT_API_BASE || `${API_PREFIX}/smart-editing`

/* ------------------------------------------------------------------ *
 * 一、常量 / 类型
 * ------------------------------------------------------------------ */

/** 清晰度档位（对应上游模型 `draw.dpi`） */
export interface PhotoDpiOption {
  key: string
  val: string
  points: number
}

/** 修图模型。key/model 都是公开目录中的版本组 key。 */
export interface PhotoModel {
  key: string
  name: string
  /** 兼容旧调用方的字段，值同样为版本组 key */
  model: string
  company: string
  icon: string
  /** 兼容上游的积分字段，当前页面不读取、不展示 */
  consumePoints: number
  draw: {
    size: string[]
    dpi: PhotoDpiOption[]
    customSizeMin: number
    customSizeMax: number
    imageMax: number
    maxNumber: number
  }
}

/**
 * 修图模型目录没有前端兜底。
 *
 * 这里曾经写死 6 个上游模型的完整规格（`huoshan/doubao-seedream-*`、
 * `yunwu/gpt-image-*`）当「接口不可用时的降级」。问题在于它们的 `model` 是**上游路由名**，
 * 而后端按 `modelKey` 查本地目录：这些 key 在目录里根本不存在，选中后要么被当成未注册
 * 模型原样透传（绕开目录、type 校验和可见性），要么直接 400。一个假目录比空列表更糟——
 * 空列表会让 `modelKey` 留空，由后端用站点默认模型，那才是唯一正确的降级路径。
 */
/** 存储时长档位（上游硬编码，按天数计积分） */
export interface StorageOption {
  key: string
  label: string
  days: number
  points: number
}

export const STORAGE_OPTIONS: StorageOption[] = [
  { key: 'day_1', label: '1 天', days: 1, points: 0 },
  { key: 'week_1', label: '7 天', days: 7, points: 10 },
  { key: 'month_1', label: '1 个月', days: 30, points: 20 },
  { key: 'month_3', label: '3 个月', days: 90, points: 30 },
  { key: 'month_6', label: '6 个月', days: 180, points: 40 },
  { key: 'year_1', label: '1 年', days: 365, points: 50 },
]

/** 允许的图片类型与大小上限（上游同款限制） */
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp']
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024

/** 画布上的一个图层 */
export interface CanvasImage {
  id: string
  url: string
  x: number
  y: number
  width: number
  height: number
  scaleX: number
  scaleY: number
  rotation: number
  /** 展示名，仅本地使用 */
  name?: string
  originalWidth?: number
  originalHeight?: number
}

/** 画布快照（上游 `update_canvas` 的 `canvas` 字段） */
export interface SmartEditCanvas {
  images: CanvasImage[]
  scale?: number
  stagePos?: { x: number; y: number }
}

/** 一条工具消息（上游 tool_type: photo_options / photo_prompt / in_drawing / drawing_tool / drawing_error） */
export type ToolType =
  'photo_options' | 'photo_prompt' | 'in_drawing' | 'drawing_tool' | 'drawing_error'

export interface ChatContentPart {
  type: 'text' | 'image_url'
  text?: string
  image_url?: { url: string; merge_url?: string; mark_url?: string }
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string | ChatContentPart[]
  timestamp: number
  /** Java 对话模型读取图片所需的附件 ID（来自 POST /api/v1/files） */
  attachmentIds?: number[]
  tool_type?: ToolType
  /** 特殊卡片呈现：prompt = 「提示词」卡片；result = 「生成结果」卡片；缺省 = 普通气泡 */
  variant?: 'prompt' | 'result'
}

/** 一条画板记录（= 一个修图项目 / 会话） */
export interface SmartEditRecord {
  id: number | null
  title: string
  canvas: SmartEditCanvas
  messages: ChatMessage[]
  cover: string
  createTime: string
  updateTime: string
}

export interface RecordPage {
  items: SmartEditRecord[]
  total: number
}

export interface PointsBill {
  id: number | string
  title: string
  points: number
  createdAt: string
}

/* ------------------------------------------------------------------ *
 * 二、纯前端计算
 * ------------------------------------------------------------------ */

export interface CostBreakdown {
  modelPoints: number
  dpiPoints: number
  storagePoints: number
  total: number
  text: string
}

/** 单次出图积分合计：模型积分 + 清晰度积分 + 存储积分 */
export function calcCost(
  model: PhotoModel | undefined,
  dpiVal: string,
  storageKey: string,
): CostBreakdown {
  const modelPoints = model?.consumePoints ?? 0
  const hasResolution = Boolean(model?.draw.dpi.length)
  const dpiPoints = model?.draw.dpi.find((item) => item.val === dpiVal)?.points ?? 0
  const storagePoints = STORAGE_OPTIONS.find((item) => item.key === storageKey)?.points ?? 0
  const total = modelPoints + dpiPoints + storagePoints
  return {
    modelPoints,
    dpiPoints,
    storagePoints,
    total,
    // 上游文案：没有清晰度档位的模型不展示「清晰度」这一段
    text: `模型 ${modelPoints}积分${hasResolution ? ` + 清晰度 ${dpiPoints}积分` : ''} + 存储 ${storagePoints}积分`,
  }
}

/** 校验上传图片，返回错误文案；通过时返回 null */
export function validateImageFile(file: File): string | null {
  if (!ACCEPTED_IMAGE_TYPES.includes(file.type)) return '仅支持 JPG / PNG / WEBP 格式'
  if (file.size > MAX_IMAGE_BYTES) return '文件不能超过 10MB'
  return null
}

/** 生成画布图层 ID（上游同款前缀） */
export function createImageId(): string {
  return `img_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`
}

/* ------------------------------------------------------------------ *
 * 三、请求基建
 * ------------------------------------------------------------------ */

async function requestSmart<T>(path: string, init?: RequestInit): Promise<T> {
  const hasBody = Boolean(init?.body)
  const isForm = typeof FormData !== 'undefined' && init?.body instanceof FormData
  const headers = new Headers(init?.headers)
  if (hasBody && !isForm && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const res = await fetchWithAuth(`${SMART_EDIT_PREFIX}${path}`, {
    ...init,
    headers,
  })

  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }

  if (!res.ok) {
    const error = new ApiError(
      errorMessageOf(body, `请求失败（HTTP ${res.status}）`),
      res.status,
      null,
      errorCodeOf(body),
    )
    // 智能修图按张计费，余额见底时同样是 402；统一提示并归一文案。
    if (notifyIfInsufficientBalance(error)) {
      error.message = INSUFFICIENT_BALANCE_MESSAGE
    }
    throw error
  }

  if (body && typeof body === 'object' && 'code' in body) {
    const wrapped = body as { code?: number | string; msg?: string; message?: string; data?: T }
    const code = wrapped.code
    if (code !== 0 && code !== 200) {
      // 兼容旧信封数字码；字符串业务码继续往下传给 describeError。
      const businessCode = typeof code === 'string' && code.trim() ? code.trim() : null
      const error = new ApiError(wrapped.msg || wrapped.message || '请求失败', 400, null, businessCode)
      if (notifyIfInsufficientBalance(error)) {
        error.message = INSUFFICIENT_BALANCE_MESSAGE
      }
      throw error
    }
    return (wrapped.data ?? (body as T)) as T
  }
  return body as T
}

function postJson<T>(path: string, data: unknown): Promise<T> {
  return requestSmart<T>(path, { method: 'POST', body: JSON.stringify(data) })
}

/* ------------------------------------------------------------------ *
 * 四、模型目录 / 积分
 * ------------------------------------------------------------------ */

interface RawPhotoModel {
  key?: string
  name?: string
  model?: string
  company?: string
  icon?: string
  consume_points?: number
  draw?: {
    size?: string[]
    dpi?: PhotoDpiOption[]
    custom_size_min?: number
    custom_size_max?: number
    image_max?: number
    max_number?: number
  }
  other?: { photoshop_model?: boolean }
}

function toPhotoModel(raw: RawPhotoModel): PhotoModel {
  const draw = raw.draw ?? {}
  return {
    key: raw.key || '',
    name: raw.name || raw.key || '未命名模型',
    model: raw.model || '',
    company: raw.company || '',
    icon: raw.icon || '',
    consumePoints: Number(raw.consume_points ?? 0),
    draw: {
      size: draw.size ?? [],
      dpi: draw.dpi ?? [],
      customSizeMin: draw.custom_size_min ?? 512,
      customSizeMax: draw.custom_size_max ?? 2048,
      imageMax: draw.image_max ?? 1,
      maxNumber: draw.max_number ?? 1,
    },
  }
}

/**
 * 修图模型目录：`GET /models`（对应上游 `GET /api/v2/config/model/photoshop`）。
 *
 * 目录只有后端一处真相，接口失败就给空列表，由调用方把 `modelKey` 留空、走站点默认模型。
 */
export async function fetchPhotoModels(): Promise<PhotoModel[]> {
  try {
    const list = await requestSmart<RawPhotoModel[]>('/models', { method: 'GET' })
    return (Array.isArray(list) ? list : [])
      .filter((item) => item && item.other?.photoshop_model !== false && item.key)
      .map(toPhotoModel)
  } catch {
    return []
  }
}

/** 积分余额：`GET /points`（对应上游 `GET /api/v3/user/points`） */
export async function fetchPoints(): Promise<number> {
  const res = await requestSmart<{ balance?: number }>('/points', { method: 'GET' })
  return Number(res?.balance ?? 0)
}

/** 积分流水：`GET /points/bill`（对应上游 `POST /api/v2/points/bill`） */
export async function fetchPointsBill(): Promise<PointsBill[]> {
  const res = await requestSmart<PointsBill[]>('/points/bill', { method: 'GET' })
  return Array.isArray(res) ? res : []
}

/* ------------------------------------------------------------------ *
 * 五、画板记录
 * ------------------------------------------------------------------ */

/** 历史记录列表：`GET /records?page=&rows=`（对应上游 `records_lists`） */
export async function listRecords(page = 1, rows = 10): Promise<RecordPage> {
  const res = await requestSmart<RecordPage | SmartEditRecord[]>(
    `/records?page=${page}&rows=${rows}`,
    { method: 'GET' },
  )
  if (Array.isArray(res)) return { items: res, total: res.length }
  return { items: res?.items ?? [], total: Number(res?.total ?? 0) }
}

/** 记录详情：`GET /records/{id}`（对应上游 `records_details`） */
export async function getRecord(id: number | string): Promise<SmartEditRecord> {
  return requestSmart<SmartEditRecord>(`/records/${id}`, { method: 'GET' })
}

/** 新建记录：`POST /records`（对应上游 `add_records`，不传 id 即新建） */
export async function createRecord(payload: {
  title?: string
  canvas?: SmartEditCanvas
  messages?: ChatMessage[]
}): Promise<SmartEditRecord> {
  return postJson<SmartEditRecord>('/records', payload)
}

/** 覆盖画布：`PUT /records/{id}/canvas`（对应上游 `update_canvas`） */
export async function updateCanvas(id: number | string, canvas: SmartEditCanvas): Promise<void> {
  await requestSmart<unknown>(`/records/${id}/canvas`, {
    method: 'PUT',
    body: JSON.stringify({ canvas }),
  })
}

/**
 * 覆盖保存对话：`PUT /records/{id}/messages`。
 *
 * 上游 `add_records` 只支持新建追加，本项目后端补充了该接口，用于把当前内存里的
 * 完整消息数组写回已有记录，避免刷新后丢失后续对话。
 */
export async function updateMessages(id: number | string, messages: ChatMessage[]): Promise<void> {
  await requestSmart<unknown>(`/records/${id}/messages`, {
    method: 'PUT',
    body: JSON.stringify({ messages }),
  })
}

/** 修改项目名称：`PUT /records/{id}/title`。 */
export async function renameRecord(id: number | string, title: string): Promise<void> {
  await requestSmart<unknown>(`/records/${id}/title`, {
    method: 'PUT',
    body: JSON.stringify({ title }),
  })
}

/** 删除记录：`DELETE /records/{id}`（对应上游 `delete_records`） */
export async function deleteRecord(id: number | string): Promise<void> {
  await requestSmart<unknown>(`/records/${id}`, { method: 'DELETE' })
}

/** 公开示例画板：`GET /demos`（对应上游公开的 `demo_lists`，无需登录） */
export async function fetchDemoRecords(): Promise<SmartEditRecord[]> {
  const res = await requestSmart<SmartEditRecord[]>('/demos', { method: 'GET' })
  return Array.isArray(res) ? res : []
}

/* ------------------------------------------------------------------ *
 * 六、图像能力
 * ------------------------------------------------------------------ */

export interface UploadedAsset {
  url: string
  /** OSS 对象名 / 平台附件 ID，删除时用 */
  object?: string
}

/**
 * 上传图片：`POST /files`（multipart，字段 `file`，可选 `save`）。
 * `save` 取值 `canvas`（画板图）或 `crop`（裁剪结果），对应上游 `POST /api/v2/file/upload`。
 */
export async function uploadAsset(
  file: File | Blob,
  save?: 'canvas' | 'crop',
): Promise<UploadedAsset> {
  const form = new FormData()
  form.append('file', file, file instanceof File ? file.name : 'upload.png')
  if (save) form.append('save', save)
  return requestSmart<UploadedAsset>('/files', { method: 'POST', body: form })
}

/** 一键抠图 v1：`POST /matting`，入参 `{ image_url }`。 */
export async function matting(imageUrl: string): Promise<string> {
  const res = await postJson<{ url?: string }>('/matting', { image_url: imageUrl })
  if (!res?.url) throw new Error('抠图失败，请重试')
  return res.url
}

/** 一键抠图 v2：`POST /matting2`，入参 `{ image_url }`。 */
export async function matting2(imageUrl: string): Promise<string> {
  const res = await postJson<{ url?: string }>('/matting2', { image_url: imageUrl })
  if (!res?.url) throw new Error('抠图失败，请重试')
  return res.url
}

/** AI 超清放大：`POST /enhance`，入参 `{ image_url }`。 */
export async function enhance(imageUrl: string): Promise<string> {
  const res = await postJson<{ url?: string }>('/enhance', { image_url: imageUrl })
  if (!res?.url) throw new Error('超清放大失败，请重试')
  return res.url
}

/**
 * AI 智能消除：`POST /removal`（multipart，二进制 `image` + 二进制 `mask`）。
 * 两个字段都必须是本地图片文件，传 URL 字符串会失败。
 */
export async function removal(image: Blob, mask: Blob): Promise<string> {
  const form = new FormData()
  form.append('image', image, 'image.png')
  form.append('mask', mask, 'mask.png')
  const res = await requestSmart<{ url?: string }>('/removal', { method: 'POST', body: form })
  if (!res?.url) throw new Error('智能消除失败，请重试')
  return res.url
}

export interface ComposeImagesPayload {
  /** 1-4 张参考图，第一张作为主图 */
  images: Blob[]
  prompt: string
  /** 图像模型 key */
  model?: string
  /** 实际像素尺寸，如 2048x2048 */
  size?: string
}

/**
 * 多图编辑：`POST /compose`（multipart，重复字段 `images`）。
 *
 * 与 `/retouch` 的 URL 入参不同，该接口直接接收二进制图片，适合把用户引用的
 * 多张图片原样交给图片模型。
 */
export async function composeImages(payload: ComposeImagesPayload): Promise<string> {
  if (!payload.images.length) throw new Error('请至少提供一张图片')
  const form = new FormData()
  payload.images.forEach((image, index) => {
    const mime = image.type || 'image/png'
    const extension = mime.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    const fileName = image instanceof File ? image.name : `reference-${index + 1}.${extension}`
    form.append('images', image, fileName)
  })
  form.append('prompt', payload.prompt)
  if (payload.model) form.append('model', payload.model)
  if (payload.size) form.append('size', payload.size)
  const res = await requestSmart<{ url?: string }>('/compose', { method: 'POST', body: form })
  if (!res?.url) throw new Error('图片编辑未返回结果')
  return res.url
}

export interface RetouchPayload {
  /** 对话历史（含参考图） */
  messages: Array<{
    role: 'user' | 'assistant'
    content: string | ChatContentPart[]
    timestamp?: number
  }>
  /** 是否把本次对话存成画板记录 */
  save?: boolean
  /** 公开目录中的 IMAGE 版本组 modelKey */
  model: string
  /** 清晰度档位（2k / 4k）或尺寸档位（1K / 2K / 4K） */
  size?: string
}

export interface RetouchResult {
  content: string
  images: Array<{ url: string; size?: string }>
}

/**
 * 主修图对话：`POST /retouch`（对应上游 `yfoo.completions`，`chat_type: 出图店长-修图`）。
 *
 * 上游为 SSE 流式；本平台先用一次性 JSON 返回，`content` 为助手文案，
 * `images` 为出图结果。当前平台不计算或展示积分。
 */
export async function retouch(payload: RetouchPayload): Promise<RetouchResult> {
  if (!payload.model.trim()) throw new Error('请选择图像模型')
  const res = await postJson<RetouchResult>('/retouch', payload)
  return { content: res?.content ?? '', images: res?.images ?? [] }
}

/** 局部重绘 / 拉伸扩图：`POST /inpaint`（multipart，包含图片版本组 `model`）。 */
export async function inpaint(
  image: Blob,
  mask: Blob,
  prompt: string,
  size?: string,
  outpaint = false,
  model?: string,
): Promise<string> {
  const form = new FormData()
  form.append('image', image, 'image.png')
  form.append('mask', mask, 'mask.png')
  form.append('prompt', prompt)
  if (model?.trim()) form.append('model', model.trim())
  if (size) form.append('size', size)
  if (outpaint) form.append('outpaint', 'true')
  const res = await requestSmart<{ url?: string }>('/inpaint', { method: 'POST', body: form })
  if (!res?.url) throw new Error('局部重绘失败，请重试')
  return res.url
}
