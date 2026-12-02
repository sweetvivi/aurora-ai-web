/**
 * 站内 AI 客服挂件 API
 * ==================
 * 对接后端 `/api/v1/support/*`。
 */

import { clearToken, getToken } from './auth'
import {
  ApiError,
  API_PREFIX,
  fetchWithAuth,
  redirectToLogin,
  requestJson,
  SSE_ACCEPT,
  toNumber,
} from './backend'
import { CHAT_ERROR_GENERIC, INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance } from '@/utils/balanceNotice'

export interface SupportFaqItem {
  id: number
  question: string
  answer: string
  keywords: string
  enabled: boolean
  sortOrder: number
}

export type SupportHumanStatus =
  | 'AI_ACTIVE'
  | 'QUEUED'
  | 'LIVE'
  | 'OFFLINE_PENDING'
  | 'CLOSED'

export interface SupportWidgetConfig {
  enabled: boolean
  online: boolean
  onlineMode: string
  homeTitle: string
  welcomeTitle: string
  welcomeDescription: string
  brandName: string
  brandColor: string
  agentSn: string
  chatPrologue: string
  agentName: string
  agentIconUrl: string
  faqs: SupportFaqItem[]
  /** 底部快捷 FAQ 条数；0 表示不展示；缺省按 3 */
  quickChipLimit?: number
  humanEnabled: boolean
  humanAvailable: boolean
  humanStatus: SupportHumanStatus | string
  nextOpenAt?: string | null
  queuePosition?: number | null
  humanOfflineMessage?: string | null
  statusMessage?: string | null
}

export interface SupportLiveRequestPayload {
  conversationId?: number | null
  pageUrl?: string
  reason?: string
}

export interface SupportLiveSession {
  sessionId: number
  conversationId: number
  humanStatus: SupportHumanStatus | string
  assigneeDisplayName?: string | null
  queuePosition?: number | null
  nextOpenAt?: string | null
  statusMessage?: string | null
  pageUrl?: string | null
  handoffReason?: string | null
  queuedAt?: string | null
  offlineAt?: string | null
  claimedAt?: string | null
  updatedAt?: string | null
}

/** @deprecated 兼容旧工单入口；用户主路径请用 requestSupportLive */
export interface SupportHandoffPayload {
  content: string
  contact?: string
  agentConversationId?: number | null
  pageUrl?: string
}

/** @deprecated */
export interface SupportHandoffReceipt {
  id: number
  createdAt: string
}

export function fetchSupportWidgetConfig(): Promise<SupportWidgetConfig> {
  return requestJson<SupportWidgetConfig>('/support/widget-config', {
    method: 'GET',
    redirectOnUnauthorized: false,
  })
}

export function requestSupportLive(
  payload: SupportLiveRequestPayload = {},
): Promise<SupportLiveSession> {
  return requestJson<SupportLiveSession>('/support/live/request', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function cancelSupportLive(): Promise<SupportLiveSession> {
  return requestJson<SupportLiveSession>('/support/live/cancel', {
    method: 'POST',
  })
}

export function fetchSupportLiveSession(): Promise<SupportLiveSession> {
  return requestJson<SupportLiveSession>('/support/live/session', {
    method: 'GET',
  })
}

export interface SupportLiveMessage {
  id: number
  role: string
  content: string
  visibility?: string | null
  staffKey?: string | null
  staffDisplayName?: string | null
  sequenceNo: number
  createdAt: string
}

export function fetchSupportLiveMessages(query: {
  afterId?: number | null
  limit?: number
} = {}): Promise<SupportLiveMessage[]> {
  const search = new URLSearchParams()
  if (query.afterId != null) search.set('afterId', String(query.afterId))
  if (query.limit != null) search.set('limit', String(query.limit))
  const suffix = search.toString() ? `?${search}` : ''
  return requestJson<SupportLiveMessage[]>(`/support/live/messages${suffix}`, {
    method: 'GET',
  })
}

export function postSupportLiveMessage(content: string): Promise<SupportLiveMessage> {
  return requestJson<SupportLiveMessage>('/support/live/messages', {
    method: 'POST',
    body: JSON.stringify({ content }),
  })
}

export type SupportLiveSseEventName =
  | 'heartbeat'
  | 'session.updated'
  | 'message.created'
  | 'session.claimed'
  | 'session.closed'
  | 'inbox.queued'
  | string

/**
 * 订阅用户侧人工客服 SSE。连接断开或 signal abort 后结束；调用方负责重连。
 */
export async function subscribeSupportLiveEvents(opts: {
  signal?: AbortSignal
  onEvent: (event: SupportLiveSseEventName, data: unknown) => void
}): Promise<void> {
  const res = await fetchWithAuth(`${API_PREFIX}/support/live/events`, {
    method: 'GET',
    headers: { Accept: SSE_ACCEPT },
    signal: opts.signal,
  })

  if (res.status === 401) {
    clearToken()
    redirectToLogin()
    throw new ApiError('登录已失效，请重新登录', 401, null, 'AUTH_EXPIRED')
  }
  if (!res.ok) {
    const text = await res.text()
    throw new ApiError(text || `请求失败 ${res.status}`, res.status)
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

/** @deprecated 兼容旧工单；挂件主路径已改为 requestSupportLive */
export function submitSupportHandoff(payload: SupportHandoffPayload): Promise<SupportHandoffReceipt> {
  return requestJson<SupportHandoffReceipt>('/support/handoff', {
    method: 'POST',
    body: JSON.stringify(payload),
    redirectOnUnauthorized: false,
  })
}

export interface SupportStreamMessage {
  role: 'user' | 'assistant' | 'system'
  content: string
}

export interface SupportStreamOptions {
  messages: SupportStreamMessage[]
  conversationId?: number | null
  title?: string
  model?: string
  signal?: AbortSignal
  onDelta?: (text: string) => void
  onThinking?: (text: string) => void
  onFailed?: (message: string) => void
}

export interface SupportStreamResult {
  conversationId?: number
  requestId?: string
  messageId?: number
  model?: string
}

export async function streamSupportChat(opts: SupportStreamOptions): Promise<SupportStreamResult> {
  const res = await fetchWithAuth(`${API_PREFIX}/support/chat/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: SSE_ACCEPT,
    },
    body: JSON.stringify({
      model: opts.model || undefined,
      messages: opts.messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      conversationId: opts.conversationId ?? null,
      title: opts.title,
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
      message = body?.message || text
      code = typeof body.code === 'string' && body.code.trim() ? body.code.trim() : null
    } catch {
      /* keep text */
    }
    const error = new ApiError(message || `请求失败 ${res.status}`, res.status, null, code)
    if (notifyIfInsufficientBalance(error)) {
      error.message = INSUFFICIENT_BALANCE_MESSAGE
    }
    throw error
  }

  if (!res.body) throw new Error('浏览器不支持流式响应')

  let created: SupportStreamResult = {}
  const reader = res.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let eventName = ''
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
            break
          }
          case 'message.delta': {
            if (typeof payload.content === 'string' && payload.content) {
              opts.onDelta?.(payload.content)
            }
            break
          }
          case 'message.thinking': {
            if (typeof payload.content === 'string' && payload.content) {
              opts.onThinking?.(payload.content)
            }
            break
          }
          case 'message.failed': {
            const message =
              typeof payload.message === 'string' && payload.message
                ? payload.message
                : CHAT_ERROR_GENERIC
            opts.onFailed?.(message)
            throw new ApiError(
              notifyIfInsufficientBalance(message) ? INSUFFICIENT_BALANCE_MESSAGE : message,
              502,
              null,
              null,
            )
          }
          case 'message.completed':
          case 'message.cancelled':
            break
          default:
            break
        }
      }
    }
    streamEnded = true
  } finally {
    if (!streamEnded) {
      try {
        await reader.cancel()
      } catch {
        /* ignore */
      }
    }
  }

  return created
}

export { getToken }
