import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useShellTheme } from './useShellTheme'

const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, value)
    },
    removeItem: (key: string) => {
      store.delete(key)
    },
    clear: () => store.clear(),
  })
  const { setTheme } = useShellTheme()
  setTheme('dark')
  store.clear()
  setTheme('dark')
})

describe('useShellTheme', () => {
  it('defaults to dark (polar night)', () => {
    const { theme, isDark } = useShellTheme()
    expect(theme.value).toBe('dark')
    expect(isDark.value).toBe(true)
  })

  it('toggles and persists preference under chat_theme key', () => {
    const { theme, toggleTheme, isLight } = useShellTheme()
    toggleTheme()
    expect(theme.value).toBe('light')
    expect(isLight.value).toBe(true)
    expect(store.get('chat_theme')).toBe('light')
    toggleTheme()
    expect(theme.value).toBe('dark')
    expect(store.get('chat_theme')).toBe('dark')
  })
})
