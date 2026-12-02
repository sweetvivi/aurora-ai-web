import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  LAST_CHAT_CONVERSATION_KEY,
  chatHomeLocation,
  readLastChatConversationId,
  storeLastChatConversationId,
} from './chatNavigation'

describe('chatNavigation', () => {
  const store = new Map<string, string>()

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

  it('stores and reads last conversation id', () => {
    expect(readLastChatConversationId()).toBeNull()
    storeLastChatConversationId(42)
    expect(readLastChatConversationId()).toBe(42)
    storeLastChatConversationId(null)
    expect(readLastChatConversationId()).toBeNull()
  })

  it('ignores invalid ids', () => {
    store.set(LAST_CHAT_CONVERSATION_KEY, '0')
    expect(readLastChatConversationId()).toBeNull()
    store.set(LAST_CHAT_CONVERSATION_KEY, 'abc')
    expect(readLastChatConversationId()).toBeNull()
  })

  it('builds chat home location with conversation query when remembered', () => {
    expect(chatHomeLocation()).toEqual({ path: '/' })
    storeLastChatConversationId(7)
    expect(chatHomeLocation()).toEqual({ path: '/', query: { conversation: '7' } })
  })
})
