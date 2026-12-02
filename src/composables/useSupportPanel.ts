import { ref } from 'vue'

/**
 * 客服面板开关（模块级单例）
 * ========================
 *
 * 面板本体仍挂在 App.vue（SupportLauncher 承载），但入口不再固定在右下角悬浮：
 * 悬浮按钮会盖住页面右下角的操作区，所以改为只在「意见反馈」页的侧栏卡片里露出，
 * 由该卡片调用 `openSupportPanel()` 拉起面板。
 */
const panelOpen = ref(false)

export function useSupportPanel() {
  return {
    panelOpen,
    openSupportPanel() {
      panelOpen.value = true
    },
    closeSupportPanel() {
      panelOpen.value = false
    },
  }
}
