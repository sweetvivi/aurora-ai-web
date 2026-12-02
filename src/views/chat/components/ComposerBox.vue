<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { uploadChatAttachment } from '@/api/chat'
import { useLoginGate } from '@/composables/useLoginGate'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { useMessage } from '@/composables/useMessage'
import { toUserMessage } from '@/utils/backendError'
import { CHAT_CONTENT_WARN_CHARS, CHAT_MAX_CONTENT_CHARS } from '@/constants/chatLimits'
import { DEFAULT_IMAGE_SIZE } from '../data'
import ImageSizePicker from './ImageSizePicker.vue'
import CreativeSettingsPanel, { type CreativeModelOption } from './CreativeSettingsPanel.vue'

export type { CreativeModelOption }

export interface PendingImage {
  /** Java 附件 ID；缺省则无法送进模型 */
  id?: number
  url: string
  name: string
  mimeType?: string
  /** 本地 File 预览 blob URL（仅图片）；移除时需 revoke */
  previewUrl?: string
}

const message = useMessage()

const MAX_ATTACHMENTS = 5
const MAX_FILE_BYTES = 10 * 1024 * 1024
const ACCEPT =
  'image/jpeg,image/png,image/webp,image/gif,image/bmp,.txt,.md,.csv,.json,.pdf,.docx,.xlsx,.pptx,text/plain,text/markdown,text/csv,application/json,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation'

const props = withDefaults(
  defineProps<{
    modelValue: string
    images?: PendingImage[]
    placeholder?: string
    deepThink?: boolean
    internet?: boolean
    streaming?: boolean
    showAttachLink?: boolean
    compactAttach?: boolean
    uploading?: boolean
    /** 是否为生图模型（展示比例选择等） */
    imageMode?: boolean
    /** 生图尺寸，如 1024x1024 */
    imageSize?: string
    /** 豆包式创作设置：是否展开 */
    creativeOpen?: boolean
    /** 生图模型 key：目录有模型时必为某个具体 key（默认取第一个），目录为空才是空串 */
    imageModel?: string
    /** 文生图张数 1–4 */
    imageCount?: number
    /** IMAGE 模型选项 */
    imageModels?: CreativeModelOption[]
    /** 是否展示创作设置（CHAT 对话主路径为 true） */
    showCreativeSettings?: boolean
    thinkingSupported?: boolean
    internetSupported?: boolean
    /** 已锁定焦点图，下一次发送走「改图」（张数/比例不生效） */
    editingImage?: boolean
  }>(),
  {
    images: () => [],
    placeholder: '有问题，尽管问',
    deepThink: false,
    internet: false,
    streaming: false,
    showAttachLink: true,
    compactAttach: false,
    uploading: false,
    imageMode: false,
    imageSize: DEFAULT_IMAGE_SIZE,
    creativeOpen: false,
    imageModel: '',
    imageCount: 1,
    imageModels: () => [],
    showCreativeSettings: true,
    thinkingSupported: false,
    internetSupported: false,
    editingImage: false,
  },
)

const emit = defineEmits<{
  'update:modelValue': [value: string]
  'update:images': [value: PendingImage[]]
  'update:deepThink': [value: boolean]
  'update:internet': [value: boolean]
  'update:uploading': [value: boolean]
  'update:imageSize': [value: string]
  'update:creativeOpen': [value: boolean]
  'update:imageModel': [value: string]
  'update:imageCount': [value: number]
  send: []
  stop: []
}>()

const sizeOpen = ref(false)
const attachTipOpen = ref(false)
const { requireLogin } = useLoginGate()
const media = useProtectedMedia()

const DOC_EXT_RE = /\.(txt|md|csv|json|pdf|docx|xlsx|pptx)$/i
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i

watch(
  () => props.imageMode,
  (on) => {
    if (!on) sizeOpen.value = false
  },
)

const ta = ref<HTMLTextAreaElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const localUploading = ref(false)

const canAttachMore = computed(() => props.images.length < MAX_ATTACHMENTS)
const contentLen = computed(() => props.modelValue.length)
const contentOverLimit = computed(() => contentLen.value > CHAT_MAX_CONTENT_CHARS)
const showContentLimitHint = computed(
  () => contentLen.value >= CHAT_CONTENT_WARN_CHARS || contentOverLimit.value,
)

function autoGrow() {
  const el = ta.value
  if (!el) return
  el.style.height = 'auto'
  // 上限跟随 CSS（矮屏媒体查询会再压到 160px），避免写死的数值和样式打架
  const max = Number.parseFloat(getComputedStyle(el).maxHeight)
  const limit = Number.isFinite(max) && max > 0 ? max : 232
  el.style.height = `${Math.min(el.scrollHeight, limit)}px`
}

watch(
  () => props.modelValue,
  async () => {
    await nextTick()
    autoGrow()
  },
)

function onInput(e: Event) {
  emit('update:modelValue', (e.target as HTMLTextAreaElement).value)
}

function onKeydown(e: KeyboardEvent) {
  // 中文等 IME 选词确认时的 Enter 不应触发发送
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    if (canSend()) emit('send')
  }
}

function canSend() {
  if (props.streaming) return false
  if (localUploading.value || props.uploading) return false
  if (contentOverLimit.value) return false
  return !!props.modelValue.trim() || props.images.length > 0
}

function isImageFile(file: File) {
  return file.type.startsWith('image/')
}

function isAllowedFile(file: File) {
  if (isImageFile(file)) return true
  const name = file.name.toLowerCase()
  return (
    name.endsWith('.txt') ||
    name.endsWith('.md') ||
    name.endsWith('.csv') ||
    name.endsWith('.json') ||
    name.endsWith('.pdf') ||
    name.endsWith('.docx') ||
    name.endsWith('.xlsx') ||
    name.endsWith('.pptx') ||
    file.type === 'text/plain' ||
    file.type === 'text/markdown' ||
    file.type === 'text/csv' ||
    file.type === 'application/json' ||
    file.type === 'application/pdf' ||
    file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
    file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  )
}

/** 按 mime / 扩展名判断；文档绝不当图片，避免碎图 */
function isImageAttachment(item: PendingImage) {
  const mime = (item.mimeType || '').toLowerCase().trim()
  const name = (item.name || '').toLowerCase()
  if (DOC_EXT_RE.test(name)) return false
  if (mime.startsWith('image/')) return true
  if (mime && mime !== 'application/octet-stream') return false
  if (IMG_EXT_RE.test(name)) return true
  return false
}

function attachmentSrc(item: PendingImage) {
  if (!isImageAttachment(item)) return ''
  if (item.previewUrl) return item.previewUrl
  if (!item.url) return ''
  return media.displayUrl(item.url) || ''
}

function revokePreview(item?: PendingImage) {
  if (item?.previewUrl) {
    URL.revokeObjectURL(item.previewUrl)
  }
}

function resolveUploadMime(file: File, uploadedMime?: string) {
  if (isImageFile(file)) {
    if (uploadedMime?.startsWith('image/')) return uploadedMime
    return file.type || 'image/png'
  }
  if (uploadedMime && !uploadedMime.startsWith('image/')) return uploadedMime
  if (file.type && !file.type.startsWith('image/')) return file.type
  return file.type || 'application/octet-stream'
}

watch(
  () => props.images,
  (list, prev) => {
    const alive = new Set(list.map((item) => item.previewUrl).filter(Boolean))
    for (const old of prev || []) {
      if (old.previewUrl && !alive.has(old.previewUrl)) {
        URL.revokeObjectURL(old.previewUrl)
      }
    }
    for (const item of list) {
      if (isImageAttachment(item) && item.url && !item.previewUrl) {
        void media.load(item.url)
      }
    }
  },
  { immediate: true, deep: true },
)

onUnmounted(() => {
  for (const item of props.images) revokePreview(item)
})

/** 与 ChatGPT / Claude 一致：选完或取消附件后，焦点回到输入框，方便继续打字 */
function focusComposer() {
  const el = ta.value
  if (!el) return
  el.focus()
  try {
    const len = el.value.length
    el.setSelectionRange(len, len)
  } catch {
    /* ignore */
  }
}

function pickFiles() {
  if (props.streaming || localUploading.value) return
  if (!requireLogin()) return
  fileInput.value?.click()
}

async function uploadFiles(files: File[]) {
  const allowed = files.filter(isAllowedFile)
  if (!allowed.length) {
    alert('仅支持图片，或 txt / md / csv / json / pdf / docx / xlsx / pptx')
    await nextTick()
    focusComposer()
    return
  }
  const oversized = allowed.find((f) => f.size > MAX_FILE_BYTES)
  if (oversized) {
    alert(`「${oversized.name}」超过 10MB，请压缩后再传`)
    await nextTick()
    focusComposer()
    return
  }

  const remain = Math.max(0, MAX_ATTACHMENTS - props.images.length)
  if (!remain) {
    alert(`最多上传 ${MAX_ATTACHMENTS} 个附件`)
    await nextTick()
    focusComposer()
    return
  }
  const picked = allowed.slice(0, remain)
  if (!requireLogin()) {
    await nextTick()
    focusComposer()
    return
  }

  localUploading.value = true
  emit('update:uploading', true)
  const next = [...props.images]
  try {
    for (const file of picked) {
      const uploaded = await uploadChatAttachment(file)
      const mimeType = resolveUploadMime(file, uploaded.mimeType)
      const name = uploaded.originalName || file.name || 'file'
      const asImage = isImageFile(file) || mimeType.startsWith('image/')
      next.push({
        id: uploaded.id || undefined,
        url: uploaded.url,
        name,
        mimeType,
        previewUrl: asImage && !DOC_EXT_RE.test(name) ? URL.createObjectURL(file) : undefined,
      })
    }
    emit('update:images', next)
  } catch (err) {
    console.error(err)
    // 不再用原生 alert：它会阻塞页面，而且直接把接口原文（可能是英文或 JSON）甩给用户。
    message.error(toUserMessage(err, 'upload'))
  } finally {
    localUploading.value = false
    emit('update:uploading', false)
    await nextTick()
    focusComposer()
  }
}

async function onFiles(e: Event) {
  const input = e.target as HTMLInputElement
  const files = Array.from(input.files || [])
  input.value = ''
  // 文件选择器关闭后立刻回焦；上传过程中也可继续输入
  await nextTick()
  focusComposer()
  if (!files.length) return
  await uploadFiles(files)
}

/** 用户取消系统文件对话框时（支持 cancel 事件的浏览器） */
function onFilePickerCancel() {
  void nextTick().then(focusComposer)
}

/** Ctrl+V / 右键粘贴截图或复制的图片 */
async function onPaste(e: ClipboardEvent) {
  if (props.streaming || localUploading.value) return
  const items = e.clipboardData?.items
  if (!items?.length) return

  const files: File[] = []
  for (const item of Array.from(items)) {
    if (item.kind !== 'file' || !item.type.startsWith('image/')) continue
    const file = item.getAsFile()
    if (!file) continue
    const ext = file.type.split('/')[1] || 'png'
    const named =
      file.name && file.name !== 'image.png'
        ? file
        : new File([file], `paste-${Date.now()}.${ext}`, { type: file.type })
    files.push(named)
  }
  if (!files.length) return

  e.preventDefault()
  if (!requireLogin()) return
  await uploadFiles(files)
}

function removeImage(idx: number) {
  revokePreview(props.images[idx])
  const next = props.images.filter((_, i) => i !== idx)
  emit('update:images', next)
  void nextTick().then(focusComposer)
}

defineExpose({
  focus: focusComposer,
  setCursorEnd() {
    const el = ta.value
    if (!el) return
    try {
      const len = el.value.length
      el.setSelectionRange(len, len)
    } catch {
      /* ignore */
    }
  },
})
</script>

<template>
  <div class="composer">
    <div v-if="images.length" class="composer-imgs">
      <div
        v-for="(img, i) in images"
        :key="(img.id ?? img.url) + '-' + i"
        class="composer-img"
        :class="{ 'is-file': !isImageAttachment(img) }"
      >
        <img
          v-if="isImageAttachment(img) && attachmentSrc(img)"
          :src="attachmentSrc(img)"
          :alt="img.name"
        />
        <div
          v-else-if="isImageAttachment(img)"
          class="composer-file composer-img-loading"
          :title="img.name"
        >
          <i class="ri-loader-4-line app-spin-icon" aria-hidden="true"></i>
        </div>
        <div v-else class="composer-file" :title="img.name">
          <i class="ri-file-text-line" aria-hidden="true"></i>
          <span>{{ img.name }}</span>
        </div>
        <button class="composer-img-del" type="button" title="移除" @click="removeImage(i)">
          <i class="ri-close-line"></i>
        </button>
      </div>
    </div>
    <textarea
      ref="ta"
      :value="modelValue"
      rows="2"
      :placeholder="placeholder"
      @input="onInput"
      @keydown="onKeydown"
      @paste="onPaste"
    />
    <input
      ref="fileInput"
      type="file"
      :accept="ACCEPT"
      multiple
      hidden
      @change="onFiles"
      @cancel="onFilePickerCancel"
    />
    <div class="composer-bar">
      <div class="bar-left">
        <CreativeSettingsPanel
          v-if="showCreativeSettings && !imageMode"
          :open="creativeOpen"
          :image-model="imageModel"
          :image-count="imageCount"
          :image-size="imageSize"
          :image-models="imageModels"
          :editing-existing="editingImage"
          :disabled="streaming"
          :compact="compactAttach"
          @update:open="emit('update:creativeOpen', $event)"
          @update:image-model="emit('update:imageModel', $event)"
          @update:image-count="emit('update:imageCount', $event)"
          @update:image-size="emit('update:imageSize', $event)"
        />
        <ImageSizePicker
          v-if="imageMode"
          :model-value="imageSize"
          :open="sizeOpen"
          :compact="compactAttach"
          @update:model-value="emit('update:imageSize', $event)"
          @update:open="sizeOpen = $event"
        />
        <template v-if="!imageMode">
          <button
            v-if="thinkingSupported"
            class="tool-btn"
            :class="{ on: deepThink }"
            type="button"
            aria-label="深度思考"
            :aria-pressed="deepThink"
            title="深度思考"
            @click="emit('update:deepThink', !deepThink)"
          >
            <i class="ri-brain-line"></i>
            <span v-if="!compactAttach">深度思考</span>
          </button>
          <button
            v-if="internetSupported"
            class="tool-btn"
            :class="{ on: internet }"
            type="button"
            aria-label="联网搜索"
            :aria-pressed="internet"
            title="联网搜索"
            @click="emit('update:internet', !internet)"
          >
            <i class="ri-global-line"></i>
            <span v-if="!compactAttach">联网搜索</span>
          </button>
          <div
            class="attach-wrap"
            @mouseenter="attachTipOpen = true"
            @mouseleave="attachTipOpen = false"
          >
            <button
              class="tool-btn attach-btn"
              type="button"
              title="上传附件"
              :disabled="streaming || localUploading || !canAttachMore"
              @click="pickFiles"
            >
              <i :class="localUploading ? 'ri-loader-4-line app-spin-icon' : 'ri-attachment-2'"></i>
              <span v-if="!compactAttach">{{ localUploading ? '上传中…' : '附件' }}</span>
            </button>
            <div v-show="attachTipOpen" class="attach-tip" role="tooltip">
              <div class="attach-tip__title">上传附件</div>
              <div>最多上传：{{ MAX_ATTACHMENTS }} 个文件</div>
              <div>单个最大 10MB</div>
              <div>输入正文最多 {{ CHAT_MAX_CONTENT_CHARS }} 字</div>
              <div>单个文本附件展开约 20000 字</div>
              <div>支持类型：图片、txt / md / csv / json / pdf / docx / xlsx / pptx</div>
            </div>
          </div>
        </template>
      </div>
      <div class="bar-right">
        <span
          v-if="showContentLimitHint"
          class="composer-char-hint"
          :class="{ over: contentOverLimit }"
          :title="
            contentOverLimit
              ? `已超出上限 ${CHAT_MAX_CONTENT_CHARS} 字，请精简后再发送`
              : `接近上限（最多 ${CHAT_MAX_CONTENT_CHARS} 字）`
          "
        >
          {{ contentLen }}/{{ CHAT_MAX_CONTENT_CHARS }}
        </span>
        <button
          v-if="streaming"
          class="stop-btn"
          type="button"
          aria-label="停止生成"
          title="停止生成"
          @click="emit('stop')"
        >
          <i class="ri-stop-fill"></i>
        </button>
        <button
          v-else
          class="send-btn"
          :class="{ ready: canSend() }"
          type="button"
          :disabled="!canSend()"
          :title="contentOverLimit ? `单条消息最多 ${CHAT_MAX_CONTENT_CHARS} 字` : '发送'"
          aria-label="发送"
          @click="emit('send')"
        >
          <i class="ri-arrow-up-line"></i>
        </button>
      </div>
    </div>
  </div>
</template>
