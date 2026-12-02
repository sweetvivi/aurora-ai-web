import { clearToken, getToken } from './auth'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { CONVERSATION_TYPE_CHAT } from '@/utils/conversationKind'
import { CHAT_ERROR_GENERIC, INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance } from '@/utils/balanceNotice'
import {
  ApiError,
  API_PREFIX,
  fetchWithAuth,
  GENERATION_REQUEST_TIMEOUT_MS,
  redirectToLogin,
  requestJson,
  SSE_ACCEPT,
  toNumber,
  toTimeText,
} from './backend'

export type ChatContentPart =
  { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }

export interface ChatMsg {
  role: 'user' | 'assistant' | 'system'
  content: string | ChatContentPart[]
  /** Java：随本条 user 消息送进模型的附件 ID（来自 POST /files） */
  attachmentIds?: number[]
}

/** 对话附件上传结果（Java 返回 id，供 streamChat.attachmentIds 使用） */
export interface ChatUploadedFile {
  id: number
  url: string
  originalName: string
  mimeType: string
  sizeBytes: number
}

export interface PublicModel {
  id: number
  name: string
  modelId: string
  family: string
  familyName: string
  providerName: string
  providerCode: string
  isDefault: boolean
}

export interface ModelVariant {
  id: number
  name: string
  modelId: string
  capability: string
  isDefault: boolean
  sort: number
  thinking?: boolean
  /** 该模型是否支持参考图入参（Java 端 supportsVision） */
  supportsImageInput?: boolean
}

/** 顶栏系列 + 输入框具体型号 */
export interface ModelFamily {
  key: string
  name: string
  providerName: string
  providerCode: string
  capability: string
  isDefault: boolean
  variants: ModelVariant[]
}

export interface ImageGenerationResult {
  /** 展示地址（可能已解析成同源代理地址），保持给只需要地址的调用方 */
  images: string[]
  /**
   * 与 `images` 同序的完整信息。
   *
   * 之前这里只往后传 url，把后端已经返回的 `fileId` / `owned` / `assetType` 全丢了：作品卡片
   * 拿不到附件 ID，删除只能清本地记录、服务端文件还在。
   */
  items: GeneratedImageItem[]
  revisedPrompt?: string
}

/** 一张生成结果的归属信息，与后端 `GeneratedImageResponse` 对齐 */
export interface GeneratedImageItem {
  /** 平台附件 ID；上游只给临时直链时为 null */
  fileId: number | null
  url: string
  owned: boolean
  mimeType: string
  assetType: string | null
  revisedPrompt?: string
}

export interface ChatSessionItem {
  id: number
  title: string
  modelId: string
  /** 会话偏好的生图模型 key；未设置时为空 */
  imageModelKey?: string
  createdAt: string
  updatedAt: string
}

/** 历史消息上的附件引用（Java ChatAttachmentRef） */
export interface ChatSessionAttachment {
  id?: number
  url: string
  name: string
  mimeType?: string
  sizeBytes?: number
}

export interface ChatSessionMessage {
  id: number
  sessionId: number
  role: 'user' | 'assistant' | 'system'
  content: string
  /** 同轮版本组 ID */
  turnGroupId?: number
  /** 组内版本号 */
  version?: number
  /** 是否当前展示版本 */
  active?: boolean
  /** 同组版本总数 */
  versionCount?: number
  /** 落库的推理链；无思考时缺省 */
  thinking?: string
  /** COMPLETED / FAILED / CANCELLED；缺省按完成处理 */
  status?: string
  /** 失败时的错误详情 */
  errorMessage?: string
  /** 消息落库的附件引用 */
  attachments?: ChatSessionAttachment[]
  /** 当时使用的模型 key */
  modelId: string
  /** 当时使用的模型展示名；历史气泡优先用它 */
  modelName?: string
  createdAt: string
}

/** 打开会话时的消息页（最新一页）及更早翻页游标 */
export interface ChatMessagesPage {
  messages: ChatSessionMessage[]
  prevCursor: number | null
  hasOlder: boolean
}

export interface ChatSessionDetail extends ChatSessionItem {
  messages: ChatSessionMessage[]
}

export interface StreamChatOptions {
  model: string
  messages: ChatMsg[]
  signal?: AbortSignal
  onDelta: (text: string) => void
  /** Java 端专用：追加到已有会话，不传则由服务端自动新建 */
  conversationId?: number | null
  /** Java 端专用：新建会话时的标题 */
  title?: string
  /** Java 端专用：开启联网搜索（模型可调用 web_search） */
  webSearch?: boolean
  /** Java 端专用：请求模型 reasoning 输出 */
  thinking?: boolean
  /** 可选：本轮生图 IMAGE 模型 key */
  imageModel?: string | null
  /** 可选：文生图张数 1–4 */
  imageCount?: number | null
  /** 可选：文生图尺寸 WxH / auto */
  imageSize?: string | null
  /**
   * 可选：改图焦点附件 ID（单选，兼容旧客户端）；与 focusFileIds 合并。
   * 对话页 GPT 式改图不传，由后端用「本轮上传 / 会话最新可改图」。
   */
  focusFileId?: number | null
  /** 可选：焦点附件 ID 列表（最多 4）；对话页不使用，仅兼容其它入口 */
  focusFileIds?: number[] | null
  /** 重新生成：传原 assistant 消息 ID */
  regenerateOfMessageId?: number | null
  /** 编辑重发：传原 user 消息 ID */
  editOfMessageId?: number | null
  onThinking?: (text: string) => void
  /** Java 端专用：模型发起工具调用（如联网搜索） */
  onToolCall?: (call: { id: string; name: string; arguments: string }) => void
  /** Java 端专用：工具执行结束 */
  onToolResult?: (result: {
    id: string
    name: string
    success: boolean
    content: string
    meta?: Record<string, unknown>
  }) => void
  /** Java 端专用：message.created 已到达（服务端已落库本轮） */
  onCreated?: (info: StreamChatResult) => void
  /** 助手回答落库完成（带服务端 messageId / 版本信息） */
  onCompleted?: (info: StreamChatResult) => void
}

export interface StreamChatResult {
  /** Java 端在 message.created 事件里回传的真实会话 ID */
  conversationId?: number
  /** Java 端停止生成所需的 requestId */
  requestId?: string
  messageId?: number
  userMessageId?: number
  turnGroupId?: number
  version?: number
}

/** 流式回合已由服务端落库为 FAILED 时抛出，前端勿再写一遍失败轮次 */
export class ChatStreamFailedError extends Error {
  readonly persisted: boolean
  readonly messageId?: number
  readonly turnGroupId?: number
  readonly version?: number

  constructor(
    message: string,
    persisted = true,
    ids?: { messageId?: number; turnGroupId?: number; version?: number },
  ) {
    super(message)
    this.name = 'ChatStreamFailedError'
    this.persisted = persisted
    this.messageId = ids?.messageId
    this.turnGroupId = ids?.turnGroupId
    this.version = ids?.version
  }
}

/** 对话流自动重试：最多再试 2 次（合计 3 次） */
export const CHAT_STREAM_MAX_RETRIES = 2
/** 退避基数：第 1 次重试 800ms，第 2 次 1600ms */
export const CHAT_STREAM_RETRY_BASE_MS = 800

const NETWORK_CHAT_ERROR_RE =
  /failed to fetch|networkerror|network error|load failed|network request failed|econnreset|econnrefused|enotfound|err_network|err_internet_disconnected/i

/**
 * 浏览器掐断连接（刷新 / 关页 / 断网）类错误。
 * 与 5xx 区分：本轮已落库时应按「停止」收尾，不要当成业务失败再补写 failed-turn。
 */
export function isNetworkChatError(error: unknown): boolean {
  if (!error) return false
  if (error instanceof ChatStreamFailedError) return false
  const name = error instanceof Error ? error.name : ''
  if (name === 'AbortError') return false
  const msg = error instanceof Error ? error.message : String(error)
  if (NETWORK_CHAT_ERROR_RE.test(msg)) return true
  // fetch 失败在 Chromium 上常是 TypeError: Failed to fetch
  return error instanceof TypeError
}

/**
 * 是否还要用 failed-turn 补写「用户消息 + FAILED 助手」。
 *
 * <p>GPT 式行为：刷新中断或服务端已落库本轮时，只保留已有记录，绝不追加第二份用户气泡。</p>
 */
export function shouldBackfillFailedChatTurn(opts: {
  turnOnServer: boolean
  pageUnloading?: boolean
  streamFailedPersisted?: boolean
}): boolean {
  if (opts.pageUnloading) return false
  if (opts.turnOnServer) return false
  if (opts.streamFailedPersisted) return false
  return true
}

/**
 * 仅瞬时网络/网关故障可自动重试。
 * 已落库失败、鉴权、余额、用户取消等一律不重试。
 */
export function isRetryableChatError(error: unknown): boolean {
  if (!error) return false
  if (error instanceof ChatStreamFailedError) return false
  const name = error instanceof Error ? error.name : ''
  if (name === 'AbortError') return false

  const msg = error instanceof Error ? error.message : String(error)
  if (!msg.trim()) return true

  if (/登录.*(失效|过期|重新登录)|请重新登录|未登录/i.test(msg)) return false
  if (/insufficient (account )?balance|余额不足|额度不足|payment required/i.test(msg)) {
    return false
  }
  if (/请求失败\s*401\b|unauthorized/i.test(msg)) return false
  if (/请求失败\s*402\b|HTTP\s*402\b/i.test(msg)) return false
  if (/该模型(?:暂)?不可用|model[_ ]?not[_ ]?found|has not been priced|model_price_error/i.test(msg)) {
    return false
  }

  if (NETWORK_CHAT_ERROR_RE.test(msg)) return true
  if (/timeout|timed out|请求超时/i.test(msg)) return true
  if (/请求失败\s*5\d{2}\b|HTTP\s*5\d{2}\b|Model gateway returned HTTP 5\d{2}/i.test(msg)) {
    return true
  }
  if (error instanceof TypeError) return true

  return false
}

/** 可被 AbortSignal 打断的退避等待 */
export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Aborted')
      err.name = 'AbortError'
      reject(err)
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      const err = new Error('Aborted')
      err.name = 'AbortError'
      reject(err)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/* ==========================================================================
 * 本机 Java（Spring Boot）契约类型
 * ======================================================================== */

/** GET /models/families → ModelFamilyCatalogResponse */
interface JavaModelFamilyCatalog {
  families?: JavaModelFamily[]
  totalFamilies?: number
  totalModels?: number
}

/** ModelFamilyResponse */
interface JavaModelFamily {
  familyKey?: string
  displayName?: string
  modelCount?: number
  models?: JavaModelSummary[]
}

/** ModelSummaryResponse */
interface JavaModelSummary {
  modelKey?: string
  modelName?: string
  /** CHAT / IMAGE / VIDEO / AUDIO */
  modelType?: string | null
  company?: string | null
  groupKey?: string | null
  description?: string | null
  free?: boolean
  thinking?: boolean
  /** 是否接受图片输入（图生图 / 参考图）；仅 IMAGE 模型有意义的开关联动字段 */
  supportsVision?: boolean
}

/** PageResponse<ConversationSummaryResponse> */
interface JavaPage<T> {
  items?: T[]
  total?: number
  page?: number
  size?: number
}

/** ConversationSummaryResponse */
interface JavaConversation {
  id?: number | string
  title?: string
  conversationType?: string
  modelId?: number | string | null
  /** 创建时模型 key；前端用它恢复选择器，不再用数字主键 */
  modelKey?: string | null
  modelName?: string | null
  imageModelKey?: string | null
  imageModelName?: string | null
  messageCount?: number
  createdAt?: string
  updatedAt?: string
}

/** ChatMessageCursorResponse */
interface JavaMessagePage {
  items?: JavaMessage[]
  nextCursor?: number | string | null
  hasMore?: boolean
  prevCursor?: number | string | null
  hasOlder?: boolean
}

/** ChatAttachmentRef */
interface JavaAttachmentRef {
  id?: number | string
  mimeType?: string
  originalName?: string
  sizeBytes?: number | string
  url?: string
}

/** ChatMessageResponse */
interface JavaMessage {
  id?: number | string
  sequenceNo?: number
  turnGroupId?: number | string
  version?: number
  active?: boolean
  versionCount?: number
  role?: string
  content?: string
  thinkingContent?: string | null
  status?: string
  errorCode?: string
  errorMessage?: string
  /** 该条助手消息当时使用的模型 key */
  modelKey?: string | null
  /** 该条助手消息当时使用的模型展示名 */
  modelName?: string | null
  createdAt?: string
  attachments?: JavaAttachmentRef[]
}

/** UploadedFileResponse */
interface JavaUploadedFile {
  id?: number | string
  url?: string
}

/* ==========================================================================
 * Java 契约 → 前端模型的映射
 * ======================================================================== */

/** Java 的模型目录没有 capability 字段，对话模型统一按 chat 处理 */
const JAVA_CAPABILITY = 'chat'

/**
 * 模型对话页只收对话模型：`/models/families` 会连同绘画（IMAGE）等模型一起返回，
 * 这里按 modelType 严格过滤。
 */
function isChatModel(m: JavaModelSummary): boolean {
  return (m.modelType || '').toUpperCase() === 'CHAT'
}

/** GET /models/families 已按厂商归组，这里先剔除绘画等非对话模型，再做字段尺寸换算 */
function toModelFamilies(catalog: JavaModelFamilyCatalog): ModelFamily[] {
  const families: ModelFamily[] = []
  let variantSeq = 0

  ;(catalog.families ?? []).forEach((family) => {
    const key = family.familyKey || 'other'
    // 整组都不是对话模型时直接跳过，避免顶栏出现空的「其他」分组
    const variants = (family.models ?? []).filter(isChatModel)
    if (!variants.length) return

    families.push({
      key,
      name: family.displayName || key,
      providerName: family.displayName || key,
      providerCode: key,
      capability: JAVA_CAPABILITY,
      isDefault: families.length === 0,
      variants: variants.map((m, idx) => {
        variantSeq += 1
        return {
          id: variantSeq,
          name: m.modelName || m.modelKey || `模型 ${variantSeq}`,
          modelId: m.modelKey || '',
          capability: JAVA_CAPABILITY,
          isDefault: idx === 0,
          sort: idx + 1,
          thinking: m.thinking === true,
        }
      }),
    })
  })

  return families
}

/**
 * 绘画面板专用：`/models/families?type=IMAGE` 已由后端按类型筛好，
 * 这里只保留 IMAGE 模型，capability 标记为 image 供图片生成选择器识别。
 */
function isImageModel(m: JavaModelSummary): boolean {
  return (m.modelType || '').toUpperCase() === 'IMAGE'
}

function toImageModelFamilies(catalog: JavaModelFamilyCatalog): ModelFamily[] {
  const families: ModelFamily[] = []
  let variantSeq = 0

  ;(catalog.families ?? []).forEach((family) => {
    const key = family.familyKey || 'other'
    const variants = (family.models ?? []).filter(isImageModel)
    if (!variants.length) return

    families.push({
      key,
      name: family.displayName || key,
      providerName: family.displayName || key,
      providerCode: key,
      capability: 'image',
      isDefault: families.length === 0,
      variants: variants.map((m, idx) => {
        variantSeq += 1
        return {
          id: variantSeq,
          name: m.modelName || m.modelKey || `图片模型 ${variantSeq}`,
          modelId: m.modelKey || '',
          capability: 'image',
          isDefault: idx === 0,
          sort: idx + 1,
          supportsImageInput: m.supportsVision === true,
        }
      }),
    })
  })

  return families
}

function toPublicModels(families: ModelFamily[]): PublicModel[] {
  const out: PublicModel[] = []
  for (const family of families) {
    for (const variant of family.variants) {
      out.push({
        id: out.length + 1,
        name: variant.name,
        modelId: variant.modelId,
        family: family.key,
        familyName: family.name,
        providerName: family.providerName,
        providerCode: family.providerCode,
        isDefault: family.isDefault && variant.isDefault,
      })
    }
  }
  return out
}

function toSessionItem(c: JavaConversation): ChatSessionItem {
  const id = toNumber(c.id) ?? 0
  const modelKey = (c.modelKey || '').trim()
  const imageModelKey = (c.imageModelKey || '').trim()
  return {
    id,
    title: c.title || '新对话',
    // 优先用 modelKey；没有时才退回数字主键字符串（旧响应兼容，匹配不到时忽略）
    modelId: modelKey || (c.modelId == null ? '' : String(c.modelId)),
    imageModelKey: imageModelKey || undefined,
    createdAt: toTimeText(c.createdAt),
    updatedAt: toTimeText(c.updatedAt),
  }
}

function toSessionAttachments(refs?: JavaAttachmentRef[]): ChatSessionAttachment[] {
  if (!refs?.length) return []
  const out: ChatSessionAttachment[] = []
  for (const ref of refs) {
    const id = toNumber(ref.id)
    const url = resolveMediaUrl(ref.url || (id != null ? `${API_PREFIX}/files/${id}/content` : ''))
    if (!url) continue
    out.push({
      id: id ?? undefined,
      url,
      name: (ref.originalName || '').trim() || (id != null ? `附件 ${id}` : '附件'),
      mimeType: ref.mimeType || undefined,
      sizeBytes: toNumber(ref.sizeBytes) ?? undefined,
    })
  }
  return out
}

function toSessionMessage(m: JavaMessage, sessionId: number): ChatSessionMessage {
  const status = (m.status || '').toUpperCase()
  const failed = status === 'FAILED'
  const content = (m.content ?? '').trim() || (failed ? m.errorMessage || '生成失败' : '') || ''
  const attachments = toSessionAttachments(m.attachments)
  const thinking = (m.thinkingContent || '').trim()
  const id = toNumber(m.id) ?? 0
  const turnGroupId = toNumber(m.turnGroupId) ?? id
  const modelKey = (m.modelKey || '').trim()
  const modelName = (m.modelName || '').trim()
  return {
    id,
    sessionId,
    role: (m.role as ChatSessionMessage['role']) || 'assistant',
    content,
    turnGroupId,
    version: typeof m.version === 'number' && m.version > 0 ? m.version : 1,
    active: m.active !== false,
    versionCount:
      typeof m.versionCount === 'number' && m.versionCount > 0 ? m.versionCount : 1,
    thinking: thinking || undefined,
    status: m.status,
    errorMessage: m.errorMessage,
    attachments: attachments.length ? attachments : undefined,
    // 前端 modelId 约定为模型 key；展示名单独带回，避免历史气泡跟当前选择器联动
    modelId: modelKey,
    modelName: modelName || undefined,
    createdAt: toTimeText(m.createdAt),
  }
}

/** 把多模态 content 拍平成纯文本：Java 的 ChatMessagePayload.content 只接受字符串 */
function toPlainText(content: string | ChatContentPart[]): string {
  if (typeof content === 'string') return content
  const parts: string[] = []
  for (const part of content) {
    if (part.type === 'text') parts.push(part.text)
    else if (part.type === 'image_url') parts.push(`[图片] ${part.image_url.url}`)
  }
  return parts.filter(Boolean).join('\n')
}

/* ==========================================================================
 * 对外函数
 * ======================================================================== */

/** 模型目录。Java 端返回 {families,totalFamilies,totalModels}，直接映射。 */
async function fetchModelCatalogJava(): Promise<ModelFamily[]> {
  const catalog = await requestJson<JavaModelFamilyCatalog>('/models/families', {
    redirectOnUnauthorized: false,
  })
  return toModelFamilies(catalog)
}

/** 图片模型目录。Java 端用 `?type=IMAGE` 让后端只返回绘画模型。 */
async function fetchImageModelCatalogJava(): Promise<ModelFamily[]> {
  const catalog = await requestJson<JavaModelFamilyCatalog>('/models/families?type=IMAGE')
  return toImageModelFamilies(catalog)
}

export async function fetchPublicModels(): Promise<PublicModel[]> {
  return toPublicModels(await fetchModelCatalogJava())
}

export async function fetchModelFamilies(): Promise<ModelFamily[]> {
  return fetchModelCatalogJava()
}

/** 图片（IMAGE 能力）模型家族：`/models/families?type=IMAGE` */
export async function fetchImageModelFamilies(): Promise<ModelFamily[]> {
  return fetchImageModelCatalogJava()
}

/** 文生图：POST /images/generations */
export async function generateImage(payload: {
  model?: string
  prompt: string
  n?: number
  size?: string
  count?: number
  quality?: string
  conversationId?: number | null
  /**
   * 产出该图的功能，决定它出现在哪个页面的作品列表里。
   * 缺省（不传）时后端按 image_generation 记录。
   */
  source?: string
  signal?: AbortSignal
}): Promise<ImageGenerationResult> {
  interface JavaGeneratedImage {
    fileId?: number | string | null
    url?: string | null
    owned?: boolean
    mimeType?: string | null
    assetType?: string | null
    revisedPrompt?: string | null
  }
  interface JavaImageGenerationResult {
    images?: JavaGeneratedImage[]
  }

  const count = Math.min(4, Math.max(1, payload.count ?? payload.n ?? 1))
  const data = await requestJson<JavaImageGenerationResult>('/images/generations', {
    method: 'POST',
    // 同步等出图：默认 30s 会在正常的慢模型上被本地掐断。
    timeoutMs: GENERATION_REQUEST_TIMEOUT_MS,
    body: JSON.stringify({
      model: payload.model,
      prompt: payload.prompt,
      size: payload.size || 'auto',
      quality: payload.quality || 'auto',
      count,
      conversationId: payload.conversationId ?? null,
      source: payload.source,
    }),
    signal: payload.signal,
  })
  const items: GeneratedImageItem[] = (data.images ?? [])
    .map((image) => {
      const url = resolveMediaUrl(image.url || '')
      const fileId = Number(image.fileId ?? 0)
      return {
        url,
        fileId: Number.isSafeInteger(fileId) && fileId > 0 ? fileId : null,
        owned: image.owned ?? (Number.isSafeInteger(fileId) && fileId > 0),
        mimeType: image.mimeType || 'image/png',
        assetType: image.assetType ?? null,
        revisedPrompt: image.revisedPrompt || undefined,
      }
    })
    .filter((item) => Boolean(item.url))

  return {
    images: items.map((item) => item.url),
    items,
    revisedPrompt: data.images?.find((image) => image.revisedPrompt)?.revisedPrompt || undefined,
  }
}

/* ------------------------------ 会话历史 ------------------------------ */

const MESSAGE_PAGE_SIZE = 50

/**
 * 会话列表。
 * GET /conversations?page=0&size=N&type=CHAT → PageResponse
 *
 * <p>只取 `CHAT`：绘画页把每张生成图存成一个 `PAINTING` 会话，不带类型会把作品容器
 * 混进对话记录（点开只有一句提示词和一张图）。</p>
 */
export async function listChatSessions(limit = 50): Promise<ChatSessionItem[]> {
  const size = Math.max(1, Math.min(100, limit))
  const page = await requestJson<JavaPage<JavaConversation>>(
    `/conversations?page=0&size=${size}&type=${CONVERSATION_TYPE_CHAT}`,
  )
  return (page.items ?? []).map(toSessionItem)
}

/** 新建会话：POST /conversations */
export async function createChatSession(payload?: {
  title?: string
  modelId?: string
}): Promise<ChatSessionItem> {
  const summary = await requestJson<JavaConversation>('/conversations', {
    method: 'POST',
    body: JSON.stringify(payload?.title ? { title: payload.title } : {}),
  })
  return toSessionItem(summary)
}

/** 拉取一页消息（默认最新页；传 before 则向更早翻） */
export async function fetchChatMessagesPage(
  conversationId: number,
  opts?: { before?: number | null; size?: number },
): Promise<ChatMessagesPage> {
  const size = Math.max(1, Math.min(100, opts?.size ?? MESSAGE_PAGE_SIZE))
  const qs = new URLSearchParams({ size: String(size) })
  if (opts?.before != null && opts.before > 0) qs.set('before', String(opts.before))
  const page = await requestJson<JavaMessagePage>(
    `/conversations/${conversationId}/messages?${qs.toString()}`,
  )
  return {
    messages: (page.items ?? []).map((m) => toSessionMessage(m, conversationId)),
    prevCursor: toNumber(page.prevCursor) ?? null,
    hasOlder: page.hasOlder === true,
  }
}

/** 会话详情 + 最新一页消息（超长会话需再调 fetchChatMessagesPage 上翻） */
export async function getChatSession(id: number): Promise<ChatSessionDetail & ChatMessagesPage> {
  const [summary, page] = await Promise.all([
    requestJson<JavaConversation>(`/conversations/${id}`),
    fetchChatMessagesPage(id),
  ])
  const item = toSessionItem(summary)
  return {
    ...item,
    messages: page.messages,
    prevCursor: page.prevCursor,
    hasOlder: page.hasOlder,
  }
}

/** 重命名：PATCH /conversations/{id} */
export async function renameChatSession(id: number, title: string): Promise<ChatSessionItem> {
  const summary = await requestJson<JavaConversation>(`/conversations/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ title }),
  })
  return toSessionItem(summary)
}

/** 激活同组某一版本：POST /conversations/{id}/messages/{messageId}/activate */
export async function activateChatMessage(
  conversationId: number,
  messageId: number,
): Promise<ChatSessionMessage> {
  const raw = await requestJson<JavaMessage>(
    `/conversations/${conversationId}/messages/${messageId}/activate`,
    { method: 'POST' },
  )
  return toSessionMessage(raw, conversationId)
}

/** 删除会话：204 无响应体 */
export async function deleteChatSession(id: number): Promise<{ ok: boolean }> {
  await requestJson<null>(`/conversations/${id}`, { method: 'DELETE' })
  return { ok: true }
}

/** 批量删除：POST /conversations/batch-delete */
export async function batchDeleteChatSessions(ids: number[]): Promise<{
  ok: boolean
  deleted: number
}> {
  const result = await requestJson<{ deleted?: number }>('/conversations/batch-delete', {
    method: 'POST',
    body: JSON.stringify({ ids }),
  })
  return { ok: true, deleted: result.deleted ?? 0 }
}

/**
 * 追加消息（兼容旧调用）。
 * 对话流已在同一轮落库 user + assistant，这里只刷新会话摘要，避免重复写入。
 */
export async function appendChatMessages(
  id: number,
  _messages: { role: string; content: string; images?: string[]; modelId?: string }[],
): Promise<ChatSessionDetail> {
  const summary = await requestJson<JavaConversation>(`/conversations/${id}`)
  return { ...toSessionItem(summary), messages: [] }
}

/** 单独追加一条用户消息（不触发模型） */
export async function appendChatUserMessage(id: number, content: string): Promise<void> {
  await requestJson<null>(`/conversations/${id}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content }),
  })
}

/**
 * 记录一次生成失败的对话轮次（用户消息 + FAILED assistant）。
 * attachmentIds：失败补写也要挂上附件，否则历史重开只剩纯文本。
 */
export async function recordFailedChatTurn(
  id: number,
  content: string,
  errorMessage: string,
  attachmentIds?: number[],
): Promise<ChatSessionItem> {
  const ids = (attachmentIds || []).filter((n) => typeof n === 'number' && n > 0)
  const summary = await requestJson<JavaConversation>(`/conversations/${id}/failed-turn`, {
    method: 'POST',
    body: JSON.stringify({
      content,
      errorMessage: errorMessage || '生成失败',
      ...(ids.length ? { attachmentIds: ids } : {}),
    }),
  })
  return toSessionItem(summary)
}

/** 对话页上传附件：POST /files（返回的 id 须随消息 attachmentIds 提交） */
export async function uploadChatAttachment(file: File): Promise<ChatUploadedFile> {
  const fd = new FormData()
  fd.append('file', file)
  const res = await fetchWithAuth(`${API_PREFIX}/files`, {
    method: 'POST',
    body: fd,
  })
  const body = await res.json()
  if (!res.ok) {
    if (res.status === 401) {
      clearToken()
      redirectToLogin()
      throw new Error('登录已失效，请重新登录')
    }
    throw new Error(body?.message || '上传失败')
  }
  const url = body?.url as string | undefined
  const id = toNumber(body?.id)
  if (!url) throw new Error('上传成功但未返回地址')
  if (id == null) throw new Error('上传成功但未返回附件 ID')
  return {
    id,
    url: resolveMediaUrl(url),
    originalName: (body?.originalName as string) || file.name,
    mimeType: (body?.mimeType as string) || file.type || 'application/octet-stream',
    sizeBytes: toNumber(body?.sizeBytes) ?? file.size,
  }
}

/** 停止后端仍在进行的流式生成。requestId 来自 message.created。 */
export async function cancelChatGeneration(requestId: string): Promise<{ ok: boolean }> {
  await requestJson<null>(`/chat/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: 'POST',
  })
  return { ok: true }
}

/**
 * 流式对话：POST /chat/stream，具名 SSE
 * （message.created / message.thinking / message.delta / message.completed / …）。
 */
export async function streamChat(opts: StreamChatOptions): Promise<StreamChatResult | void> {
    const res = await fetchWithAuth(`${API_PREFIX}/chat/stream`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 不能只写 text/event-stream，否则 401/404 会被内容协商兜成 500（见 backend.ts）
        Accept: SSE_ACCEPT,
      },
      body: JSON.stringify({
        model: opts.model,
        // Java content 只接受字符串；图片/文本附件靠 attachmentIds 由服务端加载后送进模型
        messages: opts.messages.map((m) => ({
          role: m.role,
          content: toPlainText(m.content),
          ...(m.attachmentIds?.length ? { attachmentIds: m.attachmentIds } : {}),
        })),
        conversationId: opts.conversationId ?? null,
        title: opts.title,
        webSearch: opts.webSearch === true,
        thinking: opts.thinking === true,
        ...(opts.imageModel ? { imageModel: opts.imageModel } : {}),
        ...(opts.imageCount != null ? { imageCount: opts.imageCount } : {}),
        ...(opts.imageSize ? { imageSize: opts.imageSize } : {}),
        ...(opts.focusFileIds?.length
          ? { focusFileIds: opts.focusFileIds, focusFileId: opts.focusFileIds[0] }
          : opts.focusFileId != null
            ? { focusFileId: opts.focusFileId }
            : {}),
        ...(opts.regenerateOfMessageId != null
          ? { regenerateOfMessageId: opts.regenerateOfMessageId }
          : {}),
        ...(opts.editOfMessageId != null ? { editOfMessageId: opts.editOfMessageId } : {}),
      }),
      signal: opts.signal,
    })

    if (res.status === 401) {
      clearToken()
      redirectToLogin()
      throw new ApiError('登录已失效，请重新登录', 401, null, 'AUTH_EXPIRED')
    }

    if (!res.ok) {
      const text = await res.text()
      let message = text
      let code: string | null = null
      try {
        const body = JSON.parse(text) as { message?: string; code?: string }
        message = body.message || text
        code = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : null
      } catch {
        /* 非 JSON 响应，原样抛出 */
      }
      const error = new ApiError(message || `请求失败 ${res.status}`, res.status, null, code)
      // 余额不足不一定带 402：上游常把它包进 400/403 的 message 里。按文案兜一层，
      // 并把文案归一，避免对话页把它显示成「调用失败」。
      if (notifyIfInsufficientBalance(error)) {
        error.message = INSUFFICIENT_BALANCE_MESSAGE
      }
      throw error
    }

    if (!res.body) throw new Error('浏览器不支持流式响应')

    let created: StreamChatResult = {}

    // 用户点“停止”时，除了断开本地读取，还要调后端 cancel，
    // 让上游连接真正关闭并把已经生成的内容落库。
    const cancelBackendGeneration = () => {
      const requestId = created.requestId
      if (requestId) void cancelChatGeneration(requestId).catch(() => undefined)
    }
    opts.signal?.addEventListener('abort', cancelBackendGeneration, { once: true })

    const reader = res.body.getReader()
    const decoder = new TextDecoder('utf-8')
    let buffer = ''
    let eventName = ''

    /** 流是否自然读完：只有提前 return / 抛错时流才没读尽，需要 cancel 释放连接 */
    let streamEnded = false

    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const lines = buffer.split('\n')
        buffer = lines.pop() || ''

        for (const raw of lines) {
          const line = raw.trim()
          if (!line) {
            eventName = ''
            continue
          }
          if (line.startsWith('event:')) {
            eventName = line.slice(6).trim()
            continue
          }
          if (!line.startsWith('data:')) continue
          const dataText = line.slice(5).trim()
          if (!dataText) continue

          let payload: Record<string, unknown> = {}
          try {
            payload = JSON.parse(dataText)
          } catch {
            continue
          }

          switch (eventName) {
            case 'message.created': {
              const conversationId = toNumber(payload.conversationId)
              const requestId = typeof payload.requestId === 'string' ? payload.requestId : undefined
              const messageId = toNumber(payload.messageId)
              // messageId = 助手消息 id；userMessageId = 本轮用户消息 id
              const userMessageId = toNumber(payload.userMessageId) ?? messageId
              const turnGroupId = toNumber(payload.assistantTurnGroupId)
              created = {
                ...(conversationId != null ? { conversationId } : {}),
                ...(requestId ? { requestId } : {}),
                ...(messageId != null ? { messageId } : {}),
                ...(userMessageId != null ? { userMessageId } : {}),
                ...(turnGroupId != null ? { turnGroupId } : {}),
              }
              opts.onCreated?.(created)
              if (opts.signal?.aborted) cancelBackendGeneration()
              break
            }
            case 'message.thinking': {
              if (typeof payload.content === 'string' && payload.content) {
                opts.onThinking?.(payload.content)
              }
              break
            }
            case 'message.delta': {
              if (typeof payload.content === 'string' && payload.content) {
                opts.onDelta(payload.content)
              }
              break
            }
            case 'message.failed': {
              const failedMessageId = toNumber(payload.messageId)
              const failedTurnGroupId = toNumber(payload.turnGroupId)
              const failedVersion =
                typeof payload.version === 'number' && payload.version > 0
                  ? payload.version
                  : undefined
              const failedInfo: StreamChatResult = {
                ...created,
                ...(failedMessageId != null ? { messageId: failedMessageId } : {}),
                ...(failedTurnGroupId != null ? { turnGroupId: failedTurnGroupId } : {}),
                ...(failedVersion != null ? { version: failedVersion } : {}),
              }
              // 让调用方把本地气泡换成服务端 id，否则「重试/再生成」会带上临时 id。
              opts.onCompleted?.(failedInfo)
              // 流内失败不会带 HTTP 状态，余额不足只能从 message 认；命中时顺带弹出「去充值」。
              const failedMessage =
                typeof payload.message === 'string' && payload.message
                  ? payload.message
                  : CHAT_ERROR_GENERIC
              const reason = notifyIfInsufficientBalance(failedMessage)
                ? INSUFFICIENT_BALANCE_MESSAGE
                : failedMessage
              throw new ChatStreamFailedError(
                reason,
                true,
                {
                  ...(failedMessageId != null ? { messageId: failedMessageId } : {}),
                  ...(failedTurnGroupId != null ? { turnGroupId: failedTurnGroupId } : {}),
                  ...(failedVersion != null ? { version: failedVersion } : {}),
                },
              )
            }
            case 'message.cancelled': {
              // 已生成的部分内容由 delta 输出，这里直接结束
              break
            }
            case 'tool.call': {
              opts.onToolCall?.({
                id: typeof payload.id === 'string' ? payload.id : '',
                name: typeof payload.name === 'string' ? payload.name : '',
                arguments: typeof payload.arguments === 'string' ? payload.arguments : '',
              })
              break
            }
            case 'tool.result': {
              opts.onToolResult?.({
                id: typeof payload.id === 'string' ? payload.id : '',
                name: typeof payload.name === 'string' ? payload.name : '',
                success: payload.success === true,
                content: typeof payload.content === 'string' ? payload.content : '',
                meta:
                  payload.meta && typeof payload.meta === 'object'
                    ? (payload.meta as Record<string, unknown>)
                    : undefined,
              })
              break
            }
            case 'message.completed': {
              const messageId = toNumber(payload.messageId)
              const turnGroupId = toNumber(payload.turnGroupId)
              const version =
                typeof payload.version === 'number' && payload.version > 0
                  ? payload.version
                  : undefined
              const completedInfo: StreamChatResult = {
                ...created,
                ...(messageId != null ? { messageId } : {}),
                ...(turnGroupId != null ? { turnGroupId } : {}),
                ...(version != null ? { version } : {}),
              }
              created = completedInfo
              opts.onCompleted?.(completedInfo)
              break
            }
            default:
              break
          }
        }
      }
      streamEnded = true
    } finally {
      // { once: true } 只在 abort 真的触发时自动解绑，正常结束必须自己摘掉，
      // 否则 controller 存续期间 signal 上一直挂着这条闭包
      opts.signal?.removeEventListener('abort', cancelBackendGeneration)
      if (!streamEnded) {
        // message.failed 抛错与提前 return 都走这里：显式 cancel 释放 body 与底层连接
        void reader.cancel().catch(() => undefined)
      }
    }

    return created
}

export { getToken }
