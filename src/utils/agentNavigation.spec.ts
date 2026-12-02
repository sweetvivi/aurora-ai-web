import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LAST_AGENT_CHAT_KEY,
  agentConversationKey,
  clearLastAgentChat,
  readLastAgentChat,
  readLastAgentConversationId,
  storeLastAgentChat,
  storeLastAgentConversationId,
  type LastAgentChat,
} from './agentNavigation'

describe('agentNavigation', () => {
  const store = new Map<string, string>()

  const record = (overrides: Partial<LastAgentChat> = {}): LastAgentChat => ({
    userId: 1,
    agentId: 137,
    agentRef: 'super-agent',
    agentName: '超级智能体',
    conversationId: 5,
    title: '帮我写个方案',
    at: '2026-10-30T06:00:00.000Z',
    ...overrides,
  })

  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    })
  })

  it('按智能体分桶，互不覆盖', () => {
    expect(readLastAgentConversationId(1, 137)).toBeNull()
    storeLastAgentConversationId(1, 137, 5)
    storeLastAgentConversationId(1, 200, 9)
    expect(readLastAgentConversationId(1, 137)).toBe(5)
    expect(readLastAgentConversationId(1, 200)).toBe(9)
    // 换账号读同一角色：不能看到别人的会话
    expect(readLastAgentConversationId(2, 137)).toBeNull()
  })

  it('传 null 清空记忆（点过「新对话」）', () => {
    storeLastAgentConversationId(1, 137, 5)
    storeLastAgentConversationId(1, 137, null)
    expect(readLastAgentConversationId(1, 137)).toBeNull()
  })

  it('忽略非法 id 与缺失参数', () => {
    store.set(agentConversationKey(1, 137), 'abc')
    expect(readLastAgentConversationId(1, 137)).toBeNull()
    store.set(agentConversationKey(1, 137), '0')
    expect(readLastAgentConversationId(1, 137)).toBeNull()
    expect(readLastAgentConversationId(null, 137)).toBeNull()
    expect(readLastAgentConversationId(1, undefined)).toBeNull()
  })

  it('记住跨智能体的最后一次对话', () => {
    storeLastAgentChat(record())
    expect(readLastAgentChat(1)?.conversationId).toBe(5)
    expect(readLastAgentChat(1)?.agentRef).toBe('super-agent')
  })

  it('换账号时读不到上一个人的记录', () => {
    storeLastAgentChat(record())
    expect(readLastAgentChat(2)).toBeNull()
  })

  it('脏数据不抛错，当作没有记录', () => {
    store.set(LAST_AGENT_CHAT_KEY, '{not json')
    expect(readLastAgentChat(1)).toBeNull()
    store.set(LAST_AGENT_CHAT_KEY, JSON.stringify({ userId: 1, agentId: 137 }))
    expect(readLastAgentChat(1)).toBeNull()
    store.set(LAST_AGENT_CHAT_KEY, JSON.stringify(record({ agentRef: '  ' })))
    expect(readLastAgentChat(1)).toBeNull()
  })

  it('清除时只删自己的记录', () => {
    storeLastAgentChat(record())
    clearLastAgentChat(2)
    expect(readLastAgentChat(1)).not.toBeNull()
    clearLastAgentChat(1)
    expect(readLastAgentChat(1)).toBeNull()
  })
})
