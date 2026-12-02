/**
 * 智能体会话的「回来还能接着聊」记忆。
 *
 * 与 `chatNavigation.ts` 同一个思路，两个关键差别：
 * - **按 agentId 分桶**：站内有近 300 个角色智能体，各记各的，切角色不会互相覆盖；
 * - **key 带 userId**：共用一台机器换账号登录时，不会把上一个人的会话捞出来。
 *
 * 记忆只服务于「同一处入口的返回」：刷新、浏览器后退、从别的模块回来。它不改变入口语义 ——
 * 从侧栏进目录页仍然是目录页，由「继续上次对话」卡片决定要不要续上。
 */
export interface LastAgentChat {
  /** 归属用户，读取时校验，避免跨账号泄漏 */
  userId: number
  /** 智能体的数据库 id（用于按角色分桶） */
  agentId: number
  /** 路由参数里那个 ref（sn 或数字 id），回跳时直接塞回 URL */
  agentRef: string
  agentName: string
  conversationId: number
  /** 会话标题，目录页卡片上直接显示；拿不到时给「未命名对话」 */
  title: string
  /** 最后一次对话时间（ISO），卡片上显示相对时间 */
  at: string
}

const PER_AGENT_PREFIX = 'boundary_agent_last_conversation'

export const LAST_AGENT_CHAT_KEY = 'boundary_agent_last_chat'

function positiveInt(value: unknown): number | null {
  const id = Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

export function agentConversationKey(userId: number, agentId: number): string {
  return `${PER_AGENT_PREFIX}_${userId}_${agentId}`
}

/** 上次在这个智能体里打开的会话；没有记忆、或参数不可用时返回 null。 */
export function readLastAgentConversationId(
  userId?: number | null,
  agentId?: number | null,
): number | null {
  const uid = positiveInt(userId)
  const aid = positiveInt(agentId)
  if (uid == null || aid == null) return null
  try {
    return positiveInt(localStorage.getItem(agentConversationKey(uid, aid)))
  } catch {
    return null
  }
}

/** 传 null 表示清空（点过「新对话」时调用，否则会被永远拉回旧会话）。 */
export function storeLastAgentConversationId(
  userId: number,
  agentId: number,
  conversationId: number | null,
): void {
  try {
    const key = agentConversationKey(userId, agentId)
    if (conversationId != null && conversationId > 0) {
      localStorage.setItem(key, String(conversationId))
    } else {
      localStorage.removeItem(key)
    }
  } catch {
    /* private mode / quota */
  }
}

/**
 * 跨智能体的「最后一次对话」，目录页的继续卡片用它。
 *
 * <p>与上面的按角色分桶是两件事：卡片要回答「我上次跟哪个角色聊的」，
 * 分桶记忆只回答「回到这个角色时该打开哪条」。</p>
 */
export function readLastAgentChat(userId?: number | null): LastAgentChat | null {
  const uid = positiveInt(userId)
  if (uid == null) return null
  let parsed: unknown
  try {
    const raw = localStorage.getItem(LAST_AGENT_CHAT_KEY)
    if (!raw) return null
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const record = parsed as Partial<LastAgentChat>
  // 换账号后旧记录还躺在 localStorage 里，这里必须挡住
  if (positiveInt(record.userId) !== uid) return null
  const conversationId = positiveInt(record.conversationId)
  const agentId = positiveInt(record.agentId)
  if (conversationId == null || agentId == null) return null
  const agentRef = typeof record.agentRef === 'string' ? record.agentRef.trim() : ''
  if (!agentRef) return null
  return {
    userId: uid,
    agentId,
    agentRef,
    agentName: typeof record.agentName === 'string' && record.agentName ? record.agentName : '智能体',
    conversationId,
    title: typeof record.title === 'string' && record.title ? record.title : '未命名对话',
    at: typeof record.at === 'string' ? record.at : '',
  }
}

export function storeLastAgentChat(chat: LastAgentChat): void {
  try {
    localStorage.setItem(LAST_AGENT_CHAT_KEY, JSON.stringify(chat))
  } catch {
    /* private mode / quota */
  }
}

/** 会话已删除时把卡片一起收掉，避免留一个点了就报错的入口。 */
export function clearLastAgentChat(userId?: number | null): void {
  const uid = positiveInt(userId)
  try {
    if (uid == null) {
      localStorage.removeItem(LAST_AGENT_CHAT_KEY)
      return
    }
    if (positiveInt(readLastAgentChat(uid)?.userId) === uid) {
      localStorage.removeItem(LAST_AGENT_CHAT_KEY)
    }
  } catch {
    /* ignore */
  }
}
