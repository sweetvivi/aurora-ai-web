<script setup lang="ts">
/**
 * 本地裁剪编辑器
 *
 * 上游的「AI 智能裁剪」并不调用任何接口：纯 canvas 本地裁剪 + 1.5s 假的进度延迟，
 * 结果再走 `POST /files`（save=crop）上传。这里保持同样的行为。
 */
import { computed, onMounted, ref } from 'vue'
import { useMessage } from '@/composables/useMessage'

const props = defineProps<{ imageUrl: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', file: File): void
}>()

const message = useMessage()
const imageRef = ref<HTMLImageElement | null>(null)
const working = ref(false)

const RATIOS = [
  { key: 'free', label: '自由', value: 0 },
  { key: '1:1', label: '1:1', value: 1 },
  { key: '4:3', label: '4:3', value: 4 / 3 },
  { key: '3:4', label: '3:4', value: 3 / 4 },
  { key: '16:9', label: '16:9', value: 16 / 9 },
  { key: '9:16', label: '9:16', value: 9 / 16 },
]
const ratioKey = ref('free')
const ratio = computed(() => RATIOS.find((item) => item.key === ratioKey.value)?.value ?? 0)

/** 图片在页面上的显示尺寸 */
const box = ref({ width: 0, height: 0 })
const natural = ref({ width: 1, height: 1 })
/** 裁剪框（显示坐标系） */
const rect = ref({ x: 0, y: 0, w: 0, h: 0 })

type Mode = 'move' | 'e' | 'w' | 'n' | 's' | 'ne' | 'nw' | 'se' | 'sw'
let drag: { mode: Mode; startX: number; startY: number; origin: typeof rect.value } | null = null

function onImageLoad() {
  const image = imageRef.value
  if (!image) return
  natural.value = { width: image.naturalWidth, height: image.naturalHeight }
  box.value = { width: image.clientWidth, height: image.clientHeight }
  resetRect()
}

function resetRect() {
  const { width, height } = box.value
  const side = Math.min(width, height) * 0.8
  rect.value = {
    x: (width - side) / 2,
    y: (height - side) / 2,
    w: side,
    h: side,
  }
  applyRatio()
}

function clampRect() {
  const { width, height } = box.value
  const r = rect.value
  r.w = Math.max(24, Math.min(r.w, width))
  r.h = Math.max(24, Math.min(r.h, height))
  r.x = Math.max(0, Math.min(r.x, width - r.w))
  r.y = Math.max(0, Math.min(r.y, height - r.h))
}

/** 按当前比例约束裁剪框 */
function applyRatio() {
  const value = ratio.value
  if (!value) return
  const r = rect.value
  const centerX = r.x + r.w / 2
  const centerY = r.y + r.h / 2
  const maxW = Math.min(box.value.width, box.value.height * value)
  let w = Math.min(r.w, maxW)
  let h = w / value
  if (h > box.value.height) {
    h = box.value.height
    w = h * value
  }
  rect.value = { x: centerX - w / 2, y: centerY - h / 2, w, h }
  clampRect()
}

function selectRatio(key: string) {
  ratioKey.value = key
  applyRatio()
}

function startDrag(mode: Mode, event: PointerEvent) {
  event.stopPropagation()
  ;(event.target as HTMLElement).setPointerCapture(event.pointerId)
  drag = {
    mode,
    startX: event.clientX,
    startY: event.clientY,
    origin: { ...rect.value },
  }
}

function onDrag(event: PointerEvent) {
  if (!drag) return
  const dx = event.clientX - drag.startX
  const dy = event.clientY - drag.startY
  const origin = drag.origin
  const next = { ...origin }

  if (drag.mode === 'move') {
    next.x = origin.x + dx
    next.y = origin.y + dy
  } else {
    if (drag.mode.includes('e')) next.w = origin.w + dx
    if (drag.mode.includes('s')) next.h = origin.h + dy
    if (drag.mode.includes('w')) {
      next.w = origin.w - dx
      next.x = origin.x + dx
    }
    if (drag.mode.includes('n')) {
      next.h = origin.h - dy
      next.y = origin.y + dy
    }
    if (ratio.value) {
      const value = ratio.value
      if (drag.mode === 'e' || drag.mode === 'w') next.h = next.w / value
      else if (drag.mode === 'n' || drag.mode === 's') next.w = next.h * value
      else next.h = next.w / value
    }
  }

  rect.value = next
  clampRect()
}

function endDrag() {
  drag = null
}

function exportCrop(): Promise<File> {
  const image = imageRef.value!
  const scaleX = natural.value.width / box.value.width
  const scaleY = natural.value.height / box.value.height
  const sx = Math.round(rect.value.x * scaleX)
  const sy = Math.round(rect.value.y * scaleY)
  const sw = Math.max(1, Math.round(rect.value.w * scaleX))
  const sh = Math.max(1, Math.round(rect.value.h * scaleY))

  const canvas = document.createElement('canvas')
  canvas.width = sw
  canvas.height = sh
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('裁剪失败'))
        return
      }
      resolve(new File([blob], `crop_${Date.now()}.png`, { type: 'image/png' }))
    }, 'image/png')
  })
}

async function submit() {
  if (working.value) return
  working.value = true
  try {
    const file = await exportCrop()
    // 上游在本地裁剪后有一段 1.5s 的假延迟，这里保留同样的手感
    await new Promise((resolve) => setTimeout(resolve, 1500))
    emit('save', file)
  } catch {
    message.error('裁剪失败，请重试')
  } finally {
    working.value = false
  }
}

onMounted(() => {
  const image = imageRef.value
  if (image?.complete) onImageLoad()
})
</script>

<template>
  <div class="crop-mask" @click.self="emit('close')">
    <div class="crop-modal">
      <header class="crop-modal__head">
        <span class="crop-modal__title">AI 智能裁剪</span>
        <div class="crop-ratios">
          <button
            v-for="item in RATIOS"
            :key="item.key"
            type="button"
            class="crop-ratio"
            :class="{ 'is-active': ratioKey === item.key }"
            @click="selectRatio(item.key)"
          >
            {{ item.label }}
          </button>
        </div>
        <button class="crop-modal__close" type="button" @click="emit('close')">×</button>
      </header>

      <div class="crop-modal__stage">
        <div class="crop-box" :style="{ width: `${box.width}px`, height: `${box.height}px` }">
          <img
            ref="imageRef"
            :src="imageUrl"
            class="crop-image"
            crossorigin="anonymous"
            @load="onImageLoad"
          />
          <div
            class="crop-rect"
            :style="{
              left: `${rect.x}px`,
              top: `${rect.y}px`,
              width: `${rect.w}px`,
              height: `${rect.h}px`,
            }"
            @pointerdown.prevent="startDrag('move', $event)"
            @pointermove="onDrag"
            @pointerup="endDrag"
            @pointercancel="endDrag"
          >
            <span class="crop-handle crop-handle--nw" @pointerdown.prevent="startDrag('nw', $event)" />
            <span class="crop-handle crop-handle--n" @pointerdown.prevent="startDrag('n', $event)" />
            <span class="crop-handle crop-handle--ne" @pointerdown.prevent="startDrag('ne', $event)" />
            <span class="crop-handle crop-handle--e" @pointerdown.prevent="startDrag('e', $event)" />
            <span class="crop-handle crop-handle--se" @pointerdown.prevent="startDrag('se', $event)" />
            <span class="crop-handle crop-handle--s" @pointerdown.prevent="startDrag('s', $event)" />
            <span class="crop-handle crop-handle--sw" @pointerdown.prevent="startDrag('sw', $event)" />
            <span class="crop-handle crop-handle--w" @pointerdown.prevent="startDrag('w', $event)" />
          </div>
        </div>
      </div>

      <footer class="crop-modal__foot">
        <span class="crop-size">
          输出尺寸 {{ Math.round(rect.w * (natural.width / (box.width || 1))) }} ×
          {{ Math.round(rect.h * (natural.height / (box.height || 1))) }}
        </span>
        <div class="crop-actions">
          <button type="button" class="crop-btn" @click="emit('close')">取消</button>
          <button type="button" class="crop-btn crop-btn--primary" :disabled="working" @click="submit">
            <span
              v-if="working"
              class="app-loading-spinner app-loading-spinner--small"
              aria-hidden="true"
            ></span>
            {{ working ? '裁剪中…' : '确认裁剪' }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.crop-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--se-scrim);
  backdrop-filter: blur(2px);
}
.crop-modal {
  display: flex;
  flex-direction: column;
  width: min(900px, 92vw);
  max-height: 90vh;
  border: 1px solid var(--se-field-line);
  border-radius: 12px;
  background: var(--se-raise);
  color: var(--se-ink);
  overflow: hidden;
}
.crop-modal__head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--se-field-line-weak);
}
.crop-modal__title {
  font-size: 14px;
  font-weight: 600;
  flex-shrink: 0;
}
.crop-ratios {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  flex: 1;
}
.crop-ratio {
  padding: 4px 10px;
  border: 1px solid var(--se-field-line);
  border-radius: 999px;
  background: transparent;
  color: var(--se-ink-3);
  font-size: 11.5px;
  cursor: pointer;
}
.crop-ratio.is-active {
  border-color: var(--se-accent);
  background: var(--se-accent-soft-2);
  color: var(--se-accent-ink);
}
.crop-modal__close {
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
.crop-modal__stage {
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 18px;
  overflow: auto;
  background: var(--se-inset);
  scrollbar-width: thin;
  scrollbar-color: var(--smart-scrollbar-thumb, var(--se-scroll-thumb)) transparent;
}
.crop-modal__stage::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.crop-modal__stage::-webkit-scrollbar-track,
.crop-modal__stage::-webkit-scrollbar-corner {
  background: transparent;
}
.crop-modal__stage::-webkit-scrollbar-thumb {
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--smart-scrollbar-thumb, var(--se-scroll-thumb));
  background-clip: padding-box;
}
.crop-modal__stage::-webkit-scrollbar-thumb:hover {
  background: var(--smart-scrollbar-thumb-hover, var(--se-scroll-thumb-hover));
  background-clip: padding-box;
}
.crop-box {
  position: relative;
  line-height: 0;
}
.crop-image {
  max-width: 78vw;
  max-height: 58vh;
  display: block;
  user-select: none;
}
.crop-rect {
  position: absolute;
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 0 0 9999px rgba(6, 8, 16, 0.62);
  cursor: move;
  touch-action: none;
}
.crop-rect::before,
.crop-rect::after {
  content: '';
  position: absolute;
  background: rgba(255, 255, 255, 0.28);
}
.crop-rect::before {
  left: 33.33%;
  right: 33.33%;
  top: 0;
  bottom: 0;
  /* 三分线压在照片上，不跟主题走（白线在深浅照片上都能看清） */
  border-left: 1px solid rgba(255, 255, 255, 0.28);
  border-right: 1px solid rgba(255, 255, 255, 0.28);
  background: transparent;
}
.crop-rect::after {
  top: 33.33%;
  bottom: 33.33%;
  left: 0;
  right: 0;
  border-top: 1px solid rgba(255, 255, 255, 0.28);
  border-bottom: 1px solid rgba(255, 255, 255, 0.28);
  background: transparent;
}
.crop-handle {
  position: absolute;
  width: 12px;
  height: 12px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #0f172a;
}
.crop-handle--nw {
  left: -6px;
  top: -6px;
  cursor: nwse-resize;
}
.crop-handle--ne {
  right: -6px;
  top: -6px;
  cursor: nesw-resize;
}
.crop-handle--se {
  right: -6px;
  bottom: -6px;
  cursor: nwse-resize;
}
.crop-handle--sw {
  left: -6px;
  bottom: -6px;
  cursor: nesw-resize;
}
.crop-handle--n {
  left: 50%;
  top: -6px;
  transform: translateX(-50%);
  cursor: ns-resize;
}
.crop-handle--s {
  left: 50%;
  bottom: -6px;
  transform: translateX(-50%);
  cursor: ns-resize;
}
.crop-handle--w {
  left: -6px;
  top: 50%;
  transform: translateY(-50%);
  cursor: ew-resize;
}
.crop-handle--e {
  right: -6px;
  top: 50%;
  transform: translateY(-50%);
  cursor: ew-resize;
}
.crop-modal__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid var(--se-field-line-weak);
}
.crop-size {
  color: var(--se-ink-3);
  font-size: 12px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}
.crop-actions {
  display: flex;
  gap: 8px;
}
.crop-btn {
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
.crop-btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #6366f1, var(--se-accent));
  color: #fff;
  font-weight: 600;
}
.crop-btn--primary:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
