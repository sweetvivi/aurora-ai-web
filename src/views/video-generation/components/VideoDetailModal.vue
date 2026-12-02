<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { Copy, RotateCw, Trash2, X } from 'lucide-vue-next'
import { isContentModerationError } from '@/utils/backendError'
import { VIDEO_MODE_LABELS, durationLabel, resolutionLabel, statusLabel, type VideoCardItem } from '../types'
import VideoReferenceFrames from './VideoReferenceFrames.vue'

const props = defineProps<{
  item: VideoCardItem | null
}>()

const emit = defineEmits<{
  close: []
  copy: [item: VideoCardItem]
  retry: [item: VideoCardItem]
  remove: [item: VideoCardItem]
}>()

const closeBtn = ref<HTMLButtonElement | null>(null)
const promptEl = ref<HTMLElement | null>(null)
const promptExpanded = ref(false)
const promptNeedsToggle = ref(false)
let scrollLockedEl: HTMLElement | null = null
let prevOverflow = ''

/** 折叠态约 7 行；展开后仍限高，避免把参考图顶出视口 */
const PROMPT_COLLAPSE_MAX_PX = 168

const modeLabel = computed(() => {
  const mode = props.item?.mode
  return mode ? VIDEO_MODE_LABELS[mode] : ''
})

const metaChips = computed(() => {
  const item = props.item
  if (!item) return [] as string[]
  return [
    modeLabel.value,
    item.modelLabel,
    item.aspectRatio,
    item.resolution ? resolutionLabel(item.resolution) : '',
    item.duration != null ? durationLabel(item.duration) : '',
  ].filter(Boolean)
})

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

const detailTitle = computed(() => {
  const item = props.item
  if (!item) return ''
  if (
    (item.status === 'failed' || item.status === 'cancelled') &&
    isContentModerationError(item.error || '')
  ) {
    return '内容未通过审核'
  }
  return statusLabel(item.status)
})

async function measurePromptOverflow() {
  await nextTick()
  const el = promptEl.value
  if (!el || !props.item?.prompt) {
    promptNeedsToggle.value = false
    return
  }
  promptNeedsToggle.value = el.scrollHeight > PROMPT_COLLAPSE_MAX_PX + 8
}

function togglePromptExpanded() {
  promptExpanded.value = !promptExpanded.value
}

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
}

function onClosed() {
  document.removeEventListener('keydown', onKeydown)
  unlockScroll()
}

watch(
  () => props.item,
  (item) => {
    promptExpanded.value = false
    if (item) {
      void onOpened()
      void measurePromptOverflow()
    } else {
      onClosed()
      promptNeedsToggle.value = false
    }
  },
)

watch(
  () => props.item?.prompt,
  () => {
    promptExpanded.value = false
    void measurePromptOverflow()
  },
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
      class="smart-video-detail"
      role="dialog"
      aria-modal="true"
      aria-label="作品详情"
      @click="onBackdropClick"
    >
      <div class="video-detail-dialog">
        <header class="video-detail-head">
          <div>
            <p class="video-detail-kicker">作品详情</p>
            <h3>{{ detailTitle }}</h3>
          </div>
          <button
            ref="closeBtn"
            type="button"
            class="video-detail-close"
            title="关闭（Esc）"
            aria-label="关闭详情"
            @click="emit('close')"
          >
            <X :size="16" :stroke-width="2.25" aria-hidden="true" />
          </button>
        </header>

        <div class="video-detail-body">
          <div v-if="metaChips.length" class="video-detail-chips">
            <span v-for="chip in metaChips" :key="chip" class="video-detail-chip">{{ chip }}</span>
            <span class="video-detail-chip is-muted">{{ item.ageText }}</span>
          </div>

          <section class="video-detail-section">
            <div class="video-detail-section-head">
              <h4>制作提示词</h4>
              <div class="video-detail-section-actions">
                <button
                  v-if="promptNeedsToggle"
                  type="button"
                  class="video-detail-ghost"
                  :aria-expanded="promptExpanded"
                  @click="togglePromptExpanded"
                >
                  {{ promptExpanded ? '收起' : '展开全文' }}
                </button>
                <button
                  v-if="item.prompt"
                  type="button"
                  class="video-detail-ghost"
                  @click="emit('copy', item)"
                >
                  <Copy :size="13" :stroke-width="2" aria-hidden="true" />
                  复制
                </button>
              </div>
            </div>
            <div
              class="video-detail-prompt-wrap"
              :class="{ 'is-expanded': promptExpanded, 'is-clamped': promptNeedsToggle && !promptExpanded }"
            >
              <p ref="promptEl" class="video-detail-prompt">{{ item.prompt || '（无提示词）' }}</p>
            </div>
          </section>

          <section v-if="hasFrames" class="video-detail-section">
            <div class="video-detail-section-head">
              <h4>{{ framesTitle }}</h4>
            </div>
            <VideoReferenceFrames
              :reference-url="item.referenceUrl"
              :last-frame-url="item.lastFrameUrl"
              :reference-urls="item.referenceUrls"
            />
          </section>

          <section v-else class="video-detail-section">
            <div class="video-detail-section-head">
              <h4>参考图 / 首帧</h4>
            </div>
            <p class="video-detail-empty">本次未使用图片</p>
          </section>

          <section v-if="item.error" class="video-detail-section">
            <div class="video-detail-section-head">
              <h4>失败说明</h4>
            </div>
            <p class="video-detail-error">{{ item.error }}</p>
            <!-- 失败任务由上游结算退回预扣额度；不写清楚，用户只看到「失败 + 扣费」 -->
            <p v-if="item.status === 'failed'" class="video-detail-refund">
              本次预扣额度已自动退回，可在「个人中心 → 余额」的账户流水里核对退款记录
            </p>
          </section>
        </div>

        <footer class="video-detail-actions">
          <button
            v-if="item.canDelete"
            type="button"
            class="preview-btn is-danger"
            @click="emit('remove', item)"
          >
            <Trash2 :size="14" :stroke-width="2" aria-hidden="true" />
            删除
          </button>
          <div class="video-detail-actions-end">
            <button type="button" class="preview-btn is-muted" @click="emit('close')">关闭</button>
            <button
              v-if="item.canRetry || item.status === 'succeeded'"
              type="button"
              class="preview-btn is-primary"
              @click="emit('retry', item)"
            >
              <RotateCw :size="14" :stroke-width="2" aria-hidden="true" />
              同款创作
            </button>
          </div>
        </footer>
      </div>
    </div>
  </Teleport>
</template>
