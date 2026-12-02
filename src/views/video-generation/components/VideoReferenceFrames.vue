<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { authHeaders } from '@/api/backend'

const props = defineProps<{
  referenceUrl?: string
  lastFrameUrl?: string
  /** reference2video 多图；有值时优先于单张 referenceUrl */
  referenceUrls?: string[]
  /** 预览播放态：缩略图，避免与成片抢视线 */
  compact?: boolean
}>()

const blobs = ref<string[]>([])
const firstBlob = ref('')
const lastBlob = ref('')
const ready = ref(false)
const objectUrls: string[] = []

const multiUrls = computed(() =>
  (props.referenceUrls ?? []).map((url) => url.trim()).filter(Boolean),
)
const isMulti = computed(() => multiUrls.value.length > 0)
const hasFrames = computed(
  () => isMulti.value || Boolean(props.referenceUrl || props.lastFrameUrl),
)
const isDual = computed(() => !isMulti.value && Boolean(props.lastFrameUrl))

async function loadAuthImage(url: string): Promise<string> {
  if (url.startsWith('blob:')) return url
  const res = await fetch(url, { headers: authHeaders() })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const objectUrl = URL.createObjectURL(await res.blob())
  objectUrls.push(objectUrl)
  return objectUrl
}

function release() {
  for (const url of objectUrls) {
    URL.revokeObjectURL(url)
  }
  objectUrls.length = 0
  blobs.value = []
  firstBlob.value = ''
  lastBlob.value = ''
  ready.value = false
}

async function load() {
  release()
  if (isMulti.value) {
    const next: string[] = []
    for (const url of multiUrls.value) {
      try {
        next.push(await loadAuthImage(url))
      } catch {
        next.push('')
      }
    }
    blobs.value = next
    ready.value = true
    return
  }
  const first = props.referenceUrl?.trim() || ''
  const last = props.lastFrameUrl?.trim() || ''
  if (!first && !last) {
    ready.value = true
    return
  }
  try {
    if (first) firstBlob.value = await loadAuthImage(first)
  } catch {
    firstBlob.value = ''
  }
  try {
    if (last) lastBlob.value = await loadAuthImage(last)
  } catch {
    lastBlob.value = ''
  }
  ready.value = true
}

watch(
  () => [props.referenceUrl, props.lastFrameUrl, ...(props.referenceUrls ?? [])] as const,
  () => void load(),
  { immediate: true },
)

onBeforeUnmount(release)
</script>

<template>
  <div
    v-if="hasFrames"
    class="video-detail-frames"
    :class="{
      'is-dual': isDual,
      'is-multi': isMulti,
      'is-compact': compact,
    }"
  >
    <template v-if="isMulti">
      <figure v-for="(blob, index) in blobs" :key="index" class="video-detail-frame">
        <div class="video-detail-frame-media">
          <img v-if="blob" :src="blob" :alt="`参考图 ${index + 1}`" />
          <span v-else class="video-detail-frame-empty">{{ ready ? '无法加载' : '加载中…' }}</span>
        </div>
        <figcaption>参考图 {{ index + 1 }}</figcaption>
      </figure>
    </template>
    <template v-else>
      <figure class="video-detail-frame">
        <div class="video-detail-frame-media">
          <img v-if="firstBlob" :src="firstBlob" alt="首帧" />
          <span v-else class="video-detail-frame-empty">{{ ready ? '无法加载' : '加载中…' }}</span>
        </div>
        <figcaption>首帧</figcaption>
      </figure>
      <figure v-if="isDual" class="video-detail-frame">
        <div class="video-detail-frame-media">
          <img v-if="lastBlob" :src="lastBlob" alt="尾帧" />
          <span v-else class="video-detail-frame-empty">{{ ready ? '无法加载' : '加载中…' }}</span>
        </div>
        <figcaption>尾帧</figcaption>
      </figure>
    </template>
  </div>
</template>
