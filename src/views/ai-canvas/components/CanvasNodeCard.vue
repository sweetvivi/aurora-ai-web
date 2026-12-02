<script setup lang="ts">
/**
 * 画布上的单个工作流节点。
 *
 * 组件只负责「长什么样 + 触发了什么动作」，所有状态都留在画布页：
 * 拖动、连线、生成、保存都通过事件回到 `AiCanvasOldView`（旧版画布页）处理。
 *
 * 版式约定：
 * - 资源节点（图片 / 视频 / 各生成类节点）用整块画幅承载媒体，图片视频铺满全画幅；
 * - 提示词、参数、操作等编辑能力收进「选中后才展开」的浮窗，不再撑高节点；
 * - 卡片任意位置都可拖动，但按钮 / 输入框 / 下拉 / 锚点 / 浮窗 / 视频进度条除外。
 */
import { computed, defineAsyncComponent, ref } from 'vue'
import { NODE_TYPE_ICON, NODE_TYPE_LABEL } from '../data'
import type { CanvasNode, CanvasNodeStatus } from '../types'

/** 调整视角节点的浮窗里嵌三维取景器，Three.js 按需加载，不拖累画布首屏 */
const CameraAngleFinder = defineAsyncComponent(() => import('./CameraAngleFinder.vue'))

const props = defineProps<{
  node: CanvasNode
  selected: boolean
  width: number
  /** 是否支持连线（文本 / 音频节点不做连线） */
  connectable: boolean
  /** 生成进度文案，例如「生成中…」 */
  progressText?: string
  /** 本地图像/视频模型是否可用（不可用时按钮置灰并给出提示） */
  canGenerate: boolean
  /** 云端图像版本组目录 */
  imageModels?: Array<{ id: string; name: string }>
  /** 云端视频版本组目录 */
  videoModels?: Array<{ id: string; name: string }>
  /** 拉线时指针悬停在本节点上，作为可连目标高亮 */
  linkTarget?: boolean
  /** 调整视角节点：上游图片地址，作为取景器里的画板内容 */
  cameraSourceUrl?: string
  /** 调整视角节点：上游图片的画面描述 */
  cameraSourceHint?: string
  /** 调整视角节点：从上游继承来的图像模型 */
  cameraInheritedModel?: string
  /** 调整视角节点：上游模型的可读名称 */
  cameraInheritedModelName?: string
}>()

const emit = defineEmits<{
  select: [id: string]
  rename: [id: string, title: string]
  patch: [id: string, patch: Partial<CanvasNode>]
  action: [id: string, action: string]
  dragStart: [id: string, event: PointerEvent]
  linkStart: [id: string, event: PointerEvent]
}>()

const editingTitle = ref(false)
const titleDraft = ref('')
const promptExpanded = ref(false)

/** 画幅高度：图片按结果宽高比还原，视频固定 16:9 */
function frameHeight(node: CanvasNode): number {
  const ratio =
    node.resultAspectRatio ||
    (node.type === 'Video' || node.type === 'Video Editor' ? '16/9' : '1/1')
  const [rawWidth, rawHeight] = ratio.split('/').map((value) => Number(value))
  if (!rawWidth || !rawHeight) return props.width
  return Math.round((props.width * rawHeight) / rawWidth)
}

const frameStyle = computed(() => ({ height: `${frameHeight(props.node)}px` }))

const statusText: Record<CanvasNodeStatus, string> = {
  idle: '待生成',
  loading: '生成中…',
  success: '已生成',
  error: '生成失败',
}

const isVideo = computed(() => props.node.type === 'Video' || props.node.type === 'Video Editor')
const isText = computed(() => props.node.type === 'Text')
const isAudio = computed(() => props.node.type === 'Audio')
/** 除文本 / 音频外的节点：媒体铺满整块画幅，编辑能力收进选中后的浮窗 */
const isFrameNode = computed(() => !isText.value && !isAudio.value)

/**
 * 只有真正走云端 AI 生成接口的节点才需要选模型：
 * - 图像生成 / 图像编辑器 / 调整视角 → `imageModel`
 * - 视频生成 → `videoModel`
 * 本地模型节点、视频编辑器（仅裁剪）不在这里。
 */
const needsImageModel = computed(
  () =>
    props.node.type === 'Image' ||
    props.node.type === 'Image Editor' ||
    props.node.type === 'Camera Angle',
)
const needsVideoModel = computed(() => props.node.type === 'Video')

/** 调整视角节点：浮窗里展示三维取景器，而不是普通的提示词输入框 */
const isCameraNode = computed(() => props.node.type === 'Camera Angle')

function imageModelValue(): string {
  const models = props.imageModels ?? []
  if (props.node.imageModel && models.some((model) => model.id === props.node.imageModel)) {
    return props.node.imageModel
  }
  return ''
}

function videoModelValue(): string {
  const models = props.videoModels ?? []
  if (props.node.videoModel && models.some((model) => model.id === props.node.videoModel)) {
    return props.node.videoModel
  }
  return ''
}

function onImageModelChange(event: Event) {
  emit('patch', props.node.id, { imageModel: (event.target as HTMLSelectElement).value })
}

function onVideoModelChange(event: Event) {
  emit('patch', props.node.id, { videoModel: (event.target as HTMLSelectElement).value })
}

/**
 * 卡片任意位置都可拖动（图片、空白区、标题条），避开交互控件：
 * 按钮 / 输入 / 下拉 / 锚点 / 浮窗都不触发拖动，视频底部 48px 的进度条同理。
 */
function onCardPointerDown(event: PointerEvent) {
  if (event.button === 2) return
  event.stopPropagation()
  if (event.button !== 0) return
  emit('select', props.node.id)
  const target = event.target as HTMLElement | null
  if (!target) return
  if (target.closest('button, input, textarea, select, a, .node-anchor, .node-float')) return
  const video = target.closest('video')
  if (video) {
    const rect = video.getBoundingClientRect()
    if (event.clientY > rect.bottom - 48) return
  }
  emit('dragStart', props.node.id, event)
}

/**
 * 输出锚点按下即进入拉线状态，由父组件接管指针移动；松手时父组件用命中测试
 * 判断落在哪个节点上并建立连线。单击（没拖动）时仍然走 click → 添加下游节点。
 */
function onOutAnchorPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  emit('linkStart', props.node.id, event)
}

function startRename() {
  titleDraft.value = props.node.title
  editingTitle.value = true
}

function commitRename() {
  const title = titleDraft.value.trim()
  if (title && title !== props.node.title) emit('rename', props.node.id, title)
  editingTitle.value = false
}

function onPromptInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  emit('patch', props.node.id, { prompt: target.value })
}

/** 取景器实时算出的提示词回写到节点，生成时直接使用 */
function onCameraPrompt(value: string) {
  if (value === props.node.prompt) return
  emit('patch', props.node.id, { prompt: value })
}

function onTextInput(event: Event) {
  const target = event.target as HTMLTextAreaElement
  emit('patch', props.node.id, { text: target.value })
}
</script>

<template>
  <div
    :data-node-id="node.id"
    class="canvas-node"
    :class="{ 'is-selected': selected, 'is-frame': isFrameNode, 'is-link-target': linkTarget }"
    :style="{ left: `${node.x}px`, top: `${node.y}px`, width: `${width}px` }"
    @pointerdown="onCardPointerDown"
    @click="emit('select', node.id)"
  >
    <!-- 资源节点：图片 / 视频铺满整块画幅 -->
    <div v-if="isFrameNode" class="node-frame" :style="frameStyle">
      <video
        v-if="node.resultUrl && isVideo"
        :src="node.resultUrl"
        class="node-media-el"
        controls
        playsinline
        preload="metadata"
      />
      <img
        v-else-if="node.resultUrl"
        :src="node.resultUrl"
        class="node-media-el"
        alt=""
        draggable="false"
      />
      <div v-else class="node-placeholder">
        <i :class="NODE_TYPE_ICON[node.type]" aria-hidden="true" />
        <span>{{ node.status === 'loading' ? progressText || '生成中…' : '待生成' }}</span>
      </div>

      <!-- 悬浮在画幅上的标题条，双击可重命名 -->
      <header class="node-overlay" @dblclick.stop="startRename">
        <i :class="NODE_TYPE_ICON[node.type]" class="node-overlay-icon" aria-hidden="true" />
        <input
          v-if="editingTitle"
          v-model="titleDraft"
          class="node-title-input"
          autofocus
          @pointerdown.stop
          @keydown.enter.prevent="commitRename"
          @keydown.esc.prevent="editingTitle = false"
          @blur="commitRename"
        />
        <span v-else class="node-overlay-title">{{ node.title }}</span>
        <span class="node-status" :class="`node-status--${node.status}`">
          {{ node.status === 'loading' ? progressText || '生成中…' : statusText[node.status] }}
        </span>
      </header>

      <div v-if="node.resultUrl" class="node-media-tools">
        <button
          type="button"
          title="查看原图"
          @pointerdown.stop
          @click.stop="emit('action', node.id, '查看原图')"
        >
          <i class="ri-eye-line" aria-hidden="true" />
        </button>
        <button
          type="button"
          title="下载"
          @pointerdown.stop
          @click.stop="emit('action', node.id, '下载')"
        >
          <i class="ri-download-2-line" aria-hidden="true" />
        </button>
        <button
          type="button"
          title="导出到素材库"
          @pointerdown.stop
          @click.stop="emit('action', node.id, '导出到素材库')"
        >
          <i class="ri-folder-add-line" aria-hidden="true" />
        </button>
        <button
          v-if="isVideo"
          type="button"
          title="打开视频编辑器"
          @pointerdown.stop
          @click.stop="emit('action', node.id, '打开视频编辑器')"
        >
          <i class="ri-scissors-cut-line" aria-hidden="true" />
        </button>
        <button
          v-else-if="node.type === 'Image'"
          type="button"
          title="打开图像编辑器"
          @pointerdown.stop
          @click.stop="emit('action', node.id, '打开图像编辑器')"
        >
          <i class="ri-magic-line" aria-hidden="true" />
        </button>
      </div>
    </div>

    <!-- 文本 / 音频节点：保留原本的标题栏 -->
    <div
      v-else
      class="node-head"
      :title="'拖动可移动节点，双击重命名'"
      @dblclick.stop="startRename"
    >
      <i :class="NODE_TYPE_ICON[node.type]" class="node-type-icon" aria-hidden="true" />
      <input
        v-if="editingTitle"
        v-model="titleDraft"
        class="node-title-input"
        autofocus
        @pointerdown.stop
        @keydown.enter.prevent="commitRename"
        @keydown.esc.prevent="editingTitle = false"
        @blur="commitRename"
      />
      <span v-else class="node-title">{{ node.title }}</span>
      <span class="node-type-label">{{ NODE_TYPE_LABEL[node.type] }}</span>
      <span class="node-status" :class="`node-status--${node.status}`">
        {{ node.status === 'loading' ? progressText || '生成中…' : statusText[node.status] }}
      </span>
    </div>

    <!-- 文本节点正文 -->
    <div v-if="isText" class="node-text">
      <textarea
        :value="node.text || ''"
        class="node-textarea"
        placeholder="在这里写下你的文本内容…"
        @pointerdown.stop
        @input="onTextInput"
      />
    </div>

    <!-- 选中资源节点后，编辑能力以浮窗展开（不占画幅） -->
    <div v-if="isFrameNode && selected" class="node-float" @pointerdown.stop>
      <!-- 调整视角节点：直接用三维取景器替换普通提示词输入 -->
      <CameraAngleFinder
        v-if="isCameraNode"
        class="node-camera-finder"
        variant="node"
        :source-url="cameraSourceUrl || ''"
        :source-hint="cameraSourceHint || ''"
        :prompt="node.prompt"
        @update:prompt="onCameraPrompt"
      />
      <textarea
        v-if="!isCameraNode"
        :value="node.prompt"
        class="node-prompt"
        :class="{ 'is-expanded': promptExpanded }"
        placeholder="描述你想要生成的内容…"
        @input="onPromptInput"
      />

      <div class="node-params">
        <label
          v-if="needsImageModel"
          class="node-model"
          :title="(imageModels?.length ?? 0) ? '图像模型' : '暂无可用模型'"
        >
          <i class="ri-image-2-line node-model-icon" aria-hidden="true" />
          <select
            class="node-select node-select--model"
            :disabled="node.status === 'loading'"
            :value="imageModelValue()"
            @change="onImageModelChange"
          >
            <option v-if="!imageModels?.length" value="">暂无可用模型</option>
            <option v-for="model in imageModels" :key="model.id" :value="model.id">
              {{ model.name }}
            </option>
          </select>
        </label>
        <label
          v-if="needsVideoModel"
          class="node-model"
          :title="(videoModels?.length ?? 0) ? '视频模型' : '暂无可用模型'"
        >
          <i class="ri-video-line node-model-icon" aria-hidden="true" />
          <select
            class="node-select node-select--model"
            :disabled="node.status === 'loading'"
            :value="videoModelValue()"
            @change="onVideoModelChange"
          >
            <option v-if="!videoModels?.length" value="">暂无可用模型</option>
            <option v-for="model in videoModels" :key="model.id" :value="model.id">
              {{ model.name }}
            </option>
          </select>
        </label>
        <select
          v-if="node.aspectRatio !== undefined"
          :value="node.aspectRatio"
          class="node-select"
          title="比例"
          @change="
            emit('patch', node.id, { aspectRatio: ($event.target as HTMLSelectElement).value })
          "
        >
          <option
            v-for="ratio in ['Auto', '1:1', '16:9', '9:16', '4:3', '3:4']"
            :key="ratio"
            :value="ratio"
          >
            {{ ratio }}
          </option>
        </select>
        <select
          v-if="node.resolution !== undefined"
          :value="node.resolution"
          class="node-select"
          title="清晰度"
          @change="
            emit('patch', node.id, { resolution: ($event.target as HTMLSelectElement).value })
          "
        >
          <option v-for="item in ['1K', '2K', '4K']" :key="item" :value="item">{{ item }}</option>
        </select>
        <select
          v-if="isVideo"
          :value="String(node.videoDuration ?? 5)"
          class="node-select"
          title="时长"
          @change="
            emit('patch', node.id, {
              videoDuration: Number(($event.target as HTMLSelectElement).value),
            })
          "
        >
          <option v-for="second in [3, 5, 8, 10]" :key="second" :value="String(second)">
            {{ second }}s
          </option>
        </select>
      </div>

      <div class="node-actions">
        <button
          type="button"
          class="node-btn"
          :disabled="node.status === 'loading'"
          :title="canGenerate ? '生成' : '该能力暂不可用'"
          @click.stop="emit('action', node.id, '生成')"
        >
          <i class="ri-sparkling-2-line" aria-hidden="true" />
          <span>生成</span>
        </button>
        <button
          type="button"
          class="node-btn"
          title="上传素材"
          @click.stop="emit('action', node.id, '上传')"
        >
          <i class="ri-upload-2-line" aria-hidden="true" />
          <span>上传</span>
        </button>
        <button
          v-if="!isCameraNode"
          type="button"
          class="node-btn"
          title="用 AI 优化提示词"
          @click.stop="emit('action', node.id, '用 AI 优化')"
        >
          <i class="ri-shining-2-line" aria-hidden="true" />
          <span>优化</span>
        </button>
        <button
          v-if="!isCameraNode"
          type="button"
          class="node-btn"
          :title="promptExpanded ? '收起提示词' : '展开提示词'"
          @click.stop="promptExpanded = !promptExpanded"
        >
          <i
            :class="promptExpanded ? 'ri-contract-up-down-line' : 'ri-expand-up-down-line'"
            aria-hidden="true"
          />
        </button>
        <button
          type="button"
          class="node-btn node-btn--danger"
          title="删除节点"
          @click.stop="emit('action', node.id, '删除')"
        >
          <i class="ri-delete-bin-6-line" aria-hidden="true" />
        </button>
      </div>

      <p v-if="node.errorMessage" class="node-error">{{ node.errorMessage }}</p>
    </div>

    <!-- 生成中遮罩 -->
    <div v-if="node.status === 'loading'" class="node-loading" @pointerdown.stop>
      <i class="ri-loader-4-line node-loading-icon" aria-hidden="true" />
      <span>{{ progressText || '生成中…' }}</span>
      <button type="button" class="node-btn" @click.stop="emit('action', node.id, '取消生成')">
        取消
      </button>
    </div>

    <!-- 左右连接锚点 -->
    <template v-if="connectable">
      <button
        type="button"
        class="node-anchor node-anchor--in"
        title="从这里接入上游节点"
        @pointerdown.stop
        @click.stop="emit('action', node.id, '断开上游')"
      />
      <button
        type="button"
        class="node-anchor node-anchor--out"
        title="拖到另一个节点上建立连线，单击则新增下游节点"
        @pointerdown.stop="onOutAnchorPointerDown"
        @click.stop="emit('action', node.id, '添加下游节点')"
      />
    </template>
  </div>
</template>

<style scoped>
.canvas-node {
  position: absolute;
  z-index: 20;
  border-radius: 14px;
  border: 1px solid var(--canvas-node-border);
  background: var(--canvas-node-bg);
  box-shadow: 0 18px 40px -22px rgb(0 0 0 / 0.75);
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.canvas-node.is-selected {
  z-index: 40;
  border-color: rgb(34 211 238 / 0.85);
  box-shadow:
    0 0 0 1px rgb(34 211 238 / 0.45),
    0 18px 40px -18px rgb(8 145 178 / 0.55);
}

/* 拉线时指针落在可连目标上 */
.canvas-node.is-link-target {
  z-index: 40;
  border-color: rgb(34 211 238 / 0.9);
  box-shadow:
    0 0 0 2px rgb(34 211 238 / 0.55),
    0 18px 40px -18px rgb(8 145 178 / 0.6);
}

/* ---------- 资源节点：整块画幅承载媒体 ---------- */

.node-frame {
  position: relative;
  overflow: hidden;
  border-radius: 13px;
  background: rgb(0 0 0 / 0.4);
}

.node-media-el {
  position: absolute;
  inset: 0;
  height: 100%;
  width: 100%;
  object-fit: cover;
  display: block;
  cursor: grab;
}

.canvas-node.is-frame:active .node-media-el {
  cursor: grabbing;
}

.node-placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12px;
  color: var(--canvas-muted);
}

.node-placeholder i {
  font-size: 24px;
}

.node-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  background: linear-gradient(to bottom, rgb(0 0 0 / 0.62), rgb(0 0 0 / 0));
  cursor: grab;
}

.node-overlay:active {
  cursor: grabbing;
}

.node-overlay-icon {
  flex-shrink: 0;
  font-size: 14px;
  color: rgb(226 232 240 / 0.92);
}

.node-overlay-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #fff;
  text-shadow: 0 1px 2px rgb(0 0 0 / 0.7);
}

.node-overlay .node-status {
  color: rgb(226 232 240 / 0.9);
  text-shadow: 0 1px 2px rgb(0 0 0 / 0.7);
}

.node-overlay .node-status--loading {
  color: rgb(103 232 249);
}

.node-overlay .node-status--success {
  color: rgb(110 231 183);
}

.node-overlay .node-status--error {
  color: rgb(252 165 165);
}

.node-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px;
  cursor: grab;
  border-bottom: 1px solid var(--canvas-line);
}

.node-head:active {
  cursor: grabbing;
}

.node-type-icon {
  color: var(--canvas-muted);
  font-size: 14px;
}

.node-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.node-title-input {
  flex: 1;
  min-width: 0;
  border: 1px solid rgb(34 211 238 / 0.9);
  border-radius: 5px;
  background: rgb(9 11 14 / 0.55);
  padding: 1px 4px;
  font-size: 12px;
  color: inherit;
  outline: none;
}

.node-type-label {
  flex-shrink: 0;
  border-radius: 4px;
  background: var(--canvas-chip-bg);
  padding: 1px 5px;
  font-size: 10px;
  color: var(--canvas-muted);
}

.node-status {
  flex-shrink: 0;
  font-size: 10px;
  color: var(--canvas-muted);
}

.node-status--loading {
  color: rgb(34 211 238);
}

.node-status--success {
  color: rgb(52 211 153);
}

.node-status--error {
  color: rgb(248 113 113);
}

.node-media-tools {
  position: absolute;
  bottom: 6px;
  right: 6px;
  display: flex;
  gap: 2px;
  border-radius: 8px;
  background: rgb(15 17 21 / 0.7);
  padding: 3px;
  opacity: 0;
  transition: opacity 0.16s ease;
}

.node-frame:hover .node-media-tools,
.canvas-node.is-selected .node-media-tools {
  opacity: 1;
}

.node-media-tools button {
  display: flex;
  height: 20px;
  width: 20px;
  align-items: center;
  justify-content: center;
  border-radius: 5px;
  color: rgb(226 232 240);
  font-size: 12px;
}

.node-media-tools button:hover {
  background: rgb(255 255 255 / 0.14);
}

/* ---------- 选中后展开的编辑浮窗 ---------- */

.node-float {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  z-index: 5;
  border: 1px solid var(--canvas-node-border);
  border-radius: 12px;
  background: var(--canvas-node-bg);
  box-shadow: 0 22px 48px -20px rgb(0 0 0 / 0.82);
  padding: 10px;
  cursor: default;
}

/* 调整视角节点：三维取景器占浮窗顶部，下面是模型 / 参数 / 操作 */
.node-camera-finder {
  margin-bottom: 8px;
}

.node-prompt,
.node-textarea {
  width: 100%;
  resize: none;
  border: 1px solid var(--canvas-line);
  border-radius: 8px;
  background: var(--canvas-input-bg);
  padding: 6px 8px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--canvas-text);
  outline: none;
}

.node-prompt {
  height: 58px;
}

.node-prompt.is-expanded {
  height: 140px;
}

.node-textarea {
  height: 150px;
}

.node-prompt:focus,
.node-textarea:focus {
  border-color: rgb(34 211 238 / 0.75);
}

.node-text {
  padding: 9px 10px 10px;
}

.node-params {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 8px;
}

.node-model {
  display: inline-flex;
  min-width: 0;
  /* 模型名长短不一，独占一行，避免和比例 / 清晰度 / 时长互相挤压 */
  flex: 1 1 100%;
  align-items: center;
  gap: 5px;
  border: 1px solid var(--canvas-line);
  border-radius: 6px;
  background: var(--canvas-input-bg);
  padding: 0 6px;
}

.node-model-icon {
  flex: none;
  font-size: 12px;
  color: var(--canvas-muted);
}

.node-select--model {
  min-width: 0;
  flex: 1 1 auto;
  max-width: 100%;
  border: none;
  background: transparent;
  text-overflow: ellipsis;
}

.node-select--model:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.node-select {
  border: 1px solid var(--canvas-line);
  border-radius: 6px;
  background: var(--canvas-input-bg);
  padding: 3px 6px;
  font-size: 11px;
  color: var(--canvas-text);
  outline: none;
}

.node-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 9px;
}

.node-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--canvas-line);
  border-radius: 7px;
  background: var(--canvas-chip-bg);
  padding: 4px 8px;
  font-size: 11px;
  color: var(--canvas-text);
  cursor: pointer;
  transition: background 0.15s ease;
}

.node-btn:hover:not(:disabled) {
  background: var(--canvas-chip-hover);
}

.node-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.node-btn--danger:hover {
  border-color: rgb(248 113 113 / 0.7);
  color: rgb(248 113 113);
}

.node-error {
  margin-top: 7px;
  font-size: 11px;
  line-height: 1.5;
  color: rgb(248 113 113);
}

.node-loading {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border-radius: 14px;
  background: rgb(9 11 14 / 0.72);
  font-size: 12px;
  color: rgb(226 232 240);
}

.node-loading-icon {
  font-size: 22px;
  animation: node-spin 1s linear infinite;
}

@keyframes node-spin {
  to {
    transform: rotate(360deg);
  }
}

.node-anchor {
  position: absolute;
  top: 50%;
  height: 14px;
  width: 14px;
  transform: translateY(-50%);
  border: 1px solid var(--canvas-anchor-border);
  border-radius: 50%;
  background: var(--canvas-node-bg);
  cursor: crosshair;
  transition:
    border-color 0.15s ease,
    background 0.15s ease;
}

.node-anchor:hover {
  border-color: rgb(34 211 238);
  background: rgb(34 211 238);
}

.node-anchor--in {
  left: -8px;
}

.node-anchor--out {
  right: -8px;
}
</style>
