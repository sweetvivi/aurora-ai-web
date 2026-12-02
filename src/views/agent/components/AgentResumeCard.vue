<script setup lang="ts">
/**
 * 顶部「继续对话」大卡（原「创建多智能体蜂群」占位的位置）。
 *
 * 三种形态，同一个外壳，保证和左侧「创建智能体」卡等高、同风格：
 * - loading：本机没有记忆、正在问服务端要最近一条时，先给骨架，避免先闪「空态」再跳成会话；
 * - chat 有值：显示上次跟哪个角色聊到哪，整卡可点，一次回到那条会话；
 * - chat 为空：第一次使用（或确实没有历史），引导去开第一段对话。
 *
 * 整卡是 button、底部 CTA 是 span —— 卡面本身就是最大的热区，
 * 里面不能再嵌 button（HTML 不允许嵌套交互元素）。
 */
import type { LastAgentChat } from '@/utils/agentNavigation'

const props = defineProps<{
  loading?: boolean
  chat?: LastAgentChat | null
  /** 时间文案由父组件格式化（它已经有一份 shortTime） */
  timeText?: string
}>()

const emit = defineEmits<{
  continue: []
  start: []
}>()

function activate() {
  if (props.loading) return
  if (props.chat) emit('continue')
  else emit('start')
}
</script>

<template>
  <button
    class="resume-card group flex flex-col justify-between bg-white rounded-2xl border border-gray-100 p-7 text-left shadow-[0_2px_12px_-4px_rgba(0,0,0,0.03)] card-hover"
    type="button"
    :disabled="loading"
    @click="activate"
  >
    <!-- 骨架：本机无记忆、正在确认服务端有没有可续的会话 -->
    <div v-if="loading" class="w-full animate-pulse">
      <div class="h-3 w-24 rounded bg-gray-100"></div>
      <div class="mt-4 h-4 w-3/4 rounded bg-gray-100"></div>
      <div class="mt-3 h-3 w-1/2 rounded bg-gray-100"></div>
      <div class="mt-8 h-9 w-28 rounded-lg bg-gray-100"></div>
    </div>

    <template v-else-if="chat">
      <div class="w-full">
        <div class="flex items-center space-x-1.5 text-xs font-semibold text-[#00b96b]">
          <i class="ri-history-line text-sm" aria-hidden="true"></i>
          <span>继续上次对话</span>
        </div>
        <h2 class="mt-2 truncate text-lg font-bold text-gray-900">
          {{ chat.title }}
        </h2>
        <p class="mt-1.5 text-sm text-gray-400">
          与 {{ chat.agentName }}<template v-if="timeText"> · {{ timeText }}</template>
        </p>
      </div>
      <div>
        <span
          class="inline-flex items-center space-x-1.5 rounded-lg bg-[#00b96b] px-6 py-2.5 text-sm font-medium text-white shadow-xs transition group-hover:bg-emerald-600"
        >
          <i class="ri-arrow-right-line text-base" aria-hidden="true"></i>
          <span>继续对话</span>
        </span>
      </div>
    </template>

    <template v-else>
      <div class="w-full">
        <div class="flex items-center space-x-1.5 text-xs font-semibold text-gray-400">
          <i class="ri-chat-smile-2-line text-sm" aria-hidden="true"></i>
          <span>从第一句话开始</span>
        </div>
        <h2 class="mt-2 text-lg font-bold text-gray-900">还没有对话记录</h2>
        <p class="mt-1.5 text-sm text-gray-400">
          挑一个角色聊聊，或直接找超级智能体 —— 之后的对话都会出现在这里，随时接着继续。
        </p>
      </div>
      <div>
        <span
          class="inline-flex items-center space-x-1.5 rounded-lg border border-[#00b96b] px-6 py-2.5 text-sm font-medium text-[#00b96b] transition group-hover:bg-[#eaf9f1]"
        >
          <i class="ri-message-3-line text-base" aria-hidden="true"></i>
          <span>开始对话</span>
        </span>
      </div>
    </template>
  </button>
</template>

<style scoped>
/* 与左侧「创建智能体」卡等高：示意图 144 + 上下 padding 56 */
.resume-card {
  min-height: 200px;
}

.resume-card:disabled {
  cursor: default;
}
</style>
