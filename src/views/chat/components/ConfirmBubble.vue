<script setup lang="ts">
import { nextTick, onMounted, onUnmounted, ref } from 'vue'

defineProps<{
  text: string
  confirmText?: string
  cancelText?: string
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const root = ref<HTMLElement | null>(null)
/** 默认向上；靠近滚动容器顶部时改为向下，避免被 overflow 裁切 */
const placement = ref<'above' | 'below'>('above')

function findClipParent(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement
  while (p) {
    const { overflowY } = getComputedStyle(p)
    if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'hidden') return p
    p = p.parentElement
  }
  return null
}

function adjustPlacement() {
  const el = root.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const clip = findClipParent(el)
  const topBound = clip ? clip.getBoundingClientRect().top : 0
  if (rect.top < topBound + 4) {
    placement.value = 'below'
  }
}

function onDocPointer(e: MouseEvent | TouchEvent) {
  const el = root.value
  if (!el) return
  const t = e.target
  if (t instanceof Node && !el.contains(t)) {
    emit('cancel')
  }
}

onMounted(() => {
  nextTick(() => {
    adjustPlacement()
    document.addEventListener('mousedown', onDocPointer, true)
    document.addEventListener('touchstart', onDocPointer, true)
  })
})

onUnmounted(() => {
  document.removeEventListener('mousedown', onDocPointer, true)
  document.removeEventListener('touchstart', onDocPointer, true)
})
</script>

<template>
  <div
    ref="root"
    class="confirm-bubble"
    :class="{ 'confirm-bubble--below': placement === 'below' }"
    role="dialog"
    @click.stop
  >
    <p class="confirm-bubble-text">{{ text }}</p>
    <div class="confirm-bubble-actions">
      <button class="confirm-bubble-cancel" type="button" @click="emit('cancel')">
        {{ cancelText || '取消' }}
      </button>
      <button class="confirm-bubble-ok" type="button" @click="emit('confirm')">
        {{ confirmText || '删除' }}
      </button>
    </div>
  </div>
</template>
