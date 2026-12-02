import {
  ADMIN_API_BASE,
  ADMIN_UNAUTHORIZED_EVENT,
  AdminApiError,
  adminHeaders,
  adminRequest,
} from '@/api/adminHttp'
import { clearAdminSession } from '@/api/adminSession'
import { SSE_ACCEPT } from '@/api/backend'

export interface SupportBotConfig {
  id: number
  siteId: number | null
  agentSn: string
  agentId: number
  enabled: boolean
  onlineMode: string
  timezone: string
  scheduleJson: string | null
  welcomeTitle: string
  welcomeDescription: string
  homeTitle: string
  brandName: string
  brandColor: string
  /** 客服上游基地址，可明文回显 */
  platformBaseUrl: string
  /** 是否已配置平台 API Key；原文永不回显 */
  platformApiKeySet: boolean
  /** 用平台 Key 拉取后手选的上游模型 id */
  platformModelKey: string
  systemPrompt: string
  chatPrologue: string
  agentName: string
  agentIconUrl: string
  /** 是否启用人工客服通道 */
  humanEnabled: boolean
  humanTimezone: string
  humanScheduleJson: string | null
  humanOfflineMessage: string
  humanBusyMessage: string
  humanMaxConcurrentDefault: number
  reopenToAiOnClose: boolean
  queueEtaEnabled: boolean
  /** 挂件底部快捷 FAQ 条数；0 表示不展示 */
  quickChipLimit: number
}

export interface SupportBotConfigUpdate {
  enabled?: boolean
  onlineMode?: string
  timezone?: string
  scheduleJson?: string | null
  welcomeTitle?: string
  welcomeDescription?: string
  homeTitle?: string
  brandName?: string
  brandColor?: string
  /** null/省略=不改；空串=清除；非空=覆盖 */
  platformBaseUrl?: string | null
  /** null/省略=不改；空串=清除；非空=覆盖 */
  platformApiKey?: string | null
  /** null/省略=不改；空串=清除；非空=覆盖；来自平台 Key 拉取的上游模型 id */
  platformModelKey?: string | null
  agentName?: string
  agentIconUrl?: string
  systemPrompt?: string
  chatPrologue?: string
  humanEnabled?: boolean
  humanTimezone?: string
  humanScheduleJson?: string | null
  humanOfflineMessage?: string
  humanBusyMessage?: string
  humanMaxConcurrentDefault?: number
  reopenToAiOnClose?: boolean
  queueEtaEnabled?: boolean
  /** 0–20；0 表示不展示快捷条 */
  quickChipLimit?: number
}

export interface SupportFaqItem {
  id: number
  question: string
  answer: string
  keywords: string
  enabled: boolean
  sortOrder: number
}

export interface SupportFaqUpsert {
  question: string
  answer: string
  keywords?: string
  enabled?: boolean
  sortOrder?: number
}

export interface SupportDocItem {
  id: number
  title: string
  fileName: string
  contentType: string | null
  enabled: boolean
  chunkCount: number
  createdAt: string
  updatedAt: string
}

export interface SupportConversationSummary {
  id: number
  userId: number
  username: string
  title: string
  messageCount: number
  lastMessageAt: string | null
  createdAt: string
  updatedAt: string
}

export interface SupportConversationMessage {
  id: number
  role: string
  content: string
  status: string
  sequenceNo: number
  createdAt: string
}

export interface SupportPlatformModelItem {
  id: string
  ownedBy?: string | null
}

export interface SupportPlatformModelsResult {
  models: SupportPlatformModelItem[]
}

export function fetchSupportConfig(): Promise<SupportBotConfig> {
  return adminRequest<SupportBotConfig>('/support/config')
}

export function updateSupportConfig(payload: SupportBotConfigUpdate): Promise<SupportBotConfig> {
  return adminRequest<SupportBotConfig>('/support/config', {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

/** 用客服基地址 + Key 拉上游 /models；可传未保存的新 Key 试拉 */
export function fetchSupportPlatformModels(payload: {
  platformBaseUrl?: string
  platformApiKey?: string
} = {}): Promise<SupportPlatformModelsResult> {
  return adminRequest<SupportPlatformModelsResult>('/support/platform-models', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchSupportFaqs(): Promise<SupportFaqItem[]> {
  return adminRequest<SupportFaqItem[]>('/support/faqs')
}

export function createSupportFaq(payload: SupportFaqUpsert): Promise<SupportFaqItem> {
  return adminRequest<SupportFaqItem>('/support/faqs', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateSupportFaq(id: number, payload: SupportFaqUpsert): Promise<SupportFaqItem> {
  return adminRequest<SupportFaqItem>(`/support/faqs/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function deleteSupportFaq(id: number): Promise<void> {
  return adminRequest<void>(`/support/faqs/${id}`, { method: 'DELETE' })
}

export function fetchSupportDocs(): Promise<SupportDocItem[]> {
  return adminRequest<SupportDocItem[]>('/support/docs')
}

export async function uploadSupportDoc(file: File, title?: string): Promise<SupportDocItem> {
  const form = new FormData()
  form.append('file', file)
  if (title?.trim()) form.append('title', title.trim())
  return adminRequest<SupportDocItem>('/support/docs', {
    method: 'POST',
    body: form,
  })
}

export function setSupportDocEnabled(id: number, enabled: boolean): Promise<SupportDocItem> {
  return adminRequest<SupportDocItem>(`/support/docs/${id}/enabled`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  })
}

export function deleteSupportDoc(id: number): Promise<void> {
  return adminRequest<void>(`/support/docs/${id}`, { method: 'DELETE' })
}

export function fetchSupportConversations(query: {
  keyword?: string
  page?: number
  pageSize?: number
} = {}): Promise<{ list: SupportConversationSummary[]; total: number }> {
  const search = new URLSearchParams()
  if (query.keyword?.trim()) search.set('keyword', query.keyword.trim())
  if (query.page) search.set('page', String(query.page))
  if (query.pageSize) search.set('pageSize', String(query.pageSize))
  const suffix = search.toString() ? `?${search}` : ''
  return adminRequest<{ list: SupportConversationSummary[]; total: number }>(
    `/support/conversations${suffix}`,
  )
}

export function fetchSupportConversationMessages(
  id: number,
): Promise<SupportConversationMessage[]> {
  return adminRequest<SupportConversationMessage[]>(`/support/conversations/${id}/messages`)
}

export type SupportHandoffStatus = 'NEW' | 'HANDLED'

export interface SupportHandoffItem {
  id: number
  userId: number | null
  username: string
  content: string
  contact: string
  pageUrl: string
  agentConversationId: number | null
  transcriptSnapshot: string
  status: SupportHandoffStatus
  createdAt: string
  handledAt: string | null
}

export function fetchSupportHandoffs(query: {
  status?: string
  keyword?: string
  page?: number
  pageSize?: number
} = {}): Promise<{ list: SupportHandoffItem[]; total: number; pendingCount: number }> {
  const search = new URLSearchParams()
  if (query.status && query.status !== 'all') search.set('status', query.status)
  if (query.keyword?.trim()) search.set('keyword', query.keyword.trim())
  if (query.page) search.set('page', String(query.page))
  if (query.pageSize) search.set('pageSize', String(query.pageSize))
  const suffix = search.toString() ? `?${search}` : ''
  return adminRequest<{ list: SupportHandoffItem[]; total: number; pendingCount: number }>(
    `/support/handoffs${suffix}`,
  )
}

export function fetchSupportHandoff(id: number): Promise<SupportHandoffItem> {
  return adminRequest<SupportHandoffItem>(`/support/handoffs/${id}`)
}

export function updateSupportHandoffStatus(
  id: number,
  status: SupportHandoffStatus,
): Promise<SupportHandoffItem> {
  return adminRequest<SupportHandoffItem>(`/support/handoffs/${id}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}

export function deleteSupportHandoff(id: number): Promise<void> {
  return adminRequest<void>(`/support/handoffs/${id}`, { method: 'DELETE' })
}

export type SupportStaffPresence = 'OFFLINE' | 'ONLINE' | 'BUSY'
export type SupportLiveInboxTab = 'queued' | 'mine' | 'all_live' | 'closed'

export interface SupportStaffPresenceState {
  id: number | null
  siteId: number | null
  staffKey: string
  displayName: string
  presence: SupportStaffPresence | string
  maxConcurrent: number
  currentLiveCount: number
  lastSeenAt: string | null
  signedInAt: string | null
  updatedAt: string | null
}

export interface SupportLiveInboxItem {
  sessionId: number
  conversationId: number
  userId: number
  username: string
  nickname: string
  humanStatus: string
  assigneeStaffKey: string | null
  assigneeDisplayName: string | null
  handoffReason: string | null
  pageUrl: string | null
  queuePriority: number
  queuedAt: string | null
  offlineAt: string | null
  claimedAt: string | null
  closedAt: string | null
  lastUserMessageAt: string | null
  lastAgentMessageAt: string | null
  updatedAt: string | null
}

export interface SupportLiveInboxResult {
  list: SupportLiveInboxItem[]
  total: number
  queuedCount: number
}

export interface SupportLiveUserSummary {
  userId: number
  username: string
  nickname: string
  registeredAt: string | null
  lastLoginAt: string | null
}

export interface SupportLiveAdminMessage {
  id: number
  role: string
  content: string
  visibility: string
  staffKey: string | null
  staffDisplayName: string | null
  sequenceNo: number
  createdAt: string
}

export interface SupportLiveSessionDetail {
  sessionId: number
  conversationId: number
  siteId: number | null
  humanStatus: string
  assigneeStaffKey: string | null
  assigneeDisplayName: string | null
  handoffReason: string | null
  pageUrl: string | null
  queuePriority: number
  version: number
  queuedAt: string | null
  offlineAt: string | null
  claimedAt: string | null
  closedAt: string | null
  lastUserMessageAt: string | null
  lastAgentMessageAt: string | null
  createdAt: string | null
  updatedAt: string | null
  user: SupportLiveUserSummary
  messages: SupportLiveAdminMessage[]
}

const STAFF_KEY_STORAGE = 'support_live_staff_key'
const STAFF_NAME_STORAGE = 'support_live_staff_display_name'

export function getSupportStaffKey(): string {
  try {
    const existing = localStorage.getItem(STAFF_KEY_STORAGE)?.trim()
    if (existing) return existing
    const generated =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `staff-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    localStorage.setItem(STAFF_KEY_STORAGE, generated)
    return generated
  } catch {
    return `staff-${Date.now()}`
  }
}

export function getSupportStaffDisplayName(): string {
  try {
    return localStorage.getItem(STAFF_NAME_STORAGE)?.trim() || ''
  } catch {
    return ''
  }
}

export function setSupportStaffDisplayName(name: string) {
  try {
    const value = name.trim()
    if (value) localStorage.setItem(STAFF_NAME_STORAGE, value)
    else localStorage.removeItem(STAFF_NAME_STORAGE)
  } catch {
    /* ignore */
  }
}

export function fetchSupportStaffPresence(staffKey: string): Promise<SupportStaffPresenceState> {
  const search = new URLSearchParams({ staffKey })
  return adminRequest<SupportStaffPresenceState>(`/support/staff/presence?${search}`)
}

export function updateSupportStaffPresence(payload: {
  staffKey: string
  presence: SupportStaffPresence | string
  displayName?: string
  maxConcurrent?: number
}): Promise<SupportStaffPresenceState> {
  return adminRequest<SupportStaffPresenceState>('/support/staff/presence', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function heartbeatSupportStaff(staffKey: string): Promise<SupportStaffPresenceState> {
  return adminRequest<SupportStaffPresenceState>('/support/staff/heartbeat', {
    method: 'POST',
    body: JSON.stringify({ staffKey }),
  })
}

export function fetchSupportLiveInbox(query: {
  tab?: SupportLiveInboxTab | string
  staffKey?: string
  page?: number
  pageSize?: number
} = {}): Promise<SupportLiveInboxResult> {
  const search = new URLSearchParams()
  if (query.tab) search.set('tab', query.tab)
  if (query.staffKey) search.set('staffKey', query.staffKey)
  if (query.page) search.set('page', String(query.page))
  if (query.pageSize) search.set('pageSize', String(query.pageSize))
  const suffix = search.toString() ? `?${search}` : ''
  return adminRequest<SupportLiveInboxResult>(`/support/live/inbox${suffix}`)
}

export function fetchSupportLiveSession(id: number): Promise<SupportLiveSessionDetail> {
  return adminRequest<SupportLiveSessionDetail>(`/support/live/sessions/${id}`)
}

export function claimSupportLiveSession(
  id: number,
  payload: { staffKey: string; displayName?: string },
): Promise<SupportLiveSessionDetail> {
  return adminRequest<SupportLiveSessionDetail>(`/support/live/sessions/${id}/claim`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function replySupportLiveSession(
  id: number,
  payload: { content: string; staffKey: string },
): Promise<SupportLiveAdminMessage> {
  return adminRequest<SupportLiveAdminMessage>(`/support/live/sessions/${id}/messages`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function closeSupportLiveSession(
  id: number,
  payload: { staffKey: string; reopenToAi?: boolean; resolution?: string },
): Promise<SupportLiveSessionDetail> {
  return adminRequest<SupportLiveSessionDetail>(`/support/live/sessions/${id}/close`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function noteSupportLiveSession(
  id: number,
  payload: { content: string; staffKey: string },
): Promise<SupportLiveAdminMessage> {
  return adminRequest<SupportLiveAdminMessage>(`/support/live/sessions/${id}/notes`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function transferSupportLiveSession(
  id: number,
  payload: { staffKey: string; toStaffKey?: string | null; toDisplayName?: string },
): Promise<SupportLiveSessionDetail> {
  return adminRequest<SupportLiveSessionDetail>(`/support/live/sessions/${id}/transfer`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function fetchSupportOnlineStaff(): Promise<SupportStaffPresenceState[]> {
  return adminRequest<SupportStaffPresenceState[]>('/support/staff/online')
}

export type SupportStaffLiveSseEventName =
  | 'heartbeat'
  | 'session.updated'
  | 'message.created'
  | 'session.claimed'
  | 'session.closed'
  | 'inbox.queued'
  | string

/**
 * 订阅坐席侧人工客服 SSE。连接断开或 signal abort 后结束；调用方负责重连。
 */
export async function subscribeSupportStaffLiveEvents(opts: {
  staffKey: string
  signal?: AbortSignal
  onEvent: (event: SupportStaffLiveSseEventName, data: unknown) => void
}): Promise<void> {
  const search = new URLSearchParams({ staffKey: opts.staffKey })
  const res = await fetch(`${ADMIN_API_BASE}/support/live/events?${search}`, {
    method: 'GET',
    headers: adminHeaders({ Accept: SSE_ACCEPT }),
    signal: opts.signal,
  })

  if (res.status === 401) {
    clearAdminSession()
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(ADMIN_UNAUTHORIZED_EVENT))
    }
    throw new AdminApiError('管理密钥已失效或未填写，请重新登录管理端', 401)
  }
  if (!res.ok) {
    const text = await res.text()
    throw new AdminApiError(text || `请求失败（HTTP ${res.status}）`, res.status)
  }
  if (!res.body) throw new Error('浏览器不支持流式响应')

  await consumeNamedSse(res.body, opts.signal, opts.onEvent)
}

async function consumeNamedSse(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal | undefined,
  onEvent: (event: string, data: unknown) => void,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let eventName = 'message'
  try {
    while (true) {
      if (signal?.aborted) break
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''
      for (const raw of lines) {
        const line = raw.replace(/\r$/, '')
        if (!line) {
          eventName = 'message'
          continue
        }
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim() || 'message'
          continue
        }
        if (!line.startsWith('data:')) continue
        const dataText = line.slice(5).trim()
        if (!dataText) continue
        let payload: unknown = dataText
        try {
          payload = JSON.parse(dataText)
        } catch {
          /* keep text */
        }
        onEvent(eventName, payload)
      }
    }
  } finally {
    try {
      await reader.cancel()
    } catch {
      /* ignore */
    }
  }
}
