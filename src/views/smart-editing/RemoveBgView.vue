<script setup lang="ts">
/**
 * 智能抠图 · 编辑页
 *
 * 复刻 ai1foo「出图店长-修图」画板里的一键抠图流程：
 *   上传（POST /files）→ 一键抠图（POST /matting | /matting2）→ 下载透明 PNG。
 *
 * 接口需求见 `docs/smartEditApi.md`。
 */
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import { useMessage } from '@/composables/useMessage'
import { useLoginGate } from '@/composables/useLoginGate'
import SvgIcon from '@/components/SvgIcon.vue'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { fetchMediaBlob } from '@/utils/protectedMedia'
import { syncImagesToCanvasLibrary } from '@/utils/canvasAssetSync'
import { toUserMessage } from '@/utils/backendError'
import {
  matting,
  matting2,
  uploadAsset,
  validateImageFile,
  MAX_IMAGE_BYTES,
} from '@/api/smartEditing'

type Engine = 'v1' | 'v2'

const router = useRouter()
const message = useMessage()
const { requireLogin } = useLoginGate()

const fileInput = ref<HTMLInputElement | null>(null)
const dragOver = ref(false)
const uploading = ref(false)
const running = ref(false)
const engine = ref<Engine>('v1')
const sourceUrl = ref('')
const sourceName = ref('')
const resultUrl = ref('')

const maxMb = Math.round(MAX_IMAGE_BYTES / 1024 / 1024)

function pick() {
  if (!requireLogin()) return
  fileInput.value?.click()
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) await handleFile(file)
}

function onDrop(event: DragEvent) {
  dragOver.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void handleFile(file)
}

async function handleFile(file: File) {
  if (!requireLogin()) return
  const invalid = validateImageFile(file)
  if (invalid) {
    message.error(invalid)
    return
  }
  uploading.value = true
  resultUrl.value = ''
  try {
    const asset = await uploadAsset(file, 'canvas')
    sourceUrl.value = asset.url
    sourceName.value = file.name
  } catch (error) {
    message.error(toUserMessage(error, 'upload'))
  } finally {
    uploading.value = false
  }
}

async function run() {
  if (!requireLogin()) return
  if (!sourceUrl.value) return
  try {
    await ElMessageBox.confirm('确认开始处理当前图片？', '一键抠图', {
      confirmButtonText: '开始抠图',
      cancelButtonText: '取消',
      type: 'info',
    })
  } catch {
    return
  }
  running.value = true
  try {
    const url =
      engine.value === 'v2' ? await matting2(sourceUrl.value) : await matting(sourceUrl.value)
    resultUrl.value = url
    // 抠图结果同步进 AI 画布素材库（失败静默，不影响下载）
    void syncImagesToCanvasLibrary([url], { prompt: sourceName.value, label: 'AI 抠图' })
    message.success('抠图完成')
  } catch (error) {
    message.error(toUserMessage(error, 'generate'))
  } finally {
    running.value = false
  }
}

async function download() {
  if (!requireLogin()) return
  if (!resultUrl.value) return
  const name = `抠图_${Date.now()}.png`
  try {
    const blob = await fetchMediaBlob(resultUrl.value)
    const objectUrl = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = objectUrl
    anchor.download = name
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
  } catch {
    window.open(resultUrl.value, '_blank', 'noopener')
  }
}

function reset() {
  sourceUrl.value = ''
  sourceName.value = ''
  resultUrl.value = ''
}
</script>

<template>
  <div class="se-page">
    <!-- 顶栏：全站统一实现（搜索 + 通知 / 帮助 / 设置 / 账号） -->
    <AppTopBar />

    <div class="page editing-page">
      <header class="editing-page__head">
        <button class="back-btn" type="button" @click="router.push('/smart-editing')">
          <SvgIcon name="arrow-left" :size="16" />返回
        </button>
        <h1 class="editing-page__title">智能抠图</h1>
        <p class="editing-page__desc">上传图片，AI 自动识别主体并移除背景</p>
      </header>

      <div v-if="!sourceUrl" class="upload-workspace">
        <div
          class="upload-zone"
          :class="{ 'is-over': dragOver, 'is-loading': uploading }"
          @click="pick"
          @dragover.prevent="dragOver = true"
          @dragleave.prevent="dragOver = false"
          @drop.prevent="onDrop"
        >
          <SvgIcon
            :name="uploading ? 'refresh' : 'upload'"
            :size="40"
            :class="{ 'app-spin-icon': uploading }"
          />
          <strong>{{ uploading ? '上传中…' : '点击或拖拽上传图片' }}</strong>
          <small>支持 JPG、PNG、WEBP，最大 {{ maxMb }}MB</small>
        </div>
        <input
          ref="fileInput"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          hidden
          @change="onFileChange"
        />
      </div>

      <div v-else class="bg-workspace">
        <div class="bg-toolbar">
          <div class="engine-switch" role="tablist">
            <button
              type="button"
              class="engine-option"
              :class="{ active: engine === 'v1' }"
              @click="engine = 'v1'"
            >
              快速抠图
            </button>
            <button
              type="button"
              class="engine-option"
              :class="{ active: engine === 'v2' }"
              @click="engine = 'v2'"
            >
              精细抠图 2.0
            </button>
          </div>
          <div class="bg-toolbar__actions">
            <button class="ghost-btn" type="button" :disabled="running" @click="reset">
              <SvgIcon name="retry" :size="15" />重新上传
            </button>
            <button class="primary-btn" type="button" :disabled="running" @click="run">
              <span
                v-if="running"
                class="app-loading-spinner app-loading-spinner--small"
                aria-hidden="true"
              ></span>
              <SvgIcon v-else name="sparkles" :size="15" />
              {{ running ? '抠图中…' : '开始抠图' }}
            </button>
          </div>
        </div>

        <div class="compare-grid">
          <figure class="compare-card">
            <figcaption>
              原图<span>{{ sourceName }}</span>
            </figcaption>
            <div class="compare-stage">
              <img :src="sourceUrl" alt="原图" />
            </div>
          </figure>
          <figure class="compare-card">
            <figcaption>
              抠图结果
              <button v-if="resultUrl" class="download-link" type="button" @click="download">
                <SvgIcon name="download" :size="14" />下载 PNG
              </button>
            </figcaption>
            <div class="compare-stage compare-stage--checker">
              <img v-if="resultUrl" :src="resultUrl" alt="抠图结果" />
              <div v-else class="compare-empty">
                <SvgIcon
                  :name="running ? 'refresh' : 'image-generation'"
                  :size="30"
                  :class="{ 'app-spin-icon': running }"
                />
                <span>{{ running ? 'AI 正在处理…' : '结果将在这里显示' }}</span>
              </div>
            </div>
          </figure>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.editing-page {
  max-width: 1160px;
  margin: 0 auto;
}
.editing-page__head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}
.editing-page__title {
  font-size: 20px;
  font-weight: 650;
}
.editing-page__desc {
  margin-left: auto;
  color: var(--c-text-secondary);
  font-size: 12px;
}
.back-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 10px;
  border: 1px solid var(--c-border);
  border-radius: var(--radius);
  background: #fff;
  color: var(--c-text-regular);
  font-size: 12px;
  cursor: pointer;
  transition: var(--transition);
}
.back-btn:hover {
  border-color: var(--c-primary-border);
  color: var(--c-primary);
  background: var(--c-primary-light);
}

.upload-workspace {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 480px;
  border: 2px dashed var(--c-border);
  border-radius: var(--radius-lg);
  background: #fff;
  transition: var(--transition);
}
.upload-zone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 40px;
  width: 100%;
  min-height: 480px;
  color: var(--c-text-secondary);
  cursor: pointer;
  border-radius: var(--radius-lg);
  transition: var(--transition);
}
.upload-zone:hover,
.upload-zone.is-over {
  background: var(--c-primary-light);
  color: var(--c-primary);
}
.upload-zone.is-loading {
  pointer-events: none;
}
.upload-zone strong {
  color: var(--c-text);
  font-size: 15px;
  font-weight: 600;
}
.upload-zone small {
  font-size: 12px;
}

.bg-workspace {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.bg-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 10px 14px;
  border: 1px solid var(--c-border);
  border-radius: var(--radius-lg);
  background: #fff;
}
.engine-switch {
  display: inline-flex;
  padding: 3px;
  border-radius: 10px;
  background: var(--c-bg);
}
.engine-option {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--c-text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: var(--transition);
}
.engine-option.active {
  background: #fff;
  color: var(--c-primary);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.08);
  font-weight: 600;
}
.bg-toolbar__actions {
  display: inline-flex;
  gap: 10px;
}
.ghost-btn,
.primary-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 16px;
  border-radius: 9px;
  font-size: 13px;
  cursor: pointer;
  transition: var(--transition);
}
.ghost-btn {
  border: 1px solid var(--c-border);
  background: #fff;
  color: var(--c-text-regular);
}
.ghost-btn:hover {
  border-color: var(--c-primary-border);
  color: var(--c-primary);
}
.primary-btn {
  border: 1px solid transparent;
  background: var(--c-primary);
  color: #fff;
  font-weight: 600;
}
.primary-btn:disabled,
.ghost-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.compare-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}
.compare-card {
  margin: 0;
  border: 1px solid var(--c-border);
  border-radius: var(--radius-lg);
  background: #fff;
  overflow: hidden;
}
.compare-card figcaption {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--c-border);
  color: var(--c-text);
  font-size: 13px;
  font-weight: 600;
}
.compare-card figcaption span {
  max-width: 60%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--c-text-secondary);
  font-size: 11px;
  font-weight: 400;
}
.compare-stage {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 380px;
  padding: 16px;
}
.compare-stage img {
  max-width: 100%;
  max-height: 460px;
  object-fit: contain;
}
.compare-stage--checker {
  background-color: #f4f6fb;
  background-image:
    linear-gradient(45deg, #e2e6f0 25%, transparent 25%),
    linear-gradient(-45deg, #e2e6f0 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, #e2e6f0 75%),
    linear-gradient(-45deg, transparent 75%, #e2e6f0 75%);
  background-size: 18px 18px;
  background-position:
    0 0,
    0 9px,
    9px -9px,
    -9px 0;
}
.compare-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--c-text-secondary);
  font-size: 12px;
}
.download-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--c-primary-border);
  border-radius: 7px;
  background: var(--c-primary-light);
  color: var(--c-primary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

@media (max-width: 860px) {
  .editing-page__head {
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
  }
  .editing-page__desc {
    margin-left: 0;
  }
  .compare-grid {
    grid-template-columns: 1fr;
  }
}
</style>
