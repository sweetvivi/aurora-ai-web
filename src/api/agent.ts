/**
 * 超级智能体接口封装
 * ==================
 *
 * 对接本机 Java 后端 `modules/agent`（前缀 `/api/v1`）。公开目录、分类与详情支持匿名读取；
 * 聊天、会话、上传、收藏和创建等主动操作仍需要 Bearer 令牌。
 * 与 `chat.ts` 的差异：
 * - 智能体有独立的目录、分类、收藏、会话与消息表；
 * - 聊天必须用 `agent.sn` 作为路径参数，而不是数字 ID；
 * - SSE 协议与普通对话一致（具名事件），这里单独封装一条 `/agents/{sn}/chat/stream`。
 *
 * 契约来源：后端 `AgentController` / `AgentConversationController` / `AgentChatController`
 * 以及 `docs/agentApi.md`。
 */

import { clearToken, getToken } from './auth'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { CHAT_ERROR_GENERIC, INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance } from '@/utils/balanceNotice'
import {
  ApiError,
  API_PREFIX,
  errorMessageOf,
  fetchWithAuth,
  redirectToLogin,
  requestJson,
  SSE_ACCEPT,
  toNumber,
  toTimeText,
} from './backend'

export { getToken }

/* ==========================================================================
 * 后端响应契约（仅声明前端真正消费到的字段）
 * ======================================================================== */

interface JavaAgent {
  id?: number | string
  categoryId?: number | string | null
  categoryName?: string | null
  classify?: string | null
  childClassify?: string | null
  sn?: string
  agentKey?: string
  name?: string
  description?: string | null
  iconUrl?: string | null
  systemPrompt?: string | null
  chatPrologue?: string | null
  score?: number | string | null
  seeCount?: number | string | null
  useCount?: number | string | null
  favoriteCount?: number | string | null
  hot?: boolean
  favorite?: boolean
  tags?: string[]
  modelIds?: (number | string)[]
  defaultModelId?: number | string | null
  models?: JavaAgentModel[]
  abilityKeys?: string[]
  questions?: string[]
  linkedToolKey?: string | null
  uiConfig?: AgentPanelConfig | null
  createdAt?: string | null
  updatedAt?: string | null
}

/** 智能体可用的一个模型（详情接口下发，用于聊天页右上角的下拉） */
interface JavaAgentModel {
  id?: number | string
  modelKey?: string
  modelName?: string
  iconUrl?: string | null
  defaultModel?: boolean
  supportsVision?: boolean
  supportsTools?: boolean
}

interface JavaAgentCategory {
  id?: number | string
  categoryKey?: string
  name?: string
  iconUrl?: string | null
  description?: string | null
  sortOrder?: number
}

interface JavaPage<T> {
  items?: T[]
  total?: number
  page?: number
  size?: number
}

interface JavaFavorite {
  agentId?: number | string
  favorite?: boolean
  favoriteCount?: number | string | null
}

interface JavaAgentConversation {
  id?: number | string
  agentId?: number | string | null
  modelId?: number | string | null
  title?: string | null
  messageCount?: number
  pinned?: boolean
  lastMessageAt?: string | null
  createdAt?: string | null
  updatedAt?: string | null
}

interface JavaAgentMessage {
  id?: number | string
  sequenceNo?: number
  turnGroupId?: number | string | null
  version?: number
  versionCount?: number
  active?: boolean
  role?: string
  content?: string | null
  thinkingContent?: string | null
  status?: string | null
  errorMessage?: string | null
  createdAt?: string | null
}

interface JavaAgentMessagePage {
  items?: JavaAgentMessage[]
  nextCursor?: number | string | null
  hasMore?: boolean
}

/* ==========================================================================
 * 前端模型
 * ======================================================================== */

/** 目录项 / 详情统一模型（列表与详情字段基本一致） */
export interface Agent {
  id: number
  sn: string
  name: string
  description: string
  iconUrl: string
  systemPrompt: string
  chatPrologue: string
  categoryId?: number
  categoryName: string
  classify: string
  childClassify: string
  score: number
  seeCount: number
  useCount: number
  favoriteCount: number
  hot: boolean
  favorite: boolean
  tags: string[]
  modelIds: number[]
  defaultModelId?: number
  /** 与 modelIds 对应的可读模型，聊天页下拉直接用；顺序与 modelIds 一致 */
  models: AgentModelOption[]
  abilityKeys: string[]
  questions: string[]
  /**
   * 引用的电商工具 key。非空表示这是「表单形态」的智能体：
   * 详情页在对话左侧渲染该工具的表单面板，提交走 compose 链路。
   */
  linkedToolKey: string
  /** 后台配置的左侧任务面板；为空时退回普通对话。 */
  uiConfig: AgentPanelConfig | null
}

export type AgentPanelFieldType =
  'choice' | 'select' | 'text' | 'textarea' | 'number' | 'upload' | 'checkbox'

export interface AgentPanelField {
  key: string
  label: string
  type: AgentPanelFieldType
  required?: boolean
  placeholder?: string
  options?: string[]
  accept?: string
  maxFiles?: number
  defaultValue?: string | number | boolean
  helpText?: string
}

export interface AgentPanelConfig {
  enabled: boolean
  title?: string
  description?: string
  icon?: string
  submitLabel?: string
  fields: AgentPanelField[]
}

/** 智能体可选版本组；新请求使用 modelKey，id 仅保留兼容 */
export interface AgentModelOption {
  modelKey: string
  modelName: string
  id?: number
  iconUrl: string
  defaultModel: boolean
  supportsVision: boolean
  supportsTools: boolean
}

export interface AgentCategory {
  id: number
  key: string
  name: string
  iconUrl: string
  description: string
  sortOrder: number
}

/** 用户创建自己的智能体时允许提交的字段。权限与发布状态由后端强制决定。 */
export interface AgentCreatePayload {
  name: string
  description?: string
  iconUrl?: string
  systemPrompt: string
  chatPrologue?: string
  categoryId?: number
  uiType?: 1 | 2
  tags?: string[]
  modelIds?: number[]
  defaultModelId?: number
  abilityKeys?: string[]
  questions?: string[]
  /** 可选的电商特化工具 key；为空表示通用助手 */
  linkedToolKey?: string
}

export interface AgentConversation {
  id: number
  agentId?: number
  modelId?: number
  title: string
  messageCount: number
  pinned: boolean
  lastMessageAt: string
  createdAt: string
  updatedAt: string
}

/**
 * 落库的一次工具调用。
 *
 * <p>与实时流的 `tool.call` + `tool.result` 合并后等价：`success` / `content` 来自结果帧，
 * `meta` 里是界面要用的结构化信息（图片地址等）。</p>
 */
export interface AgentToolCallRecord {
  id: string
  name: string
  success: boolean
  /** 工具回给模型的文本；失败时就是错误原因 */
  content: string
  meta?: Record<string, unknown>
}

/**
 * 随消息发送的附件。音频在服务端转写后与文本一起送进聊天模型。
 *
 * <p>{@code url} 指向 `/api/v1/files/{id}/content`，需要带 Bearer，展示前要换成 blob。</p>
 */
export interface AgentAttachment {
  id: number
  mimeType: string
  originalName: string
  sizeBytes: number
  url: string
}

export interface AgentMessage {
  id: number
  sequenceNo: number
  /** 版本组：同一问（或同一答）的多个版本共用一个组 */
  turnGroupId?: number | null
  /** 组内版本号，从 1 开始 */
  version?: number
  /** 组内版本总数；大于 1 时界面显示 1/N */
  versionCount?: number
  /** 是否是当前显示、并会喂回模型的版本 */
  active?: boolean
  role: 'user' | 'assistant' | 'system'
  content: string
  thinkingContent: string
  /** 这条回复里发生过的工具调用；空数组表示没调用过 */
  toolCalls?: AgentToolCallRecord[]
  /** 这条消息携带的图片或音频；空数组表示没有附件 */
  attachments?: AgentAttachment[]
  status: string
  createdAt: string
}

export interface AgentMessagePage {
  items: AgentMessage[]
  nextCursor?: number
  hasMore: boolean
}

export interface AgentListParams {
  page?: number
  size?: number
  categoryId?: number
  excludeCategoryId?: number
  childClassify?: string
  keyword?: string
  /** 我创建的 */
  mine?: boolean
  /** 我收藏的 */
  favorite?: boolean
  hot?: boolean
  /** hot | score | latest */
  sort?: string
}

export interface AgentListResult {
  items: Agent[]
  total: number
  page: number
  size: number
}

export interface AgentChatMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
  /** 随这条消息送进模型的图片附件 ID，最多 3 张；只有 user 角色生效 */
  attachmentIds?: number[]
}

/** 模型要求调用的工具（`tool.call` 帧） */
export interface AgentToolCall {
  /** 模型分配的调用 ID，工具结果会原样回传 */
  id: string
  /** 工具名，如 `generate_image` */
  name: string
  /** 模型生成的原始 JSON 参数字符串 */
  arguments: string
}

/** 工具产出的图片（目前只有图片生成工具会带） */
export interface AgentToolImage {
  url: string
  fileId?: number
  revisedPrompt?: string
}

/** 工具执行结果（`tool.result` 帧） */
export interface AgentToolResult {
  id: string
  name: string
  success: boolean
  /** 交给模型阅读的文本结果 */
  content: string
  /** 给界面用的结构化附加信息，不经过模型转述 */
  images?: AgentToolImage[]
}

export interface AgentStreamOptions {
  /** 智能体 sn，必须是 `agent.sn` 而非数字 ID */
  agentSn: string
  workspace?: string
  model?: string
  messages: AgentChatMessage[]
  signal?: AbortSignal
  onDelta: (text: string) => void
  onThinking?: (text: string) => void
  /** 模型决定调用工具时触发，先于工具执行 */
  onToolCall?: (call: AgentToolCall) => void
  /** 工具执行结束时触发 */
  onToolResult?: (result: AgentToolResult) => void
  /** 追加到已有会话；为空则新建会话 */
  conversationId?: number | null
  /** 新建会话时的标题 */
  title?: string
  /** 重新生成：指向上一条要替换的助手消息，后端把新答案放进它的版本组 */
  regenerateOfMessageId?: number | null
  /** 编辑重发：指向要改的用户消息，后端把新问题放进它的版本组 */
  editOfMessageId?: number | null
}

export interface AgentStreamResult {
  conversationId?: number
  requestId?: string
  messageId?: number
  model?: string
  /** 完整回答（message.completed 回传） */
  content?: string
}

/* ==========================================================================
 * 映射
 * ======================================================================== */

function toAgent(raw: JavaAgent): Agent {
  const id = toNumber(raw.id) ?? 0
  return {
    id,
    sn: raw.sn || raw.agentKey || String(id),
    name: raw.name || '智能体',
    description: raw.description || '',
    iconUrl: resolveMediaUrl(raw.iconUrl || ''),
    systemPrompt: raw.systemPrompt || '',
    chatPrologue: raw.chatPrologue || '',
    categoryId: toNumber(raw.categoryId),
    categoryName: raw.categoryName || '',
    classify: raw.classify || '',
    childClassify: raw.childClassify || '',
    score: toNumber(raw.score) ?? 5,
    seeCount: toNumber(raw.seeCount) ?? 0,
    useCount: toNumber(raw.useCount) ?? 0,
    favoriteCount: toNumber(raw.favoriteCount) ?? 0,
    hot: Boolean(raw.hot),
    favorite: Boolean(raw.favorite),
    tags: (raw.tags ?? []).filter((tag): tag is string => typeof tag === 'string' && !!tag),
    modelIds: (raw.modelIds ?? [])
      .map((value) => toNumber(value))
      .filter((value): value is number => value != null),
    defaultModelId: toNumber(raw.defaultModelId),
    models: toModelOptions(raw),
    abilityKeys: (raw.abilityKeys ?? []).filter(Boolean),
    questions: (raw.questions ?? []).filter(Boolean),
    linkedToolKey: raw.linkedToolKey || '',
    uiConfig: normalizePanelConfig(raw.uiConfig),
  }
}

function normalizePanelConfig(value: AgentPanelConfig | null | undefined): AgentPanelConfig | null {
  if (!value || typeof value !== 'object' || !Array.isArray(value.fields)) return null
  return {
    enabled: value.enabled !== false,
    title: value.title || '开始任务',
    description: value.description || '',
    icon: value.icon || 'ri-sparkling-2-line',
    submitLabel: value.submitLabel || '发送任务',
    fields: value.fields.filter((field) => Boolean(field?.key && field?.label && field?.type)),
  }
}

/** 模型选项只保留后端下发的版本组，不从 modelIds 合成不可读的占位项。 */
function toModelOptions(raw: JavaAgent): AgentModelOption[] {
  return (raw.models ?? [])
    .map((item) => {
      const modelKey = typeof item.modelKey === 'string' ? item.modelKey.trim() : ''
      if (!modelKey) return null
      const id = toNumber(item.id)
      return {
        modelKey,
        modelName: item.modelName?.trim() || modelKey,
        ...(id == null ? {} : { id }),
        iconUrl: resolveMediaUrl(item.iconUrl || ''),
        defaultModel: Boolean(item.defaultModel),
        supportsVision: Boolean(item.supportsVision),
        supportsTools: Boolean(item.supportsTools),
      }
    })
    .filter((item): item is AgentModelOption => item != null)
}

function toCategory(raw: JavaAgentCategory): AgentCategory {
  const id = toNumber(raw.id) ?? 0
  return {
    id,
    key: raw.categoryKey || String(id),
    name: raw.name || '未命名分类',
    iconUrl: resolveMediaUrl(raw.iconUrl || ''),
    description: raw.description || '',
    sortOrder: toNumber(raw.sortOrder) ?? 0,
  }
}

function toConversation(raw: JavaAgentConversation): AgentConversation {
  return {
    id: toNumber(raw.id) ?? 0,
    agentId: toNumber(raw.agentId),
    modelId: toNumber(raw.modelId),
    title: raw.title || '新会话',
    messageCount: toNumber(raw.messageCount) ?? 0,
    pinned: Boolean(raw.pinned),
    lastMessageAt: toTimeText(raw.lastMessageAt),
    createdAt: toTimeText(raw.createdAt),
    updatedAt: toTimeText(raw.updatedAt),
  }
}

function toMessage(raw: JavaAgentMessage): AgentMessage {
  const role = raw.role === 'user' || raw.role === 'system' ? raw.role : 'assistant'
  return {
    id: toNumber(raw.id) ?? 0,
    sequenceNo: toNumber(raw.sequenceNo) ?? 0,
    turnGroupId: toNumber(raw.turnGroupId),
    version: toNumber(raw.version) ?? 1,
    versionCount: toNumber(raw.versionCount) ?? 1,
    active: raw.active !== false,
    role,
    content: raw.content ?? '',
    thinkingContent: raw.thinkingContent ?? '',
    status: raw.status || 'COMPLETED',
    createdAt: toTimeText(raw.createdAt),
  }
}

/* ==========================================================================
 * 对外函数
 * ======================================================================== */

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

/** 智能体列表（分页） */
export async function listAgents(params: AgentListParams = {}): Promise<AgentListResult> {
  const query = buildQuery({
    page: params.page ?? 0,
    size: params.size ?? 24,
    categoryId: params.categoryId,
    excludeCategoryId: params.excludeCategoryId,
    childClassify: params.childClassify?.trim() || undefined,
    keyword: params.keyword?.trim() || undefined,
    mine: params.mine ? true : undefined,
    favorite: params.favorite ? true : undefined,
    hot: params.hot ? true : undefined,
    sort: params.sort,
  })
  const page = await requestJson<JavaPage<JavaAgent>>(`/agents${query}`)
  return {
    items: (page.items ?? []).map(toAgent),
    total: toNumber(page.total) ?? 0,
    page: toNumber(page.page) ?? 0,
    size: toNumber(page.size) ?? 0,
  }
}

/** 智能体分类（后端不返回 count，前端按需展示） */
export async function listAgentCategories(): Promise<AgentCategory[]> {
  const list = await requestJson<JavaAgentCategory[]>('/agents/categories')
  return (list ?? []).map(toCategory)
}

/** 创建当前账号私有的草稿智能体。 */
export async function createAgent(payload: AgentCreatePayload): Promise<Agent> {
  const agent = await requestJson<JavaAgent>('/agents', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  return toAgent(agent)
}

/** 智能体详情（reference 可为数字 ID 或 sn，会累加浏览量） */
export async function getAgent(reference: string | number): Promise<Agent> {
  const agent = await requestJson<JavaAgent>(`/agents/${encodeURIComponent(String(reference))}`)
  return toAgent(agent)
}

/** 收藏 / 取消收藏，返回最新状态 */
export async function setAgentFavorite(
  id: number,
  favorite: boolean,
): Promise<{ favorite: boolean; favoriteCount: number }> {
  const result = await requestJson<JavaFavorite>(`/agents/${id}/favorite`, {
    method: favorite ? 'POST' : 'DELETE',
  })
  return {
    favorite: Boolean(result.favorite),
    favoriteCount: toNumber(result.favoriteCount) ?? 0,
  }
}

/** 智能体会话列表（agentId 为空时返回该用户全部智能体会话） */
export async function listAgentConversations(
  agentId?: number,
  page = 0,
  size = 30,
  categoryId?: number,
  keyword?: string,
): Promise<{ items: AgentConversation[]; total: number }> {
  const query = buildQuery({
    agentId,
    categoryId,
    keyword: keyword?.trim() || undefined,
    page,
    size,
  })
  const result = await requestJson<JavaPage<JavaAgentConversation>>(`/agents/conversations${query}`)
  return {
    items: (result.items ?? []).map(toConversation),
    total: toNumber(result.total) ?? 0,
  }
}

/** 单个会话摘要 */
export async function getAgentConversation(id: number): Promise<AgentConversation> {
  return toConversation(await requestJson<JavaAgentConversation>(`/agents/conversations/${id}`))
}

/** 会话消息（游标分页，按 id 升序，cursor 传上一次的 nextCursor） */
export async function listAgentMessages(
  conversationId: number,
  cursor?: number,
  size = 50,
): Promise<AgentMessagePage> {
  const query = buildQuery({ cursor, size })
  const result = await requestJson<JavaAgentMessagePage>(
    `/agents/conversations/${conversationId}/messages${query}`,
  )
  return {
    items: (result.items ?? []).map(toMessage),
    nextCursor: toNumber(result.nextCursor),
    hasMore: Boolean(result.hasMore),
  }
}

/** 删除智能体会话 */
export async function deleteAgentConversation(id: number): Promise<void> {
  await requestJson<null>(`/agents/conversations/${id}`, { method: 'DELETE' })
}

/**
 * 从 `tool.result` 的 meta 里取图片。
 *
 * 后端把图片放在 `meta.images[]`，但 meta 是开放结构、缺失或类型异常都不该让渲染崩掉，
 * 所以这里只做宽松取值，拿不到就返回 undefined。
 */
/** 把工具 meta 里的 images 宽松地取出来：上游字段缺失或类型不对时返回 undefined */
export function toToolImages(meta: unknown): AgentToolImage[] | undefined {
  if (!meta || typeof meta !== 'object') return undefined
  const raw = (meta as { images?: unknown }).images
  if (!Array.isArray(raw)) return undefined

  const images: AgentToolImage[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    if (typeof entry.url !== 'string' || !entry.url) continue
    const fileId = toNumber(entry.fileId)
    images.push({
      url: entry.url,
      ...(fileId != null ? { fileId } : {}),
      ...(typeof entry.revisedPrompt === 'string' ? { revisedPrompt: entry.revisedPrompt } : {}),
    })
  }
  return images.length ? images : undefined
}

/**
 * 智能体流式对话。
 *
 * 与普通 `streamChat` 的 Java 分支协议一致：具名 SSE 事件
 * （message.created / message.delta / message.thinking / message.completed /
 * message.failed / message.cancelled），但路径走 `/agents/{sn}/chat/stream`。
 *
 * 另外多两种事件：`tool.call` 与 `tool.result` —— 智能体在对话中调用工具时发出，
 * 普通对话接口没有这条链路。
 */
/**
 * 把同组的某个版本设为活跃版本。
 *
 * <p>切用户消息的版本时，后端会同步换掉配对的答案；前端只需按返回结果重新拉一次历史，
 * 不必自己推算哪条答案该跟着动。</p>
 */
export async function activateAgentMessage(
  conversationId: number,
  messageId: number,
): Promise<AgentMessage> {
  const raw = await requestJson<JavaAgentMessage>(
    `/agents/conversations/${conversationId}/messages/${messageId}/activate`,
    { method: 'POST' },
  )
  return toMessage(raw)
}

export async function streamAgentChat(opts: AgentStreamOptions): Promise<AgentStreamResult> {
  const res = await fetchWithAuth(
    `${API_PREFIX}/agents/${encodeURIComponent(opts.agentSn)}/chat/stream`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // 不能只写 text/event-stream，否则 401/404 会被内容协商兜成 500（见 backend.ts）
        Accept: SSE_ACCEPT,
      },
      body: JSON.stringify({
        ...(opts.workspace ? { workspace: opts.workspace } : {}),
        model: opts.model || undefined,
        messages: opts.messages.map((m) => ({
          role: m.role,
          content: m.content,
          // 附件 ID 必须跟着这一条消息走：漏了它，用户选的图传到平台上却永远进不了模型
          ...(m.attachmentIds?.length ? { attachmentIds: m.attachmentIds } : {}),
        })),
        conversationId: opts.conversationId ?? null,
        title: opts.title,
        ...(opts.regenerateOfMessageId != null
          ? { regenerateOfMessageId: opts.regenerateOfMessageId }
          : {}),
        ...(opts.editOfMessageId != null ? { editOfMessageId: opts.editOfMessageId } : {}),
      }),
      signal: opts.signal,
    },
  )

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
      message = body?.message || text
      code = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : null
    } catch {
      /* 非 JSON 响应，原样抛出 */
    }
    const error = new ApiError(message || `请求失败 ${res.status}`, res.status, null, code)
    // 余额不足（402 或上游 quota 文案）：弹出全局「去充值」，并把文案归一。
    if (notifyIfInsufficientBalance(error)) {
      error.message = INSUFFICIENT_BALANCE_MESSAGE
    }
    throw error
  }

  if (!res.body) throw new Error('浏览器不支持流式响应')

  let created: AgentStreamResult = {}

  // 点“停止”时除了断开本地读取，还要调后端 cancel，让上游连接真正关闭并落库。
  const cancelBackendGeneration = () => {
    const requestId = created.requestId
    if (requestId) void cancelAgentGeneration(requestId).catch(() => undefined)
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
            const model = typeof payload.model === 'string' ? payload.model : undefined
            created = {
              ...(conversationId != null ? { conversationId } : {}),
              ...(requestId ? { requestId } : {}),
              ...(messageId != null ? { messageId } : {}),
              ...(model ? { model } : {}),
            }
            if (opts.signal?.aborted) cancelBackendGeneration()
            break
          }
          case 'message.delta': {
            if (typeof payload.content === 'string' && payload.content) {
              opts.onDelta(payload.content)
            }
            break
          }
          case 'message.thinking': {
            if (typeof payload.content === 'string' && payload.content) {
              opts.onThinking?.(payload.content)
            }
            break
          }
          case 'tool.call': {
            if (typeof payload.id === 'string' && typeof payload.name === 'string') {
              opts.onToolCall?.({
                id: payload.id,
                name: payload.name,
                arguments: typeof payload.arguments === 'string' ? payload.arguments : '',
              })
            }
            break
          }
          case 'tool.result': {
            if (typeof payload.id === 'string' && typeof payload.name === 'string') {
              opts.onToolResult?.({
                id: payload.id,
                name: payload.name,
                success: payload.success === true,
                content: typeof payload.content === 'string' ? payload.content : '',
                images: toToolImages(payload.meta),
              })
            }
            break
          }
          case 'message.completed': {
            if (typeof payload.content === 'string') created.content = payload.content
            break
          }
          case 'message.failed': {
            const failedMessage =
              typeof payload.message === 'string' && payload.message
                ? payload.message
                : CHAT_ERROR_GENERIC
            throw new Error(
              notifyIfInsufficientBalance(failedMessage)
                ? INSUFFICIENT_BALANCE_MESSAGE
                : failedMessage,
            )
          }
          case 'message.cancelled': {
            if (typeof payload.content === 'string') created.content = payload.content
            break
          }
          default:
            break
        }
      }
    }
    streamEnded = true
  } finally {
    // { once: true } 只在 abort 真的触发时自动解绑，正常结束必须自己摘掉
    opts.signal?.removeEventListener('abort', cancelBackendGeneration)
    if (!streamEnded) {
      // message.failed 抛错与提前 return 都走这里：显式 cancel 释放 body 与底层连接
      void reader.cancel().catch(() => undefined)
    }
  }

  return created
}

/** 停止后端仍在进行的智能体流式生成（与普通对话共用请求注册表） */
export async function cancelAgentGeneration(requestId: string): Promise<{ ok: boolean }> {
  await requestJson<null>(`/chat/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: 'POST',
  })
  return { ok: true }
}

/**
 * 上传一份对话附件，返回元数据（`id` 用于随消息提交）。
 *
 * <p>走原生 fetch 而不是 {@link requestJson}：后者会强制加上
 * `Content-Type: application/json`，而 multipart 的 boundary 必须由浏览器自己生成，
 * 手写这个头会让后端直接解析失败。</p>
 */
export async function uploadAgentFile(file: File): Promise<AgentAttachment> {
  const form = new FormData()
  form.append('file', file)

  const res = await fetchWithAuth(`${API_PREFIX}/files`, {
    method: 'POST',
    body: form,
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    if (res.status === 401) {
      clearToken()
      redirectToLogin()
      throw new Error('登录已失效，请重新登录')
    }
    throw new Error(errorMessageOf(body, `上传失败（HTTP ${res.status}）`))
  }
  return body as AgentAttachment
}
