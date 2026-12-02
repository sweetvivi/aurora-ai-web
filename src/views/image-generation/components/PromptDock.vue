<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { ImageEffect } from '../effects'
import type { ImageModelOption } from '@/api/imageGeneration'
import type { ImageReference } from '../types'
import type { GenerationCardItem } from '../types'

type PromptModelOption = ImageModelOption

const prompt = defineModel<string>('prompt', { required: true })

const props = defineProps<{
  models: PromptModelOption[]
  selectedModelValue: string
  selectedCount: number
  generating: boolean
  uploading: boolean
  references: ImageReference[]
  continuousReference: boolean
  recentWorks: GenerationCardItem[]
  selectingRecentWork: boolean
  selectedEffects: ImageEffect[]
  resolution: string
}>()

const emit = defineEmits<{
  generate: []
  uploadFiles: [files: File[]]
  selectRecentWork: [work: GenerationCardItem]
  removeReference: [id: string]
  selectModel: [value: string]
  selectCount: [count: number]
  samples: []
  removeEffect: [value: string]
  updateResolution: [value: string]
  toggleContinuousReference: []
  resize: [height: number]
}>()

const openMenu = ref<'' | 'model' | 'count' | 'advanced'>('')
const fileInput = ref<HTMLInputElement | null>(null)
const dockElement = ref<HTMLElement | null>(null)
let dockObserver: ResizeObserver | null = null
const MAX_REFERENCES = 4

// 括号里是用户实际拿到的像素，必须与 store 的 RESOLUTION_SIZE 一致
const RESOLUTION_OPTIONS = [
  { value: '1K', dimension: '1024×1024' },
  { value: '2K', dimension: '2048×2048' },
  { value: '4K', dimension: '4096×4096' },
]

const selectedModel = computed(() =>
  props.models.find((item) => item.value === props.selectedModelValue),
)

const modelLabel = computed(() => selectedModel.value?.label || '暂无可用模型')

const canUpload = computed(() => props.references.length < MAX_REFERENCES && !props.uploading)

/** 选中效果后：占位文案跟随首个效果 */
const placeholder = computed(
  () =>
    props.selectedEffects[0]?.hint ||
    '请详细描述您想要生成的图片，例如：一只可爱的小猫坐在樱花树下，春日阳光透过花瓣洒下，高清摄影风格，柔和光线...',
)

function toggleMenu(name: 'model' | 'count' | 'advanced') {
  openMenu.value = openMenu.value === name ? '' : name
}

function chooseModel(value: string) {
  emit('selectModel', value)
  openMenu.value = ''
}

function chooseCount(count: number) {
  emit('selectCount', count)
  openMenu.value = ''
}

function pickFile() {
  if (!canUpload.value) return
  fileInput.value?.click()
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  emit('uploadFiles', files)
}

function closeMenus() {
  openMenu.value = ''
}

onMounted(() => {
  document.addEventListener('click', closeMenus)
  const updateHeight = () => {
    if (dockElement.value) emit('resize', dockElement.value.getBoundingClientRect().height)
  }
  updateHeight()
  if (typeof ResizeObserver !== 'undefined' && dockElement.value) {
    dockObserver = new ResizeObserver(updateHeight)
    dockObserver.observe(dockElement.value)
  }
})
onBeforeUnmount(() => {
  document.removeEventListener('click', closeMenus)
  dockObserver?.disconnect()
})
</script>

<template>
  <div ref="dockElement" class="bottom-dock">
    <!-- 已叠加效果：每个标签都可单独移除 -->
    <div v-if="selectedEffects.length" class="effect-tip">
      <span class="effect-tip__label">已叠加 {{ selectedEffects.length }} 个效果</span>
      <span
        v-for="effect in selectedEffects"
        :key="effect.value"
        class="effect-tip__chip"
        :title="`效果要求：${effect.instruction}`"
      >
        <i>{{ effect.emoji }}</i>
        <span>{{ effect.title }}</span>
        <button
          class="effect-tip__close"
          type="button"
          :title="`移除${effect.title}效果`"
          @click.stop="emit('removeEffect', effect.value)"
        >
          ×
        </button>
      </span>
    </div>

    <div class="prompt-input-area">
      <div v-if="recentWorks.length" class="recent-works" aria-label="最近生成的图片">
        <div class="recent-works__heading">
          <span>最近生成</span>
          <small>点击添加为参考图</small>
        </div>
        <div class="recent-works__list">
          <button
            v-for="work in recentWorks"
            :key="work.fileId ?? work.url"
            class="recent-work"
            :class="{ 'is-disabled': references.length >= MAX_REFERENCES || uploading || selectingRecentWork }"
            type="button"
            :disabled="references.length >= MAX_REFERENCES || uploading || selectingRecentWork"
            :title="references.length >= MAX_REFERENCES ? `参考图已达 ${MAX_REFERENCES} 张上限，请先移除一张` : work.prompt || '添加为参考图'"
            :aria-label="`添加最近作品为参考图：${work.prompt || `作品 ${work.fileId ?? ''}`}`"
            @click="emit('selectRecentWork', work)"
          >
            <img :src="work.displayUrl" alt="" loading="lazy" />
          </button>
        </div>
        <span v-if="references.length >= MAX_REFERENCES" class="recent-works__notice" role="status">
          已达到 {{ MAX_REFERENCES }} 张参考图上限，请先移除一张再添加。
        </span>
        <span v-else-if="selectingRecentWork" class="recent-works__notice" role="status">
          正在读取并添加图片…
        </span>
      </div>

      <div class="prompt-input-row">
      <button
        class="upload-box"
        :class="{ 'is-disabled': !canUpload }"
        type="button"
        :disabled="!canUpload"
        :title="
          references.length >= MAX_REFERENCES ? `最多添加 ${MAX_REFERENCES} 张参考图` : '上传参考图'
        "
        @click.stop="pickFile"
      >
        <span class="upload-box-icon">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M16 16l-4-4-4 4M12 12v9"></path>
            <path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"></path>
          </svg>
        </span>
        <span class="upload-box-text app-loading-label">
          <span
            v-if="uploading"
            class="app-loading-spinner app-loading-spinner--small"
            aria-hidden="true"
          ></span>
          {{
            uploading
              ? '上传中'
              : references.length
                ? `${references.length}/${MAX_REFERENCES}`
                : '上传图片'
          }}
        </span>
        <span class="upload-box-sub">{{
          references.length >= MAX_REFERENCES ? '已达上限' : `最多${MAX_REFERENCES}张`
        }}</span>
      </button>

      <div v-if="references.length" class="reference-list" aria-label="已上传参考图">
        <div
          v-for="reference in references"
          :key="reference.id"
          class="reference-item"
          :title="reference.fileName"
        >
          <img :src="reference.previewUrl" :alt="reference.fileName" />
          <button
            class="reference-item__remove"
            type="button"
            :aria-label="`删除参考图 ${reference.fileName}`"
            :title="`删除 ${reference.fileName}`"
            @click.stop="emit('removeReference', reference.id)"
          >
            ×
          </button>
        </div>
      </div>


      <div class="textarea-wrapper">
        <textarea
          v-model="prompt"
          class="prompt-textarea"
          maxlength="500"
          :placeholder="placeholder"
        ></textarea>
        <span class="char-count">{{ prompt.length }}/500</span>
      </div>
      </div>
    </div>

    <div class="dock-footer">
      <div class="dock-params-left">
        <div class="param-btn" @click.stop="toggleMenu('model')">
          <span>{{ modelLabel }}</span>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
          <div v-if="openMenu === 'model'" class="param-menu model-menu" @click.stop>
            <div v-if="!models.length" class="param-menu-item is-empty">暂无可用模型</div>
            <button
              v-for="model in models"
              :key="model.value"
              class="param-menu-item"
              :class="{ active: model.value === selectedModelValue }"
              type="button"
              @click="chooseModel(model.value)"
            >
              <span>{{ model.label }}</span>
            </button>
          </div>
        </div>

        <div class="param-btn" @click.stop="toggleMenu('count')">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          </svg>
          <span>{{ selectedCount }} 张</span>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
          <div v-if="openMenu === 'count'" class="param-menu count-menu" @click.stop>
            <button
              v-for="count in [1, 2, 3, 4]"
              :key="count"
              class="param-menu-item"
              :class="{ active: count === selectedCount }"
              type="button"
              @click="chooseCount(count)"
            >
              <span>{{ count }} 张</span>
            </button>
          </div>
        </div>

        <div class="param-btn" @click.stop="toggleMenu('advanced')">
          <svg
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <line x1="4" y1="21" x2="4" y2="14"></line>
            <line x1="4" y1="10" x2="4" y2="3"></line>
            <line x1="12" y1="21" x2="12" y2="12"></line>
            <line x1="12" y1="8" x2="12" y2="3"></line>
            <line x1="20" y1="21" x2="20" y2="16"></line>
            <line x1="20" y1="12" x2="20" y2="3"></line>
          </svg>
          <span style="color: #059669">高级设置</span>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polyline points="6 9 12 15 18 9"></polyline>
          </svg>
          <div v-if="openMenu === 'advanced'" class="param-menu advanced-menu" @click.stop>
            <div class="param-menu__group-label">清晰度</div>
            <button
              v-for="option in RESOLUTION_OPTIONS"
              :key="option.value"
              type="button"
              class="param-menu-item res-item"
              :class="{ active: option.value === resolution }"
              @click="emit('updateResolution', option.value)"
            >
              <span class="res-item__name">{{ option.value }}</span>
              <small>{{ option.dimension }}</small>
            </button>
          </div>
        </div>

        <button
          class="param-btn continuous-reference-toggle"
          :class="{ active: continuousReference }"
          type="button"
          :aria-pressed="continuousReference"
          title="开启后，每次生成完成会自动把最后一张图作为下一次参考图，不会自动再次生成"
          @click.stop="emit('toggleContinuousReference')"
        >
          <i class="ri-loop-right-line" aria-hidden="true"></i>
          <span>连续生图</span>
        </button>
      </div>

      <div class="dock-actions-right">
        <div class="link-sample" @click="emit('samples')">
          <span>💡</span> 查看示例
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polyline points="9 18 15 12 9 6"></polyline>
          </svg>
        </div>
        <div class="btn-generate-wrapper">
          <button class="btn-generate" :aria-busy="generating" @click="emit('generate')">
            <span
              v-if="generating"
              class="app-loading-spinner app-loading-spinner--small"
              aria-hidden="true"
            ></span>
            <svg
              v-else
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
            >
              <path
                d="M15 4V2m0 20v-2M4 15H2m20 0h-2m-1.7-8.3l-1.4 1.4M6.1 17.9l-1.4 1.4m0-12.8l1.4 1.4m11.8 11.8l1.4 1.4"
              />
              <path d="M12 8l4 4-7 7-4-4 7-7z" />
            </svg>
            {{ generating ? '生成中...' : '立即生成' }}
          </button>
        </div>
      </div>
    </div>

    <input ref="fileInput" hidden type="file" accept="image/*" multiple @change="onFileChange" />
  </div>
</template>
