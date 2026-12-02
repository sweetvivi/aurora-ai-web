<script setup lang="ts">
/**
 * 拉伸扩图编辑器
 *
 * 先把画布拉大，再把原图按锚点摆进去；确认后同时导出带扩展区域的图片和蒙版，
 * 交给 `/inpaint` 直接生成扩图结果。
 */
import { computed, onMounted, ref } from 'vue'
import { useMessage } from '@/composables/useMessage'
import {
  MAX_OUTPAINT_HEIGHT,
  MAX_OUTPAINT_WIDTH,
  MIN_OUTPAINT_SIDE,
  OUTPAINT_SIZE_MULTIPLE,
  STRETCH_PRESETS,
  computeOutpaintMaskRect,
  computeStretchPlacement,
  drawOutpaintSource,
  snapStretchSize,
  type StretchSavePayload,
} from '@/views/smart-editing/stretchCanvas'

const props = defineProps<{ imageUrl: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', payload: StretchSavePayload): void
}>()

const message = useMessage()
const imageRef = ref<HTMLImageElement | null>(null)
const working = ref(false)

const natural = ref({ width: 1, height: 1 })
const target = ref({ width: 1024, height: 1024 })
/** 原图在目标画布里的缩放（相对铺满） */
const zoom = ref(1)
/** 锚点：3×3 九宫格 */
const anchor = ref('center')
/** 手动拖拽偏移（目标画布像素） */
const offset = ref({ x: 0, y: 0 })
const stage = ref({ width: 360, height: 360 })

const ANCHORS = [
  ['top-left', 'top-center', 'top-right'],
  ['middle-left', 'center', 'middle-right'],
  ['bottom-left', 'bottom-center', 'bottom-right'],
]

const activePreset = ref('1:1')

/** 原图摆进目标画布后的矩形 */
const placed = computed(() =>
  computeStretchPlacement({
    natural: natural.value,
    target: target.value,
    zoom: zoom.value,
    anchor: anchor.value,
    offset: offset.value,
  }),
)

/** 预览用：目标画布 → 舞台缩放 */
const preview = computed(() => {
  const s = Math.min(
    stage.value.width / target.value.width,
    stage.value.height / target.value.height,
  )
  return {
    canvasW: target.value.width * s,
    canvasH: target.value.height * s,
    imgW: placed.value.w * s,
    imgH: placed.value.h * s,
    imgX: placed.value.x * s,
    imgY: placed.value.y * s,
  }
})

let dragStart: { x: number; y: number; ox: number; oy: number } | null = null

function startDrag(event: PointerEvent) {
  ;(event.target as HTMLElement).setPointerCapture(event.pointerId)
  dragStart = { x: event.clientX, y: event.clientY, ox: offset.value.x, oy: offset.value.y }
}

function onDrag(event: PointerEvent) {
  if (!dragStart) return
  const s = Math.min(
    stage.value.width / target.value.width,
    stage.value.height / target.value.height,
  )
  offset.value = {
    x: dragStart.ox + (event.clientX - dragStart.x) / s,
    y: dragStart.oy + (event.clientY - dragStart.y) / s,
  }
}

function endDrag() {
  dragStart = null
}

function applyPreset(key: string) {
  const preset = STRETCH_PRESETS.find((item) => item.key === key)
  if (!preset) return
  activePreset.value = key
  target.value = { width: preset.width, height: preset.height }
}

function applySize() {
  target.value = snapStretchSize(target.value)
  activePreset.value =
    STRETCH_PRESETS.find(
      (item) => item.width === target.value.width && item.height === target.value.height,
    )?.key ?? ''
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('导出失败'))
        return
      }
      resolve(blob)
    }, 'image/png')
  })
}

function exportImage(): Promise<Blob> {
  const image = imageRef.value
  if (!image) return Promise.reject(new Error('原图尚未加载完成'))
  const canvas = document.createElement('canvas')
  canvas.width = target.value.width
  canvas.height = target.value.height
  const ctx = canvas.getContext('2d')!
  const box = placed.value
  drawOutpaintSource(
    ctx,
    image,
    box,
    target.value,
  )
  return canvasToBlob(canvas)
}

/** 透明 = 需要模型补画的扩展区域，不透明 = 保留原图。 */
function exportMask(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = target.value.width
  canvas.height = target.value.height
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  const box = computeOutpaintMaskRect(placed.value, target.value)
  ctx.fillRect(box.x, box.y, box.w, box.h)
  return canvasToBlob(canvas)
}

async function submit() {
  if (working.value) return
  applySize()
  working.value = true
  try {
    const [image, mask] = await Promise.all([exportImage(), exportMask()])
    emit('save', {
      image,
      mask,
      width: target.value.width,
      height: target.value.height,
    })
  } catch {
    message.error('扩图失败，请重试')
  } finally {
    working.value = false
  }
}

function onImageLoad() {
  const image = imageRef.value
  if (!image) return
  natural.value = { width: image.naturalWidth, height: image.naturalHeight }
  const maxSide = 360
  const s = Math.min(maxSide / natural.value.width, maxSide / natural.value.height)
  stage.value = {
    width: Math.max(120, Math.round(natural.value.width * s)),
    height: Math.max(120, Math.round(natural.value.height * s)),
  }
}

onMounted(() => {
  if (imageRef.value?.complete) onImageLoad()
})
</script>

<template>
  <div class="stretch-mask" @click.self="emit('close')">
    <div class="stretch-modal">
      <header class="stretch-modal__head">
        <span class="stretch-modal__title">AI 拉伸扩图</span>
        <div class="stretch-presets">
          <button
            v-for="preset in STRETCH_PRESETS"
            :key="preset.key"
            type="button"
            class="stretch-preset"
            :class="{ 'is-active': activePreset === preset.key }"
            @click="applyPreset(preset.key)"
          >
            {{ preset.label }}
          </button>
        </div>
        <button class="stretch-modal__close" type="button" @click="emit('close')">×</button>
      </header>

      <div class="stretch-modal__body">
        <div class="stretch-stage">
          <img
            ref="imageRef"
            :src="imageUrl"
            class="stretch-source"
            crossorigin="anonymous"
            @load="onImageLoad"
          />
          <div
            class="stretch-preview"
            :style="{ width: `${preview.canvasW}px`, height: `${preview.canvasH}px` }"
          >
            <img
              :src="imageUrl"
              class="stretch-placed"
              :style="{
                left: `${preview.imgX}px`,
                top: `${preview.imgY}px`,
                width: `${preview.imgW}px`,
                height: `${preview.imgH}px`,
              }"
              crossorigin="anonymous"
              @pointerdown.prevent="startDrag"
              @pointermove="onDrag"
              @pointerup="endDrag"
              @pointercancel="endDrag"
            />
          </div>
        </div>

        <aside class="stretch-panel">
          <div class="stretch-field">
            <label>目标尺寸</label>
            <div class="stretch-size-row">
              <input
                v-model.number="target.width"
                type="number"
                :min="MIN_OUTPAINT_SIDE"
                :max="MAX_OUTPAINT_WIDTH"
                :step="OUTPAINT_SIZE_MULTIPLE"
                @change="applySize"
              />
              <span>×</span>
              <input
                v-model.number="target.height"
                type="number"
                :min="MIN_OUTPAINT_SIDE"
                :max="MAX_OUTPAINT_HEIGHT"
                :step="OUTPAINT_SIZE_MULTIPLE"
                @change="applySize"
              />
            </div>
          </div>

          <div class="stretch-field">
            <label>原图缩放 {{ Math.round(zoom * 100) }}%</label>
            <input v-model.number="zoom" type="range" min="0.2" max="1.6" step="0.02" />
          </div>

          <div class="stretch-field">
            <label>锚点</label>
            <div class="stretch-anchors">
              <template v-for="row in ANCHORS" :key="row.join('-')">
                <button
                  v-for="key in row"
                  :key="key"
                  type="button"
                  class="stretch-anchor"
                  :class="{ 'is-active': anchor === key }"
                  @click="anchor = key"
                />
              </template>
            </div>
          </div>

          <button type="button" class="stretch-reset" @click="offset = { x: 0, y: 0 }">
            重置位置
          </button>
        </aside>
      </div>

      <footer class="stretch-modal__foot">
        <span class="stretch-tip">拖拽预览中的图片可微调位置</span>
        <div class="stretch-actions">
          <button type="button" class="stretch-btn" @click="emit('close')">取消</button>
          <button
            type="button"
            class="stretch-btn stretch-btn--primary"
            :disabled="working"
            @click="submit"
          >
            <span
              v-if="working"
              class="app-loading-spinner app-loading-spinner--small"
              aria-hidden="true"
            ></span>
            {{ working ? '处理中…' : '开始 AI 扩图' }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.stretch-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--se-scrim);
  backdrop-filter: blur(2px);
}
.stretch-modal {
  display: flex;
  flex-direction: column;
  width: min(940px, 94vw);
  max-height: 90vh;
  border: 1px solid var(--se-field-line);
  border-radius: 12px;
  background: var(--se-raise);
  color: var(--se-ink);
  overflow: hidden;
}
.stretch-modal__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--se-field-line-weak);
}
.stretch-modal__title {
  font-size: 14px;
  font-weight: 600;
  flex-shrink: 0;
}
.stretch-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
}
.stretch-preset {
  padding: 4px 10px;
  border: 1px solid var(--se-field-line);
  border-radius: 999px;
  background: transparent;
  color: var(--se-ink-3);
  font-size: 11.5px;
  cursor: pointer;
}
.stretch-preset.is-active {
  border-color: var(--se-accent);
  background: var(--se-accent-soft-2);
  color: var(--se-accent-ink);
}
.stretch-modal__close {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--se-ink-3);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.stretch-modal__body {
  display: flex;
  gap: 16px;
  padding: 16px;
  min-height: 0;
}
.stretch-stage {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 380px;
  border-radius: 10px;
  background: var(--se-inset);
}
.stretch-source {
  display: none;
}
.stretch-preview {
  position: relative;
  overflow: hidden;
  box-shadow: inset 0 0 0 1px rgba(148, 163, 184, 0.5);
  background:
    linear-gradient(45deg, var(--se-checker) 25%, transparent 25%),
    linear-gradient(-45deg, var(--se-checker) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--se-checker) 75%),
    linear-gradient(-45deg, transparent 75%, var(--se-checker) 75%);
  background-color: var(--se-inset);
  background-size: 18px 18px;
  background-position:
    0 0,
    0 9px,
    9px -9px,
    -9px 0;
}
.stretch-placed {
  position: absolute;
  cursor: move;
  touch-action: none;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.5);
}
.stretch-panel {
  width: 220px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.stretch-field {
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
  color: var(--se-ink-3);
}
.stretch-size-row {
  display: flex;
  align-items: center;
  gap: 6px;
}
.stretch-size-row input {
  width: 100%;
  padding: 6px 8px;
  border: 1px solid var(--se-field-line);
  border-radius: 6px;
  background: var(--se-inset);
  color: var(--se-ink);
  font-size: 12px;
}
.stretch-field input[type='range'] {
  accent-color: var(--se-accent);
}
.stretch-anchors {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  width: 96px;
}
.stretch-anchor {
  aspect-ratio: 1;
  border: 1px solid var(--se-field-line);
  border-radius: 4px;
  background: var(--se-inset);
  cursor: pointer;
}
.stretch-anchor.is-active {
  border-color: var(--se-accent);
  background: var(--se-accent-fill);
}
.stretch-reset {
  padding: 7px 12px;
  border: 1px solid var(--se-field-line);
  border-radius: 7px;
  background: transparent;
  color: var(--se-ink-2);
  font-size: 12px;
  cursor: pointer;
}
.stretch-modal__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid var(--se-field-line-weak);
}
.stretch-tip {
  color: var(--se-ink-4);
  font-size: 12px;
}
.stretch-actions {
  display: flex;
  gap: 8px;
}
.stretch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 18px;
  border: 1px solid var(--se-field-line);
  border-radius: 7px;
  background: transparent;
  color: var(--se-ink-2);
  font-size: 13px;
  cursor: pointer;
}
.stretch-btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #6366f1, var(--se-accent));
  color: #fff;
  font-weight: 600;
}
.stretch-btn--primary:disabled {
  opacity: 0.6;
  cursor: default;
}
@media (max-width: 760px) {
  .stretch-modal__body {
    flex-direction: column;
  }
  .stretch-panel {
    width: 100%;
  }
}
</style>
