import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  forgetChatInflight,
  inflightTurnSettled,
  readChatInflight,
  rememberChatInflight,
} from './chatInflight'

const KEY = 'chat:inflight'
const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v)
    },
    removeItem: (k: string) => {
      store.delete(k)
    },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('chatInflight', () => {
  it('remembers and reads a matching owner snapshot', () => {
    rememberChatInflight({
      ownerId: '9',
      conversationId: 42,
      userMessageId: 100,
      requestId: 'req-1',
      startedAt: Date.now(),
    })
    expect(readChatInflight(9)?.conversationId).toBe(42)
    expect(readChatInflight('9')?.userMessageId).toBe(100)
  })

  it('forgets on owner mismatch or invalid payload', () => {
    rememberChatInflight({
      ownerId: '1',
      conversationId: 2,
      userMessageId: 3,
      requestId: 'r',
      startedAt: Date.now(),
    })
    expect(readChatInflight(2)).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('forgetChatInflight clears storage', () => {
    rememberChatInflight({
      ownerId: '1',
      conversationId: 2,
      userMessageId: 3,
      requestId: 'r',
      startedAt: Date.now(),
    })
    forgetChatInflight()
    expect(readChatInflight(1)).toBeNull()
  })
})

describe('inflightTurnSettled', () => {
  it('is true only when an assistant follows the user turn', () => {
    const messages = [
      { id: 1, role: 'user' },
      { id: 2, role: 'assistant' },
    ]
    expect(inflightTurnSettled(messages, 1)).toBe(true)
    expect(inflightTurnSettled([{ id: 1, role: 'user' }], 1)).toBe(false)
    expect(inflightTurnSettled(messages, 99)).toBe(false)
  })
})
