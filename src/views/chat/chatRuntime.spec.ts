import { describe, expect, it, beforeEach } from 'vitest'
import {
  bagOf,
  chatView,
  isViewingSession,
  messageBags,
  nextLocalMessageId,
  resetChatRuntime,
  setChatViewAlive,
  setChatViewSessionId,
} from './chatRuntime'

describe('chatRuntime', () => {
  beforeEach(() => {
    resetChatRuntime()
  })

  it('切走后 isViewingSession 为 false，即使 sessionId 仍指向该会话', () => {
    setChatViewSessionId(42)
    setChatViewAlive(true)
    expect(isViewingSession(42)).toBe(true)

    setChatViewAlive(false)
    expect(isViewingSession(42)).toBe(false)
  })

  it('看着别的会话时不算 viewing', () => {
    setChatViewAlive(true)
    setChatViewSessionId(1)
    expect(isViewingSession(2)).toBe(false)
  })

  it('messageBags 跨调用保持同一 Map', () => {
    bagOf(9).push({
      id: -1,
      role: 'assistant',
      content: '',
      status: 'generating',
    })
    expect(messageBags.get(9)?.[0]?.status).toBe('generating')
    expect(nextLocalMessageId()).toBeLessThan(0)
  })

  it('resetChatRuntime 清空缓存与视图标记', () => {
    setChatViewAlive(true)
    setChatViewSessionId(3)
    bagOf(3).push({ id: 1, role: 'user', content: 'hi' })
    resetChatRuntime()
    expect(chatView.alive).toBe(false)
    expect(chatView.sessionId).toBeNull()
    expect(messageBags.size).toBe(0)
  })
})
