<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'

/**
 * 轻量图片灯箱：图片约占屏 50%，不整屏铺满。
 *
 * 交互：
 * - 点击遮罩、右上角 × 或按 Esc 关闭
 * - 滚轮以光标位置为锚点缩放（40% ~ 800%，光标下的像素保持不动）
 * - 放大后可按住拖动平移，双击在 100% / 200% 之间切换
 *
 * 必须 Teleport 到 body：调用方常把它写在卡片缩略图旁边，而卡片容器上几乎都有
 * 「`.xxx img { width:100%; height:100%; object-fit: cover }`」这类规则（缩略图要裁成方形）。
 * 那条规则的特异性（两个类 + 元素）高于本组件的 scoped 样式（类 + 作用域属性），
 * 会把灯箱图一起改成「撑满 + 裁切」—— 现象是弹层里只看得到图片中间一块，
 * 而保存下来的是完整原图。2026-11-02 在图片生成页实测确认（300x300 fit=cover）。
 */
const props = defineProps<{
  url: string
  alt?: string
  index?: number
  total?: number
  hasMore?: boolean
}>()

const emit = defineEmits<{
  close: []
  previous: []
  next: []
}>()

const MIN_SCALE = 0.4
const MAX_SCALE = 8
/** 每格滚轮的缩放倍率；触控板的小 delta 也按同一步进累加，手感一致 */
const WHEEL_STEP = 1.15
/** 拖拽位移超过该阈值视为「拖动」而非「点击」，避免误关灯箱 */
const DRAG_THRESHOLD = 4

const stageRef = ref<HTMLDivElement | null>(null)
const imgRef = ref<HTMLImageElement | null>(null)

/** transform = translate3d(offset) scale(scale)，原点为图片中心 */
const scale = ref(1)
const offsetX = ref(0)
const offsetY = ref(0)
const dragging = ref(false)

const imageStyle = computed(() => ({
  transform: `translate3d(${offsetX.value}px, ${offsetY.value}px, 0) scale(${scale.value})`,
}))

const scalePercent = computed(() => `${Math.round(scale.value * 100)}%`)

/**
 * 限制平移范围：图片放大后最多拖到边缘对齐容器，
 * 缩小或 100% 时平移量直接归零，避免图片被拖出视野。
 */
function clampOffset() {
  const stage = stageRef.value
  const img = imgRef.value
  if (!stage || !img) return

  const rect = stage.getBoundingClientRect()
  const limitX = Math.max(0, (img.clientWidth * scale.value - rect.width) / 2)
  const limitY = Math.max(0, (img.clientHeight * scale.value - rect.height) / 2)

  offsetX.value = Math.min(limitX, Math.max(-limitX, offsetX.value))
  offsetY.value = Math.min(limitY, Math.max(-limitY, offsetY.value))
}

/** 以锚点 (anchorX, anchorY)（相对容器中心）为不动点缩放到 next */
function applyScale(next: number, anchorX = 0, anchorY = 0) {
  const target = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next))
  if (Math.abs(target - scale.value) < 1e-4) return

  const ratio = target / scale.value
  offsetX.value = anchorX - ratio * (anchorX - offsetX.value)
  offsetY.value = anchorY - ratio * (anchorY - offsetY.value)
  scale.value = target
  clampOffset()
}

function resetView() {
  scale.value = 1
  offsetX.value = 0
  offsetY.value = 0
}

function onWheel(event: WheelEvent) {
  event.preventDefault()
  const stage = stageRef.value
  if (!stage) return

  // 光标相对容器中心的坐标，作为缩放锚点
  const rect = stage.getBoundingClientRect()
  const anchorX = event.clientX - rect.left - rect.width / 2
  const anchorY = event.clientY - rect.top - rect.height / 2

  const factor = event.deltaY < 0 ? WHEEL_STEP : 1 / WHEEL_STEP
  applyScale(scale.value * factor, anchorX, anchorY)
}

function onDoubleClick() {
  if (scale.value > 1.01) resetView()
  else applyScale(2)
}

let dragOrigin = { x: 0, y: 0, offsetX: 0, offsetY: 0 }
let dragDistance = 0

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  dragging.value = true
  dragDistance = 0
  dragOrigin = {
    x: event.clientX,
    y: event.clientY,
    offsetX: offsetX.value,
    offsetY: offsetY.value,
  }
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value) return

  const dx = event.clientX - dragOrigin.x
  const dy = event.clientY - dragOrigin.y
  dragDistance = Math.max(dragDistance, Math.hypot(dx, dy))

  offsetX.value = dragOrigin.offsetX + dx
  offsetY.value = dragOrigin.offsetY + dy
  clampOffset()
}

function onPointerUp(event: PointerEvent) {
  if (!dragging.value) return
  dragging.value = false
  ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
}

watch(() => props.url, () => { dragging.value = false; resetView() })

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
  else if (event.key === 'ArrowLeft' && (props.index ?? 0) > 0) { event.preventDefault(); emit('previous') }
  else if (event.key === 'ArrowRight' && props.index != null && props.total != null && props.index < props.total - 1) { event.preventDefault(); emit('next') }
}

onMounted(() => {
  window.addEventListener('keydown', onKeydown)
  // 必须显式 passive: false，否则无法阻止遮罩后面的页面跟着滚动
  stageRef.value?.addEventListener('wheel', onWheel, { passive: false })
})

onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown)
  stageRef.value?.removeEventListener('wheel', onWheel)
})

</script>

<template>
  <Teleport to="body">
    <div ref="stageRef" class="img-lightbox" @click="emit('close')">
      <button class="img-lightbox__close" aria-label="关闭预览" @click.stop="emit('close')">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
          <line x1="5" y1="5" x2="19" y2="19" />
          <line x1="19" y1="5" x2="5" y2="19" />
        </svg>
      </button>
      <template v-if="total != null && index != null">
        <button type="button" class="img-lightbox__nav img-lightbox__nav--prev" aria-label="上一张" :disabled="index <= 0" @click.stop="emit('previous')">&#8249;</button>
        <button type="button" class="img-lightbox__nav img-lightbox__nav--next" aria-label="下一张" :disabled="index >= total - 1" @click.stop="emit('next')">&#8250;</button>
        <div class="img-lightbox__count">{{ index + 1 }} / {{ total }}<span v-if="hasMore && index === total - 1"> · 还有更多作品，请先在列表加载</span></div>
      </template>
      <img
        ref="imgRef"
        class="img-lightbox__img"
        :class="{ 'is-zoomed': scale > 1.01, 'is-dragging': dragging }"
        :style="imageStyle"
        :src="url"
        :alt="alt || ''"
        draggable="false"
        @click.stop
        @dblclick.stop="onDoubleClick"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
      />
      <div class="img-lightbox__hint">{{ scalePercent }} · 滚轮缩放 · 拖动移动 · 双击切换</div>
    </div>
  </Teleport>
</template>

<style scoped>
.img-lightbox {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(15, 23, 42, 0.7);
  display: grid;
  place-items: center;
  overflow: hidden;
  backdrop-filter: blur(2px);
  animation: img-lightbox-fade 0.16s ease;
}

.img-lightbox__img {
  max-width: 50vw;
  max-height: 50vh;
  border-radius: 10px;
  box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
  background: #fff;
  object-fit: contain;
  /* 缩放锚点固定在图片中心，配合 offset 实现「光标下不动」的滚轮缩放 */
  transform-origin: center center;
  will-change: transform;
  cursor: zoom-in;
  touch-action: none;
  user-select: none;
  -webkit-user-drag: none;
}

.img-lightbox__img.is-zoomed {
  cursor: grab;
}

.img-lightbox__img.is-dragging {
  cursor: grabbing;
}

.img-lightbox__close {
  position: absolute;
  top: 22px;
  right: 26px;
  /* 图片放大后可能铺满视口（渲染顺序在按钮之后），需显式置顶，否则 × 被盖住 */
  z-index: 2;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: none;
  background: rgba(255, 255, 255, 0.94);
  color: #0f172a;
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: transform 0.15s ease;
}

.img-lightbox__close:hover {
  transform: scale(1.08);
}

.img-lightbox__nav {
  position: absolute; top: 50%; z-index: 3; transform: translateY(-50%);
  width: 44px; height: 44px; border: 1px solid rgba(255,255,255,.3); border-radius: 50%;
  background: rgba(15,23,42,.65); color: white; font-size: 32px; line-height: 1; cursor: pointer;
}
.img-lightbox__nav--prev { left: 24px; }
.img-lightbox__nav--next { right: 24px; }
.img-lightbox__nav:disabled { opacity: .3; cursor: not-allowed; }
.img-lightbox__nav:focus-visible { outline: 2px solid white; outline-offset: 3px; }
.img-lightbox__count {
  position: absolute; z-index: 3; top: 24px; left: 50%; transform: translateX(-50%);
  color: white; background: rgba(15,23,42,.65); border-radius: 999px; padding: 6px 14px; font-size: 12px;
}
.img-lightbox__hint {
  position: absolute;
  left: 50%;
  bottom: 24px;
  z-index: 2;
  transform: translateX(-50%);
  padding: 6px 14px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.55);
  color: #e2e8f0;
  font-size: 12px;
  line-height: 1.4;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

@keyframes img-lightbox-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
</style>
