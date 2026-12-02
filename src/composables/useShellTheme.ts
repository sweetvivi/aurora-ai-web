/**
 * 全站壳主题（极夜 / 浅色）
 * ========================
 * 切换入口在模型对话顶栏；偏好写入 localStorage（`chat_theme`，保留历史 key）。
 * ToolsShell 与对话页共用，侧栏切走其它能力页也不丢主题。
 * 不挂全局 `html.dark`。默认极夜。
 */
import { computed, ref } from 'vue'

export type ShellTheme = 'dark' | 'light'

/** @deprecated 兼容旧名，等同 ShellTheme */
export type ChatTheme = ShellTheme

const STORAGE_KEY = 'chat_theme'

function readStoredTheme(): ShellTheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === 'light' || raw === 'dark') return raw
  } catch {
    /* ignore quota / private mode */
  }
  return 'dark'
}

const theme = ref<ShellTheme>(readStoredTheme())

function persist(next: ShellTheme) {
  theme.value = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* ignore */
  }
}

export function useShellTheme() {
  const isLight = computed(() => theme.value === 'light')
  const isDark = computed(() => theme.value === 'dark')

  function setTheme(next: ShellTheme) {
    persist(next)
  }

  function toggleTheme() {
    persist(theme.value === 'dark' ? 'light' : 'dark')
  }

  return {
    theme,
    isLight,
    isDark,
    setTheme,
    toggleTheme,
  }
}

/** @deprecated 使用 useShellTheme */
export const useChatTheme = useShellTheme
