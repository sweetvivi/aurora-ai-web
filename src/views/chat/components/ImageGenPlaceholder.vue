<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { DEFAULT_IMAGE_SIZE } from '../data'

const props = withDefaults(
  defineProps<{
    size?: string
    /** 本次要出的张数：占位按张数铺开，出图后原地替换，不会整行重排 */
    count?: number
    label?: string
    /** 超时提示阈值（秒） */
    slowAfterSec?: number
  }>(),
  {
    size: DEFAULT_IMAGE_SIZE,
    count: 1,
    label: 'AI 正在绘制',
    slowAfterSec: 30,
  },
)

const elapsed = ref(0)
let timer: ReturnType<typeof setInterval> | null = null

/** 最多 4 张，和后端 generate_image 的上限保持一致 */
const tiles = computed(() => Math.min(4, Math.max(1, Math.round(props.count || 1))))

const aspectRatio = computed(() => {
  const m = /^(\d+)\s*x\s*(\d+)$/i.exec(props.size || '')
  if (!m) return '1 / 1'
  return `${Number(m[1])} / ${Number(m[2])}`
})

const slow = computed(() => elapsed.value >= (props.slowAfterSec || 30))

onMounted(() => {
  timer = setInterval(() => {
    elapsed.value += 1
  }, 1000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<template>
  <div class="img-gen-phs" role="status" aria-live="polite">
    <div
      v-for="n in tiles"
      :key="n"
      class="img-gen-ph"
      :style="{ aspectRatio }"
      :aria-label="`第 ${n} 张，${label}`"
    >
      <div class="img-gen-ph-shimmer" aria-hidden="true"></div>
      <div v-if="n === 1" class="img-gen-ph-label">
        <i class="ri-loader-4-line app-spin-icon" aria-hidden="true"></i>
        <span>{{ label }}</span>
      </div>
      <span v-else class="img-gen-ph-index" aria-hidden="true">{{ n }}/{{ tiles }}</span>
    </div>
    <p v-if="slow" class="img-gen-ph-slow">仍在生成，可继续等待或停止</p>
  </div>
</template>
