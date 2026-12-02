<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import type { GenerationCardItem } from '../types'

defineProps<{
  item: GenerationCardItem
  selected: boolean
  selectable: boolean
}>()

const emit = defineEmits<{
  toggle: [item: GenerationCardItem]
  copy: [item: GenerationCardItem]
  download: [item: GenerationCardItem]
  regenerate: [item: GenerationCardItem]
  remove: [item: GenerationCardItem]
  preview: [item: GenerationCardItem]
}>()


/**
 * 悬浮「出框」预览：
 * 卡片里的缩略图仍是 cover 裁切，hover 时在 body 上浮出一张完整图卡片——
 * 尺寸按图片原始宽高比算，所以不裁切、不留白，像一张卡被抽出来放在桌面上。
 * 指针位置只驱动倾斜与光斑（参考 HoloCard 的 tilt + glare），浮层本身 pointer-events: none，
 * 鼠标始终留在原卡片上，移出即收回。
 */
const previewRef = ref<HTMLElement | null>(null)
const previewImgRef = ref<HTMLImageElement | null>(null)

interface FloatBox {
  left: number
  top: number
  width: number
  height: number
}

const floatBox = ref<FloatBox | null>(null)
const tiltX = ref(0)
const tiltY = ref(0)
const glowX = ref(50)
const glowY = ref(50)

// 显式标注 getter 返回类型：空对象分支会被推断成 { left?: undefined, ... }，
// 与 computed<Record<string, string>> 的索引签名冲突（TS 6 不再自动放宽）。
const floatStyle = computed<Record<string, string>>((): Record<string, string> => {
  const box = floatBox.value
  if (!box) return {}
  return {
    left: `${box.left}px`,
    top: `${box.top}px`,
    width: `${box.width}px`,
    height: `${box.height}px`,
  }
})

const floatCardStyle = computed<Record<string, string>>(() => ({
  transform: `perspective(1100px) rotateX(${tiltX.value.toFixed(2)}deg) rotateY(${tiltY.value.toFixed(2)}deg)`,
  '--glow-x': `${glowX.value.toFixed(2)}%`,
  '--glow-y': `${glowY.value.toFixed(2)}%`,
}))

let tiltFrame = 0
let pointerX = 0.5
let pointerY = 0.5

function closeFloat() {
  floatBox.value = null
  tiltX.value = 0
  tiltY.value = 0
  glowX.value = 50
  glowY.value = 50
}

function openFloat() {
  const el = previewRef.value
  const img = previewImgRef.value
  if (!el || !img) return
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return

  // 拿不到自然尺寸时退回 3:2，至少不会因为除零崩掉
  const ratio = img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 1.5
  const maxWidth = Math.min(460, window.innerWidth - 32)
  const maxHeight = Math.max(180, window.innerHeight * 0.72)

  let width = Math.min(Math.max(rect.width * 1.5, 320), maxWidth)
  let height = width / ratio
  if (height > maxHeight) {
    height = maxHeight
    width = height * ratio
  }

  // 以缩略图中心为锚点浮起，再夹回视口内，避免贴边被截
  const left = Math.min(
    Math.max(rect.left + rect.width / 2 - width / 2, 12),
    Math.max(12, window.innerWidth - width - 12),
  )
  const top = Math.min(
    Math.max(rect.top + rect.height / 2 - height / 2, 12),
    Math.max(12, window.innerHeight - height - 12),
  )

  floatBox.value = { left, top, width, height }
}

/** 最大倾斜角（度）。9° 在照片卡上几乎看不出来，按用户要求放大到 2.5 倍。 */
const TILT_MAX = 22.5

function applyTilt() {
  tiltFrame = 0
  tiltX.value = (0.5 - pointerY) * TILT_MAX
  tiltY.value = (pointerX - 0.5) * TILT_MAX
  glowX.value = pointerX * 100
  glowY.value = pointerY * 100
}

function handlePointerMove(event: PointerEvent) {
  // 触屏没有 hover，直接跳过，免得手指拖动时图片乱晃
  if (event.pointerType === 'touch') return
  const el = previewRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  pointerX = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width))
  pointerY = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height))
  if (!tiltFrame) tiltFrame = requestAnimationFrame(applyTilt)
}

function handlePointerLeave() {
  if (tiltFrame) {
    cancelAnimationFrame(tiltFrame)
    tiltFrame = 0
  }
  pointerX = 0.5
  pointerY = 0.5
  closeFloat()
}

// 浮层是 fixed，页面一动就会脱节；滚动/改尺寸时直接收起
function handleViewportChange() {
  if (floatBox.value) closeFloat()
}

onMounted(() => {
  window.addEventListener('scroll', handleViewportChange, { passive: true, capture: true })
  window.addEventListener('resize', handleViewportChange)
})

onBeforeUnmount(() => {
  if (tiltFrame) cancelAnimationFrame(tiltFrame)
  window.removeEventListener('scroll', handleViewportChange, { capture: true })
  window.removeEventListener('resize', handleViewportChange)
})
</script>

<template>
  <div
    class="work-card anim-lift"
    :class="{ selectable, selected }"
    @click="selectable && emit('toggle', item)"
  >
    <div
      ref="previewRef"
      class="card-preview"
      @pointerenter="openFloat"
      @pointermove="handlePointerMove"
      @pointerleave="handlePointerLeave"
    >
      <img
        v-if="item.displayUrl"
        ref="previewImgRef"
        :src="item.displayUrl"
        :alt="item.prompt || '生成结果'"
        class="card-preview-img"
        title="点击预览大图"
        @click.stop="emit('preview', item)"
      />
      <div v-else class="card-preview-placeholder" aria-label="图片加载中">
        <span class="app-loading-spinner app-loading-spinner--small" aria-hidden="true"></span>
      </div>
      <div class="card-badges-top-left">
        <span class="badge-float-dark">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96z"
            />
          </svg>
          {{ item.ageText }}
        </span>
        <span v-if="item.pointsText" class="badge-float-points">
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor">
            <path d="M12 2L2 22h20L12 2z" />
          </svg>
          {{ item.pointsText }}
        </span>
      </div>
      <div class="badge-float-count">1张</div>
    </div>

    <div class="card-body">
      <div class="card-status-row">
        <span class="status-text">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="3"
          >
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          完成
        </span>
        <span class="tag-completed">已完成</span>
      </div>

      <div class="prompt-text-box">
        <span class="prompt-content">{{ item.prompt || '未记录提示词' }}</span>
        <button
          v-if="item.assetType !== 'edit_result'"
          class="btn-copy"
          title="复制提示词"
          @click.stop="emit('copy', item)"
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect>
            <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path>
          </svg>
        </button>
      </div>

      <div class="card-action-bar">
        <button class="btn-icon-act" title="下载图片" @click.stop="emit('download', item)">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
            <polyline points="7 10 12 15 17 10"></polyline>
            <line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
        </button>
        <button
          v-if="item.canRegenerate"
          class="btn-icon-act"
          title="以此重新生成"
          @click.stop="emit('regenerate', item)"
        >
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polyline points="23 4 23 10 17 10"></polyline>
            <polyline points="1 20 1 14 7 14"></polyline>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
          </svg>
        </button>
        <button class="btn-icon-act delete" title="删除" @click.stop="emit('remove', item)">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <polyline points="3 6 5 6 21 6"></polyline>
            <path
              d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"
            ></path>
          </svg>
        </button>
      </div>

      <div class="card-footer-info">
        <!-- 模型名由后端 uploaded_files.model 带回（V91 起落库）；早于该迁移的历史图没有记录，
             取不到时宁可不显示，也不写「未知模型」 -->
        <span v-if="item.modelLabel" class="model-tag">{{ item.modelLabel }}</span>
        <span>{{ item.timeText }}</span>
      </div>
    </div>

    <!-- 出框预览：挂到 body 上，才能不受 .work-card 的 overflow: hidden 影响 -->
    <Teleport to="body">
      <div v-if="floatBox" class="work-hover-float" :style="floatStyle" aria-hidden="true">
        <div class="work-hover-float__card" :style="floatCardStyle">
          <img :src="item.displayUrl" alt="" class="work-hover-float__img" draggable="false" />
          <span class="work-hover-float__shine"></span>
        </div>
      </div>
    </Teleport>
  </div>
</template>
