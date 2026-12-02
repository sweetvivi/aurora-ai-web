<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Copy, X } from 'lucide-vue-next'
import type { VideoCardItem } from '../types'
import VideoReferenceFrames from './VideoReferenceFrames.vue'

const props = defineProps<{
  item: VideoCardItem | null
  url: string
}>()

const emit = defineEmits<{
  close: []
  copy: [item: VideoCardItem]
}>()

const closeBtn = ref<HTMLButtonElement | null>(null)
const videoEl = ref<HTMLVideoElement | null>(null)

let scrollLockedEl: HTMLElement | null = null
let prevOverflow = ''

const hasFrames = computed(
  () =>
    Boolean(
      props.item?.referenceUrl ||
        props.item?.lastFrameUrl ||
        props.item?.referenceUrls?.length,
    ),
)

const framesTitle = computed(() => {
  const item = props.item
  if (!item) return '参考图'
  if (item.mode === 'reference2video' || item.referenceUrls?.length) return '参考图'
  if (item.lastFrameUrl) return '首尾帧'
  return '首帧'
})

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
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
  closeBtn.value?.focus()
  void videoEl.value?.play().catch(() => undefined)
}

function onClosed() {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
  videoEl.value?.pause()
}

watch(
  () => props.item,
  (item) => (item ? onOpened() : onClosed()),
)

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
})

function onBackdropClick(event: MouseEvent) {
  if (event.target === event.currentTarget) emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="item"
      class="smart-video-preview"
      role="dialog"
      aria-modal="true"
      aria-label="作品详情"
      @click="onBackdropClick"
    >
      <div class="video-preview-dialog">
        <button
          ref="closeBtn"
          type="button"
          class="video-preview-close"
          title="关闭（Esc）"
          aria-label="关闭预览"
          @click="emit('close')"
        >
          <X :size="16" :stroke-width="2.25" aria-hidden="true" />
        </button>

        <div class="video-preview-stage">
          <video
            ref="videoEl"
            class="video-preview-player"
            :src="url"
            controls
            autoplay
            playsinline
            preload="auto"
          ></video>
        </div>

        <div class="video-preview-foot">
          <div class="video-preview-meta">
            <section class="video-preview-block is-prompt">
              <div class="video-preview-block-head">
                <h4>制作提示词</h4>
                <button
                  v-if="item.prompt"
                  type="button"
                  class="video-preview-copy"
                  @click="emit('copy', item)"
                >
                  <Copy :size="13" :stroke-width="2" aria-hidden="true" />
                  复制
                </button>
              </div>
              <p class="video-preview-prompt">{{ item.prompt || '（无提示词）' }}</p>
            </section>

            <section v-if="hasFrames" class="video-preview-block is-frames">
              <div class="video-preview-block-head">
                <h4>{{ framesTitle }}</h4>
              </div>
              <VideoReferenceFrames
                compact
                :reference-url="item.referenceUrl"
                :last-frame-url="item.lastFrameUrl"
                :reference-urls="item.referenceUrls"
              />
            </section>
          </div>

          <div class="video-preview-actions">
            <button type="button" class="preview-btn is-muted" @click="emit('close')">关闭</button>
            <a
              v-if="url"
              class="preview-btn is-primary"
              :href="url"
              :download="`video-${item.taskId}.mp4`"
              rel="noopener"
            >
              下载高清视频
            </a>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
