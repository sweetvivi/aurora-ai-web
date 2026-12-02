<script setup lang="ts">
/**
 * 助手气泡 Markdown 渲染：
 * - 按 src 隔离重算（历史消息内容不变时不再跟着流式帧重跑）
 * - 流式期间节流渲染（约 250ms），结束立即最终渲染
 * - 首次遇到公式时触发 KaTeX 按需加载，加载后再渲一次
 */
import { onUnmounted, ref, watch } from 'vue'
import { ensureKatex, isKatexReady, needsKatex, renderMarkdown } from '@/utils/markdown'

const props = withDefaults(
  defineProps<{
    src: string
    /** 流式输出中时节流 markdown 重算 */
    streaming?: boolean
  }>(),
  { streaming: false },
)

const THROTTLE_MS = 250

const html = ref('')
const displayedSrc = ref('')
let throttleTimer: ReturnType<typeof setTimeout> | null = null
let lastRenderAt = 0
let renderSeq = 0

function clearThrottle() {
  if (throttleTimer) {
    clearTimeout(throttleTimer)
    throttleTimer = null
  }
}

async function paint(src: string) {
  const seq = ++renderSeq
  displayedSrc.value = src
  html.value = renderMarkdown(src)
  if (!needsKatex(src) || isKatexReady()) return
  try {
    await ensureKatex()
  } catch {
    return
  }
  if (seq !== renderSeq || displayedSrc.value !== src) return
  html.value = renderMarkdown(src)
}

function schedule(src: string) {
  if (!props.streaming) {
    clearThrottle()
    lastRenderAt = Date.now()
    void paint(src)
    return
  }

  const now = Date.now()
  const wait = THROTTLE_MS - (now - lastRenderAt)
  if (wait <= 0) {
    clearThrottle()
    lastRenderAt = now
    void paint(src)
    return
  }
  if (throttleTimer) return
  throttleTimer = setTimeout(() => {
    throttleTimer = null
    lastRenderAt = Date.now()
    void paint(props.src)
  }, wait)
}

watch(
  () => [props.src, props.streaming] as const,
  ([src, streaming], prev) => {
    const wasStreaming = prev?.[1]
    // 流式结束：立刻最终渲染
    if (wasStreaming && !streaming) {
      clearThrottle()
      lastRenderAt = Date.now()
      void paint(src)
      return
    }
    schedule(src)
  },
  { immediate: true },
)

onUnmounted(() => {
  clearThrottle()
  renderSeq++
})
</script>

<template>
  <div v-html="html"></div>
</template>
