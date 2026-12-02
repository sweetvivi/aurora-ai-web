/**
 * 对话「生成中」刷新后续跑（对齐 GPT / 绘画页 inflight）。
 *
 * <p>刷新会掐断浏览器 SSE，但服务端应继续生成并落库。前端用 sessionStorage 记住
 * conversationId，重开后轮询会话，直到出现本轮助手结果。</p>
 */

export interface ChatInflight {
  ownerId: string
  conversationId: number
  /** 本轮用户消息 id（message.created 带回）；用来判断助手是否已接在后面 */
  userMessageId: number
  requestId: string
  startedAt: number
}

const STORAGE_KEY = 'chat:inflight'

/** 改图/长文：留足排队 + 上游；超时后清掉骨架，结果仍可在历史里看到 */
export const CHAT_INFLIGHT_MAX_WAIT_MS = 10 * 60 * 1000

export const CHAT_INFLIGHT_POLL_MS = 1500

export function rememberChatInflight(info: ChatInflight) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(info))
  } catch {
    /* 隐私模式：退回刷新即丢展示，不影响服务端续跑 */
  }
}

export function forgetChatInflight() {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

export function readChatInflight(ownerId?: number | string | null): ChatInflight | null {
  let raw: string | null = null
  try {
    raw = sessionStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null

  let parsed: Partial<ChatInflight> | null = null
  try {
    parsed = JSON.parse(raw) as Partial<ChatInflight>
  } catch {
    forgetChatInflight()
    return null
  }

  const expectedOwner = ownerId == null ? null : String(ownerId)
  const conversationId = Number(parsed?.conversationId)
  const userMessageId = Number(parsed?.userMessageId)
  const startedAt = Number(parsed?.startedAt)
  const requestId = typeof parsed?.requestId === 'string' ? parsed.requestId : ''

  if (!expectedOwner || parsed?.ownerId !== expectedOwner) {
    forgetChatInflight()
    return null
  }
  if (
    !Number.isFinite(conversationId) ||
    conversationId <= 0 ||
    !Number.isFinite(userMessageId) ||
    userMessageId <= 0 ||
    !Number.isFinite(startedAt) ||
    !requestId
  ) {
    forgetChatInflight()
    return null
  }
  if (Date.now() - startedAt > CHAT_INFLIGHT_MAX_WAIT_MS) {
    forgetChatInflight()
    return null
  }

  return {
    ownerId: expectedOwner,
    conversationId,
    userMessageId,
    requestId,
    startedAt,
  }
}

/**
 * 本轮 user 之后是否已有助手消息。
 * 服务端只在整轮结束时才 append assistant，所以「出现助手气泡」= 生成已落库。
 */
export function inflightTurnSettled(
  messages: Array<{ id: number; role: string }>,
  userMessageId: number,
): boolean {
  const userIdx = messages.findIndex((m) => m.id === userMessageId && m.role === 'user')
  if (userIdx < 0) return false
  for (let i = userIdx + 1; i < messages.length; i++) {
    if (messages[i]!.role === 'assistant') return true
  }
  return false
}
