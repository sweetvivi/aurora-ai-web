<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch } from 'vue'
import {
  Coins,
  Copy,
  Download,
  FileText,
  Play,
  RotateCw,
  ShieldHalf,
  Trash2,
  TriangleAlert,
  WandSparkles,
  Zap,
  } from 'lucide-vue-next'
import { statusLabel,
  type VideoCardItem } from '../types'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { cancelVideoTask } from '@/api/video'
import { authHeaders } from '@/api/backend'
import { isContentModerationError,
  toUserFacingError,
  toUserMessage,
} from '@/utils/backendError'

const props = defineProps<{
  item: VideoCardItem
}>()

const emit = defineEmits<{
  copy: [item: VideoCardItem]
  retry: [item: VideoCardItem]
  cancel: [item: VideoCardItem]
  remove: [item: VideoCardItem]
  preview: [item: VideoCardItem, url: string]
  detail: [item: VideoCardItem]
}>()

const message = useMessage()
const { requireLogin } = useLoginGate()
const video = ref<HTMLVideoElement | null>(null)
const displayUrl = ref('')
const loadError = ref('')
const metaText = ref('')
let objectUrl = ''

function formatDuration(total: number) {
  const seconds = Math.max(0, Math.round(total))
  const minutes = Math.floor(seconds / 60)
  return `${String(minutes).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

function onLoadedMeta() {
  const element = video.value
  if (!element) return
  const height = element.videoHeight || 0
  const quality =
    height >= 2000 ? '4K' : height >= 1000 ? '1080p' : height >= 700 ? '720p' : height ? `${height}p` : ''
  const duration = Number.isFinite(element.duration) ? formatDuration(element.duration) : ''
  metaText.value = [duration, quality].filter(Boolean).join(' | ')
}

const busy = computed(() => props.item.status === 'queued' || props.item.status === 'running')

/** 余额/算力类失败走琥珀色卡片，对齐 HTML 样例 */
const creditIssue = computed(() => {
  if (props.item.status !== 'failed' && props.item.status !== 'cancelled') return false
  const text = `${props.item.error || ''}`.toLowerCase()
  return /余额|算力|充值|积分|credit|balance|quota|点数不足/.test(text)
})

/** 内容审核拦截：优先级低于算力不足，高于通用失败 */
const moderationIssue = computed(() => {
  if (creditIssue.value) return false
  if (props.item.status !== 'failed' && props.item.status !== 'cancelled') return false
  return isContentModerationError(props.item.error || '')
})

const failed = computed(
  () =>
    props.item.status === 'failed' ||
    props.item.status === 'cancelled' ||
    Boolean(loadError.value),
)

async function loadDisplayUrl(url: string | null | undefined) {
  releaseDisplayUrl()
  if (!url) return
  try {
    const res = await fetch(url, { headers: authHeaders() })
    if (!res.ok) {
      throw new Error(res.status === 404 ? '文件已不存在' : `HTTP ${res.status}`)
    }
    objectUrl = URL.createObjectURL(await res.blob())
    displayUrl.value = objectUrl
  } catch (error) {
    loadError.value = toUserMessage(error, 'generate')
  }
}

function releaseDisplayUrl() {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl)
    objectUrl = ''
  }
  displayUrl.value = ''
  loadError.value = ''
}

watch(() => props.item.videoUrl, (url) => void loadDisplayUrl(url), { immediate: true })

async function stop() {
  if (!requireLogin()) return
  try {
    await cancelVideoTask(props.item.taskId)
    emit('cancel', props.item)
  } catch (error) {
    message.error(toUserFacingError(error, '取消失败，请稍后重试'))
  }
}

function download(event: MouseEvent) {
  if (!requireLogin()) event.preventDefault()
}

function openPreview() {
  if (displayUrl.value) emit('preview', props.item, displayUrl.value)
}

onMounted(() => {
  video.value?.load()
})
onBeforeUnmount(() => {
  video.value?.pause()
  releaseDisplayUrl()
})
</script>

<template>
  <article
    class="card glass-card"
    :class="{
      'is-failed': failed && !displayUrl && !creditIssue && !moderationIssue,
      'is-credit': creditIssue && !displayUrl,
      'is-moderation': moderationIssue && !displayUrl,
      'is-busy': busy && !displayUrl,
    }"
  >
    <!-- 成功：视频预览 -->
    <div v-if="displayUrl" class="card-preview">
      <video
        ref="video"
        :src="displayUrl"
        muted
        loop
        playsinline
        preload="metadata"
        @loadedmetadata="onLoadedMeta"
      ></video>
      <div class="card-preview-fade" aria-hidden="true"></div>

      <div class="card-tags">
        <span v-if="item.modelLabel" class="card-model-tag">
          <Zap :size="10" :stroke-width="2.5" aria-hidden="true" />
          <span>{{ item.modelLabel }}</span>
        </span>
        <span class="card-age">{{ item.ageText }}</span>
      </div>

      <button type="button" class="card-play-overlay" @click="openPreview">
        <span class="card-play-btn">
          <Play :size="18" :stroke-width="2.25" aria-hidden="true" />
        </span>
      </button>

      <span v-if="metaText" class="card-meta-badge">{{ metaText }}</span>
    </div>

    <!-- 生成中 -->
    <div v-else-if="busy" class="card-busy-preview">
      <div class="busy-ring">
        <WandSparkles :size="14" :stroke-width="2" aria-hidden="true" />
      </div>
      <span class="busy-title">正在生成视频中...</span>
      <span class="busy-sub">
        {{ item.progress > 0 ? `渲染步骤 ${item.progress}/100` : 'GPU 正在渲染场景片段' }}
      </span>
      <div class="busy-bar" aria-hidden="true">
        <span
          class="busy-bar-fill"
          :style="{ width: `${Math.min(100, Math.max(8, item.progress || 20))}%` }"
        ></span>
      </div>
    </div>

    <!-- 算力不足 -->
    <div v-else-if="creditIssue" class="card-fail-preview is-credit">
      <div class="fail-icon-wrap is-credit">
        <Coins :size="16" :stroke-width="2" aria-hidden="true" />
      </div>
      <span class="fail-title is-credit">算力不足 / 需充值</span>
      <span class="fail-sub is-credit">{{ item.error || '生成所需点数不足' }}</span>
      <div class="card-tags">
        <span
          v-if="item.modelLabel"
          class="card-model-tag"
          style="border-color: rgba(245, 158, 11, 0.2); color: #fcd34d"
        >
          {{ item.modelLabel }}
        </span>
        <span class="card-age">{{ item.ageText }}</span>
      </div>
    </div>

    <!-- 内容审核拦截 -->
    <div v-else-if="moderationIssue" class="card-fail-preview is-moderation">
      <div class="fail-icon-wrap is-moderation">
        <ShieldHalf :size="16" :stroke-width="2" aria-hidden="true" />
      </div>
      <span class="fail-title is-moderation">内容未通过审核</span>
      <span class="fail-sub is-moderation">{{ item.error || '请修改提示词或更换参考图后重试' }}</span>
      <div class="card-tags">
        <span
          v-if="item.modelLabel"
          class="card-model-tag"
          style="border-color: rgba(249, 115, 22, 0.25); color: #fdba74"
        >
          {{ item.modelLabel }}
        </span>
        <span class="card-age">{{ item.ageText }}</span>
      </div>
    </div>

    <!-- 失败 / 加载失败 -->
    <div v-else-if="failed" class="card-fail-preview">
      <div class="fail-icon-wrap is-fail">
        <TriangleAlert :size="16" :stroke-width="2" aria-hidden="true" />
      </div>
      <span class="fail-title is-fail">生成未完成</span>
      <span class="fail-sub is-fail">{{ loadError || item.error || '请稍后重试' }}</span>
      <!-- 失败任务上游会退回预扣额度；卡片上不说明，用户只会看到钱没了。
           卡片窄，这里只放结论，「去哪看」留给详情弹窗。 -->
      <span v-if="item.status === 'failed'" class="fail-refund">本次预扣已退回余额</span>
      <div class="card-tags">
        <span
          v-if="item.modelLabel"
          class="card-model-tag"
          style="border-color: rgba(244, 63, 94, 0.2); color: #fda4af"
        >
          {{ item.modelLabel }}
        </span>
        <span class="card-age">{{ item.ageText }}</span>
      </div>
    </div>

    <!-- 其它占位 -->
    <div v-else class="card-busy-preview">
      <span class="busy-title">{{ statusLabel(item.status) }}</span>
    </div>

    <div class="card-body">
      <div>
        <div class="card-status">
          <template v-if="displayUrl || item.status === 'succeeded'">
            <span class="card-status-dot is-ok"></span>
            <span class="card-status-text is-ok">生成成功</span>
          </template>
          <template v-else-if="busy">
            <span class="card-status-dot is-busy"></span>
            <span class="card-status-text is-busy">GPU 渲染中</span>
          </template>
          <template v-else-if="creditIssue">
            <span class="card-status-dot is-credit"></span>
            <span class="card-status-text is-credit">异常中断</span>
          </template>
          <template v-else-if="moderationIssue">
            <span class="card-status-dot is-moderation"></span>
            <span class="card-status-text is-moderation">审核拦截</span>
          </template>
          <template v-else>
            <span class="card-status-dot is-fail"></span>
            <span class="card-status-text is-fail">生成失败</span>
          </template>
        </div>
        <button
          type="button"
          class="card-desc-btn"
          :class="{ 'is-muted': failed && !displayUrl }"
          :title="item.prompt || '查看详情'"
          @click="emit('detail', item)"
        >
          {{ item.prompt || '（无提示词）' }}
        </button>
      </div>

      <div class="card-footer">
        <div class="card-icon-row">
          <button
            type="button"
            class="icon-btn"
            title="查看提示词与参考图"
            @click.stop="emit('detail', item)"
          >
            <FileText :size="14" :stroke-width="2" aria-hidden="true" />
          </button>
          <button
            v-if="item.prompt"
            type="button"
            class="icon-btn"
            title="复制提示词"
            @click.stop="emit('copy', item)"
          >
            <Copy :size="14" :stroke-width="2" aria-hidden="true" />
          </button>
          <button
            v-if="item.canDelete"
            type="button"
            class="icon-btn is-danger"
            title="删除"
            @click.stop="emit('remove', item)"
          >
            <Trash2 :size="14" :stroke-width="2" aria-hidden="true" />
          </button>
        </div>

        <template v-if="displayUrl">
          <div class="card-footer-end">
            <button
              type="button"
              class="icon-btn"
              title="同款创作"
              @click.stop="emit('retry', item)"
            >
              <RotateCw :size="14" :stroke-width="2" aria-hidden="true" />
            </button>
            <a
              class="action-btn"
              :href="displayUrl"
              :download="`video-${item.taskId}.mp4`"
              rel="noopener"
              @click="download"
            >
              <Download :size="14" :stroke-width="2" aria-hidden="true" />
              <span>下载</span>
            </a>
          </div>
        </template>

        <template v-else-if="busy">
          <button type="button" class="text-btn" @click.stop="stop">取消任务</button>
        </template>

        <template v-else-if="creditIssue">
          <button type="button" class="action-btn is-credit" @click.stop="emit('retry', item)">
            补充算力
          </button>
        </template>

        <template v-else-if="moderationIssue">
          <button
            v-if="item.canRetry"
            type="button"
            class="action-btn is-moderation"
            @click.stop="emit('retry', item)"
          >
            <RotateCw :size="14" :stroke-width="2" aria-hidden="true" />
            <span>同款创作</span>
          </button>
        </template>

        <template v-else>
          <button
            v-if="item.canRetry"
            type="button"
            class="action-btn is-danger"
            @click.stop="emit('retry', item)"
          >
            <RotateCw :size="14" :stroke-width="2" aria-hidden="true" />
            <span>重试</span>
          </button>
        </template>
      </div>
    </div>
  </article>
</template>
