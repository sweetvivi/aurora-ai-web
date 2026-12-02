<script setup lang="ts">
import { computed, ref, type Component } from 'vue'
import {
  CloudUpload,
  Image,
  Images,
  Monitor,
  Smartphone,
  Square,
  Tablet,
  Tv,
  Type,
  X,
  Zap,
} from 'lucide-vue-next'
import {
  VIDEO_MODE_LABELS,
  durationLabel,
  resolutionLabel,
  type VideoMode,
} from '../types'
import PromptMentionField from './PromptMentionField.vue'
import type { PromptMentionCandidate } from '@/utils/referenceMention'

const prompt = defineModel<string>('prompt', { required: true })

const props = defineProps<{
  modes: VideoMode[]
  mode: VideoMode
  aspectRatios: string[]
  aspectRatio: string
  resolutions: string[]
  resolution: string
  durations: number[]
  duration: number
  referenceUrl: string
  lastFrameUrl: string
  /** reference2video 已上传预览地址 */
  referenceUrls: string[]
  maxReferenceImages: number
  generating: boolean
  uploading: boolean
}>()

const emit = defineEmits<{
  generate: []
  upload: [file: File, slot: 'first' | 'last']
  clearReference: [slot: 'first' | 'last']
  uploadRefs: [files: File[]]
  removeRef: [index: number]
  selectMode: [mode: VideoMode]
  applyPreset: [text: string]
  'update:aspectRatio': [value: string]
  'update:resolution': [value: string]
  'update:duration': [value: number]
}>()

const PRESETS: Array<{ label: string; text: string }> = [
  {
    label: '赛博朋克夜景',
    text: '赛博朋克城市，霓虹灯雨夜，电影感，8K',
  },
  {
    label: '太空小熊猫',
    text: '一只可爱的小熊猫穿着宇航服，在失重环境中漂浮',
  },
  {
    label: '黑沙滩航拍',
    text: '慢动作航拍，海浪拍打黑色沙滩，黄金时刻光线',
  },
]

const firstInput = ref<HTMLInputElement | null>(null)
const lastInput = ref<HTMLInputElement | null>(null)
const refsInput = ref<HTMLInputElement | null>(null)
/** 当前拖拽悬停的上传槽，用于高亮；离开或松手后清空 */
const dragOverSlot = ref<'first' | 'last' | 'refs' | null>(null)

const needsLastFrame = computed(() => props.mode === 'first-last-frame')
const isTextMode = computed(() => props.mode === 'text2video')
const isReferenceMode = computed(() => props.mode === 'reference2video')
const canAddMoreRefs = computed(
  () => props.referenceUrls.length < Math.max(1, props.maxReferenceImages),
)

/**
 * 提示词里可以 @ 的参考图。编号与上方「参考图（3/14）」的顺序一致，
 * 也就是提交时 referenceFileIds 的顺序 —— 界面写的「参考图2」确实是第 2 张送出的图。
 * 非参考图模式没有可引用的图，候选为空，@ 能力自动关闭。
 */
const mentionCandidates = computed<PromptMentionCandidate[]>(() =>
  isReferenceMode.value
    ? props.referenceUrls.map((url, index) => ({
        index,
        url,
        label: `参考图${index + 1}`,
      }))
    : [],
)

const promptPlaceholder = computed(() => {
  if (isTextMode.value) return '详细描述你想创作的视频场景、主体、运镜、光线与气氛...'
  if (mentionCandidates.value.length) {
    return '描述参考图里的人物 / 场景要怎么动起来...（输入 @ 可引用具体某张参考图）'
  }
  return '说明画面中的运动与镜头（如：云层向右快速流动，镜头缓慢推进）'
})

const modeIcon: Record<VideoMode, Component> = {
  text2video: Type,
  image2video: Image,
  'first-last-frame': Images,
  reference2video: Images,
}

/** 侧栏宽度有限：页签只用短中文，避免一行多栏被英文挤爆 */
const modeTabLabel: Record<VideoMode, string> = {
  text2video: '文生视频',
  image2video: '图生视频',
  'first-last-frame': '首尾帧',
  reference2video: '参考图',
}

const ratioIcon: Record<string, Component> = {
  '16:9': Monitor,
  '9:16': Smartphone,
  '1:1': Square,
  '4:3': Tv,
  '3:4': Tablet,
}

function pickFile(slot: 'first' | 'last' | 'refs') {
  if (props.uploading) return
  if (slot === 'first') firstInput.value?.click()
  else if (slot === 'last') lastInput.value?.click()
  else refsInput.value?.click()
}

/** 部分系统选图时 file.type 为空，不能只靠 MIME，否则会静默丢弃。 */
function isImageFile(file: File): boolean {
  if (file.type.startsWith('image/')) return true
  return /\.(png|jpe?g|webp|gif|bmp|heic|heif)$/i.test(file.name)
}

function acceptImageFile(file: File | undefined, slot: 'first' | 'last') {
  if (!file) return
  if (!isImageFile(file)) return
  emit('upload', file, slot)
}

function acceptReferenceFiles(fileList: FileList | File[] | null | undefined) {
  if (!fileList || !canAddMoreRefs.value) return
  const remaining = Math.max(1, props.maxReferenceImages) - props.referenceUrls.length
  const picked = Array.from(fileList)
  const files = picked.filter(isImageFile).slice(0, remaining)
  if (!files.length) {
    // 选了文件却全被滤掉时必须提示，否则用户以为「点了没反应」
    if (picked.length) {
      window.alert('请选择 JPG / PNG / WEBP 等图片文件')
    }
    return
  }
  emit('uploadRefs', files)
}

function onFileChange(event: Event, slot: 'first' | 'last') {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  acceptImageFile(file, slot)
}

function onRefsFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  // FileList 是活引用：先 input.value='' 再读会变成空列表，选图后看起来「没上传」。
  const files = input.files ? Array.from(input.files) : []
  input.value = ''
  acceptReferenceFiles(files)
}

function onDragOver(event: DragEvent, slot: 'first' | 'last' | 'refs') {
  if (props.uploading) return
  if (!event.dataTransfer?.types.includes('Files')) return
  event.dataTransfer.dropEffect = 'copy'
  dragOverSlot.value = slot
}

function onDragLeave(slot: 'first' | 'last' | 'refs') {
  if (dragOverSlot.value === slot) dragOverSlot.value = null
}

function onDrop(event: DragEvent, slot: 'first' | 'last' | 'refs') {
  dragOverSlot.value = null
  if (props.uploading) return
  if (slot === 'refs') {
    acceptReferenceFiles(event.dataTransfer?.files)
    return
  }
  acceptImageFile(event.dataTransfer?.files?.[0], slot)
}

function onResolutionChange(event: Event) {
  emit('update:resolution', (event.target as HTMLSelectElement).value)
}

function onDurationChange(event: Event) {
  const next = Number((event.target as HTMLSelectElement).value)
  if (Number.isFinite(next)) emit('update:duration', next)
}
</script>

<template>
  <section class="video-dock">
    <div v-if="modes.length > 1" class="video-mode-wrap">
      <div class="video-mode-tabs">
        <button
          v-for="item in modes"
          :key="item"
          type="button"
          class="video-mode-tab"
          :class="{ active: item === mode }"
          @click="emit('selectMode', item)"
        >
          <component :is="modeIcon[item]" :size="12" :stroke-width="2.25" aria-hidden="true" />
          {{ modeTabLabel[item] || VIDEO_MODE_LABELS[item] }}
        </button>
      </div>
    </div>

    <div class="video-dock-body">
      <!-- 参考图模式：多图上传 -->
      <template v-if="isReferenceMode">
        <div>
          <label class="field-label-muted">
            参考图（{{ referenceUrls.length }}/{{ Math.max(1, maxReferenceImages) }}）
          </label>
          <div
            class="upload-row upload-row--refs"
            :class="{ 'is-over': dragOverSlot === 'refs', 'is-loading': uploading }"
            @dragover.prevent="onDragOver($event, 'refs')"
            @dragleave.prevent="onDragLeave('refs')"
            @drop.prevent="onDrop($event, 'refs')"
          >
            <div
              v-for="(url, index) in referenceUrls"
              :key="`${url}-${index}`"
              class="upload-preview upload-preview--ref"
            >
              <img :src="url" :alt="`参考图 ${index + 1}`" />
              <button
                type="button"
                class="upload-remove"
                :aria-label="`移除参考图 ${index + 1}`"
                @click="emit('removeRef', index)"
              >
                <X :size="12" :stroke-width="2.5" aria-hidden="true" />
              </button>
            </div>
            <label
              v-if="canAddMoreRefs"
              class="upload-zone upload-zone--add"
              :class="{ 'is-loading': uploading, 'is-disabled': uploading }"
            >
              <div class="upload-icon">
                <CloudUpload :size="16" :stroke-width="2" aria-hidden="true" />
              </div>
              <p class="upload-title">
                {{
                  uploading
                    ? '上传中…'
                    : referenceUrls.length
                      ? '继续添加'
                      : '点击或拖拽上传'
                }}
              </p>
              <p class="upload-hint">JPG / PNG / WEBP · 最大 10MB</p>
              <input
                ref="refsInput"
                class="video-file-input"
                type="file"
                accept="image/*,.jpg,.jpeg,.png,.webp,.gif,.bmp"
                multiple
                :disabled="uploading"
                @change="onRefsFileChange"
              />
            </label>
            <div
              v-else
              class="upload-zone upload-zone--add is-full"
              aria-disabled="true"
            >
              <p class="upload-title">已达上限</p>
              <p class="upload-hint">
                本模型最多 {{ Math.max(1, maxReferenceImages) }} 张；可先移除再换图
              </p>
            </div>
          </div>
          <p class="field-hint-muted">
            参考图用于主体/风格参考，不会锁死成视频第一帧。要钉首帧请切到「图生视频」。
          </p>
        </div>
      </template>

      <!-- 图生 / 首尾帧：首帧（+ 尾帧）上传区 -->
      <template v-else-if="!isTextMode">
        <div>
          <label class="field-label-muted">
            {{ needsLastFrame ? '首帧 / 尾帧（至少一张）' : '首帧上传' }}
          </label>
          <div class="upload-row" :class="{ 'is-dual': needsLastFrame }">
            <div
              class="upload-zone"
              :class="{ 'is-over': dragOverSlot === 'first', 'is-loading': uploading }"
              @click="pickFile('first')"
              @dragover.prevent="onDragOver($event, 'first')"
              @dragleave.prevent="onDragLeave('first')"
              @drop.prevent="onDrop($event, 'first')"
            >
              <template v-if="referenceUrl">
                <div class="upload-preview" @click.stop>
                  <img :src="referenceUrl" alt="首帧" />
                  <button
                    type="button"
                    class="upload-remove"
                    @click="emit('clearReference', 'first')"
                  >
                    <X :size="12" :stroke-width="2.5" aria-hidden="true" />
                  </button>
                </div>
              </template>
              <template v-else>
                <div class="upload-icon">
                  <CloudUpload :size="16" :stroke-width="2" aria-hidden="true" />
                </div>
                <p class="upload-title">
                  {{
                    uploading
                      ? '上传中…'
                      : needsLastFrame
                        ? '上传首帧（可选）'
                        : '点击或拖拽首帧图片至此处'
                  }}
                </p>
                <p class="upload-hint">
                  {{
                    needsLastFrame
                      ? 'JPG / PNG / WEBP · 最大 10MB · 可不填'
                      : 'JPG / PNG / WEBP · 最大 10MB'
                  }}
                </p>
              </template>
              <input
                ref="firstInput"
                class="video-file-input"
                type="file"
                accept="image/*"
                @change="onFileChange($event, 'first')"
              />
            </div>

            <div
              v-if="needsLastFrame"
              class="upload-zone"
              :class="{ 'is-over': dragOverSlot === 'last', 'is-loading': uploading }"
              @click="pickFile('last')"
              @dragover.prevent="onDragOver($event, 'last')"
              @dragleave.prevent="onDragLeave('last')"
              @drop.prevent="onDrop($event, 'last')"
            >
              <template v-if="lastFrameUrl">
                <div class="upload-preview" @click.stop>
                  <img :src="lastFrameUrl" alt="尾帧" />
                  <button
                    type="button"
                    class="upload-remove"
                    @click="emit('clearReference', 'last')"
                  >
                    <X :size="12" :stroke-width="2.5" aria-hidden="true" />
                  </button>
                </div>
              </template>
              <template v-else>
                <div class="upload-icon">
                  <CloudUpload :size="16" :stroke-width="2" aria-hidden="true" />
                </div>
                <p class="upload-title">上传尾帧（可选）</p>
                <p class="upload-hint">JPG / PNG / WEBP · 最大 10MB · 可不填</p>
              </template>
              <input
                ref="lastInput"
                class="video-file-input"
                type="file"
                accept="image/*"
                @change="onFileChange($event, 'last')"
              />
            </div>
          </div>
        </div>
      </template>

      <!-- 提示词：文生 / 图生 / 首尾帧统一用多行文本框；参考图模式支持 @ 引用具体某张图 -->
      <div>
        <div class="field-head">
          <label class="field-label">
            {{ isTextMode ? '提示词描述' : '动态描述 / 辅助提示词' }}
          </label>
        </div>
        <PromptMentionField
          v-model="prompt"
          :candidates="mentionCandidates"
          :rows="isTextMode ? 4 : 3"
          :maxlength="4000"
          :placeholder="promptPlaceholder"
        />
        <p v-if="mentionCandidates.length" class="field-hint-muted">
          输入 @ 可引用具体某张参考图，例如「让 @参考图2 里的人转身」。
        </p>
      </div>

      <div v-if="isTextMode" class="presets">
        <span class="presets-label">灵感预设:</span>
        <button
          v-for="preset in PRESETS"
          :key="preset.label"
          type="button"
          class="preset-chip"
          @click="emit('applyPreset', preset.text)"
        >
          {{ preset.label }}
        </button>
      </div>

      <!-- 通用参数 -->
      <div class="params-block">
        <div>
          <label class="field-label-muted">画幅比例</label>
          <div class="ratio-grid">
            <button
              v-for="value in aspectRatios"
              :key="value"
              type="button"
              class="ratio-btn"
              :class="{ active: value === aspectRatio }"
              @click="emit('update:aspectRatio', value)"
            >
              <component
                :is="ratioIcon[value] || Monitor"
                :size="14"
                :stroke-width="2"
                aria-hidden="true"
              />
              <span>{{ value.replace(':', ' : ') }}</span>
            </button>
          </div>
        </div>

        <div class="select-grid">
          <div>
            <label class="field-label-muted">分辨率</label>
            <select
              class="setting-select"
              :value="resolution"
              @change="onResolutionChange"
            >
              <option v-for="value in resolutions" :key="value" :value="value">
                {{ resolutionLabel(value) }}
              </option>
            </select>
          </div>
          <div>
            <label class="field-label-muted">生成时长</label>
            <select
              class="setting-select"
              :value="String(duration)"
              @change="onDurationChange"
            >
              <option
                v-for="value in durations"
                :key="value"
                :value="String(value)"
              >
                {{ durationLabel(value) }}
              </option>
            </select>
          </div>
        </div>
      </div>
    </div>

    <div class="generate-bar">
      <button
        type="button"
        class="btn-generate btn-gradient"
        :disabled="generating || !prompt.trim()"
        @click="emit('generate')"
      >
        <Zap class="btn-generate-zap" :size="16" :stroke-width="2.25" aria-hidden="true" />
        <span>{{ generating ? '提交中...' : '立即生成视频' }}</span>
      </button>
    </div>
  </section>
</template>
