<script setup lang="ts">
import './video-generation.css'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { useMessage } from '@/composables/useMessage'
import { useLoginGate } from '@/composables/useLoginGate'
import { useAccountUsageSummary } from '@/composables/useAccountUsageSummary'
import { useAuthStore } from '@/stores/auth'
import { authHeaders } from '@/api/backend'
import {
  deleteVideoTask,
  fetchVideoModelFamilies,
  fetchVideoTask,
  fetchVideoTasks,
  submitVideoGeneration,
  uploadVideoReference,
  type VideoGenerationPayload,
  type VideoModel,
  type VideoModelFamily,
  type VideoMode,
  type VideoTask,
} from '@/api/video'
import ModelRail from './components/ModelRail.vue'
import PromptDock from './components/PromptDock.vue'
import VideoGallery from './components/VideoGallery.vue'
import VideoPreviewModal from './components/VideoPreviewModal.vue'
import VideoDetailModal from './components/VideoDetailModal.vue'
import VideoConfirmDialog from './components/VideoConfirmDialog.vue'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import {
  emphasizeReferenceMentions,
  shiftReferenceMentionsAfterRemoval,
  stripReferenceMentionLegend,
} from '@/utils/referenceMention'
import {
  DEFAULT_CAPABILITIES,
  isTerminal,
  normalizeResolution,
  resolveCardModelLabel,
  resolveSupportedOption,
  toCardItem,
  type GalleryCounts,
  type GalleryFilter,
  type VideoCardItem,
} from './types'

const message = useMessage()
const auth = useAuthStore()
const { requireLogin } = useLoginGate()
/** 失败退款后要立刻反映到侧栏余额，因此复用共享的余额快照 */
const { load: loadAccountUsage } = useAccountUsageSummary()

/** 轮询节奏，与前端文档约定的 5 秒一致 */
const POLL_INTERVAL_MS = 5000
/** 单任务最长轮询时间：8 分钟（与后端 app.video.task-timeout 对齐） */
const POLL_TIMEOUT_MS = 8 * 60 * 1000
/** 连续失败多少次后放弃轮询 */
const MAX_POLL_FAILURES = 10
/** 后端 VideoGenerationRequest.prompt 的 @Size(max = 4000) */
const PROMPT_MAX_LENGTH = 4000

const prompt = ref('')
const families = ref<VideoModelFamily[]>([])
const models = ref<VideoModel[]>([])
const modelsLoading = ref(false)
const selectedFamilyKey = ref('all')
const selectedModelKey = ref('')
const mode = ref<VideoMode>('text2video')
const aspectRatio = ref('16:9')
/** 与 HTML 默认选中一致：1080p Full HD */
const resolution = ref('1080p')
const duration = ref(5)
const referenceUrl = ref('')
const referenceFileId = ref<number | null>(null)
const lastFrameUrl = ref('')
const lastFrameFileId = ref<number | null>(null)
/** reference2video：多张参考图（主体/风格，不锁首帧） */
const referenceItems = ref<Array<{ fileId: number; url: string }>>([])
const uploading = ref(false)
const submitting = ref(false)

const cards = ref<VideoCardItem[]>([])

/**
 * 作品库筛选。分类定义见 types.ts 的 GalleryFilter：busy 覆盖 queued + running，
 * failed 覆盖 failed + cancelled（取消的记录同样需要清理入口）。
 */
const filter = ref<GalleryFilter>('all')
const keyword = ref('')

const counts = computed<GalleryCounts>(() => ({
  all: cards.value.length,
  succeeded: cards.value.filter((item) => item.status === 'succeeded').length,
  busy: cards.value.filter((item) => item.status === 'queued' || item.status === 'running').length,
  failed: cards.value.filter((item) => item.status === 'failed' || item.status === 'cancelled')
    .length,
}))

/** 纯前端过滤：数据量是「最近 30 条」，没有分页压力，不必再打接口 */
const filteredCards = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return cards.value.filter((item) => {
    if (filter.value === 'succeeded' && item.status !== 'succeeded') return false
    if (filter.value === 'busy' && item.status !== 'queued' && item.status !== 'running') {
      return false
    }
    if (filter.value === 'failed' && item.status !== 'failed' && item.status !== 'cancelled') {
      return false
    }
    if (!query) return true
    return `${item.prompt} ${item.modelLabel}`.toLowerCase().includes(query)
  })
})

/** 放大预览：地址是卡片用 fetch 换来的 blob 地址，直接复用 */
const previewItem = ref<VideoCardItem | null>(null)
const previewUrl = ref('')
/** 作品详情：提示词 / 首尾帧 */
const detailItem = ref<VideoCardItem | null>(null)

function openPreview(item: VideoCardItem, url: string) {
  previewUrl.value = url
  previewItem.value = item
}

function closePreview() {
  previewItem.value = null
  previewUrl.value = ''
}

function openDetail(item: VideoCardItem) {
  detailItem.value = item
}

function closeDetail() {
  detailItem.value = null
}

type ConfirmKind = 'delete-one' | 'clear-failed'

interface ConfirmState {
  open: boolean
  kind: ConfirmKind | null
  message: string
  confirmText: string
  item: VideoCardItem | null
  targets: VideoCardItem[]
  deleting: boolean
}

const confirmState = reactive<ConfirmState>({
  open: false,
  kind: null,
  message: '',
  confirmText: '删除',
  item: null,
  targets: [],
  deleting: false,
})

function closeConfirm() {
  if (confirmState.deleting) return
  confirmState.open = false
  confirmState.kind = null
  confirmState.item = null
  confirmState.targets = []
}

function askDeleteOne(item: VideoCardItem) {
  confirmState.kind = 'delete-one'
  confirmState.item = item
  confirmState.targets = []
  confirmState.message = '确认删除这个视频？'
  confirmState.confirmText = '删除'
  confirmState.open = true
}

function askClearFailed(targets: VideoCardItem[]) {
  confirmState.kind = 'clear-failed'
  confirmState.item = null
  confirmState.targets = targets
  confirmState.message = `确认删除这 ${targets.length} 条失败记录？`
  confirmState.confirmText = '删除'
  confirmState.open = true
}

const pollers = reactive<
  Record<string, { startedAt: number; failures: number; inFlight: boolean }>
>({})
let timer: number | undefined
let disposed = false
/** 避免登录态 watch 与 onMounted 并发重复拉历史 */
let historyBootstrapped = false
/** 模型目录就绪后再响应登录态变化，避免 watch 抢在 loadModels 前拉历史 */
let pageReady = false

const selectedModel = computed(() =>
  models.value.find((model) => model.modelKey === selectedModelKey.value),
)

/** 按任务 modelKey 查目录展示名；轮询时绝不使用当前轨选中模型 */
function catalogModelName(modelKey: string | null | undefined): string {
  if (!modelKey) return ''
  return models.value.find((model) => model.modelKey === modelKey)?.modelName || ''
}

function cardFromTask(task: VideoTask, preferredLabel?: string | null): VideoCardItem {
  const existing = cards.value.find((card) => card.taskId === task.taskId)
  const label = resolveCardModelLabel({
    modelKey: task.model,
    catalogName: catalogModelName(task.model),
    preferred: preferredLabel || existing?.modelLabel || '',
  })
  // 任务里存的是带「[参考图索引]」说明的完整提示词（提交时追加的），
  // 卡片、详情、复制都只该显示用户自己写的那段，否则看起来像我们往他的文案里塞了东西。
  return toCardItem({ ...task, prompt: stripReferenceMentionLegend(task.prompt || '') }, label)
}

/**
 * 当前模型声明的能力。没有声明时退回默认值——早先注册的模型没有
 * capabilities_json，不能因此让页面不可用。
 */
const capabilities = computed(() => ({
  ...DEFAULT_CAPABILITIES,
  ...(selectedModel.value?.capabilities ?? {}),
}))

const availableModes = computed<VideoMode[]>(() => {
  const declared = capabilities.value.modes?.filter(Boolean) ?? []
  return declared.length ? declared : DEFAULT_CAPABILITIES.modes
})

/** 参考图模式上限；管理端未配或配成 0/非法时，参考图模式至少按 4 张放开 */
const maxReferenceImages = computed(() => {
  const declared = Number(capabilities.value.maxReferenceImages)
  if (Number.isFinite(declared) && declared > 0) return declared
  // 进了 reference2video 却没配上限时，不要卡成 1，否则传一张就像「传不了多张」
  if (mode.value === 'reference2video') return 4
  return DEFAULT_CAPABILITIES.maxReferenceImages
})

const referencePreviewUrls = computed(() => referenceItems.value.map((item) => item.url))

const aspectRatios = computed(() =>
  ensureCurrent(capabilities.value.aspectRatios, aspectRatio.value),
)
const resolutions = computed(() => ensureCurrent(capabilities.value.resolutions, resolution.value))
const durations = computed(() => ensureCurrent(capabilities.value.durations, duration.value))

/** 保证当前选中的值出现在候选里，否则下拉会显示一个点不回去的旧值 */
function ensureCurrent<T>(options: T[] | undefined, current: T): T[] {
  const list = options?.length ? [...options] : []
  if (!list.includes(current)) list.unshift(current)
  return list
}

/** 换模型时把模式与参数收敛到新模型支持的范围内 */
function applyModelDefaults() {
  const modes = availableModes.value
  if (!modes.includes(mode.value)) {
    mode.value = modes[0] ?? 'text2video'
  }
  aspectRatio.value = resolveSupportedOption(
    aspectRatio.value,
    capabilities.value.aspectRatios,
    DEFAULT_CAPABILITIES.aspectRatios,
  )
  resolution.value = resolveSupportedOption(
    resolution.value,
    capabilities.value.resolutions,
    DEFAULT_CAPABILITIES.resolutions,
  )
  duration.value = resolveSupportedOption(
    duration.value,
    capabilities.value.durations,
    DEFAULT_CAPABILITIES.durations,
  )
  if (mode.value === 'text2video') {
    clearReference('first')
    clearReference('last')
    clearReferenceItems()
  } else if (mode.value === 'image2video') {
    clearReference('last')
    clearReferenceItems()
  } else if (mode.value === 'first-last-frame') {
    clearReferenceItems()
  } else if (mode.value === 'reference2video') {
    clearReference('first')
    clearReference('last')
  }
}

watch(selectedModelKey, applyModelDefaults)

function upsertCard(item: VideoCardItem) {
  const index = cards.value.findIndex((card) => card.taskId === item.taskId)
  if (index >= 0) {
    cards.value[index] = item
  } else {
    cards.value.unshift(item)
  }
}

function removeCard(taskId: string) {
  cards.value = cards.value.filter((card) => card.taskId !== taskId)
  delete pollers[taskId]
}

async function loadModels() {
  modelsLoading.value = true
  try {
    const nextFamilies = await fetchVideoModelFamilies({ force: true })
    families.value = nextFamilies
    models.value = nextFamilies.flatMap((family) => family.models)

    if (
      selectedModelKey.value &&
      !models.value.some((model) => model.modelKey === selectedModelKey.value)
    ) {
      selectedModelKey.value = ''
    }

    // 有上次选中的模型时，反查其厂商；否则默认「全部」+ 第一个模型
    if (selectedModelKey.value) {
      const owned = models.value.find((model) => model.modelKey === selectedModelKey.value)
      if (owned?.familyKey) selectedFamilyKey.value = owned.familyKey
    } else {
      selectedFamilyKey.value = 'all'
      const firstModel = models.value[0]
      if (firstModel) selectedModelKey.value = firstModel.modelKey
    }
    applyModelDefaults()
  } catch (error) {
    message.error(toUserMessage(error, 'generate'))
  } finally {
    modelsLoading.value = false
  }
}

async function loadHistory() {
  try {
    const tasks = await fetchVideoTasks(0, 30)
    cards.value = tasks.map((task) => cardFromTask(task))
    for (const card of cards.value) {
      if (!isTerminal(card.status)) {
        pollers[card.taskId] = { startedAt: Date.now(), failures: 0, inFlight: false }
      }
    }
  } catch (error) {
    // 历史为空或后端尚未部署时不要打扰用户，生成入口仍然可用。
    console.warn('视频任务历史加载失败：', error)
  }
}

function startPollingTimer() {
  if (disposed || timer) return
  timer = window.setInterval(tick, POLL_INTERVAL_MS)
}

async function bootstrapLoggedInSession() {
  if (disposed || !auth.isLoggedIn || historyBootstrapped) return
  historyBootstrapped = true
  await loadHistory()
  startPollingTimer()
}

/**
 * 同款 / 重试时把鉴权附件地址换成本地 blob，避免 PromptDock 里 <img src> 401。
 * 提交仍用 fileId，预览失败时退回原 URL（可能碎图，但不挡提交）。
 */
async function materializePreview(url: string): Promise<string> {
  const source = resolveMediaUrl(url)
  if (!source) return ''
  if (source.startsWith('blob:')) return source
  try {
    const response = await fetch(source, { headers: authHeaders() })
    if (!response.ok) return source
    const blob = await response.blob()
    return URL.createObjectURL(blob)
  } catch {
    return source
  }
}

/**
 * 参考图预览必须用本地 blob。
 * 上传接口返回的是 `/api/v1/files/{id}/content`，要 Bearer 才能读；
 * 直接塞进 <img src> 会 401，页面上看起来就是「碎图」。
 * 提交仍用 fileId；预览只负责展示，与鉴权附件地址脱钩。
 */
async function uploadReference(file: File, slot: 'first' | 'last') {
  if (!requireLogin()) return
  uploading.value = true
  const localPreview = URL.createObjectURL(file)
  try {
    const uploaded = await uploadVideoReference(file)
    if (slot === 'first') {
      revokePreviewUrl(referenceUrl.value)
      referenceFileId.value = uploaded.fileId
      referenceUrl.value = localPreview
    } else {
      revokePreviewUrl(lastFrameUrl.value)
      lastFrameFileId.value = uploaded.fileId
      lastFrameUrl.value = localPreview
    }
  } catch (error) {
    URL.revokeObjectURL(localPreview)
    message.error(toUserMessage(error, 'upload'))
  } finally {
    uploading.value = false
  }
}

async function uploadReferenceItems(files: File[]) {
  if (!requireLogin() || !files.length) return
  const limit = Math.max(1, maxReferenceImages.value)
  const room = limit - referenceItems.value.length
  if (room <= 0) {
    message.warning(`最多添加 ${limit} 张参考图`)
    return
  }
  const batch = files.slice(0, room)
  uploading.value = true
  let added = 0
  try {
    for (const file of batch) {
      const localPreview = URL.createObjectURL(file)
      try {
        const uploaded = await uploadVideoReference(file)
        referenceItems.value.push({ fileId: uploaded.fileId, url: localPreview })
        added += 1
      } catch (error) {
        URL.revokeObjectURL(localPreview)
        message.error(toUserMessage(error, 'upload'))
        break
      }
    }
    if (added > 0 && files.length > room) {
      message.info(`最多 ${limit} 张，已添加 ${added} 张`)
    }
  } finally {
    uploading.value = false
  }
}

function revokePreviewUrl(url: string) {
  if (url.startsWith('blob:')) URL.revokeObjectURL(url)
}

function clearReference(slot: 'first' | 'last') {
  if (slot === 'first') {
    revokePreviewUrl(referenceUrl.value)
    referenceFileId.value = null
    referenceUrl.value = ''
  } else {
    revokePreviewUrl(lastFrameUrl.value)
    lastFrameFileId.value = null
    lastFrameUrl.value = ''
  }
}

function clearReferenceItems() {
  for (const item of referenceItems.value) {
    revokePreviewUrl(item.url)
  }
  referenceItems.value = []
}

function removeReferenceItem(index: number) {
  const item = referenceItems.value[index]
  if (!item) return
  revokePreviewUrl(item.url)
  referenceItems.value.splice(index, 1)
  // 删掉中间那张后，后面的图整体前移一位；提示词里的编号得跟着改，
  // 否则 @参考图2 会悄悄指到删完之后的新第 2 张图上，用户看不出来。
  prompt.value = shiftReferenceMentionsAfterRemoval(prompt.value, index + 1)
}

function selectMode(next: VideoMode) {
  mode.value = next
  if (next === 'text2video') {
    clearReference('first')
    clearReference('last')
    clearReferenceItems()
  } else if (next === 'image2video') {
    clearReference('last')
    clearReferenceItems()
  } else if (next === 'first-last-frame') {
    clearReferenceItems()
  } else if (next === 'reference2video') {
    clearReference('first')
    clearReference('last')
  }
}

async function handleGenerate() {
  if (!requireLogin()) return
  const text = prompt.value.trim()
  if (!text) {
    message.warning('请先填写提示词')
    return
  }
  if (mode.value === 'image2video' && !referenceFileId.value) {
    message.warning('请先上传首帧图片')
    return
  }
  // 首尾帧：首帧/尾帧各自可选，但至少一张；只填首帧≈图生，只填尾帧≈钉尾帧
  if (mode.value === 'first-last-frame' && !referenceFileId.value && !lastFrameFileId.value) {
    message.warning('请至少上传首帧或尾帧其中一张')
    return
  }
  if (mode.value === 'reference2video' && !referenceItems.value.length) {
    message.warning('请先上传至少一张参考图')
    return
  }
  if (!selectedModel.value) {
    message.warning(models.value.length ? '请先选择视频模型' : '暂无可用模型')
    return
  }

  const isReferenceMode = mode.value === 'reference2video'
  /**
   * 「@参考图2」这个写法只在我们自己的界面里有意义：上游拿到的是提示词 + 参考图数组，
   * 并不知道 2 对应第几张。所以提交前补一段索引说明把编号钉死，与画布走同一套规则
   * （见 mention.ts 的 emphasizeReferenceMentions）。说明是追加的，正文一个字不动。
   */
  const submissionPrompt = isReferenceMode
    ? emphasizeReferenceMentions(text, referenceItems.value.length)
    : text
  // 后端 @Size(max = 4000)：说明追加后超限就直接拦下，别让用户等到接口 400 才知道
  if (submissionPrompt.length > PROMPT_MAX_LENGTH) {
    message.warning(
      `提示词加上参考图索引说明后超过 ${PROMPT_MAX_LENGTH} 字上限，请精简提示词后再提交`,
    )
    return
  }

  const payload: VideoGenerationPayload = {
    prompt: submissionPrompt,
    model: selectedModel.value.modelKey,
    mode: mode.value,
    aspectRatio: aspectRatio.value,
    resolution: normalizeResolution(resolution.value),
    duration: duration.value,
    referenceFileId: isReferenceMode ? null : referenceFileId.value,
    lastFrameFileId: mode.value === 'first-last-frame' ? lastFrameFileId.value : null,
    referenceFileIds: isReferenceMode
      ? referenceItems.value.map((item) => item.fileId)
      : null,
  }

  submitting.value = true
  try {
    const task = await submitVideoGeneration(payload)
    upsertCard(cardFromTask(task, selectedModel.value?.modelName))
    pollers[task.taskId] = { startedAt: Date.now(), failures: 0, inFlight: false }
    message.success('任务已提交，正在生成')
    // 提交即预扣额度，侧栏不该等 3 分钟的快照 TTL 才变
    void loadAccountUsage(auth.user?.id, true)
  } catch (error) {
    message.error(toUserFacingError(error, '提交失败，请稍后重试'))
  } finally {
    submitting.value = false
  }
}

/**
 * 任务失败时的主动提示。
 *
 * <p>失败本身卡片上会写，用户真正缺的信息是「钱去哪了」：视频是预扣额度，
 * 上游判定失败后会写一条退款流水，但页面此前一声不响，看起来就是扣了钱没出片。
 * 所以这里点明已退回，并强刷余额快照（它有 60 秒缓存，不刷侧栏还停在扣费后的数字）。</p>
 */
function notifyTaskFailed(task: VideoTask) {
  const reason = toUserFacingError(task.errorMessage, '生成失败，请稍后重试')
  message.warning(`视频生成失败：${reason}。本次预扣已自动退回余额`, 6000)
  void loadAccountUsage(auth.user?.id, true)
}

async function pollOnce(taskId: string) {
  const state = pollers[taskId]
  if (!state || state.inFlight) return

  if (Date.now() - state.startedAt > POLL_TIMEOUT_MS) {
    message.warning('任务查询超时，请稍后在作品中刷新')
    delete pollers[taskId]
    return
  }

  state.inFlight = true
  try {
    const task = await fetchVideoTask(taskId)
    // 取消 / 卸载 / 超时清掉 poller 后，迟到的响应不得写回卡片（BUG-2 / BUG-6）
    if (disposed || !pollers[taskId]) return
    state.failures = 0
    // 记下轮询前的状态：只有「生成中 → 失败」这一次迁移值得打断用户，
    // 历史里本来就失败的任务不该在打开页面时再弹一遍。
    const previousStatus = cards.value.find((card) => card.taskId === task.taskId)?.status
    upsertCard(cardFromTask(task))
    if (isTerminal(task.status)) {
      delete pollers[taskId]
      if (task.status === 'failed' && previousStatus !== 'failed') {
        notifyTaskFailed(task)
      } else if (task.status === 'succeeded' && previousStatus !== 'succeeded') {
        // 成功后上游会按实际用量结算差额，余额可能再动一次
        void loadAccountUsage(auth.user?.id, true)
      }
    }
  } catch (error) {
    if (disposed || !pollers[taskId]) return
    state.failures += 1
    if (state.failures >= MAX_POLL_FAILURES) {
      message.error('状态查询持续失败，请稍后刷新页面')
      delete pollers[taskId]
      return
    }
    console.warn('轮询视频任务失败：', error)
  } finally {
    if (pollers[taskId]) pollers[taskId].inFlight = false
  }
}

function tick() {
  if (disposed) return
  for (const taskId of Object.keys(pollers)) {
    void pollOnce(taskId)
  }
}

function copyPrompt(item: VideoCardItem) {
  if (!item.prompt) return
  void navigator.clipboard
    ?.writeText(item.prompt)
    .then(() => message.success('提示词已复制'))
    .catch(() => message.warning('复制失败，请手动选择文本'))
}

/**
 * 同款创作：只回填左侧表单，不自动提交，由用户确认后再点生成。
 *
 * 回填策略（后台改过能力时的降级）：
 * 1. 提示词始终回填
 * 2. 原模型仍在目录 → 选中它；已下架 → 留在当前模型
 * 3. 比例 / 分辨率 / 时长按当前模型能力收敛
 * 4. 原 mode（图生 / 首尾帧）当前模型仍支持 → 回填模式 + 参考图
 *    不再支持 → 不回填图，只留提示词与可用参数，并 toast 说明
 */
async function retry(item: VideoCardItem) {
  if (!requireLogin()) return

  // 同款创作只回填用户自己写的那段：历史任务里存着提交时追加的索引说明，带回来会越滚越长
  prompt.value = stripReferenceMentionLegend(item.prompt)

  const modelStillAvailable = Boolean(
    item.modelKey && models.value.some((model) => model.modelKey === item.modelKey),
  )
  if (modelStillAvailable && item.modelKey) {
    selectedModelKey.value = item.modelKey
    await nextTick()
  }

  if (item.aspectRatio) {
    aspectRatio.value = resolveSupportedOption(
      item.aspectRatio,
      capabilities.value.aspectRatios,
      DEFAULT_CAPABILITIES.aspectRatios,
    )
  }
  if (item.resolution) {
    resolution.value = resolveSupportedOption(
      item.resolution,
      capabilities.value.resolutions,
      DEFAULT_CAPABILITIES.resolutions,
    )
  }
  if (item.duration != null) {
    duration.value = resolveSupportedOption(
      item.duration,
      capabilities.value.durations,
      DEFAULT_CAPABILITIES.durations,
    )
  }

  const wantedMode = item.mode
  const modeSupported = Boolean(wantedMode && availableModes.value.includes(wantedMode))

  clearReference('first')
  clearReference('last')
  clearReferenceItems()

  if (modeSupported && wantedMode) {
    mode.value = wantedMode
    if (wantedMode === 'reference2video') {
      const ids = item.referenceFileIds?.length
        ? item.referenceFileIds
        : item.referenceFileId
          ? [item.referenceFileId]
          : []
      const urls = item.referenceUrls?.length
        ? item.referenceUrls
        : item.referenceUrl
          ? [item.referenceUrl]
          : []
      const restored: Array<{ fileId: number; url: string }> = []
      for (let i = 0; i < ids.length; i += 1) {
        const fileId = ids[i]
        const source = urls[i] || ''
        if (!fileId) continue
        restored.push({
          fileId,
          url: source ? await materializePreview(source) : '',
        })
      }
      referenceItems.value = restored
    } else if (wantedMode !== 'text2video') {
      referenceFileId.value = item.referenceFileId
      lastFrameFileId.value = wantedMode === 'first-last-frame' ? item.lastFrameFileId : null
      if (item.referenceUrl) {
        referenceUrl.value = await materializePreview(item.referenceUrl)
      }
      if (wantedMode === 'first-last-frame' && item.lastFrameUrl) {
        lastFrameUrl.value = await materializePreview(item.lastFrameUrl)
      }
    }
  }

  if (detailItem.value?.taskId === item.taskId) closeDetail()
}

function removeItem(item: VideoCardItem) {
  if (!requireLogin()) return
  askDeleteOne(item)
}

async function performDeleteOne(item: VideoCardItem) {
  try {
    await deleteVideoTask(item.taskId)
  } catch (error) {
    message.error(toUserMessage(error, 'delete'))
    return false
  }
  removeCard(item.taskId)
  if (previewItem.value?.taskId === item.taskId) closePreview()
  if (detailItem.value?.taskId === item.taskId) closeDetail()
  message.success('作品已删除')
  return true
}

/** 灵感预设：只是把文案填进输入框，用户仍可自由改写 */
function applyPreset(text: string) {
  prompt.value = text
}

/**
 * 批量清理失败记录。逐条调用而不是新增批量接口：后端的删除是按任务维度的，
 * 单条失败不能让整批中断，否则用户点了「清理」却只删掉一半会更困惑。
 */
function clearFailed() {
  if (!requireLogin()) return
  const targets = cards.value.filter(
    (item) => item.status === 'failed' || item.status === 'cancelled',
  )
  if (!targets.length) {
    message.warning('没有可清理的失败记录')
    return
  }
  askClearFailed(targets)
}

async function performClearFailed(targets: VideoCardItem[]) {
  let removed = 0
  for (const item of targets) {
    try {
      await deleteVideoTask(item.taskId)
      removeCard(item.taskId)
      if (previewItem.value?.taskId === item.taskId) closePreview()
      if (detailItem.value?.taskId === item.taskId) closeDetail()
      removed += 1
    } catch {
      // 单条失败继续下一条，最后统一汇报数量
    }
  }
  if (removed === targets.length) {
    message.success(`已删除 ${removed} 条记录`)
  } else {
    message.warning(`已删除 ${removed} 条，${targets.length - removed} 条删除失败`)
  }
}

async function onConfirmDelete() {
  if (confirmState.deleting) return
  confirmState.deleting = true
  try {
    if (confirmState.kind === 'delete-one' && confirmState.item) {
      await performDeleteOne(confirmState.item)
    } else if (confirmState.kind === 'clear-failed') {
      await performClearFailed(confirmState.targets)
    }
  } finally {
    confirmState.deleting = false
    confirmState.open = false
    confirmState.kind = null
    confirmState.item = null
    confirmState.targets = []
  }
}

function onCancelled(item: VideoCardItem) {
  // 卡片自己负责调用取消接口；这里只把本地状态立刻反映到 UI，不等下一次轮询。
  // 同步删掉 poller，使进行中的 pollOnce 在 await 后放弃写回（BUG-2）。
  const existing = cards.value.find((card) => card.taskId === item.taskId)
  if (existing) {
    existing.status = 'cancelled'
    existing.canRetry = true
    existing.canDelete = true
  }
  delete pollers[item.taskId]
}

watch(
  () => auth.isLoggedIn,
  (loggedIn) => {
    if (!pageReady || disposed) return
    if (loggedIn) {
      void bootstrapLoggedInSession()
      return
    }
    // 退出登录：停轮询，避免继续打需鉴权接口
    historyBootstrapped = false
    if (timer) {
      window.clearInterval(timer)
      timer = undefined
    }
    for (const taskId of Object.keys(pollers)) delete pollers[taskId]
  },
)

onMounted(async () => {
  await auth.ensurePublicSession()
  await loadModels()
  pageReady = true
  if (auth.isLoggedIn) {
    await bootstrapLoggedInSession()
  }
})

onBeforeUnmount(() => {
  disposed = true
  pageReady = false
  if (timer) window.clearInterval(timer)
  timer = undefined
  clearReference('first')
  clearReference('last')
  clearReferenceItems()
})
</script>

<template>
  <div class="smart-video-page">
    <div class="video-layout">
      <!-- 左侧：模型 + 创作参数（对齐 HTML aside 420px） -->
      <aside class="video-aside">
        <ModelRail
          :families="families"
          :models="models"
          :selected-family-key="selectedFamilyKey"
          :selected-key="selectedModelKey"
          :loading="modelsLoading"
          @update:selected-family-key="selectedFamilyKey = $event"
          @select="selectedModelKey = $event"
        />

        <PromptDock
          v-model:prompt="prompt"
          :modes="availableModes"
          :mode="mode"
          :aspect-ratios="aspectRatios"
          :aspect-ratio="aspectRatio"
          :resolutions="resolutions"
          :resolution="resolution"
          :durations="durations"
          :duration="duration"
          :reference-url="referenceUrl"
          :last-frame-url="lastFrameUrl"
          :reference-urls="referencePreviewUrls"
          :max-reference-images="maxReferenceImages"
          :generating="submitting"
          :uploading="uploading"
          @generate="handleGenerate"
          @apply-preset="applyPreset"
          @upload="uploadReference"
          @clear-reference="clearReference"
          @upload-refs="uploadReferenceItems"
          @remove-ref="removeReferenceItem"
          @select-mode="selectMode"
          @update:aspect-ratio="aspectRatio = $event"
          @update:resolution="resolution = $event"
          @update:duration="duration = $event"
        />
      </aside>

      <!-- 右侧：筛选 + 作品网格 -->
      <VideoGallery
        :items="filteredCards"
        :counts="counts"
        :filter="filter"
        :keyword="keyword"
        @update:filter="filter = $event"
        @update:keyword="keyword = $event"
        @clear-failed="clearFailed"
        @copy="copyPrompt"
        @retry="retry"
        @cancel="onCancelled"
        @remove="removeItem"
        @preview="openPreview"
        @detail="openDetail"
      />
    </div>

    <VideoPreviewModal
      :item="previewItem"
      :url="previewUrl"
      @close="closePreview"
      @copy="copyPrompt"
    />
    <VideoDetailModal
      :item="detailItem"
      @close="closeDetail"
      @copy="copyPrompt"
      @retry="retry"
      @remove="removeItem"
    />
    <VideoConfirmDialog
      :open="confirmState.open"
      :message="confirmState.message"
      :confirm-text="confirmState.deleting ? '删除中…' : confirmState.confirmText"
      :busy="confirmState.deleting"
      @confirm="onConfirmDelete"
      @cancel="closeConfirm"
    />
  </div>
</template>
