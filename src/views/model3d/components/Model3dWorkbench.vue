<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { model3dDensities, model3dSamples } from '../model3d.data'
import { useLoginGate } from '@/composables/useLoginGate'

const emit = defineEmits<{ toast: [message: string] }>()

const { requireLogin } = useLoginGate()
const fileInput = ref<HTMLInputElement | null>(null)
const dragging = ref(false)
const textureOn = ref(true)
const density = ref<(typeof model3dDensities)[number]>('快速')
const activeSample = ref(model3dSamples[0]?.name ?? '')
const fileName = ref('')
const previewUrl = ref('')
const generating = ref(false)
let objectUrl = ''
let generateTimer = 0

function toast(message: string) {
  emit('toast', message)
}

function openFilePicker() {
  if (!requireLogin()) return
  fileInput.value?.click()
}

function clearObjectUrl() {
  if (objectUrl) URL.revokeObjectURL(objectUrl)
  objectUrl = ''
}

function resetUpload() {
  clearObjectUrl()
  if (fileInput.value) fileInput.value.value = ''
  fileName.value = ''
  previewUrl.value = ''
  toast('已移除上传图片')
}

function handleFile(file?: File) {
  if (!requireLogin()) return
  if (!file) return
  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    toast('请选择 JPG 或 PNG 图片')
    return
  }
  clearObjectUrl()
  objectUrl = URL.createObjectURL(file)
  previewUrl.value = objectUrl
  fileName.value = file.name
  toast('图片已选择，可以生成 3D 模型')
}

function onDropzoneClick(event: MouseEvent) {
  const target = event.target as HTMLElement
  if (target.closest('button, input')) return
  openFilePicker()
}

function onDragEnter(event: DragEvent) {
  event.preventDefault()
  dragging.value = true
}

function onDragLeave(event: DragEvent) {
  event.preventDefault()
  dragging.value = false
}

function onDrop(event: DragEvent) {
  event.preventDefault()
  dragging.value = false
  if (!requireLogin()) return
  handleFile(event.dataTransfer?.files?.[0])
}

function selectSample(name: string) {
  activeSample.value = name
  toast(`已选择${name}示例`)
}

function toggleTexture() {
  textureOn.value = !textureOn.value
  toast(textureOn.value ? '纹理已开启' : '纹理已关闭')
}

function selectDensity(value: (typeof model3dDensities)[number]) {
  density.value = value
  toast(`网格密度：${value}`)
}

function generate() {
  if (!requireLogin()) return
  if (generating.value) return
  generating.value = true
  toast('已提交（演示模式）')
  window.clearTimeout(generateTimer)
  generateTimer = window.setTimeout(() => {
    generating.value = false
    toast('演示完成；接入模型服务后可生成真实结果')
  }, 1500)
}

onUnmounted(() => {
  window.clearTimeout(generateTimer)
  clearObjectUrl()
})
</script>

<template>
  <section class="hero" id="home">
    <span class="shape shape-cubes" aria-hidden="true" />
    <span class="shape shape-shapes" aria-hidden="true" />
    <span class="shape shape-vector" aria-hidden="true" />
    <span class="shape shape-dice" aria-hidden="true" />
    <div class="hero-inner">
      <h1>闪电般快速的 AI 3D 模型生成器</h1>
      <p class="hero-subtitle">支持文字描述或图片秒速转换为精美 3D 模型</p>

      <div class="generator-card">
        <div class="workbench">
          <div class="upload-column">
            <div
              class="dropzone"
              :class="{ dragging }"
              role="group"
              aria-label="上传或选择示例图片"
              @click="onDropzoneClick"
              @dragenter="onDragEnter"
              @dragover="onDragEnter"
              @dragleave="onDragLeave"
              @drop="onDrop"
            >
              <svg class="upload-icon" viewBox="0 0 32 32" aria-hidden="true"><path d="M8 23.5h16a5 5 0 0 0 .4-10A8.2 8.2 0 0 0 9 11.8a6 6 0 0 0-1 11.7Z"/><path d="M16 22V13m0 0-3.5 3.5M16 13l3.5 3.5"/></svg>
              <span class="drop-title">{{ fileName || '拖拽图片到此处或' }}</span>
              <button class="upload-action" type="button" @click.stop="openFilePicker">点击上传</button>
              <span class="upload-hint">支持 jpg、png 格式</span>
              <input
                ref="fileInput"
                class="visually-hidden"
                type="file"
                accept="image/jpeg,image/png"
                @change="handleFile(($event.target as HTMLInputElement).files?.[0])"
              >
              <span class="sample-heading">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18h6m-5 3h4m-2-20a7 7 0 0 0-4 12.7c.6.4 1 1 1 1.8h6c0-.8.4-1.4 1-1.8A7 7 0 0 0 12 1Z"/></svg>
                没有图片？试试这些示例：
              </span>
              <div class="sample-list" role="group" aria-label="示例图片">
                <button
                  v-for="sample in model3dSamples"
                  :key="sample.name"
                  class="sample"
                  :class="{ active: activeSample === sample.name }"
                  type="button"
                  :aria-label="`选择${sample.name}示例`"
                  :aria-pressed="activeSample === sample.name"
                  @click.stop="selectSample(sample.name)"
                >
                  <img :src="sample.src" alt="">
                </button>
              </div>
            </div>

            <div v-if="previewUrl" class="uploaded-file">
              <img :src="previewUrl" alt="已选择图片预览">
              <span>{{ fileName }}</span>
              <button type="button" aria-label="移除已选择图片" @click="resetUpload">×</button>
            </div>

            <div class="settings-panel">
              <button class="texture-control" type="button" :aria-pressed="textureOn" @click="toggleTexture">
                <span class="setting-label">
                  <svg class="paint-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.4-3.4 1.7 1.7 0 0 1 1.2-2.9H18a3 3 0 0 0 3-3c0-4.8-4-8.7-9-8.7Z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10" cy="7.5" r="1"/><circle cx="15" cy="8" r="1"/></svg>
                  纹理
                </span>
                <span class="switch" aria-hidden="true" />
              </button>
              <div class="density-control">
                <span class="setting-label">
                  <svg class="mesh-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z"/><path d="m3.5 7.5 8.5 5 8.5-5M12 12.5V22M7.5 4.5l9 5v5"/></svg>
                  网格密度
                </span>
                <div class="density-options" role="group" aria-label="网格密度">
                  <button
                    v-for="item in model3dDensities"
                    :key="item"
                    type="button"
                    :class="{ selected: density === item }"
                    :aria-pressed="density === item"
                    @click="selectDensity(item)"
                  >
                    {{ item }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div class="preview-column">
            <video
              class="preview-video"
              autoplay
              loop
              muted
              playsinline
              poster="/3d-model/preview-poster.png"
              src="/3d-model/preview.webm"
              aria-label="AI 3D 模型生成前后对比"
            />
            <button
              class="generate-button"
              type="button"
              :disabled="generating"
              :aria-busy="generating"
              @click="generate"
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 2 5 13h6l-.5 9L19 10h-6l.5-8Z"/></svg>
              <span class="generate-label">{{ generating ? '生成中...' : '生成 3D' }}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
