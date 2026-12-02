<script setup lang="ts">
/**
 * 客服面板宿主
 * ============
 *
 * 只负责挂载 SupportWidget 并维护面板开关，**不再渲染右下角悬浮按钮**：
 * 那个按钮 fixed 在 right/bottom 24px，会盖住各页面右下角的操作区
 * （意见反馈页的提交按钮就被挡过）。现在唯一入口是意见反馈页侧栏的
 * 「联系我们」卡片，见 `views/feedback/FeedbackView.vue`。
 *
 * 面板仍在这里全局挂载，所以从反馈页拉起后切到别的页面也不会闪断。
 */
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import SupportWidget from './SupportWidget.vue'
import type { SupportWidgetConfig } from '@/api/support'
import { useSupportPanel } from '@/composables/useSupportPanel'

const route = useRoute()
const { panelOpen } = useSupportPanel()
const unreadCount = ref(0)

/** 管理端与登录/注册页不挂客服面板 */
const routeOk = computed(() => {
  if (route.path.startsWith('/admin')) return false
  if (route.path === '/login' || route.path === '/register') return false
  return true
})

function onConfig(next: SupportWidgetConfig | null) {
  if (next && !next.enabled) panelOpen.value = false
}
</script>

<template>
  <SupportWidget
    v-if="routeOk"
    v-model:open="panelOpen"
    v-model:unread-count="unreadCount"
    @config="onConfig"
  />
</template>
