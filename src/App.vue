<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import NotificationPriorityDialog from '@/views/notifications/NotificationPriorityDialog.vue'
import SessionPasswordDialog from '@/components/SessionPasswordDialog.vue'
import CanvasFrameHost from '@/components/layout/CanvasFrameHost.vue'
import ShellBackdrop from '@/components/layout/ShellBackdrop.vue'
import SupportLauncher from '@/components/support/SupportLauncher.vue'
import { chatHomeLocation } from '@/utils/chatNavigation'
import { INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { BALANCE_INSUFFICIENT_EVENT } from '@/utils/balanceNotice'

const route = useRoute()
const router = useRouter()
const isAuthPage = computed(() => route.path === '/login' || route.path === '/register')

/** 余额页（用户中心）承载充值入口，缺额时直接把用户送过去 */
const RECHARGE_PATH = '/user-center/balance'

const noticeActionStyle = [
  'margin-left:14px',
  'padding:0 0 0 12px',
  'border:0',
  'border-left:1px solid rgba(0,0,0,0.12)',
  'background:transparent',
  'color:#2563eb',
  'font:inherit',
  'font-weight:600',
  'cursor:pointer',
  'text-decoration:underline',
  'text-underline-offset:2px',
  'white-space:nowrap',
].join(';')

/**
 * 余额不足提示（接口层统一派发，见 `utils/balanceNotice.ts`）。
 *
 * 之所以在这里渲染、而不是各页面自己 ElMessage：调用点太分散，页面兜底文案会把
 * 「余额不足」覆盖成「生成失败」。这里给一次带「去充值」的明确提示，
 * 时长也放长（9s），让用户看清原因而不是等它一闪而过。
 */
function showInsufficientBalanceNotice() {
  const notice = ElMessage({
    type: 'warning',
    duration: 9000,
    showClose: true,
    customClass: 'balance-insufficient-notice',
    message: h('div', { style: 'display:flex;align-items:center;line-height:1.5' }, [
      h('span', null, INSUFFICIENT_BALANCE_MESSAGE),
      h(
        'button',
        {
          type: 'button',
          class: 'balance-insufficient-notice__action',
          style: noticeActionStyle,
          onClick: () => {
            notice.close()
            if (route.path !== RECHARGE_PATH) void router.push(RECHARGE_PATH)
          },
        },
        '去充值',
      ),
    ]),
  })
}

onMounted(() => {
  window.addEventListener(BALANCE_INSUFFICIENT_EVENT, showInsufficientBalanceNotice)
})

onBeforeUnmount(() => {
  window.removeEventListener(BALANCE_INSUFFICIENT_EVENT, showInsufficientBalanceNotice)
})

/**
 * 从 oademo 移植过来的栏目页（图片生成 / 智能修图）是独立路由，
 * 不套在对话页的侧边栏布局内，这里给它们补一个回到对话页的入口。
 * 注：栏目页已改为带侧栏的 ToolsShell 布局（meta.shell === 'tools'），
 * 此时侧栏本身就能返回对话页，无需再显示浮动按钮。
 */
const showBackHome = computed(
  () => route.meta.public === true && route.meta.shell !== 'tools' && !isAuthPage.value,
)

const showPriorityNotifications = computed(
  () => !isAuthPage.value && !route.matched.some((record) => record.meta.admin === true),
)
</script>

<template>
  <!-- 全站壳层背景：放在路由之外、DOM 最前，业务内容按原有层级绘制在它之上 -->
  <ShellBackdrop />
  <router-view v-slot="{ Component }">
    <KeepAlive include="ToolsShell">
      <component :is="Component" />
    </KeepAlive>
  </router-view>
  <!--
    AI 画布 iframe 常驻在路由之外：路由一离开就销毁 iframe 的话，画布里正在跑的
    视频任务会断在半途（详见组件注释）。这里只负责在 /canvas 时把它摆到占位上。
  -->
  <CanvasFrameHost />
  <SupportLauncher />
  <NotificationPriorityDialog v-if="showPriorityNotifications" />
  <SessionPasswordDialog />
  <button
    v-if="showBackHome"
    class="gt-back-home"
    type="button"
    @click="router.push(chatHomeLocation())"
  >
    <span aria-hidden="true">←</span> 返回对话
  </button>
</template>
