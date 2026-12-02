import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  fetchAppConfig,
  type AppConfig,
  type BrandingLogoSlot,
  type NavigationSectionConfig,
} from '@/api/appConfig'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { LOGO as BUILTIN_LOGO } from '@/navigation/navData'

/** 全局应用状态（后续对话页可扩展） */
export const useAppStore = defineStore('app', () => {
  const title = ref(import.meta.env.VITE_APP_TITLE || 'Aurora AI')
  const config = ref<AppConfig | null>(null)
  const navigation = ref<Record<string, boolean>>({})
  const navigationSections = ref<NavigationSectionConfig[]>([])
  const navigationLoaded = ref(false)
  let navigationRequest: Promise<void> | null = null

  async function loadNavigationSettings(force = false) {
    if (!force && navigationLoaded.value) return
    if (!force && navigationRequest) return navigationRequest

    navigationRequest = (async () => {
      try {
        const current = await fetchAppConfig()
        config.value = current
        navigation.value = { ...(current.navigation || {}) }
        navigationSections.value = (current.navigationSections || []).map((section) => ({
          id: section.id,
          title: section.title,
          itemKeys: [...section.itemKeys],
        }))
      } catch {
        // 配置服务异常时保持全部入口可见，避免侧栏被误隐藏。
        navigation.value = {}
        navigationSections.value = []
      } finally {
        navigationLoaded.value = true
        navigationRequest = null
      }
    })()

    return navigationRequest
  }

  function isNavigationVisible(key: string) {
    return navigation.value[key] !== false
  }

  /**
   * 站点 Logo：位置专用 → 统一默认 → 内置图。
   * 配置未加载前返回内置图，load 完成后模板会随 config 刷新。
   */
  function logoUrl(slot: BrandingLogoSlot): string {
    const logos = config.value?.logos
    const own = logos?.[slot]?.trim()
    if (own) return resolveMediaUrl(own)
    if (slot !== 'default') {
      const fallback = logos?.default?.trim()
      if (fallback) return resolveMediaUrl(fallback)
    }
    return BUILTIN_LOGO
  }

  return {
    title,
    config,
    navigation,
    navigationSections,
    navigationLoaded,
    loadNavigationSettings,
    isNavigationVisible,
    logoUrl,
  }
})
