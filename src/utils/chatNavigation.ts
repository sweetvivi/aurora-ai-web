import type { RouteLocationRaw } from 'vue-router'

/** 上次停留的模型对话会话，离开再回来时恢复（对齐 ChatGPT / Claude）。 */
export const LAST_CHAT_CONVERSATION_KEY = 'boundary_chat_last_conversation_id'

export function readLastChatConversationId(): number | null {
  try {
    const raw = localStorage.getItem(LAST_CHAT_CONVERSATION_KEY)?.trim()
    if (!raw) return null
    const id = Number(raw)
    return Number.isInteger(id) && id > 0 ? id : null
  } catch {
    return null
  }
}

export function storeLastChatConversationId(id: number | null): void {
  try {
    if (id != null && id > 0) localStorage.setItem(LAST_CHAT_CONVERSATION_KEY, String(id))
    else localStorage.removeItem(LAST_CHAT_CONVERSATION_KEY)
  } catch {
    /* private mode / quota */
  }
}

/** 进入模型对话页：有上次会话则带上 `?conversation=`，否则进入空白新对话态。 */
export function chatHomeLocation(): RouteLocationRaw {
  const id = readLastChatConversationId()
  if (id != null) return { path: '/', query: { conversation: String(id) } }
  return { path: '/' }
}
