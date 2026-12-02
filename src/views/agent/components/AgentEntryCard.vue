<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 顶部「创建智能体」入口大卡：左侧提示词示意，右侧卖点与 CTA。
 *
 * <p>原先并排的第二张「创建多智能体蜂群」是未上线的占位，
 * 已换成真正可用的「继续对话」卡（见 `AgentResumeCard.vue`），
 * 那张卡的流程图示意与 disabled 态一并移除。</p>
 */
defineProps<{
  title: string
  desc: string
  /** 勾选式卖点 */
  features?: string[]
  ctaLabel: string
}>()

const emit = defineEmits<{
  cta: []
}>()

const promptPreview = '帮我规划一个一周的健身训练计划'
const typedPrompt = ref('')
const isTyping = ref(false)
let typingTimer: ReturnType<typeof setInterval> | undefined
let motionQuery: MediaQueryList | undefined

function startTyping() {
  if (motionQuery?.matches) {
    typedPrompt.value = promptPreview
    return
  }

  isTyping.value = true
  let index = 0
  typingTimer = setInterval(() => {
    index += 1
    typedPrompt.value = promptPreview.slice(0, index)
    if (index >= promptPreview.length && typingTimer) {
      clearInterval(typingTimer)
      typingTimer = undefined
      isTyping.value = false
    }
  }, 95)
}

function handleMotionChange(event: MediaQueryListEvent) {
  if (!event.matches) return
  if (typingTimer) clearInterval(typingTimer)
  typingTimer = undefined
  typedPrompt.value = promptPreview
  isTyping.value = false
}

onMounted(() => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  motionQuery.addEventListener('change', handleMotionChange)
  startTyping()
})

onBeforeUnmount(() => {
  if (typingTimer) clearInterval(typingTimer)
  motionQuery?.removeEventListener('change', handleMotionChange)
})
</script>

<template>
  <div
    class="bg-white rounded-2xl border border-gray-100 p-7 flex items-center justify-between shadow-[0_2px_12px_-4px_rgba(0,0,0,0.03)] card-hover"
  >
    <!-- 左侧模拟 UI 示意图 -->
    <div
      class="w-56 h-36 rounded-xl bg-[#e0f2fe]/60 border border-blue-100 p-3 flex flex-col justify-between flex-shrink-0 shadow-inner"
    >
      <div class="bg-white rounded-lg p-2.5 shadow-xs border border-blue-50/60">
        <div class="text-[11px] text-gray-400 font-medium scale-90 origin-left">
          智能体提示词 (Prompt)
        </div>
        <div class="agent-prompt-preview mt-2.5" aria-label="提示词示例">
          <span aria-hidden="true">{{ typedPrompt }}</span>
          <span v-if="isTyping" class="agent-prompt-caret" aria-hidden="true"></span>
        </div>
      </div>
      <button
        class="w-full py-1.5 bg-sky-400 text-white rounded-md text-[11px] font-medium flex items-center justify-center space-x-1 shadow-xs"
        type="button"
      >
        <i class="ri-magic-line text-sm"></i>
        <span>AI优化提示词</span>
      </button>
    </div>

    <!-- 右侧文字与按钮 -->
    <div class="flex-1 pl-7 flex flex-col justify-between h-36">
      <div>
        <h2 class="text-lg font-bold text-gray-900 mb-1.5">{{ title }}</h2>
        <p class="text-sm text-gray-400 mb-3">{{ desc }}</p>
        <div v-if="features?.length" class="flex items-center space-x-4 text-sm text-gray-600">
          <div v-for="feature in features" :key="feature" class="flex items-center space-x-1">
            <i class="ri-check-line text-emerald-500 font-bold"></i>
            <span class="text-xs">{{ feature }}</span>
          </div>
        </div>
      </div>
      <div>
        <button
          class="bg-[#00b96b] hover:bg-emerald-600 text-white px-6 py-2.5 rounded-lg text-sm font-medium flex items-center space-x-1.5 transition shadow-xs"
          type="button"
          @click="emit('cta')"
        >
          <i class="ri-add-line text-base font-bold"></i>
          <span>{{ ctaLabel }}</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.agent-prompt-preview {
  min-height: 54px;
  color: #64748b;
  font-size: 11px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.agent-prompt-caret {
  display: inline-block;
  width: 1px;
  height: 12px;
  margin-left: 2px;
  vertical-align: -2px;
  background: #00b96b;
  animation: prompt-caret-blink 0.9s step-end infinite;
}

@keyframes prompt-caret-blink {
  50% {
    opacity: 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-prompt-caret {
    animation: none;
  }
}
</style>
