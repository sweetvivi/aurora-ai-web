<script setup lang="ts">
/**
 * 涂抹蒙版编辑器
 *
 * 复刻 ai1foo 画板的涂抹流程：在图片上涂抹出需要处理的区域，
 * 确认后同时产出「原图」与「蒙版」两个二进制文件。
 *
 * 用途：
 *   - mode = 'removal' → AI 智能消除（POST /removal，image + mask）
 *   - mode = 'inpaint' → AI 区域重绘（POST /inpaint，image + mask + prompt）
 *
 * 预览使用黑底 + 白色涂抹；导出蒙版时将笔画位置设为透明，作为需要重绘 / 消除的区域。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useMessage } from '@/composables/useMessage'

const props = withDefaults(
  defineProps<{
    imageUrl: string
    mode?: 'removal' | 'inpaint'
    title?: string
  }>(),
  { mode: 'removal', title: '涂抹编辑' },
)

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'save', payload: { image: Blob; mask: Blob; preview: string; prompt: string }): void
}>()

const message = useMessage()
const stageRef = ref<HTMLDivElement | null>(null)
const canvasRef = ref<HTMLCanvasElement | null>(null)
const brushSize = ref(36)
const saving = ref(false)
const hint = ref('')
/** 仅 inpaint 模式使用：局部重绘的提示词 */
const prompt = ref('')

interface Stroke {
  points: Array<{ x: number; y: number }>
  size: number
}

/** 记录所有笔画（坐标系 = 图片原始像素） */
const strokes = ref<Stroke[]>([])
let drawing = false
let current: Stroke | null = null
let naturalWidth = 0
let naturalHeight = 0
/** 画布内部署尺寸（限制到 1280 以内，避免超大图拖慢涂抹） */
let workWidth = 0
let workHeight = 0
let scale = 1

const isRemoval = computed(() => props.mode === 'removal')

/* ------------------------------ 笔刷光标 ------------------------------ */

/**
 * 下面这组状态只服务于「看得见笔刷多大」。
 *
 * 原来画布上是 `cursor: crosshair` —— 一个细十字，用户完全看不出当前笔刷是 6px 还是 120px。
 * 涂抹是要反复试到边缘刚好贴住主体的操作，笔刷尺寸看错就得清空重来，这是这个弹窗里最实在的痛点。
 *
 * 这里刻意用 DOM 圆环而不是把光标画进 canvas：画进 canvas 会被 `toDataURL('image/png')`
 * 一起导出成 `preview`，用户看到的"涂抹预览"里就多出来一个白圈。
 */
const cursorVisible = ref(false)
const cursorDrawing = ref(false)
const cursorPos = ref({ x: 0, y: 0 })
/** 画布显示宽度 / 画布内部像素宽。笔画粗细是内部像素单位，必须换算成屏幕像素才和眼睛看到的一致 */
const displayScale = ref(1)
/** 光标圆环直径（CSS px） */
const cursorDiameter = computed(() => Math.max(6, brushSize.value * displayScale.value))

/** 落笔涟漪：按下瞬间扩散一圈，表示"这一笔从这里开始" */
interface Ripple {
  id: number
  x: number
  y: number
  size: number
}
const ripples = ref<Ripple[]>([])
let rippleSeq = 0
const rippleTimers = new Set<ReturnType<typeof setTimeout>>()

/** 撤销 / 清空后画布短暂描边高亮，给"刚才那一下生效了"一个落点 */
const flashCanvas = ref(false)
let flashTimer: ReturnType<typeof setTimeout> | undefined

/** 笔刷数值变化时数字轻微跳一下 */
const brushBumped = ref(false)
let brushTimer: ReturnType<typeof setTimeout> | undefined

function readDisplayScale() {
  const canvas = canvasRef.value
  if (!canvas || !canvas.width) return
  const shown = canvas.getBoundingClientRect().width
  if (shown > 0) displayScale.value = shown / canvas.width
}

function updateCursor(event: PointerEvent) {
  const stage = stageRef.value
  const canvas = canvasRef.value
  if (!stage || !canvas) return
  const stageRect = stage.getBoundingClientRect()
  const canvasRect = canvas.getBoundingClientRect()
  // 相对 stage 内容左上角；stage 可滚动，所以要补 scrollLeft/Top
  const baseX = canvasRect.left - stageRect.left + stage.scrollLeft
  const baseY = canvasRect.top - stageRect.top + stage.scrollTop
  cursorPos.value = {
    x: baseX + (event.clientX - canvasRect.left),
    y: baseY + (event.clientY - canvasRect.top),
  }
  cursorVisible.value = true
}

function spawnRipple() {
  const id = ++rippleSeq
  ripples.value.push({ id, x: cursorPos.value.x, y: cursorPos.value.y, size: cursorDiameter.value })
  const timer = setTimeout(() => {
    ripples.value = ripples.value.filter((item) => item.id !== id)
    rippleTimers.delete(timer)
  }, 320)
  rippleTimers.add(timer)
}

function bumpBrush() {
  brushBumped.value = false
  void nextTick(() => {
    brushBumped.value = true
    if (brushTimer) clearTimeout(brushTimer)
    brushTimer = setTimeout(() => {
      brushBumped.value = false
    }, 200)
  })
}

function hookFlash() {
  flashCanvas.value = false
  void nextTick(() => {
    flashCanvas.value = true
    if (flashTimer) clearTimeout(flashTimer)
    flashTimer = setTimeout(() => {
      flashCanvas.value = false
    }, 260)
  })
}

let resizeObserver: ResizeObserver | null = null

function ctxOf(): CanvasRenderingContext2D | null {
  return canvasRef.value?.getContext('2d') ?? null
}

/** 把原图铺到画布上，再叠加已有笔画 */
function redraw() {
  const canvas = canvasRef.value
  if (!canvas) return
  const ctx = ctxOf()
  if (!ctx) return
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  drawBase(ctx)
  ctx.save()
  strokes.value.forEach((stroke) => drawStroke(ctx, stroke))
  ctx.restore()
}

let baseImage: HTMLImageElement | null = null

function drawBase(ctx: CanvasRenderingContext2D) {
  if (baseImage) ctx.drawImage(baseImage, 0, 0, workWidth, workHeight)
}

function drawStroke(ctx: CanvasRenderingContext2D, stroke: Stroke) {
  if (!stroke.points.length) return
  ctx.globalAlpha = 0.55
  ctx.strokeStyle = isRemoval.value ? '#ff3b5c' : '#22d3ee'
  ctx.lineWidth = stroke.size
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.beginPath()
  stroke.points.forEach((point, index) => {
    const x = point.x * scale
    const y = point.y * scale
    if (index === 0) ctx.moveTo(x, y)
    else ctx.lineTo(x, y)
  })
  if (stroke.points.length === 1) {
    const only = stroke.points[0]
    if (only) ctx.lineTo(only.x * scale + 0.01, only.y * scale)
  }
  ctx.stroke()
  ctx.globalAlpha = 1
}

function positionOf(event: PointerEvent): { x: number; y: number } {
  const canvas = canvasRef.value!
  const rect = canvas.getBoundingClientRect()
  return {
    x: (event.clientX - rect.left) / (rect.width / canvas.width) / scale,
    y: (event.clientY - rect.top) / (rect.height / canvas.height) / scale,
  }
}

function onPointerDown(event: PointerEvent) {
  if (!canvasRef.value) return
  // 先更新光标再落笔：涟漪要落在指针真正按下的那个点上，
  // 而不是上一次 move 留下的位置（触屏上根本没有 move）。
  updateCursor(event)
  drawing = true
  cursorDrawing.value = true
  canvasRef.value.setPointerCapture(event.pointerId)
  spawnRipple()
  current = { points: [positionOf(event)], size: brushSize.value }
  strokes.value.push(current)
  redraw()
}

function onPointerMove(event: PointerEvent) {
  // 光标必须无条件跟随，不能因为没在画就提前 return
  updateCursor(event)
  if (!drawing || !current) return
  current.points.push(positionOf(event))
  redraw()
}

function onPointerUp() {
  drawing = false
  cursorDrawing.value = false
  current = null
  hint.value = strokes.value.length ? '' : '请在需要处理的区域涂抹'
}

function onPointerLeave() {
  cursorVisible.value = false
  if (drawing) onPointerUp()
}

function clearAll() {
  if (!strokes.value.length) return
  strokes.value = []
  redraw()
  hookFlash()
}

function undo() {
  if (!strokes.value.length) return
  strokes.value.pop()
  redraw()
  hookFlash()
}

/** 原图按工作尺寸导出 */
function exportBase(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = workWidth
  canvas.height = workHeight
  const ctx = canvas.getContext('2d')!
  drawBase(ctx)
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'))
}

/** 蒙版按工作尺寸导出：笔画位置透明，其他区域不透明 */
function exportMask(): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = workWidth
  canvas.height = workHeight
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, workWidth, workHeight)
  ctx.globalCompositeOperation = 'destination-out'
  ctx.strokeStyle = '#fff'
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  strokes.value.forEach((stroke) => {
    if (!stroke.points.length) return
    ctx.lineWidth = stroke.size * scale
    ctx.beginPath()
    stroke.points.forEach((point, index) => {
      const x = point.x * scale
      const y = point.y * scale
      if (index === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    })
    if (stroke.points.length === 1) {
      const only = stroke.points[0]
      if (only) ctx.lineTo(only.x * scale + 0.01, only.y * scale)
    }
    ctx.stroke()
  })
  ctx.globalCompositeOperation = 'source-over'
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'))
}

async function submit() {
  if (!strokes.value.length) {
    hint.value = '请先涂抹需要处理的区域'
    message.warning('请先涂抹需要处理的区域')
    return
  }
  saving.value = true
  try {
    const [image, mask] = await Promise.all([exportBase(), exportMask()])
    const preview = canvasRef.value?.toDataURL('image/png') ?? ''
    emit('save', { image, mask, preview, prompt: prompt.value.trim() })
  } finally {
    saving.value = false
  }
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = url
  })
}

async function setup() {
  try {
    const image = await loadImage(props.imageUrl)
    baseImage = image
    naturalWidth = image.naturalWidth || image.width
    naturalHeight = image.naturalHeight || image.height
    const maxSide = 1280
    scale = Math.min(1, maxSide / Math.max(naturalWidth, naturalHeight))
    workWidth = Math.max(1, Math.round(naturalWidth * scale))
    workHeight = Math.max(1, Math.round(naturalHeight * scale))
    await new Promise((resolve) => requestAnimationFrame(resolve))
    const canvas = canvasRef.value
    if (!canvas) return
    canvas.width = workWidth
    canvas.height = workHeight
    redraw()
    // 画布刚设完 width，CSS 尺寸要到下一帧才定下来，此时读到的比例才是真的
    requestAnimationFrame(readDisplayScale)
    hint.value = '请在需要处理的区域涂抹'
  } catch {
    message.error('图片加载失败，请重新选择')
    emit('close')
  }
}

onMounted(() => {
  void setup()
  // 窗口缩放、或者侧栏折叠导致画布被 max-width 压小时，笔刷在屏幕上的直径会变，
  // 光标圆环必须跟着换算，否则 120px 的笔画配一个明显偏小的圈。
  if (typeof ResizeObserver !== 'undefined' && canvasRef.value) {
    resizeObserver = new ResizeObserver(() => readDisplayScale())
    resizeObserver.observe(canvasRef.value)
  }
})
watch(() => props.imageUrl, setup)
watch(brushSize, bumpBrush)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  for (const timer of rippleTimers) clearTimeout(timer)
  rippleTimers.clear()
  if (flashTimer) clearTimeout(flashTimer)
  if (brushTimer) clearTimeout(brushTimer)
})
</script>

<template>
  <div class="mask-modal-mask" @click.self="emit('close')">
    <div class="mask-modal">
      <header class="mask-modal__head">
        <div class="mask-modal__title">
          {{ title }}
          <span class="mask-modal__badge">{{ isRemoval ? 'AI 智能消除' : 'AI 区域重绘' }}</span>
        </div>
        <button class="mask-modal__close" type="button" @click="emit('close')">×</button>
      </header>

      <div ref="stageRef" class="mask-modal__stage">
        <canvas
          ref="canvasRef"
          class="mask-modal__canvas"
          :class="{ 'is-flash': flashCanvas }"
          @pointerdown.prevent="onPointerDown"
          @pointermove.prevent="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerUp"
          @pointerleave="onPointerLeave"
          @pointerenter="updateCursor"
        ></canvas>

        <!-- 笔刷光标：看得出当前笔画有多粗，涂抹时边框转为实色 -->
        <div
          v-if="cursorVisible"
          class="mask-cursor"
          :class="{ 'is-drawing': cursorDrawing }"
          :style="{
            width: `${cursorDiameter}px`,
            height: `${cursorDiameter}px`,
            left: `${cursorPos.x}px`,
            top: `${cursorPos.y}px`,
          }"
          aria-hidden="true"
        ></div>

        <!-- 落笔涟漪 -->
        <span
          v-for="ripple in ripples"
          :key="ripple.id"
          class="mask-ripple"
          :style="{
            width: `${ripple.size}px`,
            height: `${ripple.size}px`,
            left: `${ripple.x}px`,
            top: `${ripple.y}px`,
          }"
          aria-hidden="true"
        ></span>
      </div>

      <div v-if="!isRemoval" class="mask-modal__prompt">
        <input
          v-model="prompt"
          type="text"
          placeholder="描述涂抹区域想变成什么，例如「换成一片草地」"
        />
      </div>

      <footer class="mask-modal__foot">
        <div class="mask-tools">
          <button type="button" class="mask-tool" @click="undo">撤销笔画</button>
          <button type="button" class="mask-tool" @click="clearAll">清空</button>
          <label class="mask-brush">
            画笔
            <input v-model.number="brushSize" type="range" min="6" max="120" />
            <span class="mask-brush__value" :class="{ 'is-bumped': brushBumped }">
              {{ brushSize }}px
            </span>
          </label>
          <span v-if="hint" class="mask-hint">{{ hint }}</span>
        </div>
        <div class="mask-actions">
          <button type="button" class="mask-btn" @click="emit('close')">取消</button>
          <button
            type="button"
            class="mask-btn mask-btn--primary"
            :disabled="saving"
            @click="submit"
          >
            <span
              v-if="saving"
              class="app-loading-spinner app-loading-spinner--small"
              aria-hidden="true"
            ></span>
            {{ saving ? '处理中…' : '确认' }}
          </button>
        </div>
      </footer>
    </div>
  </div>
</template>

<style scoped>
.mask-modal-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--se-scrim);
  backdrop-filter: blur(2px);
}
.mask-modal {
  display: flex;
  flex-direction: column;
  width: min(920px, 92vw);
  max-height: 90vh;
  border: 1px solid var(--se-field-line);
  border-radius: 12px;
  background: var(--se-raise);
  color: var(--se-ink);
  overflow: hidden;
}
.mask-modal__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  border-bottom: 1px solid var(--se-field-line-weak);
}
.mask-modal__title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
}
.mask-modal__badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--se-accent-soft-2);
  color: var(--se-accent-ink);
  font-size: 11px;
  font-weight: 500;
}
.mask-modal__close {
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
.mask-modal__close:hover {
  background: var(--se-hover-strong);
  color: #fff;
}
.mask-modal__stage {
  position: relative;
  flex: 1;
  min-height: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  overflow: auto;
  background:
    linear-gradient(45deg, var(--se-checker) 25%, transparent 25%),
    linear-gradient(-45deg, var(--se-checker) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, var(--se-checker) 75%),
    linear-gradient(-45deg, transparent 75%, var(--se-checker) 75%);
  background-color: var(--se-inset);
  background-size: 20px 20px;
  background-position:
    0 0,
    0 10px,
    10px -10px,
    -10px 0;
  scrollbar-width: thin;
  scrollbar-color: var(--smart-scrollbar-thumb, var(--se-scroll-thumb)) transparent;
}
.mask-modal__stage::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.mask-modal__stage::-webkit-scrollbar-track,
.mask-modal__stage::-webkit-scrollbar-corner {
  background: transparent;
}
.mask-modal__stage::-webkit-scrollbar-thumb {
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--smart-scrollbar-thumb, var(--se-scroll-thumb));
  background-clip: padding-box;
}
.mask-modal__stage::-webkit-scrollbar-thumb:hover {
  background: var(--smart-scrollbar-thumb-hover, var(--se-scroll-thumb-hover));
  background-clip: padding-box;
}
.mask-modal__canvas {
  max-width: 100%;
  max-height: 62vh;
  border-radius: 8px;
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.45);
  /* 系统十字光标让位给下面那个能表达粗细的圆环 */
  cursor: none;
  touch-action: none;
}
.mask-modal__canvas.is-flash {
  animation: mask-canvas-flash 260ms ease-out;
}
@keyframes mask-canvas-flash {
  0% {
    box-shadow:
      0 12px 34px rgba(0, 0, 0, 0.45),
      0 0 0 2px rgba(56, 189, 248, 0.95);
  }
  100% {
    box-shadow:
      0 12px 34px rgba(0, 0, 0, 0.45),
      0 0 0 2px rgba(56, 189, 248, 0);
  }
}

/* 笔刷光标：白环 + 黑色描边保证在任何底色上都看得见，
   内侧一层淡白填充给出"这一圈之内都会被涂到"的暗示 */
.mask-cursor {
  position: absolute;
  z-index: 2;
  border-radius: 999px;
  border: 1.5px solid rgba(255, 255, 255, 0.92);
  /* 压在照片上，两套主题都保持白环 + 淡白填充，深浅照片都看得见 */
  background: rgba(255, 255, 255, 0.08);
  box-shadow:
    0 0 0 1.5px rgba(0, 0, 0, 0.38),
    inset 0 0 8px rgba(255, 255, 255, 0.16);
  transform: translate(-50%, -50%);
  pointer-events: none;
  /* 只过渡颜色：位置必须跟手，加位置过渡会明显拖尾 */
  transition:
    border-color 120ms ease,
    background-color 120ms ease;
}
.mask-cursor.is-drawing {
  border-color: rgba(56, 189, 248, 0.98);
  background: var(--se-accent-soft);
}

.mask-ripple {
  position: absolute;
  z-index: 1;
  border-radius: 999px;
  border: 2px solid rgba(56, 189, 248, 0.75);
  transform: translate(-50%, -50%);
  pointer-events: none;
  animation: mask-ripple-out 300ms cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
}
@keyframes mask-ripple-out {
  0% {
    opacity: 0.9;
    transform: translate(-50%, -50%) scale(1);
  }
  100% {
    opacity: 0;
    transform: translate(-50%, -50%) scale(1.45);
  }
}
.mask-modal__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-top: 1px solid var(--se-field-line-weak);
}
.mask-modal__prompt {
  padding: 0 16px 12px;
}
.mask-modal__prompt input {
  width: 100%;
  padding: 9px 12px;
  border: 1px solid var(--se-field-line);
  border-radius: 8px;
  background: var(--se-inset);
  color: var(--se-ink);
  font-size: 12.5px;
}
.mask-modal__prompt input::placeholder {
  color: var(--se-ink-4);
}
.mask-tools {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.mask-tool {
  padding: 6px 12px;
  border: 1px solid var(--se-field-line);
  border-radius: 7px;
  background: transparent;
  color: var(--se-ink-2);
  font-size: 12px;
  cursor: pointer;
}
.mask-tool:hover {
  border-color: var(--se-accent);
  color: var(--se-accent);
}
.mask-tool:active,
.mask-btn:active {
  transform: scale(0.96);
}
.mask-tool,
.mask-btn {
  transition:
    transform 120ms ease,
    border-color 120ms ease,
    color 120ms ease;
}
.mask-brush {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--se-ink-3);
  font-size: 12px;
}
.mask-brush input {
  width: 110px;
  accent-color: var(--se-accent);
}
.mask-brush__value {
  display: inline-block;
  min-width: 42px;
  color: var(--se-ink-2);
  /* 数字定宽，避免 6px → 120px 时整条工具栏左右跳 */
  font-variant-numeric: tabular-nums;
  transition: color 160ms ease;
}
.mask-brush__value.is-bumped {
  color: var(--se-accent);
  animation: brush-bump 200ms ease-out;
}
@keyframes brush-bump {
  0% {
    transform: scale(1);
  }
  40% {
    transform: scale(1.16);
  }
  100% {
    transform: scale(1);
  }
}
.mask-hint {
  color: var(--se-warn);
  font-size: 12px;
}
.mask-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}
.mask-btn {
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
.mask-btn--primary {
  border-color: transparent;
  background: linear-gradient(135deg, #6366f1, var(--se-accent));
  color: #fff;
  font-weight: 600;
}
.mask-btn--primary:disabled {
  opacity: 0.6;
  cursor: default;
}
@media (prefers-reduced-motion: reduce) {
  .mask-ripple,
  .mask-brush__value.is-bumped {
    animation: none;
  }
  /* 撤销/清空的反馈不能一起关掉，否则按了像没反应。
     改成「直接出现一圈描边、260ms 后 class 被移除」，效果是瞬时的，没有过程动画。 */
  .mask-modal__canvas.is-flash {
    animation: none;
    box-shadow:
      0 12px 34px rgba(0, 0, 0, 0.45),
      0 0 0 2px rgba(56, 189, 248, 0.9);
  }
  .mask-cursor,
  .mask-brush__value,
  .mask-tool,
  .mask-btn {
    transition: none;
  }
  .mask-tool:active,
  .mask-btn:active {
    transform: none;
  }
}

@media (max-width: 720px) {
  .mask-modal__foot {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
