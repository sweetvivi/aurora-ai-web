<script setup lang="ts">
/**
 * 智能修图 · 画板工作台
 * ====================
 *
 * 「记录(record) + 画布(canvas) + 对话(messages)」自由画板：
 * 左侧是无限画布（多图层、弱对齐拖拽、缩放、选中图层工具轨），右侧是项目选择 + 对话历史 +
 * 指令输入 + 模型/清晰度/存储参数微调。
 *
 *
 *   - 本地能力（不依赖后端）：添加/上传、图层拖拽与缩放、画布缩放平移、撤销/重做、
 *     复制/粘贴、删除、图层置顶、下载原图、裁剪、涂抹蒙版。
 *   - 服务器能力（按 `docs/smartEditApi.md` 的接口需求对接后端）：
 *     一键抠图 / 智能消除 / 超清放大 / 区域重绘 / 拉伸扩图 /
 *     项目记录(records) / 主修图对话。
 *
 * 服务器能力执行前会进行二次确认；后端接口缺失时只提示、不影响本地编辑。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import SvgIcon from '@/components/SvgIcon.vue'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'
import { useMessage } from '@/composables/useMessage'
import { useLoginGate } from '@/composables/useLoginGate'
import { useShellTheme } from '@/composables/useShellTheme'
import { useAuthStore } from '@/stores/auth'
import {
  useSmartEditTaskStore,
  type SmartEditTaskInput,
  type SmartEditTaskResult,
} from '@/stores/smartEditTask'
import MaskCanvasModal from './components/MaskCanvasModal.vue'
import CropCanvasModal from './components/CropCanvasModal.vue'
import StretchCanvasModal from './components/StretchCanvasModal.vue'
import AdvancedSettingsPanel from './components/AdvancedSettingsPanel.vue'
import InstructionMentionField from './components/InstructionMentionField.vue'
import type { StretchSavePayload } from './stretchCanvas'
import {
  emphasizeReferenceMentions,
  shiftReferenceMentionsAfterRemoval,
  stripReferenceMentionLegend,
  type PromptMentionCandidate,
} from '@/utils/referenceMention'
import { API_PREFIX, fetchWithAuth, httpStatusOf } from '@/api/backend'
import {
  createRecord,
  createImageId,
  deleteRecord,
  enhance,
  fetchPhotoModels,
  getRecord,
  inpaint,
  listRecords,
  matting,
  matting2,
  removal,
  renameRecord,
  updateCanvas,
  updateMessages,
  validateImageFile,
  type CanvasImage,
  type ChatContentPart,
  type ChatMessage,
  type PhotoModel,
  type SmartEditRecord,
} from '@/api/smartEditing'
import { uploadImage } from '@/api/imageGeneration'
import { fetchImageWorks, hideImageWork, type ImageWorkItem } from '@/api/imageWorks'
import { downloadMediaFile } from '@/utils/protectedMedia'
import { fetchModelCatalog } from '@/api/modelCatalog'
import { uploadChatAttachment } from '@/api/chat'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import { syncImagesToCanvasLibrary } from '@/utils/canvasAssetSync'
import {
  clearLegacySmartEditStorage,
  clearSmartEditStorage,
  smartEditStorageKeys,
  type SmartEditStorageKeys,
} from './sessionStorage'

const router = useRouter()
const message = useMessage()
const auth = useAuthStore()
const { requireLogin } = useLoginGate()
/**
 * 工作台是按深色稿做的，浅色主题下由 `is-light` 换成另一套令牌值（见 smart-edit-theme.css）。
 * 深色保持原样，所以这里只需要一个布尔。
 */
const { isLight } = useShellTheme()
/**
 * 修图任务跑在全局 store 里，而不是组件实例上。
 *
 * 之前这轮对话的所有状态（sending / pendingPhase / 秒表 / 结果 push）都挂在组件上，
 * 用户生成中切走页面 → 组件卸载 → 结果写进已销毁实例，回来只剩发起前的旧快照，
 * 表现就是「任务直接消失」。任务提升到 store 后，切页面只影响 UI，不影响请求。
 */
const retouchTask = useSmartEditTaskStore()

/* ------------------------------------------------------------------ *
 * 一、状态
 * ------------------------------------------------------------------ */

/** 画布图层（在画布字段上补几个仅前端使用的标记） */
interface EditorImage extends CanvasImage {
  /** 上传成功后的远端地址，服务器能力（抠图/放大/对话）需要它 */
  sourceUrl?: string
  /** Java 对话模型读取图片所需的附件 ID */
  attachmentId?: number
  /** uploading = 首图上传中，processing = 服务器工具处理中 */
  status?: 'uploading' | 'processing'
  /** 结果图层来源标记，仅用于右下角小标签 */
  tag?: string
}

interface Snapshot {
  images: EditorImage[]
  selectedId: string
}

const images = ref<EditorImage[]>([])
const selectedId = ref('')
const stageScale = ref(1)
const stagePos = ref({ x: 0, y: 0 })
const viewportRef = ref<HTMLDivElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const chatScrollRef = ref<HTMLDivElement | null>(null)
/** 文件拖入页面时展示全屏导入提示 */
const fileDragActive = ref(false)
let fileDragHideTimer: number | undefined

const history = ref<Snapshot[]>([])
const historyIndex = ref(-1)
const clipboard = ref<EditorImage | null>(null)

/* 对话 */
const messages = ref<ChatMessage[]>([])
const instruction = ref('')
/** 复制某条用户消息后暂存的内容（文本 + 参考图），粘贴到输入框时据此重建请求。 */
interface ReusePayload {
  text: string
  urls: string[]
}
const reusePayload = ref<ReusePayload | null>(null)
/** 聊天图片全屏预览（点击气泡中的图片打开，Esc/关闭按钮退出） */
const chatPreviewUrl = ref('')
interface EditorReference {
  id: string
  url: string
  serverUrl?: string
  attachmentId?: number
  name: string
}
const referenceImages = ref<EditorReference[]>([])
/** 输入框参考图上限（与缩略图条展示数量一致） */
const MAX_REFERENCE_IMAGES = 4

/**
 * 输入框里 @ 可引用的参考图。
 *
 * 编号与缩略图条、提交顺序严格一致（都是 referenceImages 的顺序），
 * 所以 @参考图2 一定指到第 2 张送出去的图；为空时 @ 能力静默关闭。
 */
const mentionCandidates = computed<PromptMentionCandidate[]>(() =>
  referenceImages.value.map((item, index) => ({
    index,
    url: displayUrlOf(item.url),
    label: `参考图${index + 1}`,
  })),
)
/** 输入框专用的参考图选择器（区别于画布的「添加」） */
const refFileInput = ref<HTMLInputElement | null>(null)

function openRefFilePicker() {
  refFileInput.value?.click()
}

async function onRefFileInput(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await addReferenceFiles(files)
}

/** 把文件加进输入框参考图条（不进画布）；后台上传换取 serverUrl */
async function addReferenceFiles(files: File[]) {
  let added = 0
  for (const file of files) {
    const invalid = validateImageFile(file)
    if (invalid) {
      message.warning(`${file.name}：${invalid}`)
      continue
    }
    if (referenceImages.value.length >= MAX_REFERENCE_IMAGES) {
      message.warning(
        `最多添加 ${MAX_REFERENCE_IMAGES} 张参考图，当前 ${referenceImages.value.length} 张`,
      )
      break
    }
    const id = `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    referenceImages.value.push({ id, url: URL.createObjectURL(file), name: file.name })
    added += 1
    void uploadImage(file)
      .then((url) => {
        const ref = referenceImages.value.find((item) => item.id === id)
        if (ref) {
          ref.serverUrl = url
          ref.attachmentId = attachmentIdFromUrl(url)
        }
      })
      .catch(() => {
        message.warning(`「${file.name}」上传失败，本次仅本地预览可用`)
      })
  }
  if (added) {
    message.info(`参考图最多 ${MAX_REFERENCE_IMAGES} 张，当前 ${referenceImages.value.length} 张`)
  }
}
/** 发起前的本地准备（上传参考图、补齐附件 ID）；进入模型请求后由任务 store 接管 */
const preparing = ref(false)
/** 是否正在修图：任务在全局 store 里跑，组件卸载也不会中断 */
const sending = computed(() => preparing.value || retouchTask.busy)
/** 本次对话失败原因，只做展示，不写入消息历史 */
const chatError = ref('')
/** 等待模型回复的秒数（按任务开始时间续算，切回页面不会从 0 重新计） */
const pendingSeconds = ref(0)
let pendingTimer: number | undefined
/** 当前等待阶段：analyze = 识图分析提示词；generate = 正在出图 */
const pendingPhase = computed(() => retouchTask.phase)

const pendingLabel = computed(() => {
  if (pendingSeconds.value >= 5) return `已等待 ${pendingSeconds.value} 秒，仍在处理…`
  return pendingPhase.value === 'analyze' ? 'AI 正在分析图片、生成提示词…' : '正在生成图片…'
})

/* 项目记录 */
const records = ref<SmartEditRecord[]>([])
const recordsOpen = ref(false)
const recordsLoading = ref(false)

/**
 * 右侧面板两块内容：
 *  - projects「我的修图项目」= 可继续编辑的工程（records 表）
 *  - works「素材」= 已经产出的图。V88 起读共用作品列表，图片生成 / AI 绘画的产出也在这里；
 *    这里的「移除」只让图别出现在本页，原图不删（真要删去图片生成或 AI 绘画）。
 * 之前只有前者，用户修完的图只能去画布素材库找；作品表和记录是两回事，不能互相替代。
 */
const panelTab = ref<'projects' | 'works'>('projects')
const works = ref<ImageWorkItem[]>([])
const worksLoading = ref(false)
const worksPage = ref(0)
const worksHasMore = ref(false)
const WORKS_PAGE_SIZE = 12
const currentRecordId = ref<number | null>(null)
const currentTitle = ref('新建项目')
let saveTimer: number | undefined
let autoSaveBlocked = false

/* 模型 / 参数（对接 agent-server 的图片 / 对话模型目录） */
const models = ref<PhotoModel[]>([])
const modelKey = ref('')
const dpiVal = ref('')
const advancedOpen = ref(false)

/** 对话分析模型（识图分析用，由后端模型目录里的 chat 能力决定） */
const chatModel = ref('')

const currentModel = computed(() => models.value.find((item) => item.key === modelKey.value))
const selectedImage = computed(() => images.value.find((item) => item.id === selectedId.value))
const canUndo = computed(() => historyIndex.value > 0)
const canRedo = computed(() => historyIndex.value < history.value.length - 1)
const modelLabel = computed(
  () => currentModel.value?.name ?? (models.value.length ? '选择模型' : '暂无可用模型'),
)
const stagePosSize = ref({ w: 1280, h: 720 })

/* 弹层 */
const maskModal = reactive({
  open: false,
  mode: 'removal' as 'removal' | 'inpaint',
  url: '',
  targetId: '',
})
const cropModal = reactive({ open: false, url: '', targetId: '' })
const stretchModal = reactive({ open: false, url: '', targetId: '' })

/* 弱对齐：吸附阈值按屏幕像素换算，缩放画布后手感保持一致 */
const SNAP_THRESHOLD_PX = 7
const snapGuides = reactive({ vertical: [] as number[], horizontal: [] as number[] })
const LAYER_TOOLBAR_WIDTH = 178
const LAYER_TOOLBAR_HEIGHT = 456

/* 拖拽 / 平移 */
let drag: {
  id: string
  startX: number
  startY: number
  originX: number
  originY: number
  moved: boolean
} | null = null
let resize: {
  id: string
  startX: number
  startY: number
  w: number
  h: number
  ratio: number
} | null = null
let pan: { startX: number; startY: number; originX: number; originY: number } | null = null
let viewportObserver: ResizeObserver | null = null

const selectionToolbarStyle = computed(() => {
  const image = selectedImage.value
  const viewport = viewportRef.value
  if (!image || !viewport) return {}

  // 读取视口尺寸，让窗口或右侧面板变化时重新计算工具栏位置。
  void stagePosSize.value.w
  void stagePosSize.value.h
  const rect = viewport.getBoundingClientRect()
  const imageRight = rect.left + stagePos.value.x + (image.x + image.width) * stageScale.value
  const imageCenterY = rect.top + stagePos.value.y + (image.y + image.height / 2) * stageScale.value
  const minLeft = rect.left + 12
  const maxLeft = rect.right - LAYER_TOOLBAR_WIDTH - 12
  const minTop = rect.top + 12
  const maxTop = rect.bottom - LAYER_TOOLBAR_HEIGHT - 12

  return {
    left: `${Math.min(Math.max(imageRight + 14, minLeft), Math.max(minLeft, maxLeft))}px`,
    top: `${Math.min(Math.max(imageCenterY - LAYER_TOOLBAR_HEIGHT / 2, minTop), Math.max(minTop, maxTop))}px`,
  }
})

/** 上游 i18n 的 25 条建议提示词 */
const SUGGESTION_PROMPTS = [
  '去除图片水印',
  '智能抠图换背景',
  '人物美颜美化',
  '调整图片色彩',
  '图片修复增强',
  '老照片修复上色',
  '模糊照片修复',
  '增加照片清晰度',
  '调整照片亮度',
  '优化照片对比度',
  '去除图片噪点',
  '去除不需要的物体',
  '调整照片饱和度',
  '照片风格化处理',
  '照片艺术化效果',
  '增加照片景深效果',
  '调整照片白平衡',
  '优化照片构图',
  '照片瑕疵修复',
  '照片划痕修复',
  '照片褪色修复',
  '照片局部调整',
  '照片质感提升',
  '照片锐化处理',
  '照片暗角处理',
]

/** 拉伸扩图只约束蒙版外区域，白色保护区必须保持原图像素位置不变。 */
const STRETCH_PROMPT =
  '这是一次扩图任务。输入图四周的纯黑区域是需要补全的缺失像素，不是照片内容；请把整块黑色区域自然补全。' +
  '白色蒙版保护区内的原图必须保持原有位置、比例、透视和内容不变，不要移动、缩放或重复其中的人物、肢体、草地和细节。' +
  '从原图边界向外连续延伸同一场景，严格衔接光线、阴影、纹理、颜色和景深；' +
  '不得保留黑边、黑框、矩形轮廓、羽化环、重复条带或任何拼接痕迹，最终返回覆盖完整画布的一张图像。'

/* ------------------------------------------------------------------ *
 * 二、画布：历史 / 坐标 / 交互
 * ------------------------------------------------------------------ */

function snapshot(): Snapshot {
  return { images: images.value.map((item) => ({ ...item })), selectedId: selectedId.value }
}

function pushHistory() {
  history.value = history.value.slice(0, historyIndex.value + 1)
  history.value.push(snapshot())
  if (history.value.length > 60) history.value.shift()
  historyIndex.value = history.value.length - 1
  scheduleSave()
}

function applySnapshot(state: Snapshot) {
  images.value = state.images.map((item) => ({ ...item }))
  selectedId.value = state.selectedId
}

function undo() {
  if (!canUndo.value) return
  historyIndex.value -= 1
  applySnapshot(history.value[historyIndex.value]!)
}

function redo() {
  if (!canRedo.value) return
  historyIndex.value += 1
  applySnapshot(history.value[historyIndex.value]!)
}

function layerStyle(image: EditorImage) {
  return {
    left: `${image.x}px`,
    top: `${image.y}px`,
    width: `${image.width}px`,
    height: `${image.height}px`,
    transform: image.rotation ? `rotate(${image.rotation}deg)` : 'none',
  }
}

function imageAspectRatio(image: EditorImage) {
  const naturalWidth = Number(image.originalWidth) || 0
  const naturalHeight = Number(image.originalHeight) || 0
  if (naturalWidth > 0 && naturalHeight > 0) return naturalWidth / naturalHeight
  if (image.width > 0 && image.height > 0) return image.width / image.height
  return 1
}

const stageStyle = computed(() => ({
  transform: `translate(${stagePos.value.x}px, ${stagePos.value.y}px) scale(${stageScale.value})`,
}))

function collectSnapTargets(axis: 'x' | 'y', excludeId: string) {
  const candidates = [0]
  for (const image of images.value) {
    if (image.id === excludeId) continue
    const start = axis === 'x' ? image.x : image.y
    const size = axis === 'x' ? image.width : image.height
    candidates.push(start, start + size / 2, start + size)
  }
  return [...new Set(candidates.map((value) => Math.round(value * 1000) / 1000))]
}

function findAxisSnap(
  anchors: number[],
  targets: number[],
  threshold: number,
): { delta: number; guide: number } | null {
  let best: { delta: number; guide: number; distance: number } | null = null
  for (const anchor of anchors) {
    for (const target of targets) {
      const delta = target - anchor
      const distance = Math.abs(delta)
      if (distance > threshold) continue
      if (!best || distance < best.distance) best = { delta, guide: target, distance }
    }
  }
  return best ? { delta: best.delta, guide: best.guide } : null
}

function setSnapGuides(x?: number, y?: number) {
  snapGuides.vertical = x === undefined ? [] : [x]
  snapGuides.horizontal = y === undefined ? [] : [y]
}

function clearSnapGuides() {
  if (snapGuides.vertical.length) snapGuides.vertical = []
  if (snapGuides.horizontal.length) snapGuides.horizontal = []
}

function snapResizeSize(image: EditorImage, width: number, ratio: number, minSide: number) {
  const threshold = SNAP_THRESHOLD_PX / stageScale.value
  const xTargets = collectSnapTargets('x', image.id)
  const yTargets = collectSnapTargets('y', image.id)
  const candidates: Array<{
    width: number
    distance: number
    guideAxis: 'x' | 'y'
    guide: number
  }> = []

  const consider = (candidateWidth: number, guideAxis: 'x' | 'y', guide: number) => {
    if (!Number.isFinite(candidateWidth) || candidateWidth < minSide) return
    const candidateHeight = candidateWidth / ratio
    if (candidateHeight < minSide) return
    const distance = Math.abs(candidateWidth - width)
    if (distance > threshold) return
    candidates.push({ width: candidateWidth, distance, guideAxis, guide })
  }

  for (const target of xTargets) {
    consider(target - image.x, 'x', target)
    consider((target - image.x) * 2, 'x', target)
  }
  for (const target of yTargets) {
    consider((target - image.y) * ratio, 'y', target)
    consider((target - image.y) * 2 * ratio, 'y', target)
  }

  const best = candidates.reduce<(typeof candidates)[number] | null>(
    (current, candidate) =>
      !current || candidate.distance < current.distance ? candidate : current,
    null,
  )
  if (!best) return { width }
  return {
    width: best.width,
    guideX: best.guideAxis === 'x' ? best.guide : undefined,
    guideY: best.guideAxis === 'y' ? best.guide : undefined,
  }
}

function onViewportPointerDown(event: PointerEvent) {
  if (event.button !== 0 && event.button !== 1) return
  if ((event.target as HTMLElement).closest('.stage-layer')) return
  selectedId.value = ''
  pan = {
    startX: event.clientX,
    startY: event.clientY,
    originX: stagePos.value.x,
    originY: stagePos.value.y,
  }
  window.addEventListener('pointermove', onPanMove)
  window.addEventListener('pointerup', onPanEnd)
}

function onPanMove(event: PointerEvent) {
  if (!pan) return
  clearSnapGuides()
  stagePos.value = {
    x: pan.originX + (event.clientX - pan.startX),
    y: pan.originY + (event.clientY - pan.startY),
  }
}

function onPanEnd() {
  pan = null
  clearSnapGuides()
  window.removeEventListener('pointermove', onPanMove)
  window.removeEventListener('pointerup', onPanEnd)
}

function onLayerPointerDown(event: PointerEvent, image: EditorImage) {
  if (event.button !== 0) return
  selectedId.value = image.id
  drag = {
    id: image.id,
    startX: event.clientX,
    startY: event.clientY,
    originX: image.x,
    originY: image.y,
    moved: false,
  }
  window.addEventListener('pointermove', onLayerDragMove)
  window.addEventListener('pointerup', onLayerDragEnd)
}

function onLayerDragMove(event: PointerEvent) {
  if (!drag) return
  const image = images.value.find((item) => item.id === drag!.id)
  if (!image) return
  drag.moved = true
  let x = drag.originX + (event.clientX - drag.startX) / stageScale.value
  let y = drag.originY + (event.clientY - drag.startY) / stageScale.value
  let guideX: number | undefined
  let guideY: number | undefined

  if (!event.altKey) {
    const threshold = SNAP_THRESHOLD_PX / stageScale.value
    const snapX = findAxisSnap(
      [x, x + image.width / 2, x + image.width],
      collectSnapTargets('x', image.id),
      threshold,
    )
    const snapY = findAxisSnap(
      [y, y + image.height / 2, y + image.height],
      collectSnapTargets('y', image.id),
      threshold,
    )
    if (snapX) {
      x += snapX.delta
      guideX = snapX.guide
    }
    if (snapY) {
      y += snapY.delta
      guideY = snapY.guide
    }
  }

  image.x = x
  image.y = y
  setSnapGuides(guideX, guideY)
}

function onLayerDragEnd() {
  if (drag?.moved) pushHistory()
  drag = null
  clearSnapGuides()
  window.removeEventListener('pointermove', onLayerDragMove)
  window.removeEventListener('pointerup', onLayerDragEnd)
}

function onResizePointerDown(event: PointerEvent, image: EditorImage) {
  resize = {
    id: image.id,
    startX: event.clientX,
    startY: event.clientY,
    w: image.width,
    h: image.height,
    ratio: imageAspectRatio(image),
  }
  window.addEventListener('pointermove', onResizeMove)
  window.addEventListener('pointerup', onResizeEnd)
}

function onResizeMove(event: PointerEvent) {
  if (!resize) return
  const image = images.value.find((item) => item.id === resize!.id)
  if (!image) return
  const dx = (event.clientX - resize.startX) / stageScale.value
  const dy = (event.clientY - resize.startY) / stageScale.value
  const scaleFromWidth = Math.max(1, resize.w + dx) / Math.max(1, resize.w)
  const scaleFromHeight = Math.max(1, resize.h + dy) / Math.max(1, resize.h)
  const scale =
    Math.abs(scaleFromWidth - 1) >= Math.abs(scaleFromHeight - 1) ? scaleFromWidth : scaleFromHeight
  const ratio = Number.isFinite(resize.ratio) && resize.ratio > 0 ? resize.ratio : 1
  const minSide = 24
  let width = Math.max(minSide, resize.w * scale)
  let height = width / ratio
  if (height < minSide) {
    height = minSide
    width = height * ratio
  }

  if (!event.altKey) {
    const snapped = snapResizeSize(image, width, ratio, minSide)
    width = snapped.width
    height = width / ratio
    setSnapGuides(snapped.guideX, snapped.guideY)
  } else {
    clearSnapGuides()
  }

  image.width = Math.round(width)
  image.height = Math.round(height)
}

function onResizeEnd() {
  if (resize) pushHistory()
  resize = null
  clearSnapGuides()
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
}

/** 滚轮以指针为锚点缩放画布 */
function onWheel(event: WheelEvent) {
  const viewport = viewportRef.value
  if (!viewport) return
  const rect = viewport.getBoundingClientRect()
  const cx = event.clientX - rect.left
  const cy = event.clientY - rect.top
  const worldX = (cx - stagePos.value.x) / stageScale.value
  const worldY = (cy - stagePos.value.y) / stageScale.value
  const factor = event.deltaY < 0 ? 1.1 : 1 / 1.1
  const next = Math.min(6, Math.max(0.08, stageScale.value * factor))
  stageScale.value = next
  stagePos.value = { x: cx - worldX * next, y: cy - worldY * next }
}

function zoomBy(factor: number) {
  const viewport = viewportRef.value
  const cx = viewport ? viewport.clientWidth / 2 : 0
  const cy = viewport ? viewport.clientHeight / 2 : 0
  const worldX = (cx - stagePos.value.x) / stageScale.value
  const worldY = (cy - stagePos.value.y) / stageScale.value
  const next = Math.min(6, Math.max(0.08, stageScale.value * factor))
  stageScale.value = next
  stagePos.value = { x: cx - worldX * next, y: cy - worldY * next }
}

/** 适应窗口：把全部图层摆到视口中央 */
function fitView() {
  const viewport = viewportRef.value
  if (!viewport) return
  const vw = viewport.clientWidth
  const vh = viewport.clientHeight
  if (!images.value.length) {
    stageScale.value = 1
    stagePos.value = { x: vw / 2, y: vh / 2 }
    return
  }
  const minX = Math.min(...images.value.map((item) => item.x))
  const minY = Math.min(...images.value.map((item) => item.y))
  const maxX = Math.max(...images.value.map((item) => item.x + item.width))
  const maxY = Math.max(...images.value.map((item) => item.y + item.height))
  const scale = Math.min(
    2,
    Math.max(0.08, Math.min(vw / (maxX - minX + 200), vh / (maxY - minY + 200))),
  )
  stageScale.value = scale
  stagePos.value = {
    x: vw / 2 - ((minX + maxX) / 2) * scale,
    y: vh / 2 - ((minY + maxY) / 2) * scale,
  }
}

/** 添加图片后的默认视图：固定 100% 缩放并把新图居中 */
function centerOnImage(image: EditorImage) {
  const viewport = viewportRef.value
  if (!viewport) return
  stageScale.value = 1
  stagePos.value = {
    x: viewport.clientWidth / 2 - (image.x + image.width / 2),
    y: viewport.clientHeight / 2 - (image.y + image.height / 2),
  }
}

/* ------------------------------------------------------------------ *
 * 三、添加 / 上传图片
 * ------------------------------------------------------------------ */

function readImageSize(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () =>
      resolve({ w: image.naturalWidth || image.width, h: image.naturalHeight || image.height })
    image.onerror = () => reject(new Error('图片加载失败'))
    image.src = url
  })
}

function fitDisplaySize(naturalWidth: number, naturalHeight: number) {
  const limit = Math.min(stagePosSize.value.w, stagePosSize.value.h) * 0.5
  const maxSide = Math.max(naturalWidth, naturalHeight)
  const ratio = maxSide > limit ? limit / maxSide : 1
  return { w: Math.round(naturalWidth * ratio), h: Math.round(naturalHeight * ratio) }
}

/** 在指定展示框内按原图比例完整放下，避免结果图被拉伸。 */
function fitSizeInBox(
  naturalWidth: number,
  naturalHeight: number,
  boxWidth: number,
  boxHeight: number,
) {
  const naturalW = Math.max(1, naturalWidth || 1)
  const naturalH = Math.max(1, naturalHeight || 1)
  const maxW = Math.max(1, boxWidth || 1)
  const maxH = Math.max(1, boxHeight || 1)
  const ratio = Math.min(maxW / naturalW, maxH / naturalH)
  return {
    w: Math.max(1, Math.round(naturalW * ratio)),
    h: Math.max(1, Math.round(naturalH * ratio)),
  }
}

/** 新建一个图层并追加到画布 */
/**
 * 刚加入画布的图层 id。
 *
 * 新图层（上传的、消除/重绘的结果、裁剪结果）入场时做一次「轻微放大 + 淡入」：
 * 修图工作台一次会叠很多层，结果直接"啪"地出现，用户分不清是自己的眼睛花了还是真多了一块。
 * 放大起点不能太低（0.9 就够），否则会像从很远处飞进来，反而更迷惑。
 *
 * 动画只加在 `img` 上，不碰 `.stage-layer` 的定位 transform —— 图层坐标必须始终精确，
 * 一旦用动画去动外层 transform，就会和 `layerStyle()` 的内联值互相打架。
 */
const freshLayerId = ref<string | null>(null)

function clearFreshLayer(id: string) {
  if (freshLayerId.value === id) freshLayerId.value = null
}

function appendLayer(input: {
  url: string
  width: number
  height: number
  naturalWidth: number
  naturalHeight: number
  name?: string
  sourceUrl?: string
  attachmentId?: number
  tag?: string
  status?: EditorImage['status']
}) {
  const offset = (images.value.length % 5) * 32
  const image: EditorImage = {
    id: createImageId(),
    url: input.url,
    x: -input.width / 2 + offset,
    y: -input.height / 2 + offset,
    width: input.width,
    height: input.height,
    scaleX: 1,
    scaleY: 1,
    rotation: 0,
    name: input.name,
    originalWidth: input.naturalWidth,
    originalHeight: input.naturalHeight,
    sourceUrl: input.sourceUrl,
    attachmentId: input.attachmentId,
    tag: input.tag,
    status: input.status,
  }
  images.value.push(image)
  freshLayerId.value = image.id
  selectedId.value = image.id
  pushHistory()
  if (images.value.length === 1) nextTick(() => centerOnImage(image))
  return image
}

function openFilePicker() {
  if (!requireLogin()) return
  fileInput.value?.click()
}

async function onFileInput(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  await addFiles(files)
}

function hasFilePayload(event: DragEvent) {
  return Boolean(
    event.dataTransfer?.types && Array.from(event.dataTransfer.types).includes('Files'),
  )
}

function resetFileDrag() {
  window.clearTimeout(fileDragHideTimer)
  fileDragHideTimer = undefined
  fileDragActive.value = false
}

function scheduleFileDragHide() {
  window.clearTimeout(fileDragHideTimer)
  fileDragHideTimer = window.setTimeout(() => {
    fileDragActive.value = false
    fileDragHideTimer = undefined
  }, 140)
}

function onWindowDragEnter(event: DragEvent) {
  if (!hasFilePayload(event)) return
  event.preventDefault()
  window.clearTimeout(fileDragHideTimer)
  fileDragActive.value = true
}

function onWindowDragOver(event: DragEvent) {
  if (!hasFilePayload(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  window.clearTimeout(fileDragHideTimer)
  fileDragActive.value = true
}

function onWindowDragLeave(event: DragEvent) {
  if (!fileDragActive.value) return
  event.preventDefault()
  scheduleFileDragHide()
}

function onWindowDrop(event: DragEvent) {
  if (!hasFilePayload(event) && !fileDragActive.value) return
  event.preventDefault()
  const files = Array.from(event.dataTransfer?.files ?? [])
  resetFileDrag()
  if (files.length) void addFiles(files)
}

async function addFiles(files: File[]) {
  if (!requireLogin()) return
  let added = 0
  for (const file of files) {
    const invalid = validateImageFile(file)
    if (invalid) {
      message.warning(`${file.name}：${invalid}`)
      continue
    }
    const localUrl = URL.createObjectURL(file)
    let natural = { w: 0, h: 0 }
    try {
      natural = await readImageSize(localUrl)
    } catch {
      message.error(`${file.name} 读取失败`)
      URL.revokeObjectURL(localUrl)
      continue
    }
    const size = fitDisplaySize(natural.w, natural.h)
    const layer = appendLayer({
      url: localUrl,
      width: size.w,
      height: size.h,
      naturalWidth: natural.w,
      naturalHeight: natural.h,
      name: file.name,
      status: 'uploading',
    })
    added += 1
    // 上传只用于换取 sourceUrl（服务器能力要用），本地显示继续用 blob，后端缺失也不影响编辑
    void uploadImage(file)
      .then((url) => {
        layer.sourceUrl = url
        layer.attachmentId = attachmentIdFromUrl(url)
      })
      .catch(() => {
        message.warning(`「${file.name}」上传失败，请稍后重试（本地编辑不受影响）`)
      })
      .finally(() => {
        layer.status = undefined
      })
  }
  if (added) message.success(`已添加 ${added} 个文件`)
}

/** 结果图层：把服务器返回的图片摆到源图旁边，并保留画布上已有的结果图层。 */
async function appendResult(
  url: string,
  source: EditorImage | undefined,
  tag: string,
  name?: string,
) {
  let displayUrl = url
  let natural = {
    w: source?.originalWidth ?? source?.width ?? 512,
    h: source?.originalHeight ?? source?.height ?? 512,
  }
  try {
    displayUrl = await loadDisplayUrl(url)
    natural = await readImageSize(displayUrl)
  } catch {
    /* 远端图加载失败时退回源图原始尺寸 */
  }
  const size = source
    ? fitSizeInBox(natural.w, natural.h, source.width, source.height)
    : fitDisplaySize(natural.w, natural.h)
  const layer = appendLayer({
    url: displayUrl,
    width: size.w,
    height: size.h,
    naturalWidth: natural.w,
    naturalHeight: natural.h,
    name,
    sourceUrl: url,
    attachmentId: attachmentIdFromUrl(url),
    tag,
  })
  // AI 处理结果（抠图 / 消除 / 重绘 / 扩图 / 生图）同步进 AI 画布素材库。
  // 同步的是后端地址 url 而不是本地 blob，画布侧才能长期引用；失败静默。
  void syncImagesToCanvasLibrary([url], { prompt: name || tag, label: '智能修图' })
  if (source) {
    layer.x = source.x + source.width + 32
    layer.y = source.y
    pushHistory()
  }
  return layer
}

/* ------------------------------------------------------------------ *
 * 四、图层菜单动作
 * ------------------------------------------------------------------ */

function selectLayer(image: EditorImage) {
  selectedId.value = image.id
}

function duplicateImage() {
  const source = selectedImage.value
  if (!source) return
  const copy: EditorImage = { ...source, id: createImageId(), x: source.x + 30, y: source.y + 30 }
  images.value.push(copy)
  selectedId.value = copy.id
  pushHistory()
}

function copyImage() {
  if (selectedImage.value) {
    clipboard.value = { ...selectedImage.value }
  }
}

function pasteImage() {
  if (!requireLogin()) return
  if (!clipboard.value) {
    message.info('剪贴板为空')
    return
  }
  const copy: EditorImage = {
    ...clipboard.value,
    id: createImageId(),
    x: clipboard.value.x + 30,
    y: clipboard.value.y + 30,
  }
  images.value.push(copy)
  selectedId.value = copy.id
  pushHistory()
}

function bringToFront() {
  const image = selectedImage.value
  if (!image) return
  images.value = [...images.value.filter((item) => item.id !== image.id), image]
  pushHistory()
}

function removeSelected() {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  images.value = images.value.filter((item) => item.id !== image.id)
  selectedId.value = ''
  pushHistory()
}

function downloadImage() {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  const anchor = document.createElement('a')
  anchor.href = image.url
  anchor.download = image.name || 'ai1foo-image.png'
  anchor.target = '_blank'
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  message.success('已开始下载')
}

function addToChat() {
  const image = selectedImage.value
  if (!image) return
  if (referenceImages.value.some((item) => item.id === image.id)) {
    message.info('该图片已在参考图列表里')
    return
  }
  if (referenceImages.value.length >= MAX_REFERENCE_IMAGES) {
    message.warning(
      `最多添加 ${MAX_REFERENCE_IMAGES} 张参考图，当前 ${referenceImages.value.length} 张`,
    )
    return
  }
  referenceImages.value.push({
    id: image.id,
    // 内容接口需要登录鉴权，直链放进 <img> 会 404；本地预览继续用 blob。
    url: image.url,
    serverUrl: image.sourceUrl,
    attachmentId: image.attachmentId,
    name: image.name || '画布图片',
  })
  message.success(
    `图片已添加到对话（最多 ${MAX_REFERENCE_IMAGES} 张，当前 ${referenceImages.value.length} 张）`,
  )
}

function removeReference(id: string) {
  const index = referenceImages.value.findIndex((item) => item.id === id)
  referenceImages.value = referenceImages.value.filter((item) => item.id !== id)
  // 删掉中间某张后，后面编号整体前移；不同步指令文本的话，@参考图2 会指到别的图
  if (index >= 0) {
    instruction.value = shiftReferenceMentionsAfterRemoval(instruction.value, index + 1)
  }
}

/** 复制一条用户消息（文本 + 参考图），稍后可在输入框粘贴重建同样的请求。 */
function reuseMessage(item: ChatMessage) {
  const text = messageText(item)
  const urls = messageImages(item)
  reusePayload.value = { text, urls }
  // 顺手把文本写进系统剪贴板，方便用户在别处粘贴纯文本
  if (text && navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).catch(() => {})
  }
}

/** 输入框粘贴：若此前复制过某条消息，则重建文本与参考图；否则走普通粘贴。 */
function onInputPaste(event: ClipboardEvent) {
  const payload = reusePayload.value
  if (!payload) return
  const pasted = event.clipboardData?.getData('text') ?? ''
  // 只有当粘贴内容就是被复制的消息文本（或为空）时才重建，避免误吞普通粘贴
  if (pasted && pasted !== payload.text) {
    reusePayload.value = null
    return
  }
  event.preventDefault()
  instruction.value = payload.text
  for (const url of payload.urls) {
    if (referenceImages.value.length >= MAX_REFERENCE_IMAGES) {
      message.warning(`最多添加 ${MAX_REFERENCE_IMAGES} 张参考图，当前已达上限`)
      break
    }
    const id = `ref_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    referenceImages.value.push({ id, url, name: '参考图' })
  }
  reusePayload.value = null
  message.success('已粘贴历史消息（含参考图）')
  void scrollChatToEnd()
}

/** 服务器能力统一入口：缺 sourceUrl 时给出明确提示 */
function requireSourceUrl(image: EditorImage): string | null {
  if (!image.sourceUrl) {
    message.warning('图片还在上传或暂不可用，请稍后再试这项能力')
    return null
  }
  return image.sourceUrl
}

async function confirmOperation(title: string, content: string): Promise<boolean> {
  try {
    await ElMessageBox.confirm(content, title, {
      confirmButtonText: '继续',
      cancelButtonText: '取消',
      type: 'info',
    })
    return true
  } catch {
    return false
  }
}

function failText(action: string, error: unknown) {
  // 统一生图用户文案：审核拦截/502/未知外文都收敛为中文（详见 backendError.ts）
  let detail = toUserFacingError(error, '请稍后重试')
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`
  return `${action}失败：${detail}`
}

async function handleImageModelFailure(error: unknown, statusHint?: number): Promise<boolean> {
  const status = httpStatusOf(error) ?? statusHint
  if (status !== 400 && status !== 404) return false

  modelKey.value = ''
  dpiVal.value = ''
  await loadModels()
  message.warning(
    status === 400
      ? '当前图片模型类型不可用，已刷新模型目录，请重新选择'
      : '当前图片模型版本组已失效，已刷新模型目录，请重新选择',
  )
  return true
}

/** 结果卡片（失败）直接展示错误信息时，收敛为统一中文文案，不暴露原始 JSON/外文原文。 */
function extractErrorMessage(raw: string): string {
  if (!raw) return raw
  // 兜底不能是 raw：识别不了的英文/JSON 会被原样展示，正是这里要避免的。
  let detail = toUserMessage(raw, 'generate')
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`
  return detail
}

async function runMatting(version: 'standard' | 'fine') {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  const sourceUrl = requireSourceUrl(image)
  if (!sourceUrl) return
  const label = version === 'standard' ? '一键抠图（标准版）' : '一键抠图（精细版）'
  if (!(await confirmOperation(label, '确认开始处理当前图片？'))) return
  image.status = 'processing'
  try {
    const url = version === 'standard' ? await matting(sourceUrl) : await matting2(sourceUrl)
    await appendResult(url, image, version === 'standard' ? '抠图' : '抠图2.0')
    message.success('抠图完成')
  } catch (error) {
    message.error(failText('抠图', error))
  } finally {
    image.status = undefined
  }
}

async function runEnhance() {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  const sourceUrl = requireSourceUrl(image)
  if (!sourceUrl) return
  if (!(await confirmOperation('AI 超清放大', '确认开始处理当前图片？'))) return
  image.status = 'processing'
  try {
    const url = await enhance(sourceUrl)
    await appendResult(url, image, '超清')
    message.success('超清放大完成')
  } catch (error) {
    message.error(failText('超清放大', error))
  } finally {
    image.status = undefined
  }
}

function openMaskModal(mode: 'removal' | 'inpaint') {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  maskModal.mode = mode
  maskModal.url = image.url
  maskModal.targetId = image.id
  maskModal.open = true
}

async function onMaskSave(payload: { image: Blob; mask: Blob; preview: string; prompt: string }) {
  if (!requireLogin()) return
  const target = images.value.find((item) => item.id === maskModal.targetId)
  maskModal.open = false
  if (maskModal.mode === 'removal') {
    if (!(await confirmOperation('AI 智能消除', '确认开始处理当前图片？'))) return
    if (target) target.status = 'processing'
    try {
      const url = await removal(payload.image, payload.mask)
      await appendResult(url, target, '消除')
      message.success('智能消除完成')
    } catch (error) {
      message.error(failText('智能消除', error))
    } finally {
      if (target) target.status = undefined
    }
    return
  }
  if (!payload.prompt) {
    message.warning('请填写涂抹区域要变成什么')
    return
  }
  const imageModel = requiredImageModel()
  if (!imageModel) return
  if (target) target.status = 'processing'
  try {
    const url = await inpaint(
      payload.image,
      payload.mask,
      payload.prompt,
      undefined,
      false,
      imageModel,
    )
    await appendResult(url, target, '重绘')
    message.success('区域重绘完成')
  } catch (error) {
    if (!(await handleImageModelFailure(error))) {
      message.error(failText('区域重绘', error))
    }
  } finally {
    if (target) target.status = undefined
  }
}

function openCropModal() {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  cropModal.url = image.url
  cropModal.targetId = image.id
  cropModal.open = true
}

async function onCropSave(file: File) {
  if (!requireLogin()) return
  const target = images.value.find((item) => item.id === cropModal.targetId)
  cropModal.open = false
  // 裁剪是纯前端操作，结果直接作为新图层加入画布（后端中转站不提供裁剪存储）
  const localUrl = URL.createObjectURL(file)
  const size = await readImageSize(localUrl).catch(() => ({
    w: target?.width ?? 400,
    h: target?.height ?? 400,
  }))
  const layer = appendLayer({
    url: localUrl,
    width: size.w,
    height: size.h,
    naturalWidth: size.w,
    naturalHeight: size.h,
    name: file.name,
    tag: '裁剪',
  })
  if (target) {
    layer.x = target.x + target.width + 32
    layer.y = target.y
    pushHistory()
  }
  message.success('裁剪结果已添加到画布')
}

function openStretchModal() {
  if (!requireLogin()) return
  const image = selectedImage.value
  if (!image) return
  stretchModal.url = image.url
  stretchModal.targetId = image.id
  stretchModal.open = true
}

async function onStretchSave(payload: StretchSavePayload) {
  if (!requireLogin()) return
  const target = images.value.find((item) => item.id === stretchModal.targetId)
  stretchModal.open = false
  if (!target) return
  if (!(await confirmOperation('AI 拉伸扩图', '确认开始处理当前图片？'))) return
  const imageModel = requiredImageModel()
  if (!imageModel) return
  target.status = 'processing'
  try {
    const size = `${payload.width}x${payload.height}`
    const url = await inpaint(payload.image, payload.mask, STRETCH_PROMPT, size, true, imageModel)
    // 服务端结果直接展示，避免再次回贴原图引入坐标偏移。
    await appendResult(url, target, '扩图')
    message.success('扩图完成')
  } catch (error) {
    if (!(await handleImageModelFailure(error))) {
      message.error(failText('扩图', error))
    }
  } finally {
    target.status = undefined
  }
}

/* ------------------------------------------------------------------ *
 * 五、对话 / 模型
 * ------------------------------------------------------------------ */

interface MenuItem {
  key: string
  label: string
  icon: string
  danger?: boolean
  run: () => void
}

const layerToolItems: MenuItem[] = [
  { key: 'download', label: '下载原图', icon: 'download', run: downloadImage },
  { key: 'chat', label: '添加到对话', icon: 'image-generation', run: addToChat },
  { key: 'inpaint', label: 'AI 区域重绘', icon: 'edit', run: () => openMaskModal('inpaint') },
  { key: 'crop', label: '图片裁剪', icon: 'resize', run: openCropModal },
  { key: 'enhance', label: 'AI 超清放大', icon: 'clarity', run: runEnhance },
  {
    key: 'removal',
    label: 'AI 智能消除',
    icon: 'remove-object',
    run: () => openMaskModal('removal'),
  },
  { key: 'stretch', label: 'AI 拉伸扩图', icon: 'swap', run: openStretchModal },
  { key: 'matting', label: 'AI 一键抠图', icon: 'remove-bg', run: () => runMatting('standard') },
  { key: 'matting2', label: 'AI 精细抠图 2.0', icon: 'remove-bg', run: () => runMatting('fine') },
  { key: 'copy', label: '复制图片', icon: 'copy', run: copyImage },
  { key: 'front', label: '提升图层', icon: 'grid', run: bringToFront },
  { key: 'delete', label: '删除', icon: 'trash', danger: true, run: removeSelected },
]

function runLayerTool(item: MenuItem) {
  item.run()
}

/**
 * 后端下载参考图只接受 http(s) 与平台附件地址（`/api/v1/files/{id}/content`）。
 * `blob:` / `data:` 这类浏览器临时地址必须先换成服务器地址，否则整轮对话会失败并
 * 报 `Generated image URL must use http or https, got: blob`。
 */
function isServerImageUrl(url: string) {
  return /^https?:\/\//i.test(url) || /\/api\/v1\/files\/\d+\/content/i.test(url)
}

function isPlatformAttachmentUrl(url: string) {
  return /\/api\/v1\/files\/\d+\/content/i.test(url)
}

function attachmentIdFromUrl(url: string): number | undefined {
  const raw = url.match(/\/files\/(\d+)\/content/i)?.[1]
  if (!raw) return undefined
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

interface ImageInput {
  id?: string
  url: string
  serverUrl?: string
  attachmentId?: number
  name?: string
}

interface PreparedImageInput {
  url: string
  attachmentId: number
}

function applyPreparedImage(input: ImageInput, url: string, attachmentId: number) {
  input.serverUrl = url
  input.attachmentId = attachmentId
  if (!input.id) return
  const image = images.value.find((item) => item.id === input.id)
  if (image) {
    image.sourceUrl = url
    image.attachmentId = attachmentId
  }
}

async function fetchImageBlob(url: string): Promise<Blob> {
  const res =
    url.startsWith('/') || isPlatformAttachmentUrl(url)
      ? await fetchWithAuth(url)
      : await fetch(url)
  if (!res.ok) throw new Error(`图片读取失败（HTTP ${res.status}）`)
  return res.blob()
}

/**
 * 把本地临时地址上传成服务器附件地址；已经是服务器地址则原样返回。
 * 上传成功后把结果写回参考图 chip / 画布图层，后续重试和保存可直接复用。
 */
async function toServerImageUrl(input: ImageInput): Promise<string> {
  const candidate = input.serverUrl || input.url
  if (isServerImageUrl(candidate)) {
    input.serverUrl = candidate
    input.attachmentId ??= attachmentIdFromUrl(candidate)
    return candidate
  }
  const blob = await fetch(input.url).then((res) => {
    if (!res.ok) throw new Error(`图片读取失败（HTTP ${res.status}）`)
    return res.blob()
  })
  const file = new File([blob], input.name || 'reference.png', {
    type: blob.type || 'image/png',
  })
  const uploaded = await uploadChatAttachment(file)
  if (!uploaded.url) throw new Error('服务器未返回图片地址')
  applyPreparedImage(input, uploaded.url, uploaded.id)
  return uploaded.url
}

/** 为图片补齐平台附件 ID，Java 对话模型必须靠该 ID 才能读取图片。 */
async function prepareImageInput(input: ImageInput): Promise<PreparedImageInput> {
  const url = await toServerImageUrl(input)
  const attachmentId = input.attachmentId ?? attachmentIdFromUrl(url)
  if (attachmentId != null) {
    applyPreparedImage(input, url, attachmentId)
    return { url, attachmentId }
  }

  const blob = await fetchImageBlob(url)
  const file = new File([blob], input.name || 'reference.png', {
    type: blob.type || 'image/png',
  })
  const uploaded = await uploadChatAttachment(file)
  applyPreparedImage(input, uploaded.url, uploaded.id)
  return { url: uploaded.url, attachmentId: uploaded.id }
}

function buildMessageContent(text: string, imageUrls: string[] = []): string | ChatContentPart[] {
  const parts: ChatContentPart[] = []
  if (text) parts.push({ type: 'text', text })
  imageUrls.forEach((url) => parts.push({ type: 'image_url', image_url: { url } }))
  if (parts.length === 1 && parts[0]!.type === 'text') return parts[0]!.text!
  return parts
}

/** 提交给上游时拼接的原始文本（含我们追加的 [参考图索引] 说明），只给请求体用 */
function rawMessageText(item: ChatMessage) {
  if (typeof item.content === 'string') return item.content
  return item.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text || '')
    .join('\n')
}

/**
 * 界面上展示的文本：把提交时追加的索引说明剥掉。
 *
 * 说明是给模型看的（把 @参考图N 映射成第 N 张图），用户没写过这段；
 * 气泡、复制、提示词卡片都走这里，历史里就只剩用户原话。
 */
function messageText(item: ChatMessage) {
  return stripReferenceMentionLegend(rawMessageText(item))
}

function messageImages(item: ChatMessage) {
  if (typeof item.content === 'string') return [] as string[]
  return item.content
    .filter((part) => part.type === 'image_url')
    .map((part) => part.image_url?.url || '')
    .filter(Boolean)
}

const displayUrlCache = reactive(new Map<string, string>())
const displayUrlPending = new Map<string, Promise<string>>()
let displayCacheVersion = 0

/** 平台附件内容接口带鉴权，不能直接作为 <img src>；先取回二进制再转成本地展示地址。 */
async function loadDisplayUrl(url: string): Promise<string> {
  if (!isPlatformAttachmentUrl(url)) return url
  const cached = displayUrlCache.get(url)
  if (cached) return cached
  const pending = displayUrlPending.get(url)
  if (pending) return pending
  const startedAtVersion = displayCacheVersion
  const task = (async () => {
    const fileId = url.match(/\/files\/(\d+)\/content/i)?.[1]
    if (!fileId) throw new Error('无效的平台附件地址')
    const res = await fetchWithAuth(API_PREFIX + '/files/' + fileId + '/content')
    if (!res.ok) throw new Error(`附件加载失败（HTTP ${res.status}）`)
    if (startedAtVersion !== displayCacheVersion) throw new Error('附件展示缓存已刷新')
    const objectUrl = URL.createObjectURL(await res.blob())
    displayUrlCache.set(url, objectUrl)
    return objectUrl
  })().finally(() => displayUrlPending.delete(url))
  displayUrlPending.set(url, task)
  return task
}

/** 模板中同步取展示地址；首次遇到受保护附件时后台加载，完成后响应式更新。 */
function displayUrlOf(url: string) {
  if (!isPlatformAttachmentUrl(url)) return url
  const cached = displayUrlCache.get(url)
  if (cached) return cached
  void loadDisplayUrl(url).catch(() => {
    /* 单张附件加载失败不影响其余对话内容 */
  })
  return ''
}

function clearDisplayCache() {
  displayCacheVersion += 1
  for (const url of displayUrlCache.values()) URL.revokeObjectURL(url)
  displayUrlCache.clear()
  displayUrlPending.clear()
}

/** 打开历史项目前预取附件，避免消息气泡和目标 URL 短暂显示为破图。 */
async function warmMessageDisplays(items: ChatMessage[]) {
  const urls = new Set<string>()
  for (const item of items) {
    if (typeof item.content === 'string') continue
    for (const part of item.content) {
      if (
        part.type === 'image_url' &&
        part.image_url?.url &&
        isPlatformAttachmentUrl(part.image_url.url)
      ) {
        urls.add(part.image_url.url)
      }
    }
  }
  await Promise.allSettled([...urls].map((url) => loadDisplayUrl(url)))
}

async function scrollChatToEnd() {
  await nextTick()
  const el = chatScrollRef.value
  if (el) el.scrollTop = el.scrollHeight
}

/**
 * 秒表跟着任务 store 走：任务可能在本页发起、在别的页面跑完，
 * 回到本页时按 startedAt 续算已等待秒数，而不是从 0 重新计。
 */
function syncPendingTimer() {
  window.clearInterval(pendingTimer)
  pendingTimer = undefined
  if (!retouchTask.busy) {
    pendingSeconds.value = 0
    return
  }
  const tick = () => {
    pendingSeconds.value = Math.max(0, Math.round((Date.now() - retouchTask.startedAt) / 1000))
  }
  tick()
  pendingTimer = window.setInterval(tick, 1000)
}

watch(() => [retouchTask.busy, retouchTask.startedAt] as const, syncPendingTimer, {
  immediate: true,
})

/**
 * 发给 `/retouch` 的对话历史。
 *
 * 助手消息只回传文字：气泡里的出图结果不参与下一轮的“参考图”判定，
 * 这样后端始终拿用户最近上传的那张图作为编辑源。
 */
function retouchPayload() {
  return messages.value
    .filter((item) => item.role === 'user' || item.role === 'assistant')
    .map((item) => ({
      role: item.role as 'user' | 'assistant',
      content: item.role === 'assistant' ? messageText(item) : sanitizeUserContent(item),
      timestamp: item.timestamp,
    }))
}

/**
 * 历史消息里可能残留 `blob:` / `data:` 地址（旧版本写进过记录，或加载旧项目时带回），
 * 后端下载参考图只接受 http(s) 与平台附件地址，这里先剔掉，避免整轮请求被判非法。
 */
function sanitizeUserContent(item: ChatMessage): string | ChatContentPart[] {
  if (typeof item.content === 'string') return item.content
  const parts: ChatContentPart[] = []
  for (const part of item.content) {
    if (part.type === 'text' && part.text) {
      parts.push({ type: 'text', text: part.text })
      continue
    }
    const url = part.type === 'image_url' ? part.image_url?.url : ''
    if (url && isServerImageUrl(url)) {
      parts.push({ type: 'image_url', image_url: { url } })
    }
  }
  if (parts.length === 1 && parts[0]!.type === 'text') return parts[0]!.text!
  return parts
}

function imageInputsForMessage(): ImageInput[] {
  if (referenceImages.value.length) {
    return referenceImages.value.map((item) => ({
      id: item.id,
      url: item.url,
      serverUrl: item.serverUrl,
      attachmentId: item.attachmentId,
      name: item.name,
    }))
  }
  const selected = selectedImage.value
  if (!selected) return []
  return [
    {
      id: selected.id,
      url: selected.url,
      serverUrl: selected.sourceUrl,
      attachmentId: selected.attachmentId,
      name: selected.name,
    },
  ]
}

/**
 * 把「当前这一轮」整理成后台任务的输入快照。
 *
 * 图片在 `send()` 里已经换成服务器地址，这里只做 url ↔ attachmentId 对齐；
 * 老会话 / 旧项目里可能残留 `blob:` 本地地址，直接忽略 —— 否则整轮请求会被后端判非法。
 */
function buildTaskInput(): SmartEditTaskInput | null {
  const lastUser = [...messages.value].reverse().find((item) => item.role === 'user')
  if (!lastUser) return null
  const prompt = rawMessageText(lastUser).trim() || '根据提供的图片完成修图。'

  const urls = messageImages(lastUser).filter((url) => isServerImageUrl(url))
  const ids = lastUser.attachmentIds ?? []
  let images = urls.map((url, index) => ({
    url,
    attachmentId: ids[index] ?? attachmentIdFromUrl(url),
  }))

  const selected = selectedImage.value
  if (!images.length && selected?.sourceUrl && isServerImageUrl(selected.sourceUrl)) {
    images = [
      {
        url: selected.sourceUrl,
        attachmentId: selected.attachmentId ?? attachmentIdFromUrl(selected.sourceUrl),
      },
    ]
  }

  return {
    ownerId: String(auth.user?.id ?? 'anon'),
    messages: messages.value,
    prompt,
    images,
    model: availableImageModelKey(),
    size: dpiVal.value,
    chatModel: chatModel.value,
    textModelKey: modelKey.value,
    sourceImageId: selected?.id,
  }
}

/**
 * 消费后台任务结果：补分析 / 提示词 / 成图卡片，并把成图摆回画布。
 *
 * 任务可能在本页跑完，也可能是用户切走后由别的页面「等」到的结果 —— 两种情况都走这里。
 * 所以这里只依赖「已恢复的会话状态」，不能依赖发起时的局部变量（那时组件早就销毁了）。
 */
async function consumeTaskResult() {
  const done = retouchTask.consume()
  if (!done) return

  if (done.chatModelInvalid) {
    chatModel.value = ''
    void loadChatModel()
  }

  if (done.fatal) {
    // 整轮没法继续（无可用模型 / 参数非法）：只提示，不追加任何卡片
    chatError.value = done.error || '修图失败，请稍后重试'
    message.error(chatError.value)
    void scrollChatToEnd()
    return
  }

  if (done.errorStatus === 400 || done.errorStatus === 404) {
    await handleImageModelFailure(null, done.errorStatus)
  }

  if (done.analysis) {
    messages.value.push({
      id: `msg_${Date.now()}_a${Math.random().toString(36).slice(2, 6)}`,
      role: 'assistant',
      content: done.analysis,
      timestamp: Date.now(),
    })
  }

  messages.value.push({
    id: `msg_${Date.now()}_p${Math.random().toString(36).slice(2, 6)}`,
    role: 'assistant',
    content: done.prompt,
    timestamp: Date.now(),
    variant: 'prompt',
  })

  const resultParts: ChatContentPart[] = []
  if (done.error || !done.urls.length) {
    resultParts.push({ type: 'text', text: done.error || '生图失败，请稍后重试' })
  }
  for (const url of done.urls) {
    resultParts.push({ type: 'image_url', image_url: { url } })
  }
  messages.value.push({
    id: `msg_${Date.now()}_r${Math.random().toString(36).slice(2, 6)}`,
    role: 'assistant',
    content: resultParts.length ? resultParts : '已完成',
    timestamp: Date.now(),
    variant: 'result',
  })

  // 源图可能随页面重建（id 仍在），按 id 找回；找不到就居中摆放，别把结果丢掉
  const source = done.sourceImageId
    ? images.value.find((item) => item.id === done.sourceImageId)
    : selectedImage.value
  for (const url of done.urls) {
    try {
      await appendResult(url, source, '生成')
    } catch {
      // 画布摆放失败不影响消息卡片：成图在对话和作品列表里仍然找得到
    }
  }

  void scrollChatToEnd()
  scheduleSave()
}

/** 会话恢复完成前不消费任务结果，避免结果卡片排到历史消息前面 */
const sessionRestored = ref(false)

/**
 * 任务在本页跑完 → 立刻消费；用户切走期间跑完 → 下次挂载时由 onMounted 补消费。
 * watch 用默认的 pre 刷新时机，保证卡片先于下一帧渲染。
 */
watch(
  () => retouchTask.result,
  (value) => {
    if (value && sessionRestored.value) void consumeTaskResult()
  },
)

/** 起一轮修图任务：任务跑在 store 里，本组件卸载不会影响它 */
function startRetouchTask(): boolean {
  if (!requireLogin()) return false
  if (!requiredImageModel()) return false
  const input = buildTaskInput()
  if (!input) return false
  if (!retouchTask.start(input)) {
    message.warning('上一轮修图还在进行中，请稍候')
    return false
  }
  chatError.value = ''
  void scrollChatToEnd()
  return true
}

async function send() {
  if (!requireLogin()) return
  if (!requiredImageModel()) return
  const text = instruction.value.trim()
  const imageInputs = imageInputsForMessage()
  if (!text && !imageInputs.length) {
    message.warning('请先输入修改要求或添加图片')
    return
  }
  if (sending.value) return

  chatError.value = ''
  preparing.value = true
  let preparedImages: PreparedImageInput[] = []
  try {
    preparedImages = await Promise.all(imageInputs.map((item) => prepareImageInput(item)))
  } catch (error) {
    const tip = `图片上传失败，指令未发送：${failText('上传', error)}`
    chatError.value = tip
    message.error(tip)
    return
  } finally {
    preparing.value = false
  }
  const imageUrls = preparedImages.map((item) => item.url)
  const attachmentIds = preparedImages
    .map((item) => item.attachmentId)
    .filter((id): id is number => typeof id === 'number' && id > 0)
  // @参考图N 只在我们自己的界面里有意义，上游拿到的是「文本 + 图片数组」，
  // 不知道 N 对应第几张；提交前补一段索引说明把它钉死。展示时由 messageText 剥掉。
  const payloadText = emphasizeReferenceMentions(text, referenceImages.value.length)
  const userMessage: ChatMessage = {
    id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    role: 'user',
    content: buildMessageContent(payloadText, imageUrls),
    timestamp: Date.now(),
    attachmentIds: attachmentIds.length ? attachmentIds : undefined,
  }
  messages.value.push(userMessage)
  instruction.value = ''
  referenceImages.value = []
  // 先把这轮消息落盘：用户可能在任务结束前就切走 / 刷新，
  // 回来时结果卡片要能接在这条消息后面，而不是凭空出现。
  persistNow()
  void scrollChatToEnd()
  scheduleSave()

  startRetouchTask()
}

/** 失败后重试：沿用已有对话历史，不重复追加用户消息 */
async function retrySend() {
  if (!requireLogin()) return
  if (sending.value || !messages.value.length) return
  if (!requiredImageModel()) return
  chatError.value = ''
  startRetouchTask()
}

function useSuggestion(prompt: string) {
  instruction.value = prompt
}

function showDemo() {
  instruction.value = '把人物换成粉色长发，穿搭换成牛仔外套，背景改成室内咖啡厅'
}

function toggleAdvanced() {
  advancedOpen.value = !advancedOpen.value
}

/**
 * 弹层统一的外部点击收起。
 *  - 「我的修图项目」面板：整块 .project-block 都算内部，点列表/保存按钮不会误关
 *  - 「参数微调」面板：面板本身 + 两个触发按钮（data-adv-trigger）算内部，
 *    否则 pointerdown 先关、随后的 click 又 toggle 回来，看起来像没反应
 */
function onDocumentPointerDown(event: PointerEvent) {
  const target = event.target
  if (!(target instanceof Element)) return
  if (recordsOpen.value && !target.closest('.project-block')) {
    recordsOpen.value = false
  }
  if (
    advancedOpen.value &&
    !target.closest('.adv-panel') &&
    !target.closest('[data-adv-trigger]')
  ) {
    advancedOpen.value = false
  }
}

function availableImageModelKey(): string {
  return models.value.find((item) => item.key === modelKey.value)?.key ?? ''
}

function requiredImageModel(): string | null {
  const key = availableImageModelKey()
  if (key) return key
  message.warning('暂无可用模型，请刷新模型目录后重试')
  return null
}

async function loadModels() {
  // 修图模型目录走后端 /smart-editing/models（Java 与 NestJS 均有该契约）。
  // 接口失败时返回空列表，modelKey 留空 → 生成走后端站点默认模型，不再用前端假目录。
  models.value = await fetchPhotoModels()
  const current = models.value.find((item) => item.key === modelKey.value) ?? models.value[0]
  if (current) {
    modelKey.value = current.key
    dpiVal.value = current.draw.dpi[0]?.val ?? ''
  } else {
    modelKey.value = ''
    dpiVal.value = ''
  }
}

/** 拉取对话分析模型（chat 能力），用于修图前的识图分析 */
async function loadChatModel() {
  if (!auth.isLoggedIn) return
  try {
    const catalog = await fetchModelCatalog('CHAT', { force: true })
    chatModel.value = catalog.models.find((item) => item.supportsVision)?.modelKey ?? ''
  } catch {
    chatModel.value = ''
  }
}

/* ------------------------------------------------------------------ *
 * 六、项目记录
 * ------------------------------------------------------------------ */

function canvasPayload() {
  return {
    images: images.value.map((image) => ({
      id: image.id,
      url: image.sourceUrl || image.url,
      x: image.x,
      y: image.y,
      width: image.width,
      height: image.height,
      scaleX: image.scaleX,
      scaleY: image.scaleY,
      rotation: image.rotation,
    })),
    scale: stageScale.value,
    stagePos: { ...stagePos.value },
  }
}

async function persistRecord(showToast: boolean) {
  if (showToast && !requireLogin()) return
  if (!showToast && (autoSaveBlocked || !auth.isLoggedIn)) return
  try {
    if (currentRecordId.value) {
      await updateCanvas(currentRecordId.value, canvasPayload())
      try {
        await updateMessages(currentRecordId.value, messages.value)
      } catch (error) {
        // 自动保存时消息写失败不应连带停掉画布保存；手动保存时仍要向用户报错
        if (showToast) throw error
      }
    } else {
      const record = await createRecord({
        title: currentTitle.value === '新建项目' ? titleFromMessages() : currentTitle.value,
        canvas: canvasPayload(),
        messages: messages.value,
      })
      if (record?.id) currentRecordId.value = Number(record.id)
    }
    if (showToast) message.success('项目已保存')
  } catch (error) {
    autoSaveBlocked = true
    if (showToast) message.error(failText('保存', error))
  }
}

function titleFromMessages() {
  const first = messages.value.find((item) => item.role === 'user')
  const text = first ? messageText(first) : ''
  return text ? text.slice(0, 20) : '未命名修图'
}

function scheduleSave() {
  if (autoSaveBlocked || !auth.isLoggedIn) return
  window.clearTimeout(saveTimer)
  saveTimer = window.setTimeout(() => void persistRecord(false), 2000)
}

async function toggleRecords() {
  if (!requireLogin()) return
  recordsOpen.value = !recordsOpen.value
  if (!recordsOpen.value) return
  if (panelTab.value === 'works') {
    // 每次打开面板都刷新：成果可能刚在别处生成或被删掉，缓存一份旧列表反而会让人以为丢了图
    await loadWorks(true)
    return
  }
  recordsLoading.value = true
  try {
    const page = await listRecords(1, 20)
    records.value = page.items
  } catch {
    records.value = []
  } finally {
    recordsLoading.value = false
  }
}

function switchPanelTab(tab: 'projects' | 'works') {
  if (panelTab.value === tab) return
  panelTab.value = tab
  if (tab === 'works' && !works.value.length && !worksLoading.value) {
    void loadWorks(true)
  }
}

/**
 * 拉取素材（共用作品列表，按本页的移除记录过滤）。`reset` = 回到第一页（打开面板 / 切 tab）。
 *
 * 去重按附件 ID：刚修完的图会插在列表最前，翻页时同一张会跨页重复出现。
 */
async function loadWorks(reset: boolean) {
  if (!requireLogin()) return
  worksLoading.value = true
  try {
    const nextPage = reset ? 0 : worksPage.value + 1
    const page = await fetchImageWorks(nextPage, WORKS_PAGE_SIZE, 'smart_edit')
    if (reset) {
      works.value = page.items
    } else {
      const known = new Set(works.value.map((item) => item.fileId))
      works.value = [...works.value, ...page.items.filter((item) => !known.has(item.fileId))]
    }
    worksPage.value = nextPage
    worksHasMore.value = (nextPage + 1) * WORKS_PAGE_SIZE < page.total
  } catch (error) {
    message.error(failText('加载素材', error))
  } finally {
    worksLoading.value = false
  }
}

async function previewWork(item: ImageWorkItem) {
  try {
    chatPreviewUrl.value = await loadDisplayUrl(item.url)
  } catch (error) {
    message.error(failText('打开图片', error))
  }
}

function workExtension(mimeType: string): string {
  const normalized = (mimeType || '').toLowerCase()
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg'
  if (normalized.includes('webp')) return 'webp'
  return 'png'
}

async function downloadWork(item: ImageWorkItem) {
  if (!requireLogin()) return
  try {
    await downloadMediaFile(item.url, `smart-edit-${item.fileId}.${workExtension(item.mimeType)}`)
  } catch (error) {
    message.error(failText('下载', error))
  }
}

/**
 * 从修图页移除一张成果。
 *
 * 修图页把作品当「素材」用：这里移除不等于删除，图仍然留在图片生成 / AI 绘画的作品里。
 * 真要删掉原图得去那两个页面，所以文案不能写「删除后无法恢复」。
 */
async function removeWork(item: ImageWorkItem) {
  if (!requireLogin()) return
  try {
    await ElMessageBox.confirm(
      '只从修图页移除，图片仍保留在「图片生成」与「AI 绘画」中。',
      '移除这张素材？',
      {
        confirmButtonText: '移除',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }
  try {
    await hideImageWork(item.fileId, 'smart_edit')
    works.value = works.value.filter((entry) => entry.fileId !== item.fileId)
    message.success('已从修图页移除')
  } catch (error) {
    message.error(failText('移除', error))
  }
}

async function openRecord(record: SmartEditRecord) {
  if (!requireLogin()) return
  if (record.id === null || record.id === undefined) return
  try {
    const detail = await getRecord(record.id)
    currentRecordId.value = Number(record.id)
    currentTitle.value = detail.title || record.title || '未命名修图'
    chatError.value = ''
    const loadedMessages = Array.isArray(detail.messages) ? detail.messages : []
    await warmMessageDisplays(loadedMessages)
    const loaded = await Promise.all(
      (detail.canvas?.images ?? []).map<Promise<EditorImage>>(async (item) => {
        let displayUrl = item.url
        try {
          displayUrl = await loadDisplayUrl(item.url)
        } catch {
          /* 附件不可用时保留原地址，至少不让项目加载整体失败 */
        }
        return {
          ...item,
          url: displayUrl,
          sourceUrl: item.url,
          name: `画布图片-${item.id}`,
        }
      }),
    )
    messages.value = loadedMessages
    images.value = loaded
    selectedId.value = ''
    history.value = [snapshot()]
    historyIndex.value = 0
    recordsOpen.value = false
    nextTick(fitView)
  } catch (error) {
    message.error(failText('加载项目', error))
  }
}

async function removeRecord(record: SmartEditRecord) {
  if (!requireLogin()) return
  if (record.id === null || record.id === undefined) return
  try {
    await ElMessageBox.confirm('删除后将无法恢复！', '确认删除', {
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await deleteRecord(record.id)
    records.value = records.value.filter((item) => item.id !== record.id)
    if (currentRecordId.value === Number(record.id)) newProject()
    message.success('聊天记录删除成功')
  } catch (error) {
    message.error(failText('删除', error))
  }
}

async function renameRecordTitle(record: SmartEditRecord) {
  if (!requireLogin()) return
  if (record.id === null || record.id === undefined) return
  let title = ''
  try {
    const result = await ElMessageBox.prompt('请输入新的项目名称', '项目改名', {
      confirmButtonText: '保存',
      cancelButtonText: '取消',
      inputValue: record.title || '未命名修图',
      inputValidator: (value) => {
        const next = String(value ?? '').trim()
        if (!next) return '项目名称不能为空'
        if (next.length > 255) return '项目名称不能超过 255 个字符'
        return true
      },
    })
    title = String(result.value ?? '').trim()
  } catch {
    return
  }

  try {
    await renameRecord(record.id, title)
    record.title = title
    if (currentRecordId.value === Number(record.id)) currentTitle.value = title
    message.success('项目名称已更新')
  } catch (error) {
    message.error(failText('改名', error))
  }
}

function newProject() {
  images.value = []
  selectedId.value = ''
  messages.value = []
  referenceImages.value = []
  chatError.value = ''
  currentRecordId.value = null
  currentTitle.value = '新建项目'
  history.value = [snapshot()]
  historyIndex.value = 0
  recordsOpen.value = false
  stageScale.value = 1
  stagePos.value = { x: stagePosSize.value.w / 2, y: stagePosSize.value.h / 2 }
}

/* ------------------------------------------------------------------ *
 * 七、键盘 / 生命周期
 * ------------------------------------------------------------------ */

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (event.key === 'Escape' && (advancedOpen.value || recordsOpen.value)) {
    advancedOpen.value = false
    recordsOpen.value = false
    return
  }
  if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return
  if (event.key === 'Escape') {
    selectedId.value = ''
    return
  }
  if (event.key === 'Delete' || event.key === 'Backspace') {
    if (selectedImage.value) {
      event.preventDefault()
      removeSelected()
    }
    return
  }
  const withModifier = event.ctrlKey || event.metaKey
  if (!withModifier) return
  const key = event.key.toLowerCase()
  if (key === 'z' && !event.shiftKey) {
    event.preventDefault()
    undo()
  } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
    event.preventDefault()
    redo()
  } else if (key === 'c') {
    copyImage()
  } else if (key === 'v') {
    pasteImage()
  } else if (key === '0') {
    event.preventDefault()
    fitView()
  } else if (key === '=' || key === '+') {
    event.preventDefault()
    zoomBy(1.1)
  } else if (key === '-') {
    event.preventDefault()
    zoomBy(1 / 1.1)
  }
}

function measureViewport() {
  const viewport = viewportRef.value
  if (!viewport) return
  const w = viewport.clientWidth
  const h = viewport.clientHeight
  if (!w || !h) return
  const first = stagePosSize.value.w === 1280 && stagePosSize.value.h === 720
  stagePosSize.value = { w, h }
  if (first) stagePos.value = { x: w / 2, y: h / 2 }
}

/* ---- 会话本地持久化：切换模块/刷新后不丢（后续可迁移到后端） ---- */
const LS_MAX_MESSAGES = 100
const LS_MAX_IMAGES = 30
let activeStorageKeys: SmartEditStorageKeys | null = null
let lifecycleReady = false

/** 序列化消息：剔除 blob: 本地预览地址（刷新后失效，无法恢复） */
function sanitizeMessages(items: ChatMessage[]): ChatMessage[] {
  return items.slice(-LS_MAX_MESSAGES).map((item) => {
    if (!Array.isArray(item.content)) return item
    const parts = item.content.filter(
      (part) => part.type !== 'image_url' || !part.image_url?.url.startsWith('blob:'),
    )
    return { ...item, content: parts }
  })
}

let persistTimer: number | undefined
function schedulePersist() {
  if (!activeStorageKeys) return
  window.clearTimeout(persistTimer)
  persistTimer = window.setTimeout(persistNow, 400)
}

function persistNow() {
  const keys = activeStorageKeys
  if (!keys) return
  try {
    localStorage.setItem(keys.messages, JSON.stringify(sanitizeMessages(messages.value)))
    localStorage.setItem(keys.images, JSON.stringify(images.value.slice(0, LS_MAX_IMAGES)))
    localStorage.setItem(keys.refs, JSON.stringify(referenceImages.value))
  } catch {
    /* 存储满 / 隐私模式等情况静默忽略 */
  }
}

watch([messages, images, referenceImages], schedulePersist, { deep: true })

/** 启动时恢复上次会话（blob 地址改由服务器附件地址重新解析） */
async function restoreSession() {
  const keys = activeStorageKeys
  if (!keys) return
  try {
    const raw = localStorage.getItem(keys.messages)
    if (raw) {
      const parsed = JSON.parse(raw) as ChatMessage[]
      if (Array.isArray(parsed) && parsed.length) {
        messages.value = parsed
        void warmMessageDisplays(parsed)
      }
    }
  } catch {
    /* 数据损坏时忽略 */
  }
  try {
    const raw = localStorage.getItem(keys.images)
    if (raw) {
      const parsed = JSON.parse(raw) as EditorImage[]
      const restored: EditorImage[] = []
      for (const img of parsed.slice(0, LS_MAX_IMAGES)) {
        if (!img || typeof img.url !== 'string') continue
        let url = img.url
        if (url.startsWith('blob:')) {
          if (!img.sourceUrl) continue
          try {
            url = await loadDisplayUrl(img.sourceUrl)
          } catch {
            continue
          }
        }
        restored.push({ ...img, url, status: undefined })
      }
      images.value = restored
    }
  } catch {
    /* 数据损坏时忽略 */
  }
  try {
    const raw = localStorage.getItem(keys.refs)
    if (raw) {
      const parsed = JSON.parse(raw) as EditorReference[]
      const restored: EditorReference[] = []
      for (const ref of parsed.slice(0, MAX_REFERENCE_IMAGES)) {
        if (!ref || !ref.serverUrl) continue
        try {
          restored.push({
            ...ref,
            url: await loadDisplayUrl(ref.serverUrl),
            attachmentId: ref.attachmentId ?? attachmentIdFromUrl(ref.serverUrl),
          })
        } catch {
          /* 单张恢复失败跳过 */
        }
      }
      referenceImages.value = restored
    }
  } catch {
    /* 数据损坏时忽略 */
  }
}

function resetPrivateSessionState() {
  window.clearTimeout(persistTimer)
  messages.value = []
  images.value = []
  referenceImages.value = []
  selectedId.value = ''
  instruction.value = ''
  chatError.value = ''
  chatPreviewUrl.value = ''
  currentRecordId.value = null
  currentTitle.value = '新建项目'
  records.value = []
  recordsOpen.value = false
  history.value = [snapshot()]
  historyIndex.value = 0
  clearDisplayCache()
  retouchTask.clear()
  sessionRestored.value = false
}

onMounted(async () => {
  await auth.ensurePublicSession()
  clearLegacySmartEditStorage()
  activeStorageKeys = smartEditStorageKeys(auth.isLoggedIn ? auth.user?.id : null)
  if (!activeStorageKeys) retouchTask.clear()
  /**
   * 会话恢复完再消费后台任务结果：否则结果卡片会排到历史消息前面。
   * 这里的场景是「用户生成中切走 → 任务在别处跑完 → 回到本页」。
   */
  void (async () => {
    if (activeStorageKeys) await restoreSession()
    sessionRestored.value = true
    if (activeStorageKeys && retouchTask.restore(String(auth.user?.id))) {
      void consumeTaskResult()
    }
  })()
  lifecycleReady = true
  history.value = [snapshot()]
  historyIndex.value = 0
  if (auth.isLoggedIn) {
    void loadModels()
    void loadChatModel()
  }
  measureViewport()
  if (typeof ResizeObserver !== 'undefined' && viewportRef.value) {
    viewportObserver = new ResizeObserver(measureViewport)
    viewportObserver.observe(viewportRef.value)
  }
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onDocumentPointerDown, true)
  window.addEventListener('dragenter', onWindowDragEnter)
  window.addEventListener('dragover', onWindowDragOver)
  window.addEventListener('dragleave', onWindowDragLeave)
  window.addEventListener('drop', onWindowDrop)
  window.addEventListener('dragend', resetFileDrag)
  window.addEventListener('blur', resetFileDrag)
  watch(
    () => [auth.isLoggedIn, auth.user?.id] as const,
    async ([loggedIn, userId]) => {
      if (!lifecycleReady) return
      const nextKeys = smartEditStorageKeys(loggedIn ? userId : null)
      if (nextKeys?.messages === activeStorageKeys?.messages) return
      clearSmartEditStorage(activeStorageKeys)
      resetPrivateSessionState()
      activeStorageKeys = nextKeys
      if (!nextKeys) {
        sessionRestored.value = true
        return
      }
      await restoreSession()
      sessionRestored.value = true
      if (retouchTask.restore(String(userId))) void consumeTaskResult()
    },
  )
})

onBeforeUnmount(() => {
  window.clearTimeout(saveTimer)
  window.clearTimeout(persistTimer)
  /**
   * 卸载前同步落盘一次会话。
   *
   * 修图任务已经提到 store 里继续跑，它回来时要接在这份「发起时」的快照后面；
   * 如果这里不 flush，防抖中的那一次写入可能随组件一起丢掉，回来就会少一条用户消息。
   */
  persistNow()
  window.clearInterval(pendingTimer)
  clearDisplayCache()
  viewportObserver?.disconnect()
  window.removeEventListener('keydown', onKeydown)
  document.removeEventListener('pointerdown', onDocumentPointerDown, true)
  window.removeEventListener('dragenter', onWindowDragEnter)
  window.removeEventListener('dragover', onWindowDragOver)
  window.removeEventListener('dragleave', onWindowDragLeave)
  window.removeEventListener('drop', onWindowDrop)
  window.removeEventListener('dragend', resetFileDrag)
  window.removeEventListener('blur', resetFileDrag)
  window.removeEventListener('pointermove', onPanMove)
  window.removeEventListener('pointerup', onPanEnd)
  window.removeEventListener('pointermove', onLayerDragMove)
  window.removeEventListener('pointerup', onLayerDragEnd)
  window.removeEventListener('pointermove', onResizeMove)
  window.removeEventListener('pointerup', onResizeEnd)
})

function clearAll() {
  if (!requireLogin()) return
  if (!images.value.length) return
  ElMessageBox.confirm('清空画布将移除所有图片，且无法撤销，确定吗？', '清空画布', {
    confirmButtonText: '清空',
    cancelButtonText: '取消',
    type: 'warning',
  })
    .then(() => {
      images.value = []
      selectedId.value = ''
      message.success('画布已清空')
    })
    .catch(() => {})
}

function exportImage() {
  if (!requireLogin()) return
  if (!selectedImage.value) {
    message.warning('请先选中要导出的图片')
    return
  }
  downloadImage()
}
</script>

<template>
  <div class="ai-retouch-workbench" :class="{ 'is-light': isLight }">
    <ImageLightbox v-if="chatPreviewUrl" :url="chatPreviewUrl" @close="chatPreviewUrl = ''" />
    <input
      ref="fileInput"
      type="file"
      accept="image/jpeg,image/png,image/webp"
      multiple
      hidden
      @change="onFileInput"
    />
    <input
      ref="refFileInput"
      type="file"
      accept="image/jpeg,image/png,image/webp"
      multiple
      hidden
      @change="onRefFileInput"
    />

    <Transition name="file-drop">
      <div v-if="fileDragActive" class="file-drop-overlay" aria-live="polite">
        <div class="file-drop-zone" role="status">
          <div class="file-drop-icon">
            <SvgIcon name="upload" :size="42" :stroke-width="1.45" />
          </div>
          <strong class="file-drop-title">松开鼠标，导入图片</strong>
          <span class="file-drop-hint">支持 JPG / PNG / WEBP，可一次导入多张</span>
        </div>
      </div>
    </Transition>

    <!-- 顶栏：全站统一实现（搜索框内建全局工具检索） -->
    <AppTopBar />

    <div class="main-container">
      <!-- 主画板区 -->
      <div class="canvas-area">
        <div class="canvas-top-bar">
          <div class="creation-info">
            <SvgIcon name="sparkles" :size="15" />
            我的创作 <span class="creation-count">({{ images.length }} 张图片)</span>
          </div>
          <div v-if="images.length" class="top-actions">
            <button class="act act-export" type="button" @click="exportImage">
              <SvgIcon name="download" :size="14" />
              导出
              <SvgIcon name="chevron-down" :size="12" class="act-caret" />
            </button>
            <button
              class="act act-delete"
              type="button"
              :disabled="!selectedImage"
              @click="removeSelected"
            >
              <SvgIcon name="trash" :size="14" />
              删除
            </button>
            <button class="act act-clear" type="button" @click="clearAll">
              <SvgIcon name="x" :size="14" />
              清空
            </button>
          </div>
        </div>

        <!-- 空画布：上游的修图示例四联卡 -->
        <div v-if="!images.length" class="showcase-wrapper">
          <div class="showcase-title-box">
            <h1 class="main-title">修图示例</h1>
            <p class="sub-title">动动嘴，一键PS</p>
          </div>
          <div class="steps-container">
            <div class="step-item">
              <div class="marker-label">换个头发</div>
              <div class="image-card bg-sample-1">
                <div class="placeholder-avatar">原图角色</div>
              </div>
            </div>
            <div class="step-item">
              <div class="marker-label">换个穿搭</div>
              <div class="image-card bg-sample-2">
                <div class="placeholder-avatar">粉发变换</div>
              </div>
            </div>
            <div class="step-item">
              <div class="marker-label">换个背景</div>
              <div class="image-card bg-sample-3">
                <div class="placeholder-avatar">室内咖啡厅</div>
              </div>
            </div>
            <div class="step-item">
              <div class="marker-label">一键抠图</div>
              <div class="image-card bg-sample-4">
                <div class="placeholder-avatar">纯净透明底</div>
              </div>
            </div>
          </div>
          <p class="showcase-hint">点击下方「添加」或把图片拖进来开始修图</p>
        </div>

        <!-- 画布视口 -->
        <div
          ref="viewportRef"
          class="stage-viewport"
          @pointerdown="onViewportPointerDown"
          @wheel.prevent="onWheel"
          @contextmenu.prevent
        >
          <div class="stage" :style="stageStyle">
            <div
              v-for="image in images"
              :key="image.id"
              class="stage-layer"
              :class="{ 'is-selected': image.id === selectedId }"
              :style="layerStyle(image)"
              @pointerdown.stop="onLayerPointerDown($event, image)"
              @contextmenu.prevent.stop="selectLayer(image)"
            >
              <img
                :src="image.url"
                alt=""
                draggable="false"
                :class="{ 'is-fresh': image.id === freshLayerId }"
                @animationend="clearFreshLayer(image.id)"
              />
              <span v-if="image.status" class="layer-badge app-loading-label">
                <span
                  class="app-loading-spinner app-loading-spinner--small"
                  aria-hidden="true"
                ></span>
                {{ image.status === 'uploading' ? '上传中…' : '处理中…' }}
              </span>
              <span v-else-if="image.tag" class="layer-tag">{{ image.tag }}</span>
              <template v-if="image.id === selectedId">
                <span class="layer-frame"></span>
                <span
                  class="layer-handle"
                  @pointerdown.stop.prevent="onResizePointerDown($event, image)"
                ></span>
              </template>
            </div>
          </div>
          <div
            v-for="guide in snapGuides.vertical"
            :key="`vertical-${guide}`"
            class="snap-guide snap-guide--vertical"
            :style="{ left: `${stagePos.x + guide * stageScale}px` }"
          ></div>
          <div
            v-for="guide in snapGuides.horizontal"
            :key="`horizontal-${guide}`"
            class="snap-guide snap-guide--horizontal"
            :style="{ top: `${stagePos.y + guide * stageScale}px` }"
          ></div>
        </div>

        <!-- 画布底部工具栏 -->
        <div class="canvas-bottom-toolbar">
          <button class="btn-add" type="button" @click="openFilePicker">
            <SvgIcon name="plus" :size="14" />
            添加
          </button>

          <button class="tool-btn" type="button" title="缩小画布" @click="zoomBy(1 / 1.1)">
            <SvgIcon name="minus" :size="13" />
          </button>
          <span class="zoom-text" role="button" tabindex="0" title="适应窗口" @click="fitView">
            {{ Math.round(stageScale * 100) }}%
          </span>
          <button class="tool-btn" type="button" title="放大画布" @click="zoomBy(1.1)">
            <SvgIcon name="plus" :size="13" />
          </button>

          <div class="toolbar-divider"></div>

          <div
            class="tool-action"
            :class="{ disabled: !canUndo }"
            role="button"
            tabindex="0"
            @click="undo"
          >
            <SvgIcon name="retry" :size="13" />
            撤销
          </div>
          <div
            class="tool-action"
            :class="{ disabled: !canRedo }"
            role="button"
            tabindex="0"
            @click="redo"
          >
            <SvgIcon name="refresh" :size="13" />
            恢复
          </div>

          <div class="toolbar-divider"></div>
        </div>
      </div>

      <!-- 右侧面板 -->
      <div class="sidebar">
        <section class="project-block" :class="{ 'is-open': recordsOpen }">
          <div class="project-selector" role="button" tabindex="0" @click="toggleRecords">
            <div class="project-selector-left">
              <div class="project-icon"><SvgIcon name="grid" :size="15" /></div>
              <div class="project-titles">
                <span class="project-name">{{ currentTitle }}</span>
                <span class="project-desc">
                  {{ currentRecordId ? `已保存 · 记录 #${currentRecordId}` : '开始新的修图对话' }}
                </span>
              </div>
            </div>
            <SvgIcon :name="recordsOpen ? 'chevron-down' : 'chevron-right'" :size="14" />
          </div>

          <Transition name="record-pop">
            <div
              v-if="recordsOpen"
              class="record-panel"
              :class="{ 'record-panel--works': panelTab === 'works' }"
            >
              <div class="record-panel__head">
                <div class="record-tabs">
                  <button
                    type="button"
                    class="record-tab"
                    :class="{ 'is-active': panelTab === 'projects' }"
                    @click="switchPanelTab('projects')"
                  >
                    我的修图项目
                  </button>
                  <button
                    type="button"
                    class="record-tab"
                    :class="{ 'is-active': panelTab === 'works' }"
                    @click="switchPanelTab('works')"
                  >
                    素材
                  </button>
                </div>
                <button
                  v-if="panelTab === 'projects'"
                  type="button"
                  class="record-mini"
                  @click="newProject"
                >
                  + 新建项目
                </button>
              </div>

              <template v-if="panelTab === 'projects'">
                <p v-if="recordsLoading" class="record-hint app-loading-label">
                  <span
                    class="app-loading-spinner app-loading-spinner--small"
                    aria-hidden="true"
                  ></span>
                  加载中…
                </p>
                <p v-else-if="!records.length" class="record-hint">
                  暂无历史记录（或后端接口未接入）
                </p>
                <ul v-else class="record-list">
                  <li v-for="record in records" :key="String(record.id)">
                    <button type="button" class="record-item" @click="openRecord(record)">
                      <span class="record-title">{{ record.title || '未命名修图' }}</span>
                      <span class="record-time">{{
                        record.updateTime || record.createTime || ''
                      }}</span>
                    </button>
                    <button
                      type="button"
                      class="record-action record-rename"
                      title="项目改名"
                      @click="renameRecordTitle(record)"
                    >
                      <SvgIcon name="edit" :size="13" />
                    </button>
                    <button
                      type="button"
                      class="record-del"
                      title="删除记录"
                      @click="removeRecord(record)"
                    >
                      <SvgIcon name="trash" :size="13" />
                    </button>
                  </li>
                </ul>
                <div class="record-panel__foot">
                  <button type="button" class="record-mini" @click="persistRecord(true)">
                    保存当前项目
                  </button>
                </div>
              </template>

              <template v-else>
                <p v-if="worksLoading && !works.length" class="record-hint app-loading-label">
                  <span
                    class="app-loading-spinner app-loading-spinner--small"
                    aria-hidden="true"
                  ></span>
                  加载中…
                </p>
                <p v-else-if="!works.length" class="record-hint">
                  还没有修图成果。修好并下载过的图会出现在这里，不用再去画布素材库找。
                </p>
                <div v-else class="work-grid anim-stagger">
                  <figure v-for="item in works" :key="item.fileId" class="work-cell">
                    <button type="button" class="work-thumb" @click="previewWork(item)">
                      <img
                        v-if="displayUrlOf(item.url)"
                        :src="displayUrlOf(item.url)"
                        :alt="item.originalName || '修图成果'"
                        loading="lazy"
                      />
                      <span v-else class="work-thumb__empty">
                        <SvgIcon name="image-generation" :size="18" />
                      </span>
                    </button>
                    <figcaption class="work-cell__actions">
                      <button type="button" title="下载" @click="downloadWork(item)">
                        <SvgIcon name="download" :size="13" />
                      </button>
                      <button type="button" class="is-danger" title="删除" @click="removeWork(item)">
                        <SvgIcon name="trash" :size="13" />
                      </button>
                    </figcaption>
                  </figure>
                </div>
                <div class="record-panel__foot">
                  <button
                    v-if="worksHasMore"
                    type="button"
                    class="record-mini"
                    :disabled="worksLoading"
                    @click="loadWorks(false)"
                  >
                    {{ worksLoading ? '加载中…' : '加载更多' }}
                  </button>
                  <span v-else-if="works.length" class="record-count">共 {{ works.length }} 张</span>
                </div>
              </template>
            </div>
          </Transition>
        </section>

        <!-- 对话区 -->
        <div ref="chatScrollRef" class="chat-scroll">
          <div v-if="!messages.length" class="chat-empty-area">
            <div class="chat-empty-intro">
              <div class="chat-icon-wrap"><SvgIcon name="image-generation" :size="38" /></div>
              <p class="chat-tip-text">开始您的AI修图之旅吧~</p>
              <button class="btn-show-demo" type="button" @click="showDemo">查看示例演示 ✨</button>
            </div>
            <div class="suggestion-panel">
              <div class="suggestion-head">快捷指令</div>
              <div class="suggestion-wrap">
                <button
                  v-for="prompt in SUGGESTION_PROMPTS"
                  :key="prompt"
                  type="button"
                  class="suggestion-chip"
                  @click="useSuggestion(prompt)"
                >
                  {{ prompt }}
                </button>
              </div>
            </div>
          </div>

          <div v-else class="msg-list">
            <div v-for="item in messages" :key="item.id" class="msg" :class="`msg--${item.role}`">
              <div
                class="msg__bubble"
                :class="item.variant ? `msg__bubble--${item.variant}` : undefined"
              >
                <template v-if="item.variant === 'prompt'">
                  <div class="msg__card-title msg__card-title--prompt">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <path d="M12 19l7-7 3 3-7 7-3-3z" />
                      <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
                      <path d="M2 2l7.586 7.586" />
                      <circle cx="11" cy="11" r="2" />
                    </svg>
                    提示词
                  </div>
                  <p class="msg__text">{{ messageText(item) }}</p>
                </template>
                <template v-else-if="item.variant === 'result'">
                  <div class="msg__card-title msg__card-title--result">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                      <circle cx="8.5" cy="8.5" r="1.5" />
                      <polyline points="21 15 16 10 5 21" />
                    </svg>
                    {{ messageImages(item).length ? '图片生成完成！' : '图片生成失败' }}
                  </div>
                  <p v-if="messageText(item)" class="msg__text">
                    {{ extractErrorMessage(messageText(item)) }}
                  </p>
                  <div v-if="messageImages(item).length" class="msg__images">
                    <template v-for="url in messageImages(item)" :key="url">
                      <img
                        v-if="displayUrlOf(url)"
                        :src="displayUrlOf(url)"
                        alt=""
                        class="msg__image-clickable"
                        @click="chatPreviewUrl = displayUrlOf(url)"
                      />
                    </template>
                  </div>
                </template>
                <template v-else>
                  <p v-if="messageText(item)" class="msg__text">{{ messageText(item) }}</p>
                  <div v-if="messageImages(item).length" class="msg__images">
                    <template v-for="url in messageImages(item)" :key="url">
                      <img
                        v-if="displayUrlOf(url)"
                        :src="displayUrlOf(url)"
                        alt=""
                        class="msg__image-clickable"
                        @click="chatPreviewUrl = displayUrlOf(url)"
                      />
                    </template>
                  </div>
                  <div class="msg__copy-row">
                    <button
                      class="msg__copy"
                      type="button"
                      title="复制此消息（含参考图），可在输入框粘贴复用"
                      @click="reuseMessage(item)"
                    >
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                        stroke-linecap="round"
                        stroke-linejoin="round"
                      >
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                      </svg>
                    </button>
                  </div>
                </template>
              </div>
            </div>

            <div v-if="sending" class="msg msg--assistant">
              <div class="msg__bubble msg__bubble--pending">
                <span class="pending-dots" aria-hidden="true"><i></i><i></i><i></i></span>
                <span class="pending-text">{{ pendingLabel }}</span>
              </div>
            </div>

            <div v-if="chatError && !sending" class="msg msg--assistant">
              <div class="msg__bubble msg__bubble--error">
                {{ chatError }}
                <button type="button" class="msg__retry" @click="retrySend">重试</button>
              </div>
            </div>
          </div>
        </div>

        <!-- 指令输入 -->
        <div class="input-container">
          <div v-if="referenceImages.length" class="ref-strip">
            <div v-for="ref in referenceImages" :key="ref.id" class="ref-chip" :title="ref.name">
              <img :src="displayUrlOf(ref.url)" alt="" />
              <button type="button" @click="removeReference(ref.id)">×</button>
            </div>
          </div>
          <InstructionMentionField
            v-model="instruction"
            :candidates="mentionCandidates"
            :placeholder="
              sending
                ? 'AI 正在处理…'
                : mentionCandidates.length
                  ? '输入修改效果，输入 @ 可引用具体某张参考图'
                  : '输入您想要的修改效果（@ 选择图片，/ 修图指令）'
            "
            @submit="send"
            @paste="onInputPaste"
          />
          <div class="input-footer">
            <div class="input-tools-left">
              <button
                class="icon-btn-tool"
                type="button"
                title="参数微调"
                data-adv-trigger
                @click="toggleAdvanced"
              >
                <SvgIcon name="settings" :size="16" />
              </button>
              <button
                class="icon-btn-tool"
                type="button"
                title="上传参考图（最多4张，仅在对话中使用）"
                @click="openRefFilePicker"
              >
                <SvgIcon name="image-generation" :size="16" />
              </button>
              <button
                v-if="selectedImage"
                class="icon-btn-tool"
                type="button"
                title="把选中图片加入对话"
                @click="addToChat"
              >
                <SvgIcon name="plus" :size="16" />
              </button>
              <div
                class="model-selector"
                role="button"
                tabindex="0"
                data-adv-trigger
                @click="toggleAdvanced"
              >
                <span>{{ modelLabel }}</span>
                <SvgIcon name="chevron-down" :size="10" />
              </div>
            </div>
            <button
              class="btn-send"
              :class="{ 'is-working': sending }"
              type="button"
              :disabled="sending"
              :title="sending ? pendingLabel : '发送'"
              @click="send"
            >
              <span
                v-if="sending"
                class="app-loading-spinner app-loading-spinner--small"
                aria-hidden="true"
              ></span>
              <SvgIcon v-else name="send" :size="16" />
            </button>
          </div>
        </div>

        <Transition name="adv-pop">
          <AdvancedSettingsPanel
            v-if="advancedOpen"
            :models="models"
            :model-key="modelKey"
            :dpi-val="dpiVal"
            @update:model-key="modelKey = $event"
            @update:dpi-val="dpiVal = $event"
            @close="advancedOpen = false"
          />
        </Transition>
      </div>
    </div>

    <!-- 选中图层常驻工具栏 -->
    <div
      v-if="selectedImage"
      class="layer-toolbar"
      :style="selectionToolbarStyle"
      @pointerdown.stop
      @contextmenu.prevent
    >
      <div class="layer-toolbar__header">
        <span class="layer-toolbar__eyebrow">图片操作</span>
        <strong class="layer-toolbar__title" :title="selectedImage.name || '画布图片'">
          {{ selectedImage.name || '画布图片' }}
        </strong>
        <span class="layer-toolbar__meta">
          {{ Math.round(selectedImage.width) }} × {{ Math.round(selectedImage.height) }}
        </span>
      </div>
      <div class="layer-toolbar__list">
        <button
          v-for="item in layerToolItems"
          :key="item.key"
          type="button"
          class="layer-toolbar__item"
          :class="{ 'is-danger': item.danger }"
          :title="item.label"
          @click="runLayerTool(item)"
        >
          <SvgIcon :name="item.icon" :size="14" />
          <span>{{ item.label }}</span>
        </button>
      </div>
    </div>

    <MaskCanvasModal
      v-if="maskModal.open"
      :image-url="maskModal.url"
      :mode="maskModal.mode"
      :title="maskModal.mode === 'removal' ? 'AI 智能消除' : 'AI 区域重绘'"
      @close="maskModal.open = false"
      @save="onMaskSave"
    />
    <CropCanvasModal
      v-if="cropModal.open"
      :image-url="cropModal.url"
      @close="cropModal.open = false"
      @save="onCropSave"
    />
    <StretchCanvasModal
      v-if="stretchModal.open"
      :image-url="stretchModal.url"
      @close="stretchModal.open = false"
      @save="onStretchSave"
    />
  </div>
</template>

<!-- 主题令牌是给整个模块（含弹窗）继承的，不能带 scoped -->
<style src="./smart-edit-theme.css"></style>
<style scoped src="./smart-edit-workbench.css"></style>

<style scoped>
.ai-retouch-workbench {
  --smart-scrollbar-thumb: var(--se-scroll-thumb);
  --smart-scrollbar-thumb-hover: var(--se-scroll-thumb-hover);
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background-color: var(--se-bg);
  color: var(--se-ink);
}

.ai-retouch-workbench .main-container {
  flex: 1;
  height: auto;
  min-height: 0;
}

/* 文件拖入时的全屏模糊导入提示 */
.file-drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: var(--se-veil);
  -webkit-backdrop-filter: blur(14px) saturate(0.72);
  backdrop-filter: blur(14px) saturate(0.72);
  pointer-events: none;
}

.file-drop-zone {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border: 1.5px dashed var(--se-purple-border);
  border-radius: 8px;
  background: var(--se-veil);
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.04);
}

.file-drop-icon {
  width: 82px;
  height: 82px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
  border: 1px solid var(--se-purple-border);
  border-radius: 50%;
  background: var(--se-purple-soft);
  color: var(--se-purple-ink);
  box-shadow:
    0 0 0 12px rgba(124, 58, 237, 0.06),
    0 18px 48px rgba(0, 0, 0, 0.28);
  animation: file-drop-breathe 1.6s ease-in-out infinite;
}

.file-drop-title {
  color: var(--se-ink-strong);
  font-size: 24px;
  font-weight: 650;
  letter-spacing: 0;
}

.file-drop-hint {
  color: var(--se-ink-2);
  font-size: 13px;
}

.file-drop-enter-active,
.file-drop-leave-active {
  transition: opacity 0.18s ease;
}

.file-drop-enter-active .file-drop-zone,
.file-drop-leave-active .file-drop-zone {
  transition:
    transform 0.18s ease,
    opacity 0.18s ease;
}

.file-drop-enter-from,
.file-drop-leave-to {
  opacity: 0;
}

.file-drop-enter-from .file-drop-zone,
.file-drop-leave-to .file-drop-zone {
  opacity: 0;
  transform: scale(0.98);
}

@keyframes file-drop-breathe {
  0%,
  100% {
    transform: translateY(0);
  }
  50% {
    transform: translateY(-5px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .file-drop-icon {
    animation: none;
  }

  .file-drop-enter-active,
  .file-drop-leave-active,
  .file-drop-enter-active .file-drop-zone,
  .file-drop-leave-active .file-drop-zone {
    transition: none;
  }
}

.creation-count {
  color: var(--se-ink-4);
}

/* 画布视口 / 舞台 */
.stage-viewport {
  position: absolute;
  inset: 0;
  overflow: hidden;
  touch-action: none;
  cursor: grab;
}

.stage-viewport:active {
  cursor: grabbing;
}

.stage {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  will-change: transform;
}

.snap-guide {
  position: absolute;
  z-index: 18;
  pointer-events: none;
  background: #facc15;
  box-shadow:
    0 0 0 0.5px rgba(250, 204, 21, 0.22),
    0 0 8px rgba(250, 204, 21, 0.45);
}

.snap-guide::before,
.snap-guide::after {
  content: '';
  position: absolute;
  border-radius: 50%;
  background: #fde047;
}

.snap-guide--vertical {
  top: 0;
  bottom: 0;
  width: 1px;
  transform: translateX(-0.5px);
}

.snap-guide--vertical::before,
.snap-guide--vertical::after {
  left: -2px;
  width: 5px;
  height: 5px;
}

.snap-guide--vertical::before {
  top: 0;
}

.snap-guide--vertical::after {
  bottom: 0;
}

.snap-guide--horizontal {
  left: 0;
  right: 0;
  height: 1px;
  transform: translateY(-0.5px);
}

.snap-guide--horizontal::before,
.snap-guide--horizontal::after {
  top: -2px;
  width: 5px;
  height: 5px;
}

.snap-guide--horizontal::before {
  left: 0;
}

.snap-guide--horizontal::after {
  right: 0;
}

.stage-layer {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: move;
}

.stage-layer img {
  width: 100%;
  height: 100%;
  object-fit: contain;
  pointer-events: none;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
  background: transparent;
}

/* 新图层入场。用 backwards 而不是 both：
   both 会把末帧的 transform 一直压住，之后任何针对 img 的 transform 都失效。 */
.stage-layer img.is-fresh {
  animation: layer-appear 280ms cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
}
@keyframes layer-appear {
  from {
    opacity: 0;
    transform: scale(0.9);
  }
  to {
    opacity: 1;
    transform: scale(1);
  }
}
@media (prefers-reduced-motion: reduce) {
  .stage-layer img.is-fresh {
    animation: none;
  }
}

.layer-frame {
  position: absolute;
  inset: -2px;
  border: 2px solid var(--se-accent);
  border-radius: 3px;
  pointer-events: none;
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.25);
}

.layer-handle {
  position: absolute;
  right: -7px;
  bottom: -7px;
  width: 14px;
  height: 14px;
  border: 2px solid var(--se-canvas);
  border-radius: 50%;
  background: var(--se-accent);
  cursor: nwse-resize;
}

.layer-badge,
.layer-tag {
  position: absolute;
  left: 6px;
  top: 6px;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 10px;
  background: var(--se-badge-bg);
  color: var(--se-accent-ink);
  white-space: nowrap;
  pointer-events: none;
}

.layer-badge {
  color: var(--se-warn);
}

.showcase-hint {
  margin-top: 22px;
  color: var(--se-ink-4);
  font-size: 12px;
}

/* 工具栏：可用项高亮 */
.ai-retouch-workbench .tool-action {
  color: var(--se-ink-5);
  cursor: not-allowed;
}

.ai-retouch-workbench .tool-action:not(.disabled) {
  color: var(--se-ink-2);
  cursor: pointer;
}

.ai-retouch-workbench .tool-action:not(.disabled):hover {
  color: var(--se-accent-ink);
  background: var(--se-hover);
  border-radius: 4px;
}

.ai-retouch-workbench .canvas-bottom-toolbar {
  z-index: 20;
}

/* 右侧：记录面板 */
.ai-retouch-workbench .sidebar {
  position: relative;
}

.project-block {
  position: relative;
  z-index: 40;
}

.record-panel {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  right: 0;
  z-index: 50;
  width: 100%;
  max-height: min(280px, 38vh);
  display: flex;
  flex-direction: column;
  border: 1px solid var(--se-line);
  border-radius: 8px;
  background: var(--se-raise);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.45);
  overflow: hidden;
  transform-origin: top center;
}

/*
 * 面板从选择器下方「长出来」：位移 6px + 轻微缩放，只动 transform / opacity。
 * 进入用 spring 曲线（弹入语义），收起走 120ms，快速点击空白处不会拖着不走。
 */
.record-pop-enter-active {
  transition:
    opacity var(--motion-d-fast) var(--motion-ease-out),
    transform var(--motion-d-spring) var(--motion-ease-spring);
}

.record-pop-leave-active {
  transition:
    opacity 120ms var(--motion-ease-out),
    transform 120ms var(--motion-ease-out);
}

.record-pop-enter-from,
.record-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.98);
}

/* 参数微调面板从右下角弹入，方向与记录面板区分开 */
.adv-pop-enter-active {
  transition:
    opacity var(--motion-d-fast) var(--motion-ease-out),
    transform var(--motion-d-spring) var(--motion-ease-spring);
}

.adv-pop-leave-active {
  transition:
    opacity 120ms var(--motion-ease-out),
    transform 120ms var(--motion-ease-out);
}

.adv-pop-enter-from,
.adv-pop-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.96);
}

@media (prefers-reduced-motion: reduce) {
  .record-pop-enter-active,
  .record-pop-leave-active,
  .adv-pop-enter-active,
  .adv-pop-leave-active {
    transition: none;
  }
}

.record-panel__head,
.record-panel__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  font-size: 12px;
  color: var(--se-ink-3);
}

.record-panel__foot {
  border-top: 1px solid var(--se-line);
  justify-content: flex-end;
}

.record-mini {
  border: 1px solid var(--se-field-line);
  border-radius: 6px;
  background: transparent;
  color: var(--se-ink-2);
  font-size: 11.5px;
  padding: 3px 10px;
  cursor: pointer;
}

.record-mini:hover {
  border-color: var(--se-accent);
  color: var(--se-accent-ink);
}

/* 面板顶部两个 tab：可继续编辑的项目 vs 已产出的图 */
.record-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
}

.record-tab {
  border: 0;
  background: transparent;
  color: var(--se-ink-4);
  font-size: 12px;
  padding: 3px 8px;
  border-radius: 6px;
  cursor: pointer;
}

.record-tab:hover {
  color: var(--se-ink-2);
}

.record-tab.is-active {
  color: var(--se-accent-ink);
  background: var(--se-accent-soft);
}

/* 成果以图为主，面板要比项目列表高 */
.record-panel--works {
  max-height: min(430px, 58vh);
}

.work-grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
  padding: 8px 10px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--smart-scrollbar-thumb) transparent;
}

.work-cell {
  position: relative;
  margin: 0;
  border-radius: 6px;
  overflow: hidden;
  background: var(--se-tint);
  /*
   * 修图工作台是深色底，浅色卡片那套「上浮 + 阴影」在这里等于没效果 ——
   * 阴影被深底吃掉，抬升也看不出来。这里改用「微亮 + 上浮 2px」，靠明度差表达 hover。
   */
  transition:
    transform var(--motion-d-base) var(--motion-ease-out),
    background var(--motion-d-base) var(--motion-ease-out);
}

.work-cell:hover {
  transform: translateY(-2px);
  background: var(--se-accent-soft);
}

/* 出图揭示：容器上播，避免锁死 .work-thumb img 的 transform */
.work-thumb {
  animation: motion-unblur 520ms var(--motion-ease-out) both;
}

.work-thumb {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  cursor: zoom-in;
}

.work-thumb img {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
}

.work-thumb__empty {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1;
  color: var(--se-ink-5);
}

.work-cell__actions {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
  padding: 2px 4px;
  /* 压在缩略图上，两套主题都保持深色条 + 浅色图标，才能在任何照片上都看得见 */
  background: rgba(0, 0, 0, 0.35);
}

.work-cell__actions button {
  border: 0;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  padding: 2px;
  line-height: 1;
}

.work-cell__actions button:hover {
  color: #7dd3fc;
}

.work-cell__actions button.is-danger:hover {
  color: var(--se-danger);
}

.record-count {
  font-size: 11.5px;
  color: var(--se-ink-4);
}

.record-hint {
  padding: 14px 12px;
  color: var(--se-ink-4);
  font-size: 12px;
}

.record-list {
  min-height: 0;
  list-style: none;
  max-height: 220px;
  overflow-y: auto;
}

.record-list li {
  display: flex;
  align-items: center;
  gap: 4px;
  padding-right: 8px;
}

.record-item {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 7px 12px;
  border: 0;
  background: transparent;
  color: var(--se-ink-2);
  text-align: left;
  cursor: pointer;
}

.record-item:hover {
  background: var(--se-accent-soft);
}

.record-title {
  width: 100%;
  font-size: 12.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.record-time {
  color: var(--se-ink-4);
  font-size: 10.5px;
}

.record-del,
.record-action {
  flex-shrink: 0;
  border: 0;
  background: transparent;
  color: var(--se-ink-4);
  cursor: pointer;
  padding: 4px;
}

.record-action:hover {
  color: var(--se-accent-ink);
}

.record-del:hover {
  color: var(--se-danger);
}

.record-list,
.chat-scroll,
.suggestion-wrap {
  scrollbar-width: thin;
  scrollbar-color: var(--smart-scrollbar-thumb) transparent;
}

.record-list::-webkit-scrollbar,
.chat-scroll::-webkit-scrollbar,
.suggestion-wrap::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

.record-list::-webkit-scrollbar-track,
.chat-scroll::-webkit-scrollbar-track,
.suggestion-wrap::-webkit-scrollbar-track,
.record-list::-webkit-scrollbar-corner,
.chat-scroll::-webkit-scrollbar-corner,
.suggestion-wrap::-webkit-scrollbar-corner {
  background: transparent;
}

.record-list::-webkit-scrollbar-thumb,
.chat-scroll::-webkit-scrollbar-thumb,
.suggestion-wrap::-webkit-scrollbar-thumb {
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--smart-scrollbar-thumb);
  background-clip: padding-box;
}

.record-list::-webkit-scrollbar-thumb:hover,
.chat-scroll::-webkit-scrollbar-thumb:hover,
.suggestion-wrap::-webkit-scrollbar-thumb:hover {
  background: var(--smart-scrollbar-thumb-hover);
  background-clip: padding-box;
}

/* 对话区 */
.chat-scroll {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  padding: 0 2px 4px;
  scrollbar-gutter: stable;
}

.suggestion-wrap {
  display: flex;
  flex: 1;
  flex-wrap: wrap;
  align-content: flex-start;
  gap: 6px;
  justify-content: flex-start;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.suggestion-chip {
  padding: 4px 10px;
  border: 1px solid var(--se-field-line);
  border-radius: 999px;
  background: transparent;
  color: var(--se-ink-3);
  font-size: 11.5px;
  cursor: pointer;
}

.suggestion-chip:hover {
  border-color: var(--se-purple);
  color: var(--se-purple-ink);
}

.msg-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 6px 2px;
}

.msg {
  display: flex;
}

.msg--user {
  justify-content: flex-end;
}

.msg__bubble {
  max-width: 88%;
  padding: 8px 10px;
  border-radius: 9px;
  background: var(--se-bubble);
  font-size: 12.5px;
  line-height: 1.55;
  word-break: break-word;
}

.msg--user .msg__bubble {
  background: var(--se-bubble-self);
}

.msg__text {
  white-space: pre-wrap;
  /* 全局 user-select:none 会禁止选中复制，这里放开，便于复制 AI / 用户消息文本 */
  user-select: text;
  -webkit-user-select: text;
}

/* 用户消息气泡上的「复制」按钮：默认隐藏且不占空间，鼠标移入消息气泡才展开显示；底部右侧幽灵图标，复制整条消息（含参考图）便于粘贴复用 */
.msg__copy-row {
  display: flex;
  justify-content: flex-end;
  max-height: 0;
  margin-top: 0;
  opacity: 0;
  overflow: hidden;
  transition:
    opacity 0.15s ease,
    max-height 0.15s ease,
    margin-top 0.15s ease;
  pointer-events: none;
}

.msg--user .msg__bubble:hover .msg__copy-row,
.msg__copy-row:focus-within {
  max-height: 34px;
  margin-top: 6px;
  opacity: 1;
  pointer-events: auto;
}

.msg__copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid var(--se-purple-border);
  border-radius: 7px;
  background: transparent;
  color: var(--se-purple-ink);
  cursor: pointer;
  transition: all 0.15s ease;
  user-select: none;
  -webkit-user-select: none;
}

.msg__copy:hover {
  background: var(--se-purple-soft-2);
  border-color: var(--se-purple-border);
}

.msg__images {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.msg__images img {
  width: 96px;
  height: 96px;
  object-fit: cover;
  border-radius: 6px;
}

.msg__images .msg__image-clickable {
  cursor: zoom-in;
}

/* 等待模型回复 */
.msg__bubble--pending {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--se-ink-3);
}

.pending-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.pending-dots i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--se-purple);
  animation: pending-bounce 1.2s ease-in-out infinite;
}

.pending-dots i:nth-child(2) {
  animation-delay: 0.15s;
}

.pending-dots i:nth-child(3) {
  animation-delay: 0.3s;
}

.pending-text {
  font-size: 12px;
  line-height: 1.5;
}

@keyframes pending-bounce {
  0%,
  60%,
  100% {
    transform: translateY(0);
    opacity: 0.45;
  }
  30% {
    transform: translateY(-3px);
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .pending-dots i {
    animation: none;
    opacity: 0.8;
  }
}

/* 本次对话失败提示（不写入历史） */
.msg__bubble--error {
  border: 1px solid var(--se-danger-border);
  background: var(--se-danger-soft);
  color: var(--se-danger-ink);
}

.msg__retry {
  display: block;
  margin-top: 8px;
  padding: 3px 10px;
  border: 1px solid var(--se-danger-border);
  border-radius: 6px;
  background: transparent;
  color: var(--se-danger-ink);
  font-size: 11.5px;
  cursor: pointer;
}

.msg__retry:hover {
  background: var(--se-danger-soft);
}

/* 输入区 */
.ref-strip {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.ref-chip {
  position: relative;
  width: 52px;
  height: 52px;
  border-radius: 8px;
  overflow: visible;
}

.ref-chip img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  border-radius: 8px;
  border: 1px solid var(--se-field-line);
}

/* 已加入对话的绿色对勾角标 */
.ref-chip::after {
  content: '✓';
  position: absolute;
  right: 2px;
  bottom: 2px;
  width: 15px;
  height: 15px;
  border-radius: 50%;
  background: #22c55e;
  color: #ffffff;
  font-size: 10px;
  font-weight: 700;
  line-height: 15px;
  text-align: center;
  pointer-events: none;
}

.ref-chip button {
  position: absolute;
  right: -6px;
  top: -6px;
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: 50%;
  background: var(--se-chip-close);
  color: var(--se-ink);
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.ref-chip:hover button {
  opacity: 1;
}

.ai-retouch-workbench .btn-send {
  color: var(--se-ink-5);
  cursor: not-allowed;
}

.ai-retouch-workbench .btn-send:not(:disabled) {
  background: linear-gradient(135deg, var(--se-purple), var(--se-accent));
  color: #fff;
  cursor: pointer;
}

.ai-retouch-workbench .btn-send.is-working {
  color: var(--se-purple-ink-2);
  animation: send-pulse 1.4s ease-in-out infinite;
}

@keyframes send-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.45;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ai-retouch-workbench .btn-send.is-working {
    animation: none;
  }
}

.ai-retouch-workbench .model-selector span {
  max-width: 130px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 选中图片的常驻工具轨 */
.layer-toolbar {
  position: fixed;
  z-index: 80;
  width: 178px;
  max-height: calc(100vh - 24px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--se-accent-border);
  border-radius: 12px;
  background: linear-gradient(180deg, var(--se-toolbar-top), var(--se-toolbar-bottom)), var(--se-toolbar-bottom);
  box-shadow:
    0 20px 48px rgba(0, 0, 0, 0.55),
    inset 0 1px 0 rgba(255, 255, 255, 0.05);
  backdrop-filter: blur(16px);
  animation: layer-toolbar-in 0.16s ease-out;
}

.layer-toolbar__header {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 12px 13px 11px 16px;
  border-bottom: 1px solid var(--se-line);
  background: var(--se-toolbar-head);
}

.layer-toolbar__header::before {
  content: '';
  position: absolute;
  left: 0;
  top: 12px;
  bottom: 12px;
  width: 2px;
  border-radius: 0 2px 2px 0;
  background: var(--se-accent);
  box-shadow: 0 0 12px rgba(56, 189, 248, 0.5);
}

.layer-toolbar__eyebrow {
  color: var(--se-ink-4);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.08em;
}

.layer-toolbar__title {
  max-width: 100%;
  overflow: hidden;
  color: var(--se-ink-strong);
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.layer-toolbar__meta {
  color: var(--se-accent);
  font-size: 10.5px;
  font-variant-numeric: tabular-nums;
}

.layer-toolbar__list {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 6px;
  overflow-y: auto;
  scrollbar-width: thin;
  scrollbar-color: var(--se-scroll-thumb) transparent;
}

.layer-toolbar__list::-webkit-scrollbar {
  width: 5px;
}

.layer-toolbar__list::-webkit-scrollbar-track {
  background: transparent;
}

.layer-toolbar__list::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: var(--se-scroll-thumb);
}

.layer-toolbar__item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  padding: 6px 9px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--se-ink-2);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition:
    color 0.14s ease,
    background-color 0.14s ease,
    transform 0.14s ease;
}

.layer-toolbar__item svg {
  flex-shrink: 0;
  color: var(--se-ink-4);
}

.layer-toolbar__item span {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.layer-toolbar__item:hover {
  background: var(--se-accent-soft);
  color: var(--se-accent-ink-strong);
  transform: translateX(1px);
}

.layer-toolbar__item:hover svg {
  color: var(--se-accent);
}

.layer-toolbar__item.is-danger {
  color: var(--se-danger);
}

.layer-toolbar__item.is-danger:hover {
  background: var(--se-danger-soft);
  color: var(--se-danger-ink);
}

.layer-toolbar__item.is-danger:hover svg {
  color: var(--se-danger);
}

@keyframes layer-toolbar-in {
  from {
    opacity: 0;
    transform: translateX(-6px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateX(0) scale(1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .layer-toolbar {
    animation: none;
  }
}

.top-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.act {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 12px;
  border-radius: 6px;
  font-size: 13px;
  cursor: pointer;
  border: 1px solid transparent;
  transition:
    background 0.15s,
    opacity 0.15s;
}
.act-export {
  background: #2f6bff;
  color: #fff;
}
.act-export:hover {
  background: #1f56e0;
}
.act-delete {
  background: var(--se-danger-soft);
  color: #ff4d4f;
  border-color: var(--se-danger-border);
}
.act-delete:hover:not(:disabled) {
  background: var(--se-danger-soft);
}
.act-delete:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.act-clear {
  background: var(--se-hover-strong);
  color: var(--se-ink-2);
  border-color: var(--se-line-strong);
}
.act-clear:hover {
  background: var(--se-hover-strong);
}
.act-caret {
  opacity: 0.85;
}

/* ---- 分阶段卡片：提示词 / 生成结果 ---- */
.msg__bubble--prompt {
  background: var(--se-warn-soft);
  border: 1px solid var(--se-warn-border);
}

.msg__bubble--result {
  background: var(--se-success-soft);
  border: 1px solid var(--se-success-border);
}

.msg__card-title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
  font-size: 12.5px;
  margin-bottom: 6px;
}

.msg__card-title--prompt {
  color: var(--se-warn-ink);
}

.msg__card-title--result {
  color: var(--se-success);
}
</style>
