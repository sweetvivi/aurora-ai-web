<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Trash2 } from 'lucide-vue-next'

const props = defineProps<{
  open: boolean
  message: string
  confirmText?: string
  cancelText?: string
  danger?: boolean
  busy?: boolean
}>()

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()

const confirmBtn = ref<HTMLButtonElement | null>(null)
let scrollLockedEl: HTMLElement | null = null
let prevOverflow = ''

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
  }
}

function lockScroll() {
  const target = document.querySelector<HTMLElement>('.tools-main') ?? document.body
  scrollLockedEl = target
  prevOverflow = target.style.overflow
  target.style.overflow = 'hidden'
}

function unlockScroll() {
  if (scrollLockedEl) {
    scrollLockedEl.style.overflow = prevOverflow
    scrollLockedEl = null
  }
}

async function onOpened() {
  document.addEventListener('keydown', onKeydown)
  lockScroll()
  await nextTick()
  confirmBtn.value?.focus()
}

function onClosed() {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
}

watch(
  () => props.open,
  (open) => (open ? void onOpened() : onClosed()),
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
})

function onBackdropClick(event: MouseEvent) {
  if (event.target === event.currentTarget) emit('cancel')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="smart-video-confirm"
      role="dialog"
      aria-modal="true"
      :aria-label="message"
      @click="onBackdropClick"
    >
      <div class="video-confirm-dialog">
        <div class="video-confirm-icon" :class="{ 'is-danger': danger !== false }">
          <Trash2 :size="22" :stroke-width="1.75" aria-hidden="true" />
        </div>
        <p>{{ message }}</p>
        <div class="video-confirm-actions">
          <button
            type="button"
            class="video-confirm-btn is-muted"
            :disabled="busy"
            @click="emit('cancel')"
          >
            {{ cancelText || '取消' }}
          </button>
          <button
            ref="confirmBtn"
            type="button"
            class="video-confirm-btn"
            :class="danger === false ? 'is-primary' : 'is-danger'"
            :disabled="busy"
            @click="emit('confirm')"
          >
            {{ confirmText || '删除' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
