<script setup lang="ts">
/**
 * AI 画布 · 旧版（路由 `/canvas/old`，name `AiCanvasOld`）
 * ======================================================
 *
 * ⚠️ 已标记为 `old`：`/canvas` 现在由 `TwitCanvaView.vue` 内嵌新版画布子站
 * （`public/twitcanva/`，即 TwitCanva 项目）。本页仅作回退与对照入口保留。
 *
 * 旧版工作流画布：节点用画布坐标绝对定位，连线单独铺一层 SVG，
 * 每个节点自己负责一次生成（图像 / 图生图 / 视频 / 图生视频 / 裁剪 / 分镜）。
 *
 * 本页把功能拆到下面几块，接口与字段定义见 `docs/aiCanvasApi.md`：
 *
 * | 区域 | 能力 |
 * | --- | --- |
 * | 顶栏 | 工作流名称、保存、新建、我的工作流、明暗主题、账号头像 |
 * | 左侧工具条 | 添加节点、素材库、历史记录、工具、灵感画板 |
 * | 画布 | 平移 / 缩放 / 适应视口、节点拖动、框选删除、连线、拖入文件建节点 |
 * | 素材库 | 六个分类、上传、删除、一键变成画布节点 |
 * | 工具 | 图像编辑器、视频编辑器、分镜生成器、调整视角、本地模型 |
 * | 灵感画板 | 会话、消息、引用画布节点、流式回复 |
 *
 * 所有数据都走 `src/api/aiCanvas.ts`：后端实现了对应接口就走服务端，
 * 没实现时自动回退 localStorage / IndexedDB，页面不会白屏。
 */
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue'
import { ElMessageBox } from 'element-plus'
import { useRouter } from 'vue-router'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { useAuthStore } from '@/stores/auth'
import { httpStatusOf } from '@/api/backend'
import { toUserFacingError } from '@/utils/backendError'
import CanvasNodeCard from './components/CanvasNodeCard.vue'
import './ai-canvas.css'
import {
  ADDABLE_NODE_TYPES,
  ASPECT_RATIOS,
  ASSET_CATEGORIES,
  CANVAS_STAGE_HEIGHT,
  CANVAS_STAGE_WIDTH,
  MAX_ZOOM,
  MIN_ZOOM,
  NODE_TYPE_ICON,
  RESOLUTIONS,
  aspectRatioOf,
  createNode,
  createSampleWorkflow,
  nodeSize,
} from './data'
import { ASSET_SIZE_LIMIT, setStorageUid } from './storage'
import {
  CanvasApiError,
  brainstormStory,
  createAbortHandle,
  createCanvasChatSession,
  describeImage,
  downloadResult,
  fetchAssets,
  fetchCanvasImageModels,
  fetchCanvasVideoModels,
  fetchChatSessionMessages,
  fetchChatSessions,
  fetchLocalModels,
  fetchPublicWorkflows,
  fetchVideoTasks,
  fetchWorkflow,
  fetchWorkflowSummaries,
  generateCanvasImage,
  generateCanvasVideo,
  generateStoryboardComposite,
  generateStoryboardScripts,
  generateWithLocalModel,
  optimizePrompt,
  persistWorkflow,
  readResultBlob,
  removeAsset,
  removeCanvasChatSession,
  removeWorkflow,
  renameWorkflow,
  sendCanvasChatMessage,
  setCanvasSession,
  setWorkflowCover,
  trimCanvasVideo,
  uploadAsset,
  withChildIds,
} from '@/api/aiCanvas'
import type { CanvasLocalModel, CanvasModelOption, CanvasStoryboardScript } from '@/api/aiCanvas'
import type {
  CanvasAsset,
  CanvasAssetCategory,
  CanvasChatMessage,
  CanvasChatSession,
  CanvasGroup,
  CanvasNode,
  CanvasNodeType,
  CanvasPublicWorkflow,
  CanvasWorkflow,
  CanvasWorkflowSummary,
} from './types'

const message = useMessage()
const auth = useAuthStore()
const router = useRouter()
const { requireLogin } = useLoginGate()

/** Three.js 只在打开「调整视角」时加载，避免拖累画布首屏 */
const CameraAngleFinder = defineAsyncComponent(() => import('./components/CameraAngleFinder.vue'))

type PanelKey = 'workflows' | 'assets' | 'history' | 'tools'
type CanvasMenuMode = 'rail' | 'point'

interface CanvasHistorySnapshot {
  nodes: CanvasNode[]
  groups: CanvasGroup[]
  selectedId: string | null
}

interface CanvasClipboard {
  nodes: CanvasNode[]
}

/** 当前打开的浮层面板（右侧灵感画板单独用 `chatOpen` 控制） */
const panel = ref<PanelKey | null>(null)
const chatOpen = ref(false)
const addMenuOpen = ref(false)
const addMenuMode = ref<CanvasMenuMode>('rail')
const addMenuPosition = ref<{ x: number; y: number } | null>(null)
const addMenuWorldPoint = ref<{ x: number; y: number } | null>(null)
const contextMenuOpen = ref(false)
const contextMenuPosition = ref<{ x: number; y: number } | null>(null)
const contextMenuWorldPoint = ref<{ x: number; y: number } | null>(null)
const contextNodeMenuOpen = ref(false)
const pendingCanvasUploadPoint = ref<{ x: number; y: number } | null>(null)

/** 模型目录：进入页面后异步拉取，失败时用 `data.ts` 里的兜底常量 */
const imageModels = ref<CanvasModelOption[]>([])
const videoModels = ref<CanvasModelOption[]>([])

/* ------------------------------------------------------------------ *
 * 一、工作流状态
 * ------------------------------------------------------------------ */

const workflowId = ref('sample')
const workflowTitle = ref('橘猫的圣诞夜')
const nodes = ref<CanvasNode[]>([])
const groups = ref<CanvasGroup[]>([])
const dirty = ref(false)
const saving = ref(false)
const theme = ref<'dark' | 'light'>('dark')
const clipboard = ref<CanvasClipboard | null>(null)

/** 视口：平移量 + 缩放（1 = 100%），与参考站 `viewport` 字段同构 */
const viewport = reactive({ x: 40, y: 0, zoom: 0.6 })

const workflowList = ref<CanvasWorkflowSummary[]>([])
const publicWorkflows = ref<CanvasPublicWorkflow[]>([])

function applyWorkflow(workflow: CanvasWorkflow, id = workflow.id) {
  workflowId.value = id
  workflowTitle.value = workflow.title || '未命名画布'
  nodes.value = withChildIds(
    (workflow.nodes ?? []).map((node) => ({ ...node, parentIds: node.parentIds ?? [] })),
  )
  groups.value = workflow.groups ?? []
  viewport.x = workflow.viewport?.x ?? 40
  viewport.y = workflow.viewport?.y ?? 0
  viewport.zoom = workflow.viewport?.zoom || 0.6
  selectedId.value = null
  dirty.value = false
  resetHistorySoon()
  abortAll()
  void nextTick(() => {
    if (!workflow.viewport) fitToViewport()
  })
}

async function loadWorkflowList() {
  try {
    workflowList.value = await fetchWorkflowSummaries()
  } catch (error) {
    message.error(errorText(error, '读取工作流列表失败'))
  }
  if (!publicWorkflows.value.length) {
    try {
      publicWorkflows.value = await fetchPublicWorkflows()
    } catch {
      /* 示例目录拿不到就不展示 */
    }
  }
}

async function confirmDiscard(): Promise<boolean> {
  if (!dirty.value) return true
  try {
    await ElMessageBox.confirm('当前画布有未保存的改动，继续将丢失这些改动。', '未保存的改动', {
      confirmButtonText: '继续',
      cancelButtonText: '留在本页',
      type: 'warning',
    })
    return true
  } catch {
    return false
  }
}

async function openWorkflow(id: string) {
  if (!id.startsWith('public:') && !requireLogin()) return
  if (!(await confirmDiscard())) return
  try {
    const workflow = await fetchWorkflow(id)
    if (!workflow) {
      message.warning('这条工作流不存在或已被删除')
      return
    }
    applyWorkflow(workflow, id)
    panel.value = null
  } catch (error) {
    message.error(errorText(error, '打开工作流失败'))
  }
}

async function startNewWorkflow() {
  if (!requireLogin()) return
  if (!(await confirmDiscard())) return
  applyWorkflow({
    id: `wf-${Date.now().toString(36)}`,
    title: '未命名画布',
    nodes: [],
    groups: [],
    viewport: { x: 80, y: 60, zoom: 0.8 },
  })
  panel.value = null
}

async function saveWorkflow() {
  if (!requireLogin()) return
  if (saving.value) return
  saving.value = true
  try {
    const id = await persistWorkflow({
      id: workflowId.value,
      title: workflowTitle.value.trim() || '未命名画布',
      // `childIds` 是内存里反推出来的，落库只存 `parentIds`
      nodes: nodes.value.map(({ childIds: _childIds, ...node }) => node),
      groups: groups.value,
      viewport: { ...viewport },
    })
    workflowId.value = id
    dirty.value = false
    await loadWorkflowList()
    message.success('画布已保存')
  } catch (error) {
    message.error(errorText(error, '保存失败'))
  } finally {
    saving.value = false
  }
}

async function deleteWorkflowItem(item: CanvasWorkflowSummary) {
  if (!requireLogin()) return
  try {
    await ElMessageBox.confirm(`确认删除工作流「${item.title}」？`, '删除工作流', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await removeWorkflow(item.id)
    await loadWorkflowList()
    message.success('已删除')
  } catch (error) {
    message.error(errorText(error, '删除失败'))
  }
}

async function renameWorkflowItem(item: CanvasWorkflowSummary) {
  if (!requireLogin()) return
  let title = ''
  try {
    const result = await ElMessageBox.prompt('输入新的工作流名称', '重命名', {
      inputValue: item.title,
      confirmButtonText: '保存',
      cancelButtonText: '取消',
    })
    title = result.value?.trim() ?? ''
  } catch {
    return
  }
  if (!title) return
  try {
    await renameWorkflow(item.id, title)
    if (item.id === workflowId.value) workflowTitle.value = title
    await loadWorkflowList()
  } catch (error) {
    message.error(errorText(error, '重命名失败'))
  }
}

function workflowNodeSummary(item: CanvasWorkflowSummary): string {
  const parts: string[] = [`${item.nodeCount} 个节点`]
  if (item.updatedAt) parts.push(formatTime(item.updatedAt))
  return parts.join(' · ')
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (input: number) => String(input).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

/* ------------------------------------------------------------------ *
 * 二、节点
 * ------------------------------------------------------------------ */

const selectedId = ref<string | null>(null)
const progressText = reactive<Record<string, string>>({})
const abortHandles = new Map<string, { signal: AbortSignal; abort: () => void }>()
const historyPast = ref<CanvasHistorySnapshot[]>([])
const historyFuture = ref<CanvasHistorySnapshot[]>([])
const pendingHistorySnapshot = ref<CanvasHistorySnapshot | null>(null)
const HISTORY_LIMIT = 80
const HISTORY_DEBOUNCE = 320
let historyReady = false
let historyTimer: number | undefined
let lastCommittedSnapshot: CanvasHistorySnapshot | null = null
let applyingHistory = false

function cloneCanvasValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function captureHistorySnapshot(): CanvasHistorySnapshot {
  return {
    nodes: cloneCanvasValue(nodes.value),
    groups: cloneCanvasValue(groups.value),
    selectedId: selectedId.value,
  }
}

/** 忽略运行状态和由 parentIds 反推出来的 childIds，避免轮询进度制造无意义历史。 */
function historySignature(snapshot: CanvasHistorySnapshot): string {
  const stableNodes = cloneCanvasValue(snapshot.nodes)
  for (const node of stableNodes) {
    const transient = node as Partial<CanvasNode>
    delete transient.status
    delete transient.errorMessage
    delete transient.childIds
  }
  return JSON.stringify({
    nodes: stableNodes,
    groups: snapshot.groups,
  })
}

function clearHistoryTimer() {
  if (historyTimer === undefined) return
  window.clearTimeout(historyTimer)
  historyTimer = undefined
}

function resetHistory() {
  clearHistoryTimer()
  historyPast.value = []
  historyFuture.value = []
  pendingHistorySnapshot.value = null
  lastCommittedSnapshot = captureHistorySnapshot()
}

function resetHistorySoon() {
  historyReady = false
  resetHistory()
  void nextTick(() => {
    resetHistory()
    historyReady = true
  })
}

function flushHistory() {
  clearHistoryTimer()
  const before = pendingHistorySnapshot.value
  pendingHistorySnapshot.value = null
  if (!before || !historyReady || applyingHistory) return
  const current = captureHistorySnapshot()
  if (!lastCommittedSnapshot || historySignature(before) === historySignature(current)) {
    lastCommittedSnapshot = current
    return
  }
  historyPast.value = [...historyPast.value, before].slice(-HISTORY_LIMIT)
  historyFuture.value = []
  lastCommittedSnapshot = current
}

function scheduleHistoryCommit() {
  if (!historyReady || applyingHistory) return
  if (!pendingHistorySnapshot.value) {
    pendingHistorySnapshot.value = lastCommittedSnapshot ?? captureHistorySnapshot()
  }
  clearHistoryTimer()
  historyTimer = window.setTimeout(flushHistory, HISTORY_DEBOUNCE)
}

function applyHistorySnapshot(snapshot: CanvasHistorySnapshot) {
  applyingHistory = true
  nodes.value = cloneCanvasValue(snapshot.nodes)
  groups.value = cloneCanvasValue(snapshot.groups)
  selectedId.value = snapshot.selectedId
  syncChildIds()
  void nextTick(() => {
    applyingHistory = false
  })
}

function undoCanvas() {
  flushHistory()
  const snapshot = historyPast.value.at(-1)
  if (!snapshot) return
  historyPast.value = historyPast.value.slice(0, -1)
  historyFuture.value = [captureHistorySnapshot(), ...historyFuture.value].slice(0, HISTORY_LIMIT)
  applyHistorySnapshot(snapshot)
  lastCommittedSnapshot = captureHistorySnapshot()
}

function redoCanvas() {
  flushHistory()
  const snapshot = historyFuture.value[0]
  if (!snapshot) return
  historyFuture.value = historyFuture.value.slice(1)
  historyPast.value = [...historyPast.value, captureHistorySnapshot()].slice(-HISTORY_LIMIT)
  applyHistorySnapshot(snapshot)
  lastCommittedSnapshot = captureHistorySnapshot()
}

const canUndo = computed(() => !!pendingHistorySnapshot.value || historyPast.value.length > 0)
const canRedo = computed(() => historyFuture.value.length > 0)

watch(() => ({ nodes: nodes.value, groups: groups.value }), scheduleHistoryCommit, { deep: true })

function nodeById(id: string): CanvasNode | undefined {
  return nodes.value.find((node) => node.id === id)
}

function patchNode(id: string, patch: Partial<CanvasNode>) {
  const index = nodes.value.findIndex((node) => node.id === id)
  const current = nodes.value[index]
  if (!current) return
  nodes.value[index] = { ...current, ...patch }
  dirty.value = true
}

function syncChildIds() {
  nodes.value = withChildIds(nodes.value)
}

function setProgress(id: string, text: string) {
  if (text) progressText[id] = text
  else delete progressText[id]
}

/** 新节点落在视口中央 */
function viewportCenter(): { x: number; y: number } {
  const el = viewportRef.value
  const width = el?.clientWidth ?? 1200
  const height = el?.clientHeight ?? 800
  return {
    x: (width / 2 - viewport.x) / viewport.zoom - 150,
    y: (height / 2 - viewport.y) / viewport.zoom - 120,
  }
}

function canvasMenuPoint(
  clientX: number,
  clientY: number,
  estimatedWidth: number,
  estimatedHeight: number,
): { x: number; y: number } {
  const el = viewportRef.value
  const width = el?.clientWidth ?? 1200
  const height = el?.clientHeight ?? 800
  const rect = el?.getBoundingClientRect()
  const left = clientX - (rect?.left ?? 0)
  const top = clientY - (rect?.top ?? 0)
  return {
    x: Math.max(10, Math.min(left, width - estimatedWidth - 10)),
    y: Math.max(10, Math.min(top, height - estimatedHeight - 10)),
  }
}

const addMenuStyle = computed(() =>
  addMenuPosition.value
    ? { left: `${addMenuPosition.value.x}px`, top: `${addMenuPosition.value.y}px` }
    : undefined,
)

function closeAddMenu() {
  addMenuOpen.value = false
  addMenuMode.value = 'rail'
  addMenuPosition.value = null
  addMenuWorldPoint.value = null
}

function closeContextMenu() {
  contextMenuOpen.value = false
  contextNodeMenuOpen.value = false
  contextMenuPosition.value = null
  contextMenuWorldPoint.value = null
}

function closeCanvasMenus() {
  closeAddMenu()
  closeContextMenu()
}

function toggleRailAddMenu() {
  if (!requireLogin()) return
  if (addMenuOpen.value && addMenuMode.value === 'rail') {
    closeAddMenu()
    return
  }
  closeContextMenu()
  addMenuMode.value = 'rail'
  addMenuPosition.value = null
  addMenuWorldPoint.value = null
  addMenuOpen.value = true
}

function handleAddMenuSelect(type: CanvasNodeType) {
  if (!requireLogin()) return
  const at = addMenuWorldPoint.value
  addNode(type, at ?? undefined)
}

function addNode(type: CanvasNodeType, position?: { x: number; y: number }): CanvasNode {
  const at = position ?? viewportCenter()
  const node = createNode(type, Math.round(at.x), Math.round(at.y))
  nodes.value = [...nodes.value, node]
  selectedId.value = node.id
  dirty.value = true
  closeAddMenu()
  return node
}

function onSelectNode(id: string) {
  selectedId.value = id
  closeContextMenu()
}

function onRenameNode(id: string, title: string) {
  patchNode(id, { title })
}

function onPatchNode(id: string, patch: Partial<CanvasNode>) {
  patchNode(id, patch)
}

function deleteNode(id: string) {
  if (!requireLogin()) return
  nodes.value = nodes.value
    .filter((node) => node.id !== id)
    .map((node) =>
      node.parentIds.includes(id)
        ? { ...node, parentIds: node.parentIds.filter((parentId) => parentId !== id) }
        : node,
    )
  chatRefs.value = chatRefs.value.filter((item) => item.nodeId !== id)
  if (selectedId.value === id) selectedId.value = null
  abortHandles.get(id)?.abort()
  abortHandles.delete(id)
  setProgress(id, '')
  syncChildIds()
  dirty.value = true
}

function duplicateNode(id: string) {
  if (!requireLogin()) return
  const source = nodeById(id)
  if (!source) return
  const clone = createNode(source.type, source.x + 40, source.y + 40)
  nodes.value = [
    ...nodes.value,
    {
      ...source,
      ...clone,
      title: `${source.title} 副本`,
      status: source.resultUrl ? 'success' : source.status,
      parentIds: [...source.parentIds],
      childIds: [],
    },
  ]
  selectedId.value = clone.id
  syncChildIds()
  dirty.value = true
}

function copySelection() {
  if (!requireLogin()) return
  const source = selectedId.value ? nodeById(selectedId.value) : undefined
  if (!source) {
    message.info('请先选择一个节点')
    return
  }
  clipboard.value = { nodes: [cloneCanvasValue(source)] }
  message.info('已复制节点')
}

function pasteClipboard(position?: { x: number; y: number }) {
  if (!requireLogin()) return
  const copied = clipboard.value?.nodes
  if (!copied?.length) {
    message.info('剪贴板里还没有画布节点')
    return
  }

  const idMap = new Map<string, string>()
  const pasted = copied.map((source, index) => {
    const at = position
      ? { x: position.x + index * 32, y: position.y + index * 32 }
      : { x: source.x + 48 + index * 32, y: source.y + 48 + index * 32 }
    const clone = createNode(source.type, at.x, at.y)
    idMap.set(source.id, clone.id)
    return {
      ...clone,
      ...cloneCanvasValue(source),
      id: clone.id,
      title: `${source.title} 副本`,
      x: at.x,
      y: at.y,
      parentIds: [] as string[],
      childIds: [] as string[],
      status: source.resultUrl ? ('success' as const) : source.status,
    }
  })

  for (const node of pasted) {
    node.parentIds = node.parentIds
      .map((parentId) => idMap.get(parentId))
      .filter((parentId): parentId is string => !!parentId)
  }

  nodes.value = [...nodes.value, ...pasted]
  selectedId.value = pasted.at(-1)?.id ?? null
  syncChildIds()
  dirty.value = true
}

function connectable(node: CanvasNode): boolean {
  return node.type !== 'Text' && node.type !== 'Audio'
}

function canGenerate(node: CanvasNode): boolean {
  if (node.type === 'Local Image Model') {
    return localModels.value.some((model) => model.type === 'image')
  }
  if (node.type === 'Local Video Model') {
    return localModels.value.some((model) => model.type === 'video')
  }
  if (node.type === 'Image' || node.type === 'Image Editor' || node.type === 'Camera Angle') {
    const model = effectiveImageModel(node)
    return !!model && imageModels.value.some((item) => item.id === model)
  }
  if (node.type === 'Video') {
    return !!node.videoModel && videoModels.value.some((item) => item.id === node.videoModel)
  }
  return true
}

/** 只提交当前目录里存在的已选版本组，不用首项或旧成员 key 兜底。 */
function pickCanvasModel(storedModel: string | undefined, models: CanvasModelOption[]): string {
  if (storedModel && models.some((model) => model.id === storedModel)) return storedModel
  return ''
}

function upstreamNodes(node: CanvasNode): CanvasNode[] {
  return node.parentIds.map((id) => nodeById(id)).filter((item): item is CanvasNode => !!item)
}

interface CanvasImageReferences {
  blobs: Blob[]
  urls: string[]
}

function referenceCount(references: CanvasImageReferences): number {
  return references.blobs.length + references.urls.length
}

/**
 * 将结果地址转成生成接口可接收的参考图。
 *
 * 同源、blob:、idb: 优先读成 Blob；跨域图片若浏览器因 CORS 无法读取，则把绝对 URL
 * 交给后端下载，以便外链示例图也能参与图生图。
 */
async function resultReference(url?: string): Promise<{ blob?: Blob; url?: string } | null> {
  if (!url) return null
  if (url.startsWith('blob:') || url.startsWith('idb:') || url.startsWith('data:')) {
    const blob = await readResultBlob(url)
    return blob ? { blob } : null
  }

  let absoluteUrl = ''
  try {
    const parsed = new URL(url, window.location.origin)
    if (!/^https?:$/.test(parsed.protocol)) return null
    absoluteUrl = parsed.href
  } catch {
    return null
  }

  const blob = await readResultBlob(url)
  return blob ? { blob } : { url: absoluteUrl }
}

function appendReference(
  references: CanvasImageReferences,
  reference: { blob?: Blob; url?: string } | null,
  limit: number,
): void {
  if (!reference || referenceCount(references) >= limit) return
  if (reference.blob) {
    references.blobs.push(reference.blob)
    return
  }
  if (reference.url && !references.urls.includes(reference.url)) {
    references.urls.push(reference.url)
  }
}

async function resultReferences(
  urls: Array<string | undefined>,
  limit = 4,
): Promise<CanvasImageReferences> {
  const references: CanvasImageReferences = { blobs: [], urls: [] }
  for (const url of urls) {
    if (referenceCount(references) >= limit) break
    appendReference(references, await resultReference(url), limit)
  }
  return references
}

/** 上游节点的结果图，作为图生图 / 首帧的参考 */
async function upstreamReferences(node: CanvasNode, limit = 4): Promise<CanvasImageReferences> {
  return resultReferences(
    upstreamNodes(node).map((parent) => parent.resultUrl),
    limit,
  )
}

async function upstreamFirstFrame(node: CanvasNode): Promise<string | undefined> {
  const [blob] = (await upstreamReferences(node, 1)).blobs
  return blob ? blobToDataUrl(blob) : undefined
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'))
    reader.readAsDataURL(blob)
  })
}

function httpVideoUrl(url: string): string | null {
  try {
    const parsed = new URL(url, window.location.origin)
    return /^https?:$/.test(parsed.protocol) ? parsed.href : null
  } catch {
    return null
  }
}

/* ------------------------------------------------------------------ *
 * 三、生成
 * ------------------------------------------------------------------ */

function errorText(error: unknown, fallback: string): string {
  if (error instanceof CanvasApiError) {
    switch (error.code) {
      case 'NEED_LOGIN':
        return '登录已失效，请重新登录后再试'
      case 'NEED_BIND_PHONE':
        return '请先绑定手机号后再使用生成能力'
      case 'POINTS_NOT_ENOUGH':
        return '积分不足，无法继续生成'
      case 'UNAVAILABLE':
        return '后端暂未提供该接口'
      default:
        return toUserFacingError(error, fallback)
    }
  }
  return toUserFacingError(error, fallback)
}

function usesImageModel(node: CanvasNode): boolean {
  return node.type === 'Image' || node.type === 'Image Editor' || node.type === 'Camera Angle'
}

async function refreshImageModelsAfterFailure() {
  let models: CanvasModelOption[] = []
  try {
    models = await fetchCanvasImageModels({ force: true })
  } catch (error) {
    console.warn('画布图片模型目录刷新失败', error)
  }
  imageModels.value = models
  const available = new Set(models.map((model) => model.id))
  nodes.value = nodes.value.map((item) => {
    if (!usesImageModel(item) || !item.imageModel || available.has(item.imageModel)) return item
    return { ...item, imageModel: undefined }
  })
}

async function refreshVideoModelsAfterFailure() {
  let models: CanvasModelOption[] = []
  try {
    models = await fetchCanvasVideoModels({ force: true })
  } catch (error) {
    console.warn('画布视频模型目录刷新失败', error)
  }
  videoModels.value = models
  const available = new Set(models.map((model) => model.id))
  nodes.value = nodes.value.map((item) => {
    if (item.type !== 'Video' || !item.videoModel || available.has(item.videoModel)) return item
    return { ...item, videoModel: undefined }
  })
}

async function handleGenerationError(node: CanvasNode, error: unknown) {
  if (error instanceof CanvasApiError && error.code === 'ABORTED') {
    patchNode(node.id, { status: 'idle', errorMessage: undefined })
    message.info('已取消生成')
    return
  }
  const text = errorText(error, '生成失败')
  const status = httpStatusOf(error)
  let recoveryHint = ''
  if (status === 400 || status === 404) {
    if (usesImageModel(node)) {
      await refreshImageModelsAfterFailure()
      recoveryHint =
        status === 400
          ? '当前图片模型类型不可用，已刷新模型目录，请重新选择'
          : '当前图片模型版本组已失效，已刷新模型目录，请重新选择'
    } else if (node.type === 'Video') {
      await refreshVideoModelsAfterFailure()
      recoveryHint =
        status === 400
          ? '当前视频模型类型不可用，已刷新模型目录，请重新选择'
          : '当前视频模型版本组已失效，已刷新模型目录，请重新选择'
    }
  }
  patchNode(node.id, { status: 'error', errorMessage: text })
  if (recoveryHint) message.warning(recoveryHint)
  else message.error(text)
}

async function generateNode(id: string) {
  if (!requireLogin()) return
  const node = nodeById(id)
  if (!node || node.status === 'loading') return

  if (node.type === 'Video Editor') {
    await runVideoTrim(node)
    return
  }
  if (node.type === 'Storyboard Manager') {
    await generateStoryboardNode(node)
    return
  }

  const prompt = node.prompt.trim()
  const upstream = upstreamNodes(node)
  if (!prompt && !upstream.length) {
    message.warning('请先填写提示词，或接入一个上游节点')
    return
  }
  if (
    (node.type === 'Local Image Model' || node.type === 'Local Video Model') &&
    !canGenerate(node)
  ) {
    message.warning('本地模型目录为空，请先在后端配置本地模型')
    return
  }
  if (
    (node.type === 'Image' || node.type === 'Image Editor' || node.type === 'Camera Angle') &&
    !canGenerate(node)
  ) {
    message.warning(imageModels.value.length ? '请先选择图片模型' : '暂无可用模型')
    return
  }
  if (node.type === 'Video' && !canGenerate(node)) {
    message.warning(videoModels.value.length ? '请先选择视频模型' : '暂无可用模型')
    return
  }

  const handle = createAbortHandle()
  abortHandles.set(node.id, handle)
  patchNode(node.id, { status: 'loading', errorMessage: undefined })
  setProgress(node.id, '生成中…')

  try {
    if (node.type === 'Local Image Model' || node.type === 'Local Video Model') {
      const type = node.type === 'Local Image Model' ? 'image' : 'video'
      const model = localModels.value.find((item) => item.type === type)
      const result = await generateWithLocalModel({
        model: model?.id || '',
        prompt,
        aspectRatio: node.aspectRatio,
        resolution: node.resolution,
      })
      patchNode(node.id, {
        status: 'success',
        resultUrl: result.url,
        resultAspectRatio: result.aspectRatio || aspectRatioOf(node.aspectRatio),
        errorMessage: undefined,
      })
      message.success('生成完成')
      return
    }

    if (node.type === 'Video') {
      const firstFrame = await upstreamFirstFrame(node)
      const result = await generateCanvasVideo(
        {
          prompt,
          videoModel: pickCanvasModel(node.videoModel, videoModels.value),
          aspectRatio: node.aspectRatio,
          resolution: node.resolution,
          duration: node.videoDuration ?? 5,
          imageBase64: firstFrame,
        },
        {
          signal: handle.signal,
          onTick: (attempt) => setProgress(node.id, `生成中… 第 ${attempt} 次查询`),
        },
      )
      patchNode(node.id, {
        status: 'success',
        resultUrl: result.url,
        resultAspectRatio: result.aspectRatio || '16/9',
        errorMessage: undefined,
      })
      message.success('视频已生成')
      return
    }

    // 调整视角节点：有当前节点图片时用它当参考图（保持画面主体），
    // 节点为空时才回落到上游图片。
    const references =
      node.type === 'Camera Angle' && node.resultUrl
        ? await resultReferences([node.resultUrl])
        : await upstreamReferences(node)
    const model = effectiveImageModel(node)
    const result = await generateCanvasImage(
      {
        prompt,
        imageModel: pickCanvasModel(model, imageModels.value),
        aspectRatio: node.aspectRatio,
        resolution: node.resolution,
        images: references.blobs,
        referenceUrls: references.urls,
      },
      {
        signal: handle.signal,
        onTick: (attempt) => setProgress(node.id, `生成中… 第 ${attempt} 次查询`),
      },
    )
    patchNode(node.id, {
      status: 'success',
      resultUrl: result.url,
      resultAspectRatio: result.aspectRatio || aspectRatioOf(node.aspectRatio),
      errorMessage: undefined,
    })
    message.success('图片已生成')
  } catch (error) {
    await handleGenerationError(node, error)
  } finally {
    setProgress(node.id, '')
    abortHandles.delete(node.id)
  }
}

function abortAll() {
  abortHandles.forEach((handle) => handle.abort())
  abortHandles.clear()
}

function cancelGeneration(id: string) {
  abortHandles.get(id)?.abort()
}

async function onNodeAction(id: string, action: string) {
  const node = nodeById(id)
  if (!node) return
  const publicActions = new Set(['取消生成', '查看原图'])
  if (!publicActions.has(action) && !requireLogin()) return
  switch (action) {
    case '生成':
      await generateNode(id)
      break
    case '取消生成':
      cancelGeneration(id)
      break
    case '上传':
      pendingUploadNodeId.value = id
      nodeInputRef.value?.click()
      break
    case '用 AI 优化':
      await optimizeNodePrompt(node)
      break
    case '删除':
      deleteNode(id)
      break
    case '查看原图':
      openPreview(node)
      break
    case '下载':
      await downloadNode(node)
      break
    case '导出到素材库':
      await exportNodeToAssets(node)
      break
    case '打开图像编辑器':
      openImageEditor(id)
      break
    case '打开视频编辑器':
      openVideoEditor(id)
      break
    case '断开上游':
      patchNode(id, { parentIds: [] })
      syncChildIds()
      message.info('已断开上游连接')
      break
    case '添加下游节点': {
      const size = nodeSize(node.type)
      const created = addNode('Image', { x: node.x + size.width + 120, y: node.y })
      patchNode(created.id, { parentIds: [node.id] })
      syncChildIds()
      break
    }
    default:
      message.info(`「${action}」暂未支持`)
  }
}

async function optimizeNodePrompt(node: CanvasNode) {
  if (!requireLogin()) return
  if (!node.prompt.trim()) {
    message.warning('请先写下大概的想法')
    return
  }
  setProgress(node.id, '优化中…')
  try {
    const optimized = await optimizePrompt(node.prompt)
    patchNode(node.id, { prompt: optimized })
    message.success('提示词已优化')
  } catch (error) {
    message.error(errorText(error, '优化失败'))
  } finally {
    setProgress(node.id, '')
  }
}

async function downloadNode(node: CanvasNode) {
  if (!requireLogin()) return
  if (!node.resultUrl) return
  const extension = node.type === 'Video' || node.type === 'Video Editor' ? 'mp4' : 'png'
  await downloadResult(node.resultUrl, `${node.title || 'canvas'}.${extension}`)
}

async function exportNodeToAssets(node: CanvasNode) {
  if (!requireLogin()) return
  if (!node.resultUrl) return
  const blob = await readResultBlob(node.resultUrl)
  if (!blob) {
    message.warning('这个地址无法读取，已跳过导出')
    return
  }
  const extension = blob.type.startsWith('video/') ? 'mp4' : 'png'
  const file = new File([blob], `${node.title || 'canvas'}.${extension}`, { type: blob.type })
  try {
    await uploadAsset(file, {
      category: 'other',
      name: node.title,
      prompt: node.prompt,
      model: node.model,
    })
    await loadAssets()
    message.success('已导出到素材库')
  } catch (error) {
    message.error(errorText(error, '导出失败'))
  }
}

const nodeInputRef = ref<HTMLInputElement | null>(null)
const pendingUploadNodeId = ref('')

async function onNodeFileChange(event: Event) {
  if (!requireLogin()) return
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const node = pendingUploadNodeId.value ? nodeById(pendingUploadNodeId.value) : undefined
  if (!file || !node) return
  const isVideo = file.type.startsWith('video/')
  const url = URL.createObjectURL(file)
  patchNode(node.id, {
    status: 'success',
    resultUrl: url,
    resultAspectRatio: isVideo ? '16/9' : node.resultAspectRatio || '1/1',
    errorMessage: undefined,
  })
  message.success('已载入本地文件')
}

/* ------------------------------------------------------------------ *
 * 四、画布：平移 / 缩放 / 连线 / 键盘
 * ------------------------------------------------------------------ */

const viewportRef = ref<HTMLElement | null>(null)
const panning = ref(false)
const panState = { pointerId: -1, startX: 0, startY: 0, originX: 0, originY: 0 }

const stageStyle = computed(() => ({
  width: `${CANVAS_STAGE_WIDTH}px`,
  height: `${CANVAS_STAGE_HEIGHT}px`,
  transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
}))

const zoomPercent = computed({
  get: () => Math.round(viewport.zoom * 100),
  set: (value: number) => zoomAt(value / 100),
})

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM / 100, Math.max(MIN_ZOOM / 100, zoom))
}

/** 以某个客户端坐标为锚点缩放，保证锚点下的内容不跑 */
function zoomAt(nextZoom: number, clientX?: number, clientY?: number) {
  const el = viewportRef.value
  if (!el) return
  const rect = el.getBoundingClientRect()
  const px = clientX === undefined ? rect.width / 2 : clientX - rect.left
  const py = clientY === undefined ? rect.height / 2 : clientY - rect.top
  const worldX = (px - viewport.x) / viewport.zoom
  const worldY = (py - viewport.y) / viewport.zoom
  viewport.zoom = clampZoom(nextZoom)
  viewport.x = px - worldX * viewport.zoom
  viewport.y = py - worldY * viewport.zoom
}

function onWheel(event: WheelEvent) {
  event.preventDefault()
  if (event.ctrlKey || event.metaKey) {
    zoomAt(viewport.zoom * (1 - event.deltaY / 400), event.clientX, event.clientY)
    return
  }
  viewport.x -= event.deltaX
  viewport.y -= event.deltaY
}

function onViewportPointerDown(event: PointerEvent) {
  const target = event.target as HTMLElement | null
  if (target?.closest('.canvas-panel') || target?.closest('.canvas-rail')) return
  if (event.button === 2) {
    closeCanvasMenus()
    startCut(event)
    return
  }
  if (event.button !== 0) return
  selectedId.value = null
  closeCanvasMenus()
  panning.value = true
  panState.pointerId = event.pointerId
  panState.startX = event.clientX
  panState.startY = event.clientY
  panState.originX = viewport.x
  panState.originY = viewport.y
  window.addEventListener('pointermove', onPanMove)
  window.addEventListener('pointerup', endPan)
}

function onPanMove(event: PointerEvent) {
  if (!panning.value || event.pointerId !== panState.pointerId) return
  viewport.x = panState.originX + (event.clientX - panState.startX)
  viewport.y = panState.originY + (event.clientY - panState.startY)
}

function endPan() {
  panning.value = false
  panState.pointerId = -1
  window.removeEventListener('pointermove', onPanMove)
  window.removeEventListener('pointerup', endPan)
}

function boundsOfNodes() {
  const list = nodes.value
  if (!list.length)
    return { minX: 0, minY: 0, width: CANVAS_STAGE_WIDTH, height: CANVAS_STAGE_HEIGHT }
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const node of list) {
    const size = sizeOf(node)
    minX = Math.min(minX, node.x)
    minY = Math.min(minY, node.y)
    maxX = Math.max(maxX, node.x + size.width)
    maxY = Math.max(maxY, node.y + size.height)
  }
  return { minX, minY, width: maxX - minX, height: maxY - minY }
}

/** 把当前所有节点缩放到视口内（参考站的「适应画布」） */
function fitToViewport() {
  const el = viewportRef.value
  if (!el || !nodes.value.length) return
  const box = boundsOfNodes()
  const padding = 96
  const scale = clampZoom(
    Math.min(
      (el.clientWidth - padding * 2) / Math.max(box.width, 1),
      (el.clientHeight - padding * 2) / Math.max(box.height, 1),
      1,
    ),
  )
  viewport.zoom = scale
  viewport.x = (el.clientWidth - box.width * scale) / 2 - box.minX * scale
  viewport.y = (el.clientHeight - box.height * scale) / 2 - box.minY * scale
}

/* 连线 */

interface CanvasPoint {
  x: number
  y: number
}

interface LinkLine {
  key: string
  parentId: string
  childId: string
  d: string
  from: CanvasPoint
  to: CanvasPoint
}

/**
 * 节点实测尺寸（未缩放设计坐标）。
 *
 * `nodeSize()` 只是按类型给出的默认值，无法反映媒体画幅比例、标题条、浮窗等内容
 * 造成的真实高度。连线端点如果按默认值算，就会与节点上真实的锚点圆点错位，
 * 所以这里用 ResizeObserver 记录每个节点渲染后的真实宽高，锚点一律以实测值为准。
 */
const nodeMetrics = reactive<Record<string, { width: number; height: number }>>({})
const nodeEls = new Map<string, HTMLElement>()
let nodeResizeObserver: ResizeObserver | null = null

function sizeOf(node: CanvasNode): { width: number; height: number } {
  return nodeMetrics[node.id] ?? nodeSize(node.type)
}

function measureNode(el: HTMLElement) {
  const id = el.dataset.nodeId
  if (!id) return
  nodeMetrics[id] = { width: el.offsetWidth, height: el.offsetHeight }
}

/** 观察当前所有节点元素，节点增删时同步订阅，卸载的节点清理掉度量值 */
function syncNodeObservers() {
  const viewportEl = viewportRef.value
  if (!viewportEl) return
  if (!nodeResizeObserver) {
    nodeResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) measureNode(entry.target as HTMLElement)
    })
  }
  const observer = nodeResizeObserver
  for (const [id, el] of nodeEls) {
    if (!nodes.value.some((node) => node.id === id)) {
      observer.unobserve(el)
      nodeEls.delete(id)
      delete nodeMetrics[id]
    }
  }
  viewportEl.querySelectorAll<HTMLElement>('.canvas-node').forEach((el) => {
    const id = el.dataset.nodeId
    if (!id) return
    measureNode(el)
    if (!nodeEls.has(id)) {
      nodeEls.set(id, el)
      observer.observe(el)
    }
  })
}

function anchorOf(node: CanvasNode, side: 'in' | 'out'): { x: number; y: number } {
  const size = sizeOf(node)
  return {
    x: side === 'out' ? node.x + size.width : node.x,
    y: node.y + size.height / 2,
  }
}

function bezierControls(from: CanvasPoint, to: CanvasPoint) {
  const offset = Math.max(50, Math.abs(to.x - from.x) / 2)
  return {
    c1: { x: from.x + offset, y: from.y },
    c2: { x: to.x - offset, y: to.y },
  }
}

function bezier(from: CanvasPoint, to: CanvasPoint): string {
  const { c1, c2 } = bezierControls(from, to)
  return `M ${from.x} ${from.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${to.x} ${to.y}`
}

const links = computed<LinkLine[]>(() => {
  const result: LinkLine[] = []
  for (const node of nodes.value) {
    for (const parentId of node.parentIds) {
      const parent = nodeById(parentId)
      if (!parent) continue
      const from = anchorOf(parent, 'out')
      const to = anchorOf(node, 'in')
      result.push({
        key: `${parentId}->${node.id}`,
        parentId,
        childId: node.id,
        from,
        to,
        d: bezier(from, to),
      })
    }
  }
  return result
})

const linkState = reactive({ active: false, fromId: '', pointerX: 0, pointerY: 0 })

/** 拉线时指针下的可连目标节点 id，用于高亮提示 */
const linkTargetId = ref('')

/** 用实测尺寸做命中测试，锚点悬在卡片外 8px，这里只按卡片矩形判断主体 */
function nodeAtStagePoint(x: number, y: number): CanvasNode | null {
  for (let index = nodes.value.length - 1; index >= 0; index -= 1) {
    const node = nodes.value[index] as CanvasNode
    const size = sizeOf(node)
    if (x >= node.x && x <= node.x + size.width && y >= node.y && y <= node.y + size.height) {
      return node
    }
  }
  return null
}

/** 判断某个坐标是否是可落点的目标节点（排除自身、不支持连线的节点和会成环的节点） */
function resolveLinkTarget(sourceId: string, x: number, y: number): CanvasNode | null {
  const candidate = nodeAtStagePoint(x, y)
  if (!candidate || candidate.id === sourceId) return null
  if (!connectable(candidate)) return null
  if (candidate.parentIds.includes(sourceId)) return null
  if (isDescendantOf(sourceId, candidate.id)) return null
  return candidate
}

const tempLink = computed(() => {
  const source = linkState.fromId ? nodeById(linkState.fromId) : undefined
  if (!linkState.active || !source) return ''
  return bezier(anchorOf(source, 'out'), { x: linkState.pointerX, y: linkState.pointerY })
})

function toStagePoint(clientX: number, clientY: number) {
  const rect = viewportRef.value?.getBoundingClientRect()
  if (!rect) return { x: 0, y: 0 }
  return {
    x: (clientX - rect.left - viewport.x) / viewport.zoom,
    y: (clientY - rect.top - viewport.y) / viewport.zoom,
  }
}

const contextMenuStyle = computed(() => {
  const position = contextMenuPosition.value
  if (!position) return undefined
  const height = viewportRef.value?.clientHeight ?? 800
  return {
    left: `${position.x}px`,
    top: `${position.y}px`,
    maxHeight: `${Math.max(120, height - position.y - 10)}px`,
  }
})

function isBlankCanvasTarget(target: EventTarget | null): boolean {
  const element = target instanceof Element ? target : null
  if (!element) return false
  return !element.closest(
    '[data-node-id], .canvas-panel, .canvas-rail, .add-menu, .canvas-context-menu, .canvas-zoombar',
  )
}

function onViewportDoubleClick(event: MouseEvent) {
  if (event.button !== 0 || !isBlankCanvasTarget(event.target)) return
  event.preventDefault()
  closeContextMenu()
  selectedId.value = null
  addMenuMode.value = 'point'
  addMenuPosition.value = canvasMenuPoint(event.clientX, event.clientY, 270, 430)
  addMenuWorldPoint.value = toStagePoint(event.clientX, event.clientY)
  addMenuOpen.value = true
}

function openContextMenuAt(event: MouseEvent) {
  flushHistory()
  closeAddMenu()
  contextMenuPosition.value = canvasMenuPoint(event.clientX, event.clientY, 224, 286)
  contextMenuWorldPoint.value = toStagePoint(event.clientX, event.clientY)
  contextNodeMenuOpen.value = false
  contextMenuOpen.value = true
}

function onViewportContextMenu(event: MouseEvent) {
  if (!isBlankCanvasTarget(event.target)) {
    closeContextMenu()
    return
  }
  if (performance.now() < suppressContextMenuUntil) return
  event.preventDefault()
  openContextMenuAt(event)
}

function addNodeFromContextMenu(type: CanvasNodeType) {
  if (!requireLogin()) return
  const at = contextMenuWorldPoint.value ?? viewportCenter()
  closeContextMenu()
  addNode(type, at)
}

function openCanvasUpload() {
  if (!requireLogin()) return
  pendingCanvasUploadPoint.value = contextMenuWorldPoint.value ?? viewportCenter()
  closeContextMenu()
  canvasUploadInputRef.value?.click()
}

function openContextAssets() {
  if (!requireLogin()) return
  closeContextMenu()
  panel.value = 'assets'
  chatOpen.value = false
  void loadAssets()
}

function pasteFromContextMenu() {
  if (!requireLogin()) return
  const at = contextMenuWorldPoint.value ?? viewportCenter()
  closeContextMenu()
  pasteClipboard(at)
}

function undoFromContextMenu() {
  closeContextMenu()
  undoCanvas()
}

function redoFromContextMenu() {
  closeContextMenu()
  redoCanvas()
}

/*
 * 右键拖拽切割（刀光效果参考开源项目 project-graph https://github.com/graphif/project-graph）
 *
 * 对照关系：
 * - ControllerCutting：拖拽中实时绘制锥形光刃，经过连线只记录命中，不改数据
 * - LineCuttingEffect + WorldRenderUtils.renderCuttingFlash：释放后光刃从起点向终点推进，
 *   线宽按 (1 - 进度) 收缩；几何为 [起点, 左侧肩点, 刀尖, 右侧肩点] 的锥形多边形
 * - CircleFlameEffect：断开处炸开一圈白色火花（半径 10 * 进度，透明度 1 - 进度）
 *
 * 与参考实现的差异：参考实现是「刀光碰到就断」，这里改为松手后才真正删除
 * 子节点的 parentIds，拖拽过程只累积命中集合，避免误触时中途断线。
 */

const CUT_BLADE_MAX_WIDTH = 20
/** 刀尖往回缩的距离，肩点挂在这条基准线上，形成锥形刃口（对应 renderCuttingFlash 的 20） */
const CUT_HEAD_BACK = 20
/** 释放后光刃收敛动画时长（对应 ProgressNumber(0, 15) 的 15 帧） */
const CUT_FLASH_DURATION = 240
/** 火花扩散时长（对应 ProgressNumber(0, 5)） */
const CUT_SPARK_DURATION = 220
const CUT_SPARK_RADIUS = 10

const cutState = reactive({
  active: false,
  pointerId: -1,
  start: null as CanvasPoint | null,
  current: null as CanvasPoint | null,
})

/** 刀光此刻压住的连线 key，用于高亮提示「现在松手会断开哪几条」 */
const cutCandidateKeys = ref<Set<string>>(new Set())
let suppressContextMenuUntil = 0

interface CutFlash {
  id: number
  start: CanvasPoint
  end: CanvasPoint
  width: number
  startedAt: number
}

interface CutSpark {
  id: number
  x: number
  y: number
  startedAt: number
}

const cutFlashes = ref<CutFlash[]>([])
const cutSparks = ref<CutSpark[]>([])
/** 用 rAF 推进的时间戳，作为计算属性的响应式依赖驱动刃光/火花重绘 */
const cutClock = ref(0)
let cutEffectSeed = 0
let cutFrame = 0

/** 锥形刀光多边形：肩点落在刀尖回退 CUT_HEAD_BACK 的垂线上，刀尖始终指向终点 */
function cutBladeShape(from: CanvasPoint, to: CanvasPoint, width: number): string {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  if (length < 0.5) return ''
  const ux = dx / length
  const uy = dy / length
  const half = Math.min(Math.max(width, 0), CUT_BLADE_MAX_WIDTH) / 2
  const back = Math.min(CUT_HEAD_BACK, length)
  const shoulderX = to.x - ux * back
  const shoulderY = to.y - uy * back
  // direction 旋转 90° 得到 (-uy, ux)
  const left = { x: shoulderX - uy * half, y: shoulderY + ux * half }
  const right = { x: shoulderX + uy * half, y: shoulderY - ux * half }
  return [from, left, to, right]
    .map((point) => `${point.x.toFixed(2)},${point.y.toFixed(2)}`)
    .join(' ')
}

/** rAF 的时间戳取的是帧起始时刻，可能早于 performance.now()，这里夹到 [0,1] 避免出现负半径 */
function clampProgress(elapsed: number, duration: number): number {
  return Math.max(0, Math.min(1, elapsed / duration))
}

const cutBladePoints = computed(() => {
  const { start, current } = cutState
  if (!start || !current) return ''
  const length = Math.hypot(current.x - start.x, current.y - start.y)
  if (length < 1) return ''
  return cutBladeShape(start, current, length / 10)
})

const cutBladeTip = computed(() => (cutState.active ? cutState.current : null))

const cutFlashShapes = computed(() => {
  const now = cutClock.value
  const shapes: { id: number; points: string; opacity: number }[] = []
  for (const flash of cutFlashes.value) {
    const progress = clampProgress(now - flash.startedAt, CUT_FLASH_DURATION)
    const from = {
      x: flash.start.x + (flash.end.x - flash.start.x) * progress,
      y: flash.start.y + (flash.end.y - flash.start.y) * progress,
    }
    const points = cutBladeShape(from, flash.end, flash.width * (1 - progress))
    if (!points) continue
    shapes.push({ id: flash.id, points, opacity: 1 - progress * 0.85 })
  }
  return shapes
})

const cutSparkShapes = computed(() => {
  const now = cutClock.value
  return cutSparks.value.map((spark) => {
    const progress = clampProgress(now - spark.startedAt, CUT_SPARK_DURATION)
    return {
      id: spark.id,
      x: spark.x,
      y: spark.y,
      r: CUT_SPARK_RADIUS * progress,
      opacity: 1 - progress,
    }
  })
})

const cutEffectActive = computed(
  () => cutState.active || cutFlashShapes.value.length > 0 || cutSparkShapes.value.length > 0,
)

function stepCutEffects(now: number) {
  cutClock.value = now
  cutFlashes.value = cutFlashes.value.filter((flash) => now - flash.startedAt < CUT_FLASH_DURATION)
  cutSparks.value = cutSparks.value.filter((spark) => now - spark.startedAt < CUT_SPARK_DURATION)
  if (cutFlashes.value.length || cutSparks.value.length) {
    cutFrame = requestAnimationFrame(stepCutEffects)
  } else {
    cutFrame = 0
  }
}

function ensureCutEffectsRunning() {
  if (cutFrame) return
  cutFrame = requestAnimationFrame(stepCutEffects)
}

function spawnCutSpark(point: CanvasPoint, now: number) {
  cutSparks.value.push({ id: (cutEffectSeed += 1), x: point.x, y: point.y, startedAt: now })
}

function startCut(event: PointerEvent) {
  event.preventDefault()
  const point = toStagePoint(event.clientX, event.clientY)
  cutState.active = true
  cutState.pointerId = event.pointerId
  cutState.start = point
  cutState.current = point
  cutCandidateKeys.value = new Set()
  window.addEventListener('pointermove', onCutMove)
  window.addEventListener('pointerup', endCut)
  window.addEventListener('pointercancel', endCut)
}

function onCutMove(event: PointerEvent) {
  if (!cutState.active || event.pointerId !== cutState.pointerId) return
  const point = toStagePoint(event.clientX, event.clientY)
  cutState.current = point
  if (cutState.start && Math.hypot(point.x - cutState.start.x, point.y - cutState.start.y) > 4) {
    suppressContextMenuUntil = performance.now() + 400
  }
  refreshCutCandidates()
}

function endCut(event: PointerEvent) {
  if (event.pointerId !== cutState.pointerId) return
  window.removeEventListener('pointermove', onCutMove)
  window.removeEventListener('pointerup', endCut)
  window.removeEventListener('pointercancel', endCut)
  const { start, current } = cutState
  // 松手这一刻刀光还压在哪些连线上，只断这些
  const hits = start && current ? linksUnderBlade(start, current) : []
  cutState.active = false
  cutState.pointerId = -1
  cutState.start = null
  cutState.current = null
  cutCandidateKeys.value = new Set()
  if (start && current) {
    const length = Math.hypot(current.x - start.x, current.y - start.y)
    if (length > 2) {
      const now = performance.now()
      cutClock.value = now
      cutFlashes.value.push({
        id: (cutEffectSeed += 1),
        start: { ...start },
        end: { ...current },
        width: length / 10,
        startedAt: now,
      })
      ensureCutEffectsRunning()
    }
  }
  const severed = applyCutHits(hits)
  if (severed > 0) message.info(`已断开 ${severed} 条连接`)
}

/**
 * 刀光当前覆盖的连线：几何判定用的是「起点 → 刀尖」这条线（和画出来的锥形刃口同一条轴）。
 * 只看松手时刻的位置，不看过程中扫过哪些线——刀光移开后再松手就不该断开。
 */
function linksUnderBlade(
  from: CanvasPoint,
  to: CanvasPoint,
): { link: LinkLine; point: CanvasPoint }[] {
  const threshold = 12 / viewport.zoom
  const hits: { link: LinkLine; point: CanvasPoint }[] = []
  for (const link of links.value) {
    const point = segmentBezierHitPoint(from, to, link, threshold)
    if (point) hits.push({ link, point })
  }
  return hits
}

/** 拖拽中刷新高亮，让用户看到「现在松手会断开哪几条」 */
function refreshCutCandidates() {
  const { start, current } = cutState
  cutCandidateKeys.value =
    start && current
      ? new Set(linksUnderBlade(start, current).map((hit) => hit.link.key))
      : new Set<string>()
}

/** 松手时对刀光正下方的连线执行断开，返回实际断开的数量 */
function applyCutHits(hits: { link: LinkLine; point: CanvasPoint }[]): number {
  if (!hits.length) return 0
  const now = performance.now()
  let severed = 0
  for (const { link, point } of hits) {
    const child = nodeById(link.childId)
    if (!child?.parentIds.includes(link.parentId)) continue
    patchNode(link.childId, {
      parentIds: child.parentIds.filter((parentId) => parentId !== link.parentId),
    })
    spawnCutSpark(point, now)
    severed += 1
  }
  if (severed > 0) {
    cutClock.value = now
    ensureCutEffectsRunning()
    syncChildIds()
  }
  return severed
}

function sampleBezier(from: CanvasPoint, to: CanvasPoint, steps = 28): CanvasPoint[] {
  const { c1, c2 } = bezierControls(from, to)
  const points: CanvasPoint[] = []
  for (let index = 0; index <= steps; index += 1) {
    const t = index / steps
    const inverse = 1 - t
    points.push({
      x:
        inverse ** 3 * from.x +
        3 * inverse ** 2 * t * c1.x +
        3 * inverse * t ** 2 * c2.x +
        t ** 3 * to.x,
      y:
        inverse ** 3 * from.y +
        3 * inverse ** 2 * t * c1.y +
        3 * inverse * t ** 2 * c2.y +
        t ** 3 * to.y,
    })
  }
  return points
}

function cross(origin: CanvasPoint, a: CanvasPoint, b: CanvasPoint): number {
  return (a.x - origin.x) * (b.y - origin.y) - (a.y - origin.y) * (b.x - origin.x)
}

function pointOnSegment(point: CanvasPoint, a: CanvasPoint, b: CanvasPoint): boolean {
  const epsilon = 1e-6
  return (
    Math.abs(cross(a, b, point)) <= epsilon &&
    point.x >= Math.min(a.x, b.x) - epsilon &&
    point.x <= Math.max(a.x, b.x) + epsilon &&
    point.y >= Math.min(a.y, b.y) - epsilon &&
    point.y <= Math.max(a.y, b.y) + epsilon
  )
}

function segmentsIntersect(
  a: CanvasPoint,
  b: CanvasPoint,
  c: CanvasPoint,
  d: CanvasPoint,
): boolean {
  const epsilon = 1e-6
  const abC = cross(a, b, c)
  const abD = cross(a, b, d)
  const cdA = cross(c, d, a)
  const cdB = cross(c, d, b)
  if (
    ((abC > epsilon && abD < -epsilon) || (abC < -epsilon && abD > epsilon)) &&
    ((cdA > epsilon && cdB < -epsilon) || (cdA < -epsilon && cdB > epsilon))
  ) {
    return true
  }
  return (
    (Math.abs(abC) <= epsilon && pointOnSegment(c, a, b)) ||
    (Math.abs(abD) <= epsilon && pointOnSegment(d, a, b)) ||
    (Math.abs(cdA) <= epsilon && pointOnSegment(a, c, d)) ||
    (Math.abs(cdB) <= epsilon && pointOnSegment(b, c, d))
  )
}

function squaredDistanceToSegment(point: CanvasPoint, a: CanvasPoint, b: CanvasPoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (!lengthSquared) return (point.x - a.x) ** 2 + (point.y - a.y) ** 2
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
  return (point.x - (a.x + t * dx)) ** 2 + (point.y - (a.y + t * dy)) ** 2
}

/** 两条线段的交点，平行时返回 null */
function segmentIntersectionPoint(
  a: CanvasPoint,
  b: CanvasPoint,
  c: CanvasPoint,
  d: CanvasPoint,
): CanvasPoint | null {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denominator = rx * sy - ry * sx
  if (Math.abs(denominator) < 1e-9) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator
  return { x: a.x + rx * t, y: a.y + ry * t }
}

/** 点到线段上的最近点 */
function closestPointOnSegment(point: CanvasPoint, a: CanvasPoint, b: CanvasPoint): CanvasPoint {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lengthSquared = dx * dx + dy * dy
  if (!lengthSquared) return { x: a.x, y: a.y }
  const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared))
  return { x: a.x + t * dx, y: a.y + t * dy }
}

/**
 * 刀路线段与某条连线的第一个命中点。
 * 命中点用于在断线位置打火花，所以返回坐标而不是布尔值。
 */
function segmentBezierHitPoint(
  segmentStart: CanvasPoint,
  segmentEnd: CanvasPoint,
  link: LinkLine,
  threshold: number,
): CanvasPoint | null {
  const points = sampleBezier(link.from, link.to)
  const thresholdSquared = threshold * threshold
  let nearest: CanvasPoint | null = null
  for (let index = 0; index < points.length - 1; index += 1) {
    const curveStart = points[index] as CanvasPoint
    const curveEnd = points[index + 1] as CanvasPoint
    if (segmentsIntersect(segmentStart, segmentEnd, curveStart, curveEnd)) {
      return (
        segmentIntersectionPoint(segmentStart, segmentEnd, curveStart, curveEnd) ?? {
          x: (curveStart.x + curveEnd.x) / 2,
          y: (curveStart.y + curveEnd.y) / 2,
        }
      )
    }
    if (nearest) continue
    const distances = [
      squaredDistanceToSegment(curveStart, segmentStart, segmentEnd),
      squaredDistanceToSegment(curveEnd, segmentStart, segmentEnd),
      squaredDistanceToSegment(segmentStart, curveStart, curveEnd),
      squaredDistanceToSegment(segmentEnd, curveStart, curveEnd),
    ]
    if (Math.min(...distances) <= thresholdSquared) {
      nearest = closestPointOnSegment(curveStart, segmentStart, segmentEnd)
    }
  }
  return nearest
}

function onLinkStart(id: string, event: PointerEvent) {
  linkState.active = true
  linkState.fromId = id
  const point = toStagePoint(event.clientX, event.clientY)
  linkState.pointerX = point.x
  linkState.pointerY = point.y
  linkTargetId.value = resolveLinkTarget(id, point.x, point.y)?.id ?? ''
  window.addEventListener('pointermove', onLinkMove)
  window.addEventListener('pointerup', endLink)
  window.addEventListener('pointercancel', endLink)
}

function onLinkMove(event: PointerEvent) {
  if (!linkState.active) return
  const point = toStagePoint(event.clientX, event.clientY)
  linkState.pointerX = point.x
  linkState.pointerY = point.y
  linkTargetId.value = resolveLinkTarget(linkState.fromId, point.x, point.y)?.id ?? ''
}

function endLink(event: PointerEvent) {
  window.removeEventListener('pointermove', onLinkMove)
  window.removeEventListener('pointerup', endLink)
  window.removeEventListener('pointercancel', endLink)
  window.removeEventListener('pointercancel', endLink)
  if (!linkState.active) return
  const sourceId = linkState.fromId
  linkState.active = false
  linkState.fromId = ''
  const hoveredTargetId = linkTargetId.value
  linkTargetId.value = ''

  const element = document.elementFromPoint(event.clientX, event.clientY)
  const targetId =
    element?.closest('[data-node-id]')?.getAttribute('data-node-id') || hoveredTargetId
  if (!targetId || targetId === sourceId) return
  const target = nodeById(targetId)
  if (!target) return
  if (!connectable(target)) {
    message.info('文本 / 音频节点不支持连线')
    return
  }
  if (isDescendantOf(sourceId, targetId)) {
    message.warning('不能连成环')
    return
  }
  if (!target.parentIds.includes(sourceId))
    patchNode(targetId, { parentIds: [...target.parentIds, sourceId] })
  syncChildIds()
}

/** target 是否已经在 source 的下游（避免连成环） */
function isDescendantOf(sourceId: string, targetId: string): boolean {
  const stack = [sourceId]
  const seen = new Set<string>()
  while (stack.length) {
    const current = stack.pop() as string
    if (seen.has(current)) continue
    seen.add(current)
    if (current === targetId && current !== sourceId) return true
    for (const child of nodeById(current)?.childIds ?? []) stack.push(child)
  }
  return false
}

/** 节点拖动 */
const dragState = { id: '', pointerId: -1, startX: 0, startY: 0, originX: 0, originY: 0 }

function onNodeDragStart(id: string, event: PointerEvent) {
  const node = nodeById(id)
  if (!node) return
  selectedId.value = id
  dragState.id = id
  dragState.pointerId = event.pointerId
  dragState.startX = event.clientX
  dragState.startY = event.clientY
  dragState.originX = node.x
  dragState.originY = node.y
  window.addEventListener('pointermove', onNodeDragMove)
  window.addEventListener('pointerup', endNodeDrag)
}

function onNodeDragMove(event: PointerEvent) {
  if (event.pointerId !== dragState.pointerId || !dragState.id) return
  patchNode(dragState.id, {
    x: Math.round(dragState.originX + (event.clientX - dragState.startX) / viewport.zoom),
    y: Math.round(dragState.originY + (event.clientY - dragState.startY) / viewport.zoom),
  })
}

function endNodeDrag() {
  dragState.id = ''
  dragState.pointerId = -1
  window.removeEventListener('pointermove', onNodeDragMove)
  window.removeEventListener('pointerup', endNodeDrag)
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  const typing =
    !!target &&
    (target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.isContentEditable)

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault()
    void saveWorkflow()
    return
  }
  if (event.key === 'Escape') {
    panel.value = null
    closeCanvasMenus()
    linkState.active = false
    linkTargetId.value = ''
    return
  }
  if (typing) return
  const modifier = event.ctrlKey || event.metaKey
  const key = event.key.toLowerCase()
  if (modifier && key === 'z') {
    event.preventDefault()
    if (event.shiftKey) redoCanvas()
    else undoCanvas()
    return
  }
  if (modifier && key === 'y') {
    event.preventDefault()
    redoCanvas()
    return
  }
  if (modifier && key === 'c') {
    if (!selectedId.value) return
    event.preventDefault()
    copySelection()
    return
  }
  if (modifier && key === 'v') {
    event.preventDefault()
    pasteClipboard(viewportCenter())
    return
  }
  if (!selectedId.value) return
  if (event.key === 'Delete' || event.key === 'Backspace') {
    event.preventDefault()
    deleteNode(selectedId.value)
  }
  if (modifier && key === 'd') {
    event.preventDefault()
    duplicateNode(selectedId.value)
  }
}

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (!dirty.value) return
  event.preventDefault()
  event.returnValue = ''
}

/* ------------------------------------------------------------------ *
 * 五、素材库
 * ------------------------------------------------------------------ */

const assets = ref<CanvasAsset[]>([])
const assetCategory = ref<'all' | CanvasAssetCategory>('all')
const uploading = ref(false)
const assetInputRef = ref<HTMLInputElement | null>(null)

const filteredAssets = computed(() =>
  assetCategory.value === 'all'
    ? assets.value
    : assets.value.filter((asset) => asset.category === assetCategory.value),
)

async function loadAssets() {
  try {
    assets.value = await fetchAssets()
  } catch (error) {
    message.error(errorText(error, '读取素材库失败'))
  }
}

async function onAssetFiles(event: Event) {
  if (!requireLogin()) return
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  if (!files.length) return
  uploading.value = true
  const category: CanvasAssetCategory =
    assetCategory.value === 'all' ? 'other' : assetCategory.value
  for (const file of files) {
    if (file.size > ASSET_SIZE_LIMIT) {
      message.warning(`「${file.name}」超过 200MB，已跳过`)
      continue
    }
    try {
      const asset = await uploadAsset(file, { category, name: file.name })
      assets.value = [asset, ...assets.value]
    } catch (error) {
      message.error(errorText(error, `上传「${file.name}」失败`))
    }
  }
  uploading.value = false
}

async function deleteAssetItem(asset: CanvasAsset) {
  if (!requireLogin()) return
  try {
    await ElMessageBox.confirm(`确认从素材库删除「${asset.name}」？`, '删除素材', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  try {
    await removeAsset(asset.key)
    assets.value = assets.value.filter((item) => item.key !== asset.key)
  } catch (error) {
    message.error(errorText(error, '删除失败'))
  }
}

function addNodeFromAsset(asset: CanvasAsset) {
  if (!requireLogin()) return
  const type: CanvasNodeType = asset.type === 'video' ? 'Video' : 'Image'
  const node = addNode(type)
  patchNode(node.id, {
    title: asset.name,
    prompt: asset.prompt || '',
    status: 'success',
    resultUrl: asset.url,
    resultAspectRatio: asset.type === 'video' ? '16/9' : '1/1',
    assetKey: asset.key,
    model: asset.model,
  })
  panel.value = null
  message.success('已加入画布')
}

/* ------------------------------------------------------------------ *
 * 六、历史记录
 * ------------------------------------------------------------------ */

const videoTasks = ref<CanvasAsset[]>([])

async function loadHistory() {
  if (!requireLogin()) return
  await loadWorkflowList()
  try {
    videoTasks.value = await fetchVideoTasks()
  } catch {
    videoTasks.value = []
  }
}

function addVideoTaskToCanvas(task: CanvasAsset) {
  const node = addNode('Video')
  patchNode(node.id, {
    title: task.name || '视频任务',
    prompt: task.prompt || '',
    status: task.url ? 'success' : 'idle',
    resultUrl: task.url,
    resultAspectRatio: '16/9',
    videoTaskId: task.key,
    errorMessage: task.errorMessage,
  })
  panel.value = null
}

/* ------------------------------------------------------------------ *
 * 七、工具
 * ------------------------------------------------------------------ */

type ToolKey = 'image-editor' | 'video-editor' | 'storyboard' | 'camera' | 'local-model'

const activeTool = ref<ToolKey | null>(null)
const localModels = ref<CanvasLocalModel[]>([])
/** 工具面板里选中的来源节点（图像编辑器 / 视频编辑器 / 调整视角共用） */
const toolSourceId = ref('')

const TOOL_ENTRIES: Array<{ key: ToolKey; label: string; desc: string; icon: string }> = [
  { key: 'image-editor', label: '图像编辑器', desc: '改图、换背景、加元素', icon: 'ri-magic-line' },
  { key: 'video-editor', label: '视频编辑器', desc: '裁剪视频片段', icon: 'ri-scissors-cut-line' },
  {
    key: 'storyboard',
    label: '分镜生成器',
    desc: '故事 → 分镜脚本 → 合成图',
    icon: 'ri-layout-masonry-line',
  },
  { key: 'camera', label: '调整视角', desc: '给现有画面换机位', icon: 'ri-camera-lens-line' },
  {
    key: 'local-model',
    label: '本地模型',
    desc: '调用本地部署的开源模型',
    icon: 'ri-computer-line',
  },
]

/** 可以被编辑器 / 视角工具选中的节点 */
const imageNodes = computed(() =>
  nodes.value.filter((node) => node.type === 'Image' || node.type === 'Image Editor'),
)
const videoNodes = computed(() =>
  nodes.value.filter((node) => node.type === 'Video' || node.type === 'Video Editor'),
)

async function loadLocalModels() {
  try {
    localModels.value = await fetchLocalModels()
  } catch {
    localModels.value = []
  }
}

/* --- 图像编辑器 --- */

const editor = reactive({
  open: false,
  kind: 'image' as 'image' | 'video',
  nodeId: '',
  prompt: '',
  busy: false,
  trimStart: 0,
  trimEnd: 5,
  duration: 5,
})

function openImageEditor(nodeId?: string) {
  if (!requireLogin()) return
  if (!imageModels.value.length) {
    message.warning('暂无可用模型')
    return
  }
  const node = nodeId ? nodeById(nodeId) : undefined
  if (!node && !imageNodes.value.length) {
    message.warning('画布上还没有图片节点，请先生成或上传一张图片')
    return
  }
  const target =
    node ?? (selectedId.value ? nodeById(selectedId.value) : undefined) ?? imageNodes.value[0]
  if (!target) return
  editor.open = true
  editor.kind = 'image'
  editor.nodeId = target.id
  editor.prompt = ''
  editor.busy = false
  if (!imageNodes.value.some((item) => item.id === target.id)) {
    message.info('当前选中的节点不是图片，已改用画布上的图片节点')
  }
}

async function describeEditorSource() {
  if (!requireLogin()) return
  const node = nodeById(editor.nodeId)
  if (!node?.resultUrl) {
    message.warning('这个节点还没有图片')
    return
  }
  editor.busy = true
  try {
    editor.prompt = await describeImage(node.resultUrl)
    message.success('已读取画面内容')
  } catch (error) {
    message.error(errorText(error, '图片描述失败'))
  } finally {
    editor.busy = false
  }
}

async function applyImageEditor() {
  if (!requireLogin()) return
  const node = nodeById(editor.nodeId)
  if (!node) return
  if (!editor.prompt.trim()) {
    message.warning('请描述想怎么改')
    return
  }
  if (!canGenerate(node)) {
    message.warning(imageModels.value.length ? '请先选择图片模型' : '暂无可用模型')
    return
  }
  editor.busy = true
  const handle = createAbortHandle()
  abortHandles.set(node.id, handle)
  patchNode(node.id, { status: 'loading', errorMessage: undefined })
  try {
    const references = await resultReferences([
      node.resultUrl,
      ...upstreamNodes(node).map((parent) => parent.resultUrl),
    ])
    const result = await generateCanvasImage(
      {
        prompt: editor.prompt,
        imageModel: pickCanvasModel(node.imageModel, imageModels.value),
        aspectRatio: node.aspectRatio,
        resolution: node.resolution,
        images: references.blobs,
        referenceUrls: references.urls,
      },
      { signal: handle.signal },
    )
    patchNode(node.id, {
      status: 'success',
      prompt: editor.prompt,
      resultUrl: result.url,
      resultAspectRatio: result.aspectRatio || node.resultAspectRatio,
      errorMessage: undefined,
    })
    editor.open = false
    message.success('已生成新版本')
  } catch (error) {
    await handleGenerationError(node, error)
  } finally {
    editor.busy = false
    abortHandles.delete(node.id)
  }
}

/* --- 视频编辑器 --- */

function openVideoEditor(nodeId?: string) {
  if (!requireLogin()) return
  const node = nodeId ? nodeById(nodeId) : undefined
  const target = node ?? videoNodes.value[0]
  if (!target) {
    message.warning('画布上还没有视频节点')
    return
  }
  editor.open = true
  editor.kind = 'video'
  editor.nodeId = target.id
  editor.duration = target.videoDuration ?? 5
  editor.trimStart = target.trimStart ?? 0
  editor.trimEnd = target.trimEnd ?? editor.duration
  editor.busy = false
}

async function runVideoTrim(node: CanvasNode) {
  if (!requireLogin()) return
  if (!node.resultUrl) {
    message.warning('请先上传视频或接入上游视频节点')
    return
  }
  const start = node.trimStart ?? 0
  const end = node.trimEnd ?? node.videoDuration ?? 5
  if (end <= start) {
    message.warning('结束时间需要大于开始时间')
    return
  }
  patchNode(node.id, { status: 'loading', errorMessage: undefined })
  setProgress(node.id, '裁剪中…')
  try {
    const source = await readResultBlob(node.resultUrl)
    const videoDataUrl = source ? await blobToDataUrl(source) : httpVideoUrl(node.resultUrl)
    if (!videoDataUrl) {
      patchNode(node.id, {
        status: 'error',
        errorMessage: '源视频无法读取，请重新上传',
      })
      message.warning('源视频无法读取，请重新上传')
      return
    }
    const url = await trimCanvasVideo({ videoDataUrl, startTime: start, endTime: end })
    patchNode(node.id, { status: 'success', resultUrl: url, errorMessage: undefined })
    message.success('裁剪完成')
  } catch (error) {
    await handleGenerationError(node, error)
  } finally {
    setProgress(node.id, '')
  }
}

async function applyVideoEditor() {
  if (!requireLogin()) return
  const node = nodeById(editor.nodeId)
  if (!node) return
  editor.busy = true
  try {
    await runVideoTrim({ ...node, trimStart: editor.trimStart, trimEnd: editor.trimEnd })
    editor.open = false
  } finally {
    editor.busy = false
  }
}

/* --- 分镜生成器 --- */

const storyboard = reactive({
  story: '',
  character: '',
  sceneCount: 4,
  busy: false,
  scripts: [] as CanvasStoryboardScript[],
  styleAnchor: '',
  characterDNA: undefined as unknown,
  compositeUrl: '',
})

function characterRefs() {
  return storyboard.character.trim()
    ? [{ name: storyboard.character.trim(), description: storyboard.character.trim() }]
    : []
}

async function runBrainstormStory() {
  if (!requireLogin()) return
  storyboard.busy = true
  try {
    storyboard.story = await brainstormStory({
      characterDescriptions: characterRefs(),
      referenceImages: [],
    })
    message.success('故事已生成')
  } catch (error) {
    message.error(errorText(error, '故事构思失败'))
  } finally {
    storyboard.busy = false
  }
}

async function runStoryboardScripts() {
  if (!requireLogin()) return
  if (!storyboard.story.trim()) {
    message.warning('请先写故事或点「构思故事」')
    return
  }
  storyboard.busy = true
  try {
    const result = await generateStoryboardScripts({
      story: storyboard.story,
      characterDescriptions: characterRefs(),
      sceneCount: storyboard.sceneCount,
      referenceImages: [],
    })
    storyboard.scripts = result.scripts
    storyboard.styleAnchor = result.styleAnchor || ''
    storyboard.characterDNA = result.characterDNA
    message.success(`已生成 ${result.scripts.length} 个分镜`)
  } catch (error) {
    message.error(errorText(error, '分镜脚本生成失败'))
  } finally {
    storyboard.busy = false
  }
}

async function runStoryboardComposite() {
  if (!requireLogin()) return
  if (!storyboard.scripts.length) {
    message.warning('请先生成分镜脚本')
    return
  }
  storyboard.busy = true
  try {
    storyboard.compositeUrl = await generateStoryboardComposite({
      scripts: storyboard.scripts,
      styleAnchor: storyboard.styleAnchor,
      characterDNA: storyboard.characterDNA,
      sceneCount: storyboard.sceneCount,
      referenceImages: [],
    })
    message.success('合成图已生成')
  } catch (error) {
    message.error(errorText(error, '合成失败'))
  } finally {
    storyboard.busy = false
  }
}

function storyboardToCanvas() {
  if (!requireLogin()) return
  if (storyboard.compositeUrl) {
    const node = addNode('Image')
    patchNode(node.id, {
      title: '分镜合成图',
      prompt: storyboard.story.slice(0, 120),
      status: 'success',
      resultUrl: storyboard.compositeUrl,
      resultAspectRatio: '16/9',
    })
  }
  storyboard.scripts.forEach((script, index) => {
    const node = addNode('Image', {
      x: 120 + (index % 3) * 380,
      y: 120 + Math.floor(index / 3) * 420,
    })
    patchNode(node.id, {
      title: `分镜 ${script.sceneNumber ?? index + 1}`,
      prompt: script.prompt || script.description || '',
    })
  })
  panel.value = null
  message.success('分镜已加入画布')
}

/** 分镜节点直接在画布上跑一遍「故事 → 脚本 → 合成图」 */
async function generateStoryboardNode(node: CanvasNode) {
  if (!node.prompt.trim()) {
    message.warning('请先写下故事梗概')
    return
  }
  patchNode(node.id, { status: 'loading', errorMessage: undefined })
  setProgress(node.id, '构思故事…')
  try {
    const story = await brainstormStory({
      characterDescriptions: [{ name: node.title, description: node.prompt }],
      referenceImages: [],
    })
    setProgress(node.id, '拆分分镜…')
    const result = await generateStoryboardScripts({
      story: story || node.prompt,
      characterDescriptions: [{ name: node.title, description: node.prompt }],
      sceneCount: 4,
      referenceImages: [],
    })
    setProgress(node.id, '合成画面…')
    const url = await generateStoryboardComposite({
      scripts: result.scripts,
      styleAnchor: result.styleAnchor,
      characterDNA: result.characterDNA,
      sceneCount: 4,
      referenceImages: [],
    })
    patchNode(node.id, {
      status: 'success',
      text: result.scripts.map((script) => script.description || script.prompt || '').join('\n'),
      resultUrl: url || undefined,
      resultAspectRatio: '16/9',
      errorMessage: undefined,
    })
    message.success('分镜已生成')
  } catch (error) {
    await handleGenerationError(node, error)
  } finally {
    setProgress(node.id, '')
  }
}

/* --- 调整视角 --- */

/** 三维取景器给出的机位参数；缺省时回落到正面平视 */
interface CameraViewPayload {
  prompt: string
  azimuth: number
  elevation: number
  distance: number
}

const camera = reactive({ sourceId: '' })

/** 取景器里附带的画面参照：优先用来源图片的提示词，没有则用标题 */
const cameraSourceHint = computed(() => {
  const source = nodeById(camera.sourceId) || imageNodes.value[0]
  return source ? source.prompt || source.title : ''
})

/** 左侧工具面板里取景器的画板内容 */
const cameraSourceUrlValue = computed(() => {
  const source = nodeById(camera.sourceId) || imageNodes.value[0]
  return source?.resultUrl ?? ''
})

/**
 * 沿 parentIds 向上找最近的、已经出图的节点，作为「调整视角」节点浮窗里
 * 取景器的画板内容。中间夹着文本 / 参数节点时也能继续往上找。
 */
function cameraSourceNode(node: CanvasNode): CanvasNode | undefined {
  const queue = [...node.parentIds]
  const seen = new Set<string>()
  while (queue.length) {
    const id = queue.shift() as string
    if (seen.has(id)) continue
    seen.add(id)
    const item = nodeById(id)
    if (!item) continue
    if (item.resultUrl) return item
    queue.push(...item.parentIds)
  }
  return undefined
}

function cameraNodeSourceUrl(node: CanvasNode): string {
  // 当前节点已经有图（上传或上一次生成）就用它，空的时候才回落到最近的上游图片
  return node.resultUrl || cameraSourceNode(node)?.resultUrl || ''
}

function cameraNodeSourceHint(node: CanvasNode): string {
  const firstParent = node.parentIds[0]
  const source = cameraSourceNode(node) ?? (firstParent ? nodeById(firstParent) : undefined)
  return source ? source.prompt || source.title : ''
}

/**
 * 沿 parentIds 向上找最近指定了图像模型的节点。调整视角节点本身不选模型时，
 * 直接沿用上游那张图用的模型，避免「连着上游却按默认模型重新出图」。
 */
function cameraNodeInheritedModel(node: CanvasNode): string {
  return cameraNodeInheritedSource(node)?.imageModel || ''
}

/** 最近的上游出图节点，保留可读模型名，供目录里没有该模型时展示 */
function cameraNodeInheritedSource(node: CanvasNode): CanvasNode | undefined {
  const queue = [...node.parentIds]
  const seen = new Set<string>()
  while (queue.length) {
    const id = queue.shift() as string
    if (seen.has(id)) continue
    seen.add(id)
    const item = nodeById(id)
    if (!item) continue
    if (item.imageModel && imageModels.value.some((model) => model.id === item.imageModel))
      return item
    queue.push(...item.parentIds)
  }
  return undefined
}

function cameraNodeInheritedModelName(node: CanvasNode): string {
  const source = cameraNodeInheritedSource(node)
  return source ? source.model || source.imageModel || source.title : ''
}

/** 实际发给生成接口的模型：调整视角节点缺省时继承上游 */
function effectiveImageModel(node: CanvasNode): string | undefined {
  if (node.type === 'Camera Angle') {
    return node.imageModel || cameraNodeInheritedModel(node) || undefined
  }
  return node.imageModel
}

function createCameraNode(payload?: CameraViewPayload) {
  if (!requireLogin()) return
  const source = nodeById(camera.sourceId) || imageNodes.value[0]
  if (!source) {
    message.warning('请先生成一张图片作为视角来源')
    return
  }
  const view = payload
  if (!view) return
  const size = nodeSize(source.type)
  const node = addNode('Camera Angle', { x: source.x + size.width + 120, y: source.y })
  patchNode(node.id, {
    prompt: view.prompt,
    imageModel: source.imageModel,
    aspectRatio: source.aspectRatio || 'Auto',
    resolution: source.resolution || '1K',
    parentIds: [source.id],
  })
  syncChildIds()
  panel.value = null
  message.success('已创建视角节点')
}

/* --- 本地模型 --- */

const localForm = reactive({
  model: '',
  prompt: '',
  aspectRatio: 'Auto',
  resolution: '1K',
  busy: false,
})

async function runLocalModel() {
  if (!requireLogin()) return
  if (!localForm.prompt.trim()) {
    message.warning('请填写提示词')
    return
  }
  if (!localModels.value.length) {
    message.warning('本地模型目录为空，请先在后端配置')
    return
  }
  localForm.busy = true
  try {
    const fallback = localModels.value[0]
    const model = localForm.model || fallback?.id || ''
    const type = localModels.value.find((item) => item.id === model)?.type ?? 'image'
    const result = await generateWithLocalModel({
      model,
      prompt: localForm.prompt,
      aspectRatio: localForm.aspectRatio,
      resolution: localForm.resolution,
    })
    const node = addNode(type === 'video' ? 'Local Video Model' : 'Local Image Model')
    patchNode(node.id, {
      prompt: localForm.prompt,
      model,
      status: 'success',
      resultUrl: result.url,
      resultAspectRatio: result.aspectRatio || aspectRatioOf(localForm.aspectRatio),
    })
    panel.value = null
    message.success('本地模型已出图')
  } catch (error) {
    message.error(errorText(error, '生成失败，请稍后重试'))
  } finally {
    localForm.busy = false
  }
}

const editorNode = computed(() => nodeById(editor.nodeId))

function selectTool(key: ToolKey) {
  if (!requireLogin()) return
  activeTool.value = key
  if (key === 'image-editor') {
    editor.kind = 'image'
    if (!imageNodes.value.some((node) => node.id === editor.nodeId)) {
      editor.nodeId = imageNodes.value[0]?.id ?? ''
    }
  }
  if (key === 'video-editor') {
    editor.kind = 'video'
    if (!videoNodes.value.some((node) => node.id === editor.nodeId)) {
      editor.nodeId = videoNodes.value[0]?.id ?? ''
    }
    const node = nodeById(editor.nodeId)
    editor.duration = node?.videoDuration ?? 5
    editor.trimStart = node?.trimStart ?? 0
    editor.trimEnd = node?.trimEnd ?? editor.duration
  }
  if (key === 'camera' && !camera.sourceId) {
    camera.sourceId = imageNodes.value[0]?.id ?? ''
  }
  if (key === 'local-model' && !localForm.model) {
    localForm.model = localModels.value[0]?.id ?? ''
  }
}

/* ------------------------------------------------------------------ *
 * 八、灵感画板
 * ------------------------------------------------------------------ */

const chatSessions = ref<CanvasChatSession[]>([])
const chatMessages = ref<CanvasChatMessage[]>([])
const activeChatId = ref('')
const chatInput = ref('')
const chatBusy = ref(false)
const chatRefs = ref<Array<{ nodeId: string; type: CanvasNodeType; title: string; url?: string }>>(
  [],
)

/** 可以拖进灵感画板当素材的节点 */
const chatDraggableNodes = computed(() =>
  nodes.value.filter((node) => node.resultUrl && (node.type === 'Image' || node.type === 'Video')),
)

async function openChat() {
  if (!requireLogin()) return
  chatOpen.value = true
  panel.value = null
  if (!chatSessions.value.length) {
    try {
      chatSessions.value = await fetchChatSessions()
    } catch {
      chatSessions.value = []
    }
  }
  if (!chatSessions.value.length) {
    const session = await createCanvasChatSession()
    chatSessions.value = [session]
  }
  if (!activeChatId.value || !chatSessions.value.some((item) => item.id === activeChatId.value)) {
    const first = chatSessions.value[0]
    if (first) await selectChatSession(first.id)
  }
}

async function selectChatSession(id: string) {
  if (!requireLogin()) return
  activeChatId.value = id
  try {
    chatMessages.value = await fetchChatSessionMessages(id)
  } catch {
    chatMessages.value = []
  }
}

async function startChatSession() {
  if (!requireLogin()) return
  const session = await createCanvasChatSession()
  chatSessions.value = [session, ...chatSessions.value]
  activeChatId.value = session.id
  chatMessages.value = []
}

async function deleteChatSession(id: string) {
  if (!requireLogin()) return
  try {
    await removeCanvasChatSession(id)
  } catch (error) {
    message.error(errorText(error, '删除会话失败'))
  }
  chatSessions.value = chatSessions.value.filter((item) => item.id !== id)
  if (activeChatId.value === id) {
    const first = chatSessions.value[0]
    if (first) await selectChatSession(first.id)
    else {
      activeChatId.value = ''
      chatMessages.value = []
    }
  }
}

function pushChatMessage(
  role: CanvasChatMessage['role'],
  content: string,
  refs?: CanvasChatMessage['refs'],
) {
  const item: CanvasChatMessage = {
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    sessionId: activeChatId.value,
    role,
    content,
    createdAt: new Date().toISOString(),
    refs,
  }
  chatMessages.value = [...chatMessages.value, item]
  return item
}

async function sendChat() {
  if (!requireLogin()) return
  const text = chatInput.value.trim()
  if (!text || chatBusy.value) return
  if (!activeChatId.value) await startChatSession()
  chatInput.value = ''
  const refs = chatRefs.value.map((item) => ({
    nodeId: item.nodeId,
    type: item.type,
    title: item.title,
  }))
  pushChatMessage('user', text, refs)
  const media: Array<{ type: string; url?: string }> = []
  for (const ref of chatRefs.value) {
    const node = nodeById(ref.nodeId)
    if (node?.resultUrl) media.push({ type: node.type, url: node.resultUrl })
  }
  chatRefs.value = []
  chatBusy.value = true
  const placeholder = pushChatMessage('assistant', '')
  try {
    const reply = await sendCanvasChatMessage(
      { sessionId: activeChatId.value, message: text, media },
      (delta) => {
        placeholder.content += delta
      },
    )
    placeholder.content = reply.content || placeholder.content || '没有拿到回复，请稍后再试'
  } catch (error) {
    placeholder.content = errorText(error, '发送失败')
  } finally {
    chatBusy.value = false
    void refreshChatSessions()
  }
}

async function refreshChatSessions() {
  try {
    chatSessions.value = await fetchChatSessions()
  } catch {
    /* 列表刷新失败不影响当前会话 */
  }
}

function onChatNodeDragStart(node: CanvasNode, event: DragEvent) {
  event.dataTransfer?.setData('text/canvas-node', node.id)
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copy'
}

function addChatRef(node: CanvasNode) {
  if (!node.resultUrl || chatRefs.value.some((item) => item.nodeId === node.id)) return
  chatRefs.value = [
    ...chatRefs.value,
    { nodeId: node.id, type: node.type, title: node.title, url: node.resultUrl },
  ]
}

function removeChatRef(nodeId: string) {
  chatRefs.value = chatRefs.value.filter((item) => item.nodeId !== nodeId)
}

function onChatDrop(event: DragEvent) {
  const nodeId = event.dataTransfer?.getData('text/canvas-node')
  if (!nodeId) return
  event.preventDefault()
  const node = nodeById(nodeId)
  if (node) addChatRef(node)
}

/* ------------------------------------------------------------------ *
 * 九、预览弹窗 / 画布拖入文件
 * ------------------------------------------------------------------ */

const preview = reactive({ open: false, url: '', kind: 'image' as 'image' | 'video' })
const canvasUploadInputRef = ref<HTMLInputElement | null>(null)

function openPreview(node: CanvasNode) {
  if (!node.resultUrl) return
  preview.open = true
  preview.url = node.resultUrl
  preview.kind = node.type === 'Video' || node.type === 'Video Editor' ? 'video' : 'image'
}

function onCanvasDrop(event: DragEvent) {
  if (!requireLogin()) return
  const files = Array.from(event.dataTransfer?.files ?? []).filter((file) => file.type)
  if (!files.length) return
  event.preventDefault()
  void filesAsNodes(files, toStagePoint(event.clientX, event.clientY))
}

async function filesAsNodes(files: File[], point: { x: number; y: number }) {
  if (!requireLogin()) return
  let offset = 0
  for (const file of files) {
    const type: CanvasNodeType = file.type.startsWith('video/') ? 'Video' : 'Image'
    const node = addNode(type, { x: point.x + offset, y: point.y + offset })
    offset += 40
    const url = URL.createObjectURL(file)
    patchNode(node.id, {
      title: file.name.replace(/\.[^.]+$/, ''),
      status: 'success',
      resultUrl: url,
      resultAspectRatio: type === 'Video' ? '16/9' : '1/1',
    })
    try {
      const asset = await uploadAsset(file, { category: 'other', name: file.name })
      patchNode(node.id, { assetKey: asset.key })
      assets.value = [asset, ...assets.value]
    } catch {
      /* 上传失败不影响画布节点 */
    }
  }
}

function onCanvasUploadFiles(event: Event) {
  if (!requireLogin()) return
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? []).filter((file) => file.type)
  input.value = ''
  if (!files.length) return
  const at = pendingCanvasUploadPoint.value ?? viewportCenter()
  pendingCanvasUploadPoint.value = null
  void filesAsNodes(files, at)
}

/* ------------------------------------------------------------------ *
 * 十、面板与生命周期
 * ------------------------------------------------------------------ */

const avatarUrl = computed(() => auth.user?.avatarUrl || '')
const avatarText = computed(() => (auth.user?.nickname || auth.user?.username || '极').slice(0, 1))

function openAccount() {
  if (!requireLogin()) return
  void router.push('/user-center')
}

function togglePanel(key: PanelKey) {
  if (!requireLogin()) return
  if (panel.value === key) {
    panel.value = null
    return
  }
  panel.value = key
  chatOpen.value = false
  closeCanvasMenus()
  if (key === 'assets') void loadAssets()
  if (key === 'history') void loadHistory()
  if (key === 'tools') void loadLocalModels()
}

function toggleChat() {
  if (chatOpen.value) {
    chatOpen.value = false
    return
  }
  closeCanvasMenus()
  void openChat()
}

onMounted(async () => {
  try {
    await auth.ensurePublicSession()
  } catch {
    /* 后端不可用时仍然允许使用本地画布 */
  }
  setStorageUid(auth.user?.id ?? 'guest')
  setCanvasSession({
    uid: auth.user ? String(auth.user.id) : undefined,
    accessToken: auth.token || undefined,
  })

  applyWorkflow(createSampleWorkflow())
  if (auth.isLoggedIn && auth.sessionVerified) {
    void loadWorkflowList()
    void loadAssets()
    void loadLocalModels()
  }
  void nextTick(() => {
    syncNodeObservers()
    fitToViewport()
  })

  // 节点增删后重新订阅尺寸变化（拖动只改坐标，不触发重新订阅）
  watch(
    () => nodes.value.map((node) => node.id).join('|'),
    () => void nextTick(syncNodeObservers),
  )

  const [imageResult, videoResult] = await Promise.allSettled([
    fetchCanvasImageModels({ force: true }),
    fetchCanvasVideoModels({ force: true }),
  ])
  const images = imageResult.status === 'fulfilled' ? imageResult.value : []
  const videos = videoResult.status === 'fulfilled' ? videoResult.value : []
  imageModels.value = images
  videoModels.value = videos
  const imageKeys = new Set(images.map((model) => model.id))
  const videoKeys = new Set(videos.map((model) => model.id))
  nodes.value = nodes.value.map((node) => {
    const next = { ...node }
    if (next.imageModel && !imageKeys.has(next.imageModel)) next.imageModel = undefined
    if (next.videoModel && !videoKeys.has(next.videoModel)) next.videoModel = undefined
    return next
  })
  if (imageResult.status === 'rejected' || videoResult.status === 'rejected') {
    console.warn('画布模型目录刷新失败', imageResult, videoResult)
  }

  window.addEventListener('keydown', onKeydown)
  window.addEventListener('beforeunload', onBeforeUnload)
})

onBeforeUnmount(() => {
  clearHistoryTimer()
  window.removeEventListener('keydown', onKeydown)
  window.removeEventListener('beforeunload', onBeforeUnload)
  window.removeEventListener('pointermove', onPanMove)
  window.removeEventListener('pointerup', endPan)
  window.removeEventListener('pointermove', onLinkMove)
  window.removeEventListener('pointerup', endLink)
  window.removeEventListener('pointermove', onNodeDragMove)
  window.removeEventListener('pointerup', endNodeDrag)
  window.removeEventListener('pointermove', onCutMove)
  window.removeEventListener('pointerup', endCut)
  window.removeEventListener('pointercancel', endCut)
  if (cutFrame) cancelAnimationFrame(cutFrame)
  nodeResizeObserver?.disconnect()
  nodeResizeObserver = null
  nodeEls.clear()
  abortAll()
})

function assetIcon(asset: CanvasAsset): string {
  if (asset.type === 'video') return 'ri-video-line'
  if (asset.type === 'audio') return 'ri-music-2-line'
  return 'ri-image-2-line'
}

function publicCover(item: CanvasPublicWorkflow): string {
  return item.coverUrl || ''
}

function setAsCover(node: CanvasNode) {
  if (!requireLogin()) return
  if (!node.assetKey) {
    message.warning('请先把节点导出到素材库，再设为封面')
    return
  }
  void setWorkflowCover(workflowId.value, node.assetKey)
    .then(() => {
      dirty.value = true
      message.success('已设为封面')
    })
    .catch((error: unknown) => message.error(errorText(error, '设置封面失败')))
}
</script>

<template>
  <section class="ai-canvas-page" :class="{ 'is-light': theme === 'light' }">
    <header class="canvas-topbar">
      <div class="topbar-left">
        <div class="brand-logo" title="AI 画布">
          <i class="ri-node-tree" aria-hidden="true" />
        </div>
        <input
          v-model="workflowTitle"
          class="workflow-title-input"
          aria-label="画布名称"
          placeholder="未命名画布"
          @input="dirty = true"
        />
        <span v-if="dirty" class="dirty-dot" title="有未保存的改动" />
      </div>

      <div class="topbar-right">
        <button
          type="button"
          class="tb-btn"
          :class="{ 'is-active': panel === 'workflows' }"
          @click="togglePanel('workflows')"
        >
          <i class="ri-gallery-view-2" aria-hidden="true" />
          <span>我的画布</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          :class="{ 'is-active': panel === 'assets' }"
          @click="togglePanel('assets')"
        >
          <i class="ri-image-2-line" aria-hidden="true" />
          <span>素材库</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          :class="{ 'is-active': panel === 'history' }"
          @click="togglePanel('history')"
        >
          <i class="ri-history-line" aria-hidden="true" />
          <span>历史</span>
        </button>
        <button
          type="button"
          class="tb-btn"
          :class="{ 'is-active': panel === 'tools' }"
          @click="togglePanel('tools')"
        >
          <i class="ri-equalizer-2-line" aria-hidden="true" />
          <span>工具</span>
        </button>
        <button type="button" class="tb-btn" @click="startNewWorkflow">
          <i class="ri-add-line" aria-hidden="true" />
          <span>新建</span>
        </button>
        <button
          type="button"
          class="tb-btn tb-btn--primary"
          :disabled="saving"
          @click="saveWorkflow"
        >
          <i class="ri-save-3-line" aria-hidden="true" />
          <span>{{ saving ? '保存中' : '保存' }}</span>
        </button>
        <button
          type="button"
          class="tb-icon-btn"
          :title="theme === 'dark' ? '切换浅色主题' : '切换深色主题'"
          @click="theme = theme === 'dark' ? 'light' : 'dark'"
        >
          <i :class="theme === 'dark' ? 'ri-sun-line' : 'ri-moon-line'" aria-hidden="true" />
        </button>
        <button
          class="avatar"
          type="button"
          :title="auth.isLoggedIn ? '个人中心' : '登录'"
          @click="openAccount"
        >
          <img v-if="avatarUrl" :src="avatarUrl" alt="" />
          <span v-else>{{ avatarText }}</span>
        </button>
      </div>
    </header>

    <main class="canvas-main">
      <div
        ref="viewportRef"
        class="canvas-viewport"
        :class="{ 'is-panning': panning, 'is-cutting': cutState.active }"
        @pointerdown="onViewportPointerDown"
        @dblclick="onViewportDoubleClick"
        @contextmenu.prevent="onViewportContextMenu"
        @wheel.prevent="onWheel"
        @dragover.prevent
        @drop.prevent="onCanvasDrop"
      >
        <div class="canvas-stage" :style="stageStyle">
          <svg
            class="canvas-links"
            :width="CANVAS_STAGE_WIDTH"
            :height="CANVAS_STAGE_HEIGHT"
            aria-hidden="true"
          >
            <path
              v-for="link in links"
              :key="link.key"
              class="flow-line"
              :class="{ 'flow-line--cut': cutCandidateKeys.has(link.key) }"
              :d="link.d"
            />
            <path v-if="tempLink" class="flow-line flow-line--temp" :d="tempLink" />
          </svg>

          <CanvasNodeCard
            v-for="node in nodes"
            :key="node.id"
            :node="node"
            :selected="selectedId === node.id"
            :width="nodeSize(node.type).width"
            :connectable="connectable(node)"
            :link-target="linkTargetId === node.id"
            :progress-text="progressText[node.id]"
            :can-generate="canGenerate(node)"
            :image-models="imageModels"
            :video-models="videoModels"
            :camera-source-url="node.type === 'Camera Angle' ? cameraNodeSourceUrl(node) : ''"
            :camera-source-hint="node.type === 'Camera Angle' ? cameraNodeSourceHint(node) : ''"
            :camera-inherited-model="
              node.type === 'Camera Angle' ? cameraNodeInheritedModel(node) : ''
            "
            :camera-inherited-model-name="
              node.type === 'Camera Angle' ? cameraNodeInheritedModelName(node) : ''
            "
            @select="onSelectNode"
            @rename="onRenameNode"
            @patch="onPatchNode"
            @action="onNodeAction"
            @drag-start="onNodeDragStart"
            @link-start="onLinkStart"
          />

          <svg
            v-if="cutEffectActive"
            class="canvas-cut-layer"
            :width="CANVAS_STAGE_WIDTH"
            :height="CANVAS_STAGE_HEIGHT"
            aria-hidden="true"
          >
            <defs>
              <radialGradient id="cut-spark-gradient">
                <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95" />
                <stop offset="55%" stop-color="#ffffff" stop-opacity="0.4" />
                <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
              </radialGradient>
            </defs>

            <!-- 拖拽中的锥形刀光 -->
            <polygon v-if="cutBladePoints" class="cut-blade" :points="cutBladePoints" />
            <circle
              v-if="cutState.active && cutBladeTip"
              class="cut-blade-tip"
              :cx="cutBladeTip.x"
              :cy="cutBladeTip.y"
              r="3"
            />

            <!-- 释放后从起点向刀尖收敛的余波 -->
            <polygon
              v-for="flash in cutFlashShapes"
              :key="`flash-${flash.id}`"
              class="cut-blade cut-blade--residual"
              :points="flash.points"
              :style="{ opacity: flash.opacity }"
            />

            <!-- 断线处炸开的白色火花 -->
            <circle
              v-for="spark in cutSparkShapes"
              :key="`spark-${spark.id}`"
              class="cut-spark"
              :cx="spark.x"
              :cy="spark.y"
              :r="spark.r"
              :style="{ opacity: spark.opacity }"
            />
          </svg>
        </div>

        <div v-if="!nodes.length" class="canvas-empty">
          <i class="ri-add-circle-line" aria-hidden="true" />
          <span>点击左侧加号添加第一个节点</span>
        </div>
      </div>

      <aside class="canvas-rail" @pointerdown.stop>
        <div class="rail-group">
          <button
            type="button"
            class="rail-btn rail-btn--primary"
            title="添加节点"
            @click="toggleRailAddMenu"
          >
            <i class="ri-add-line" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="rail-btn"
            :class="{ 'is-active': panel === 'assets' }"
            title="素材库"
            @click="togglePanel('assets')"
          >
            <i class="ri-image-2-line" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="rail-btn"
            :class="{ 'is-active': panel === 'history' }"
            title="历史记录"
            @click="togglePanel('history')"
          >
            <i class="ri-history-line" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="rail-btn"
            :class="{ 'is-active': panel === 'tools' }"
            title="工具"
            @click="togglePanel('tools')"
          >
            <i class="ri-equalizer-2-line" aria-hidden="true" />
          </button>
          <button
            type="button"
            class="rail-btn"
            :class="{ 'is-active': chatOpen }"
            title="灵感画板"
            @click="toggleChat"
          >
            <i class="ri-lightbulb-flash-line" aria-hidden="true" />
          </button>
        </div>
      </aside>

      <div
        v-if="addMenuOpen"
        class="add-menu"
        :class="{ 'is-floating': addMenuMode === 'point' }"
        :style="addMenuStyle"
        @pointerdown.stop
      >
        <div class="add-menu-head">
          <span>添加节点</span>
          <span class="add-menu-count">{{ ADDABLE_NODE_TYPES.length }}</span>
        </div>
        <button
          v-for="entry in ADDABLE_NODE_TYPES"
          :key="entry.type"
          type="button"
          class="add-menu-item"
          @click="handleAddMenuSelect(entry.type)"
        >
          <span class="add-menu-icon">
            <i :class="NODE_TYPE_ICON[entry.type]" aria-hidden="true" />
          </span>
          <span class="add-menu-text">
            <span class="add-menu-title">{{ entry.label }}</span>
            <span v-if="entry.desc" class="add-menu-desc">{{ entry.desc }}</span>
          </span>
        </button>
      </div>

      <div
        v-if="contextMenuOpen"
        class="canvas-context-menu"
        :style="contextMenuStyle"
        @pointerdown.stop
        @contextmenu.prevent
      >
        <button type="button" class="canvas-context-item" @click="openCanvasUpload">
          <i class="ri-upload-2-line" aria-hidden="true" />
          <span>上传</span>
        </button>
        <button type="button" class="canvas-context-item" @click="openContextAssets">
          <i class="ri-image-add-line" aria-hidden="true" />
          <span>添加素材</span>
        </button>
        <button
          type="button"
          class="canvas-context-item"
          :aria-expanded="contextNodeMenuOpen"
          @click="contextNodeMenuOpen = !contextNodeMenuOpen"
        >
          <i class="ri-add-box-line" aria-hidden="true" />
          <span>添加节点</span>
          <i
            class="canvas-context-arrow"
            :class="contextNodeMenuOpen ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'"
            aria-hidden="true"
          />
        </button>
        <div v-if="contextNodeMenuOpen" class="canvas-context-submenu">
          <button
            v-for="entry in ADDABLE_NODE_TYPES"
            :key="entry.type"
            type="button"
            class="canvas-context-subitem"
            @click="addNodeFromContextMenu(entry.type)"
          >
            <i :class="NODE_TYPE_ICON[entry.type]" aria-hidden="true" />
            <span>{{ entry.label }}</span>
          </button>
        </div>
        <div class="canvas-context-divider" />
        <button
          type="button"
          class="canvas-context-item"
          :disabled="!canUndo"
          @click="undoFromContextMenu"
        >
          <i class="ri-arrow-go-back-line" aria-hidden="true" />
          <span>撤销</span>
          <kbd>Ctrl+Z</kbd>
        </button>
        <button
          type="button"
          class="canvas-context-item"
          :disabled="!canRedo"
          @click="redoFromContextMenu"
        >
          <i class="ri-arrow-go-forward-line" aria-hidden="true" />
          <span>重做</span>
          <kbd>Ctrl+Y</kbd>
        </button>
        <button
          type="button"
          class="canvas-context-item"
          :disabled="!clipboard?.nodes.length"
          @click="pasteFromContextMenu"
        >
          <i class="ri-clipboard-line" aria-hidden="true" />
          <span>粘贴</span>
          <kbd>Ctrl+V</kbd>
        </button>
      </div>

      <aside v-if="panel === 'workflows'" class="canvas-panel" @pointerdown.stop>
        <header class="panel-head">
          <span class="panel-title">我的画布</span>
          <span class="panel-count">{{ workflowList.length }}</span>
          <button type="button" class="icon-btn" title="新建画布" @click="startNewWorkflow">
            <i class="ri-add-line" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" title="关闭" @click="panel = null">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="panel-body">
          <div v-if="workflowList.length">
            <div
              v-for="item in workflowList"
              :key="item.id"
              class="item-row"
              :class="{ 'is-active': item.id === workflowId }"
              role="button"
              tabindex="0"
              @click="openWorkflow(item.id)"
              @keydown.enter.prevent="openWorkflow(item.id)"
            >
              <img
                v-if="item.coverUrl"
                class="item-cover"
                :src="item.coverUrl"
                alt=""
                draggable="false"
              />
              <span v-else class="item-cover item-cover--blank">
                <i class="ri-layout-4-line" aria-hidden="true" />
              </span>
              <span class="item-meta">
                <span class="item-name">{{ item.title }}</span>
                <span class="item-sub">{{ workflowNodeSummary(item) }}</span>
              </span>
              <button
                type="button"
                class="icon-btn"
                title="重命名"
                @click.stop="renameWorkflowItem(item)"
              >
                <i class="ri-edit-line" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="icon-btn icon-btn--danger"
                title="删除"
                @click.stop="deleteWorkflowItem(item)"
              >
                <i class="ri-delete-bin-6-line" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div v-else class="empty-state">
            <i class="ri-gallery-view-2" aria-hidden="true" />
            <span>还没有保存过画布</span>
          </div>

          <div v-if="publicWorkflows.length" class="panel-foot">
            <div class="hint-text">示例</div>
          </div>
          <div
            v-for="item in publicWorkflows"
            :key="item.id"
            class="item-row"
            role="button"
            tabindex="0"
            @click="openWorkflow(`public:${item.id}`)"
            @keydown.enter.prevent="openWorkflow(`public:${item.id}`)"
          >
            <img
              v-if="publicCover(item)"
              class="item-cover"
              :src="publicCover(item)"
              alt=""
              draggable="false"
            />
            <span v-else class="item-cover item-cover--blank">
              <i class="ri-layout-masonry-line" aria-hidden="true" />
            </span>
            <span class="item-meta">
              <span class="item-name">{{ item.title }}</span>
              <span class="item-sub">{{
                item.description || `${item.nodeCount ?? 0} 个节点`
              }}</span>
            </span>
            <i class="ri-arrow-right-s-line" aria-hidden="true" />
          </div>
        </div>
      </aside>

      <aside v-if="panel === 'assets'" class="canvas-panel" @pointerdown.stop>
        <header class="panel-head">
          <span class="panel-title">素材库</span>
          <span class="panel-count">{{ filteredAssets.length }}</span>
          <button
            type="button"
            class="icon-btn"
            title="上传素材"
            :disabled="uploading"
            @click="assetInputRef?.click()"
          >
            <i class="ri-upload-2-line" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" title="关闭" @click="panel = null">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="panel-tabs">
          <button
            type="button"
            class="tab-btn"
            :class="{ 'is-active': assetCategory === 'all' }"
            @click="assetCategory = 'all'"
          >
            全部
          </button>
          <button
            v-for="category in ASSET_CATEGORIES"
            :key="category.key"
            type="button"
            class="tab-btn"
            :class="{ 'is-active': assetCategory === category.key }"
            @click="assetCategory = category.key"
          >
            {{ category.label }}
          </button>
        </div>
        <div class="panel-body">
          <div v-if="filteredAssets.length" class="asset-grid">
            <div
              v-for="asset in filteredAssets"
              :key="asset.key"
              class="asset-card"
              role="button"
              tabindex="0"
              :title="asset.name"
              @click="addNodeFromAsset(asset)"
              @keydown.enter.prevent="addNodeFromAsset(asset)"
            >
              <img
                v-if="asset.type === 'image' && asset.url"
                class="asset-thumb"
                :src="asset.url"
                alt=""
                draggable="false"
              />
              <div
                v-else
                class="asset-thumb"
                :class="{
                  'asset-thumb--audio': asset.type === 'audio',
                  'asset-thumb--blank': asset.type !== 'audio',
                }"
              >
                <i :class="assetIcon(asset)" aria-hidden="true" />
              </div>
              <div class="asset-name">{{ asset.name }}</div>
              <div class="asset-actions">
                <button
                  type="button"
                  class="icon-btn icon-btn--danger"
                  title="删除素材"
                  @click.stop="deleteAssetItem(asset)"
                >
                  <i class="ri-delete-bin-6-line" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
          <div v-else class="empty-state">
            <i class="ri-image-add-line" aria-hidden="true" />
            <span>上传图片、视频或音频后会显示在这里</span>
          </div>
        </div>
        <footer class="panel-foot">
          <button
            type="button"
            class="btn btn--primary btn--block"
            :disabled="uploading"
            @click="assetInputRef?.click()"
          >
            <i class="ri-upload-cloud-2-line" aria-hidden="true" />
            {{ uploading ? '上传中…' : '上传素材' }}
          </button>
        </footer>
      </aside>

      <aside v-if="panel === 'history'" class="canvas-panel" @pointerdown.stop>
        <header class="panel-head">
          <span class="panel-title">历史记录</span>
          <button type="button" class="icon-btn" title="刷新" @click="loadHistory">
            <i class="ri-refresh-line" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" title="关闭" @click="panel = null">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="panel-body">
          <div class="hint-text">画布</div>
          <div
            v-for="item in workflowList"
            :key="item.id"
            class="item-row"
            :class="{ 'is-active': item.id === workflowId }"
            role="button"
            tabindex="0"
            @click="openWorkflow(item.id)"
            @keydown.enter.prevent="openWorkflow(item.id)"
          >
            <span class="item-cover item-cover--blank">
              <i class="ri-layout-4-line" aria-hidden="true" />
            </span>
            <span class="item-meta">
              <span class="item-name">{{ item.title }}</span>
              <span class="item-sub">{{ workflowNodeSummary(item) }}</span>
            </span>
          </div>
          <div v-if="!workflowList.length" class="empty-state">
            <i class="ri-history-line" aria-hidden="true" />
            <span>暂无画布历史</span>
          </div>

          <div class="hint-text">视频任务</div>
          <div
            v-for="task in videoTasks"
            :key="task.key"
            class="item-row"
            role="button"
            tabindex="0"
            :title="task.prompt || task.name"
            @click="addVideoTaskToCanvas(task)"
            @keydown.enter.prevent="addVideoTaskToCanvas(task)"
          >
            <span class="item-cover item-cover--blank">
              <i class="ri-video-line" aria-hidden="true" />
            </span>
            <span class="item-meta">
              <span class="item-name">{{ task.name || '视频任务' }}</span>
              <span class="item-sub">
                {{ task.createdAt ? formatTime(task.createdAt) : task.status || '已完成' }}
              </span>
            </span>
            <i class="ri-add-line" aria-hidden="true" />
          </div>
          <div v-if="!videoTasks.length" class="empty-state">
            <i class="ri-video-add-line" aria-hidden="true" />
            <span>暂无视频任务</span>
          </div>
        </div>
      </aside>

      <aside v-if="panel === 'tools'" class="canvas-panel" @pointerdown.stop>
        <header class="panel-head">
          <span class="panel-title">工具</span>
          <button type="button" class="icon-btn" title="关闭" @click="panel = null">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="panel-body">
          <button
            v-for="entry in TOOL_ENTRIES"
            :key="entry.key"
            type="button"
            class="tool-item"
            :class="{ 'is-active': activeTool === entry.key }"
            @click="selectTool(entry.key)"
          >
            <span class="tool-icon">
              <i :class="entry.icon" aria-hidden="true" />
            </span>
            <span class="item-meta">
              <span class="item-name">{{ entry.label }}</span>
              <span class="item-sub">{{ entry.desc }}</span>
            </span>
          </button>

          <template v-if="activeTool === 'image-editor'">
            <div class="form-row">
              <label class="form-label">来源图片</label>
              <select v-model="editor.nodeId" class="form-select" @change="editor.kind = 'image'">
                <option value="">选择图片节点</option>
                <option v-for="node in imageNodes" :key="node.id" :value="node.id">
                  {{ node.title }}
                </option>
              </select>
            </div>
            <img
              v-if="editorNode?.resultUrl"
              class="result-thumb"
              :src="editorNode.resultUrl"
              alt=""
            />
            <div class="form-row">
              <label class="form-label">修改描述</label>
              <textarea
                v-model="editor.prompt"
                class="form-textarea"
                placeholder="例如：换成雨天街景，保留人物姿势"
              />
            </div>
            <div class="btn-row">
              <button
                type="button"
                class="btn"
                :disabled="editor.busy || !editor.nodeId"
                @click="describeEditorSource"
              >
                <i class="ri-eye-line" aria-hidden="true" />
                读取画面
              </button>
              <button
                type="button"
                class="btn btn--primary"
                :disabled="editor.busy || !editor.nodeId"
                @click="applyImageEditor"
              >
                <i class="ri-magic-line" aria-hidden="true" />
                生成新版本
              </button>
            </div>
          </template>

          <template v-else-if="activeTool === 'video-editor'">
            <div class="form-row">
              <label class="form-label">来源视频</label>
              <select
                v-model="editor.nodeId"
                class="form-select"
                @change="openVideoEditor(editor.nodeId)"
              >
                <option value="">选择视频节点</option>
                <option v-for="node in videoNodes" :key="node.id" :value="node.id">
                  {{ node.title }}
                </option>
              </select>
            </div>
            <video
              v-if="editorNode?.resultUrl"
              class="result-thumb"
              :src="editorNode.resultUrl"
              controls
              playsinline
              preload="metadata"
            />
            <div class="form-row form-row--split">
              <div>
                <label class="form-label">开始（秒）</label>
                <input
                  v-model.number="editor.trimStart"
                  class="form-input"
                  type="number"
                  min="0"
                  step="0.1"
                />
              </div>
              <div>
                <label class="form-label">结束（秒）</label>
                <input
                  v-model.number="editor.trimEnd"
                  class="form-input"
                  type="number"
                  min="0"
                  step="0.1"
                />
              </div>
            </div>
            <button
              type="button"
              class="btn btn--primary btn--block"
              :disabled="editor.busy || !editor.nodeId"
              @click="applyVideoEditor"
            >
              <i class="ri-scissors-cut-line" aria-hidden="true" />
              裁剪视频
            </button>
          </template>

          <template v-else-if="activeTool === 'storyboard'">
            <div class="form-row">
              <label class="form-label">故事</label>
              <textarea
                v-model="storyboard.story"
                class="form-textarea"
                placeholder="写下故事梗概，或先点构思故事"
              />
            </div>
            <div class="form-row form-row--split">
              <div>
                <label class="form-label">主角</label>
                <input v-model="storyboard.character" class="form-input" placeholder="可留空" />
              </div>
              <div>
                <label class="form-label">镜头数</label>
                <input
                  v-model.number="storyboard.sceneCount"
                  class="form-input"
                  type="number"
                  min="1"
                  max="12"
                />
              </div>
            </div>
            <div class="btn-row">
              <button
                type="button"
                class="btn"
                :disabled="storyboard.busy"
                @click="runBrainstormStory"
              >
                <i class="ri-lightbulb-line" aria-hidden="true" />
                构思故事
              </button>
              <button
                type="button"
                class="btn"
                :disabled="storyboard.busy"
                @click="runStoryboardScripts"
              >
                <i class="ri-list-check-3" aria-hidden="true" />
                生成分镜
              </button>
              <button
                type="button"
                class="btn"
                :disabled="storyboard.busy || !storyboard.scripts.length"
                @click="runStoryboardComposite"
              >
                <i class="ri-layout-masonry-line" aria-hidden="true" />
                合成画面
              </button>
            </div>
            <div v-if="storyboard.scripts.length" class="form-row">
              <label class="form-label">分镜脚本</label>
              <div
                v-for="(script, index) in storyboard.scripts"
                :key="`${script.sceneNumber ?? index}-${script.prompt || script.description}`"
                class="item-row"
              >
                <span class="item-cover item-cover--blank">
                  {{ script.sceneNumber ?? index + 1 }}
                </span>
                <span class="item-meta">
                  <span class="item-name">{{ script.cameraAngle || `镜头 ${index + 1}` }}</span>
                  <span class="item-sub">{{ script.description || script.prompt }}</span>
                </span>
              </div>
            </div>
            <img
              v-if="storyboard.compositeUrl"
              class="result-thumb"
              :src="storyboard.compositeUrl"
              alt=""
            />
            <button
              type="button"
              class="btn btn--primary btn--block"
              :disabled="!storyboard.scripts.length && !storyboard.compositeUrl"
              @click="storyboardToCanvas"
            >
              <i class="ri-add-box-line" aria-hidden="true" />
              加入画布
            </button>
          </template>

          <template v-else-if="activeTool === 'camera'">
            <div class="form-row">
              <label class="form-label">来源图片</label>
              <select v-model="camera.sourceId" class="form-select">
                <option value="">自动选择</option>
                <option v-for="node in imageNodes" :key="node.id" :value="node.id">
                  {{ node.title }}
                </option>
              </select>
            </div>
            <CameraAngleFinder
              :source-url="cameraSourceUrlValue"
              :source-hint="cameraSourceHint"
              @create="createCameraNode"
            />
          </template>

          <template v-else-if="activeTool === 'local-model'">
            <div class="form-row">
              <label class="form-label">模型</label>
              <select v-model="localForm.model" class="form-select">
                <option value="">选择本地模型</option>
                <option v-for="model in localModels" :key="model.id" :value="model.id">
                  {{ model.name }}
                </option>
              </select>
            </div>
            <div class="form-row">
              <label class="form-label">提示词</label>
              <textarea
                v-model="localForm.prompt"
                class="form-textarea"
                placeholder="描述要生成的内容"
              />
            </div>
            <div class="form-row form-row--split">
              <div>
                <label class="form-label">比例</label>
                <select v-model="localForm.aspectRatio" class="form-select">
                  <option v-for="ratio in ASPECT_RATIOS" :key="ratio" :value="ratio">
                    {{ ratio }}
                  </option>
                </select>
              </div>
              <div>
                <label class="form-label">清晰度</label>
                <select v-model="localForm.resolution" class="form-select">
                  <option v-for="resolution in RESOLUTIONS" :key="resolution" :value="resolution">
                    {{ resolution }}
                  </option>
                </select>
              </div>
            </div>
            <p v-if="!localModels.length" class="hint-text">后端还没有配置本地模型。</p>
            <button
              type="button"
              class="btn btn--primary btn--block"
              :disabled="localForm.busy || !localModels.length"
              @click="runLocalModel"
            >
              <i class="ri-computer-line" aria-hidden="true" />
              调用本地模型
            </button>
          </template>
        </div>
      </aside>

      <aside v-if="chatOpen" class="canvas-panel is-chat" @pointerdown.stop>
        <header class="panel-head">
          <span class="panel-title">灵感画板</span>
          <button type="button" class="icon-btn" title="新建会话" @click="startChatSession">
            <i class="ri-add-line" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" title="关闭" @click="chatOpen = false">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="chat-sessions">
          <div
            v-for="session in chatSessions"
            :key="session.id"
            class="chat-session"
            :class="{ 'is-active': session.id === activeChatId }"
            @click="selectChatSession(session.id)"
          >
            <span class="chat-session-name">{{ session.title }}</span>
            <button
              type="button"
              class="icon-btn"
              title="删除会话"
              @click.stop="deleteChatSession(session.id)"
            >
              <i class="ri-close-line" aria-hidden="true" />
            </button>
          </div>
        </div>
        <div class="chat-messages" @dragover.prevent @drop.prevent="onChatDrop">
          <div v-if="!chatMessages.length" class="empty-state">
            <i class="ri-lightbulb-flash-line" aria-hidden="true" />
            <span>拖入画布节点，一起讨论画面和下一步生成。</span>
          </div>
          <div
            v-for="item in chatMessages"
            :key="item.id"
            class="chat-msg"
            :class="`is-${item.role}`"
          >
            <div>
              {{ item.content || (item.role === 'assistant' && chatBusy ? '正在思考…' : '') }}
            </div>
            <div v-if="item.refs?.length" class="chat-msg-refs">
              <span v-for="ref in item.refs" :key="ref.nodeId" class="chat-msg-ref">
                {{ ref.title }}
              </span>
            </div>
          </div>
        </div>
        <div class="chat-composer" @dragover.prevent @drop.prevent="onChatDrop">
          <div v-if="chatRefs.length" class="chat-refs">
            <div v-for="ref in chatRefs" :key="ref.nodeId" class="chat-ref">
              <img v-if="ref.url && ref.type !== 'Video'" :src="ref.url" alt="" />
              <span v-else class="chat-ref-icon">
                <i
                  :class="ref.type === 'Video' ? 'ri-video-line' : 'ri-image-2-line'"
                  aria-hidden="true"
                />
              </span>
              <span class="chat-ref-name">{{ ref.title }}</span>
              <button
                type="button"
                class="icon-btn"
                title="移除引用"
                @click="removeChatRef(ref.nodeId)"
              >
                <i class="ri-close-line" aria-hidden="true" />
              </button>
            </div>
          </div>
          <div v-if="chatDraggableNodes.length" class="chat-nodes">
            <div
              v-for="node in chatDraggableNodes"
              :key="node.id"
              class="chat-node-chip"
              draggable="true"
              :title="node.title"
              @dragstart="onChatNodeDragStart(node, $event)"
              @click="addChatRef(node)"
            >
              <img v-if="node.type !== 'Video' && node.resultUrl" :src="node.resultUrl" alt="" />
              <i v-else class="ri-video-line" aria-hidden="true" />
            </div>
          </div>
          <div class="chat-input-row">
            <textarea
              v-model="chatInput"
              class="chat-input"
              placeholder="说说你想怎么改，或把节点拖进来…"
              @keydown.enter.exact.prevent="sendChat"
            />
            <button
              type="button"
              class="chat-send"
              title="发送"
              :disabled="chatBusy || !chatInput.trim()"
              @click="sendChat"
            >
              <i class="ri-arrow-up-line" aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      <div class="canvas-zoombar" @pointerdown.stop>
        <button type="button" class="tb-icon-btn" title="缩小" @click="zoomAt(viewport.zoom / 1.2)">
          <i class="ri-subtract-line" aria-hidden="true" />
        </button>
        <input
          v-model.number="zoomPercent"
          class="zoom-range"
          type="range"
          :min="MIN_ZOOM"
          :max="MAX_ZOOM"
          step="1"
        />
        <button type="button" class="tb-icon-btn" title="放大" @click="zoomAt(viewport.zoom * 1.2)">
          <i class="ri-add-line" aria-hidden="true" />
        </button>
        <span class="zoom-value">{{ zoomPercent }}%</span>
        <button type="button" class="tb-icon-btn" title="适应视口" @click="fitToViewport">
          <i class="ri-focus-3-line" aria-hidden="true" />
        </button>
      </div>
    </main>

    <div v-if="preview.open" class="modal-mask" @click.self="preview.open = false">
      <div class="modal">
        <header class="modal-head">
          <span class="modal-title">预览</span>
          <button type="button" class="icon-btn" title="关闭" @click="preview.open = false">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="modal-body">
          <video
            v-if="preview.kind === 'video'"
            class="preview-media"
            :src="preview.url"
            controls
            autoplay
            playsinline
          />
          <img v-else class="preview-media" :src="preview.url" alt="" />
        </div>
      </div>
    </div>

    <div v-if="editor.open" class="modal-mask" @click.self="editor.open = false">
      <div class="modal">
        <header class="modal-head">
          <span class="modal-title">
            {{ editor.kind === 'video' ? '视频编辑器' : '图像编辑器' }}
          </span>
          <button type="button" class="icon-btn" title="关闭" @click="editor.open = false">
            <i class="ri-close-line" aria-hidden="true" />
          </button>
        </header>
        <div class="modal-body">
          <template v-if="editor.kind === 'video'">
            <video
              v-if="editorNode?.resultUrl"
              class="preview-media"
              :src="editorNode.resultUrl"
              controls
              playsinline
            />
            <div class="trim-track">
              <div class="form-row">
                <label class="form-label">开始（秒）</label>
                <input
                  v-model.number="editor.trimStart"
                  class="form-input"
                  type="number"
                  min="0"
                  step="0.1"
                />
              </div>
              <div class="form-row">
                <label class="form-label">结束（秒）</label>
                <input
                  v-model.number="editor.trimEnd"
                  class="form-input"
                  type="number"
                  min="0"
                  step="0.1"
                />
              </div>
            </div>
          </template>
          <template v-else>
            <img
              v-if="editorNode?.resultUrl"
              class="preview-media"
              :src="editorNode.resultUrl"
              alt=""
            />
            <div class="form-row">
              <label class="form-label">修改描述</label>
              <textarea
                v-model="editor.prompt"
                class="form-textarea"
                placeholder="描述想怎么改这张图"
              />
            </div>
          </template>
        </div>
        <footer class="modal-foot">
          <button type="button" class="btn" @click="editor.open = false">取消</button>
          <button
            v-if="editor.kind === 'image'"
            type="button"
            class="btn"
            :disabled="editor.busy || !editor.nodeId"
            @click="describeEditorSource"
          >
            <i class="ri-eye-line" aria-hidden="true" />
            读取画面
          </button>
          <button
            type="button"
            class="btn btn--primary"
            :disabled="editor.busy || !editor.nodeId"
            @click="editor.kind === 'video' ? applyVideoEditor() : applyImageEditor()"
          >
            <i
              :class="editor.kind === 'video' ? 'ri-scissors-cut-line' : 'ri-magic-line'"
              aria-hidden="true"
            />
            {{ editor.kind === 'video' ? '裁剪' : '生成' }}
          </button>
        </footer>
      </div>
    </div>

    <input
      ref="nodeInputRef"
      type="file"
      accept="image/*,video/*"
      style="display: none"
      @change="onNodeFileChange"
    />
    <input
      ref="canvasUploadInputRef"
      type="file"
      accept="image/*,video/*"
      multiple
      style="display: none"
      @change="onCanvasUploadFiles"
    />
    <input
      ref="assetInputRef"
      type="file"
      accept="image/*,video/*,audio/*"
      multiple
      style="display: none"
      @change="onAssetFiles"
    />
  </section>
</template>
