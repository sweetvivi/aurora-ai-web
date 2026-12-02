import { describe, expect, it } from 'vitest'
import {
  clearLegacySmartEditStorage,
  clearSmartEditStorage,
  LEGACY_SMART_EDIT_STORAGE_KEYS,
  smartEditStorageKeys,
} from './sessionStorage'

describe('smart-editing session storage', () => {
  it('scopes draft keys to the authenticated user', () => {
    expect(smartEditStorageKeys(42)).toEqual({
      messages: 'se:chat:messages:v2:42',
      images: 'se:canvas:images:v2:42',
      refs: 'se:chat:refs:v2:42',
    })
    expect(smartEditStorageKeys('user@example.com')?.messages).toContain('user%40example.com')
  })

  it('does not create a shared key for anonymous state', () => {
    expect(smartEditStorageKeys(null)).toBeNull()
    expect(smartEditStorageKeys('')).toBeNull()
  })

  it('clears legacy global keys without touching other storage', () => {
    const data = new Map<string, string>([
      ...LEGACY_SMART_EDIT_STORAGE_KEYS.map((key) => [key, 'old'] as const),
      ['unrelated', 'keep'],
    ])
    const storage = {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
      removeItem: (key: string) => data.delete(key),
      clear: () => data.clear(),
      key: (index: number) => [...data.keys()][index] ?? null,
      get length() {
        return data.size
      },
    } as Storage

    clearLegacySmartEditStorage(storage)

    expect(data.has('unrelated')).toBe(true)
    expect(LEGACY_SMART_EDIT_STORAGE_KEYS.every((key) => !data.has(key))).toBe(true)
  })

  it('clears only the selected user draft', () => {
    const keys = smartEditStorageKeys('u1')!
    const other = smartEditStorageKeys('u2')!
    const data = new Map<string, string>([
      [keys.messages, 'u1'],
      [keys.images, 'u1'],
      [keys.refs, 'u1'],
      [other.messages, 'u2'],
    ])
    const storage = { removeItem: (key: string) => data.delete(key) } as unknown as Storage

    clearSmartEditStorage(keys, storage)

    expect(data.has(keys.messages)).toBe(false)
    expect(data.has(keys.images)).toBe(false)
    expect(data.has(keys.refs)).toBe(false)
    expect(data.has(other.messages)).toBe(true)
  })
})
