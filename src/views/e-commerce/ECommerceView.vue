<script setup lang="ts">
/**
 * 电商工具工作台（`/e-commerce`）
 * =================================
 *
 * 布局对齐参考站：左侧工具目录（可折叠分类）+ 中间「操作面板 / 结果预览」+
 * 右侧生成历史与帮助。整页不滚动，各栏独立滚动。
 *
 * 数据来源已收口到 `useCommerceCatalog`：现在读前端静态目录，接入后端的
 * 「AI电商类」分类接口时只改那一个文件。
 */
import {
  computed,
  onBeforeUnmount,
  onMounted,
  ref,
  watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { SHOW_POINTS } from '@/utils/billing'
import { Download,
  ZoomIn } from '@element-plus/icons-vue'
import {
  FORM_UPLOAD_ROLES,
  missingRequiredCommerceFields,
  ROLE_LABELS,
  type CommerceFieldSchema,
  type CommerceGalleryItem,
  type CommerceTool,
  type UploadRole,
  } from './data'
import { useCommerceCatalog } from './useCommerceCatalog'
import CommerceIcon from './CommerceIcon.vue'
import {
  formatHistoryTime,
  useCommerceHistory,
  type CommerceHistoryItem,
  } from './useCommerceHistory'
import { streamComposeTool } from '@/api/eCommerce'
import { fetchImageWorks, type ImageWorkItem } from '@/api/imageWorks'
import { fetchMediaBlob } from '@/utils/protectedMedia'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import PrismBackground from '@/components/PrismBackground.vue'
import { useLoginGate } from '@/composables/useLoginGate'
import { useAuthStore } from '@/stores/auth'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { downloadMediaFile } from '@/utils/protectedMedia'
import { syncImagesToCanvasLibrary } from '@/utils/canvasAssetSync'
import { isContentModerationError,
  isInsufficientBalanceError,
  toUserFacingError,
  toUserMessage,
} from '@/utils/backendError'
import { showFacingErrorUnlessInsufficientBalance } from '@/utils/errorToast'

defineOptions({ name: 'ECommerceView' })

const { categories, loading, error, reload, findTool } = useCommerceCatalog()
const history = useCommerceHistory()
const media = useProtectedMedia()
const route = useRoute()
const router = useRouter()
const { requireLogin } = useLoginGate()
const auth = useAuthStore()

interface UploadState {
  file: File
  preview: string
}

const keyword = ref('')
const activeTool = ref<CommerceTool | null>(null)
const collapsedGroups = ref<Record<string, boolean>>({})

const uploads = ref<Record<string, UploadState>>({})
const prompt = ref('')
const extraRequirement = ref('')
const size = ref('1024x1024')
const resultUrl = ref('')
const previewVisible = ref(false)
const errorText = ref('')
/** 模型在出图前后说的话，让等待过程可解释 */
const narration = ref('')
/** 出图工具的执行状态，与智能体对话页的工具卡片同源 */
const toolStep = ref<{ status: 'running' | 'done' | 'failed'; error: string } | null>(null)
/** schema 表单控件的值：chips 是数组，其余是字符串 */
const fieldValues = ref<Record<string, string | string[]>>({})
const galleryIndex = ref(0)
const activeShowcaseIndex = ref(0)
const MAX_DRAFTS = 20
const restoredUploads = ref(false)
const worksPickerVisible = ref(false)
const worksPickerLoading = ref(false)
const worksPickerError = ref('')
const worksPickerItems = ref<ImageWorkItem[]>([])
const worksPickerPage = ref(0)
const worksPickerTotal = ref(0)
const worksPickerSlotKey = ref('')
/** 缩略图确实取不回来的作品 fileId，用于把占位换成「无法预览」而不是一直转圈 */
const worksPreviewFailed = ref<Set<number>>(new Set())
const WORKS_PICKER_PAGE_SIZE = 24
let activeCommerceOwnerId: string | null = null

function commerceDraftStorageKey() {
  return auth.isLoggedIn && auth.user?.id != null
    ? 'commerce:drafts:v2:' + auth.user.id
    : ''
}

function commerceLastToolStorageKey() {
  return auth.isLoggedIn && auth.user?.id != null
    ? 'commerce:last-tool:v2:' + auth.user.id
    : ''
}

/**
 * 生成阶段。
 *
 * 原来是 `submitting` + `errorText` 两个布尔量的组合，结果「失败原因」那段模板
 * 挂在 `v-if="submitting"` 的容器里，而 finally 已经先把 submitting 置 false，
 * 于是那段渲染永远轮不到 —— 失败时结果区是一片空白。这里显式建模成枚举。
 */
type ComposePhase = 'idle' | 'preparing' | 'generating' | 'loading' | 'done' | 'failed'

/**
 * 失败类型决定恢复路径，不能笼统给一个「再试一次」：
 * - moderation 审核拒绝：原样重试必然再失败，只能改词换图
 * - balance 余额不足：原样重试仍会失败，应去充值
 * - timeout 看门狗判定无响应：可原样重试
 * - network 断网 / 5xx：可原样重试
 */
type FailureKind = 'moderation' | 'balance' | 'timeout' | 'network'

const phase = ref<ComposePhase>('idle')
const failureKind = ref<FailureKind | null>(null)
/** 已等待秒数：失败时说清「等了多久」比只说「失败」有用 */
const elapsedSeconds = ref(0)
/** 超过预估时长但仍在跑：换成安抚文案，先不报错 */
const slowHint = ref(false)
const promptInputRef = ref<{ focus: () => void } | null>(null)

/** 只有这三个阶段在等，按钮与表单据此禁用 */
const submitting = computed(
  () => phase.value === 'preparing' || phase.value === 'generating' || phase.value === 'loading',
)

/** 预估 20–40 秒；到 40 秒换安抚文案，到 90 秒才放弃 */
const GENERATE_HINT_SECONDS = 40
const GENERATE_TIMEOUT_SECONDS = 90

let composeController: AbortController | null = null
/** 中断来源：用户取消 / 离开页面 / 看门狗超时 / 账号切换 */
let abortReason: 'user' | 'unmount' | 'timeout' | 'account-switch' | null = null
let composeRunId = 0
let watchdogTimer: ReturnType<typeof setInterval> | undefined
let showcaseTimer: ReturnType<typeof setInterval> | undefined

const totalCount = computed(() =>
  categories.value.reduce((sum, group) => sum + group.items.length, 0),
)

const filteredGroups = computed(() => {
  const text = keyword.value.trim().toLowerCase()
  return categories.value
    .map((group) => ({
      label: group.label,
      items: group.items.filter(
        (tool) =>
          !text ||
          tool.label.toLowerCase().includes(text) ||
          tool.description.toLowerCase().includes(text) ||
          tool.value.includes(text),
      ),
    }))
    .filter((group) => group.items.length > 0)
})

/** 当前工具的标识（模板里 activeTool 已解包，这里单独取名避免与 .value 混淆） */
const activeToolKey = computed(() => activeTool.value?.value ?? '')

const activeGroupLabel = computed(() => {
  const tool = activeTool.value
  if (!tool) return ''
  return (
    categories.value.find((group) => group.items.some((item) => item.value === tool.value))
      ?.label ?? ''
  )
})

/** 默认工作台里推荐的代表工具，既用于动态焦点，也用于常用入口。 */
const showcaseTools = computed<CommerceTool[]>(() => {
  const all = categories.value.flatMap((group) => group.items)
  const picks: CommerceTool[] = []
  for (const key of ['展示台', '换背景', '试穿', '换装', '修图', '海报']) {
    const hit = all.find((tool) => tool.label.includes(key) && !picks.includes(tool))
    if (hit) picks.push(hit)
  }
  for (const tool of all) {
    if (picks.length >= 6) break
    if (!picks.includes(tool)) picks.push(tool)
  }
  return picks.slice(0, 6)
})

const spotlightTool = computed(() => {
  const tools = showcaseTools.value
  if (!tools.length) return null
  return tools[activeShowcaseIndex.value % tools.length] ?? tools[0] ?? null
})

const categoryHighlights = computed(() => categories.value.slice(0, 6))

function activateShowcase(index: number) {
  activeShowcaseIndex.value = index
}

function enterDelay(index: number): string {
  return String(index * 55) + 'ms'
}

function openCategory(label: string) {
  const group = categories.value.find((item) => item.label === label)
  const first = group?.items[0]
  if (first) selectTool(first)
}

/** 当前工具的上传槽位：schema 优先，否则按表单形态兜底 */
const slots = computed<{ key: string; label: string; description: string; required: boolean }[]>(
  () => {
    const tool = activeTool.value
    if (!tool) return []
    if (tool.schema?.uploads?.length) {
      return tool.schema.uploads.map((slot) => ({
        key: slot.key,
        label: slot.label,
        description: slot.hint ?? '',
        required: slot.required !== false,
      }))
    }
    if (tool.uploadLabels) {
      return Object.entries(tool.uploadLabels).map(([role, meta]) => ({
        key: role,
        label: meta.label || ROLE_LABELS[role as UploadRole].label,
        description: meta.description || ROLE_LABELS[role as UploadRole].description,
        required: true,
      }))
    }
    return FORM_UPLOAD_ROLES[tool.form].map((role) => ({
      key: role,
      label: ROLE_LABELS[role].label,
      description: ROLE_LABELS[role].description,
      required: true,
    }))
  },
)

/** schema 里的表单控件。尺寸全局一个选择器就够，schema 里的 resolution 不重复渲染 */
const schemaFields = computed<CommerceFieldSchema[]>(() => {
  const fields = activeTool.value?.schema?.fields
  return fields?.length ? fields.filter((field) => field.key !== 'resolution') : []
})

const guide = computed(() => activeTool.value?.schema?.guide)
const galleryItems = computed(() => activeTool.value?.schema?.gallery ?? [])

const currentGallery = computed(() => galleryItems.value[galleryIndex.value])

/** 积分提示：schema 给了 note 用 note，否则按 perImage 拼。SHOW_POINTS 关闭时整条不显示 */
const creditsNote = computed(() => {
  if (!SHOW_POINTS) return ''
  const credits = activeTool.value?.schema?.credits
  if (!credits) return ''
  if (credits.note) return credits.note
  if (credits.perImage != null) return `生成一张图片约需 ${credits.perImage} 积分`
  return ''
})

function galleryUrl(item: CommerceGalleryItem | undefined): string {
  return item?.url ? media.displayUrl(item.url) : ''
}

/** 轮播循环切换：往回退到头从头开始 */
function moveGallery(delta: number) {
  const total = galleryItems.value.length
  if (!total) return
  galleryIndex.value = (galleryIndex.value + delta + total) % total
}

const filledCount = computed(() => slots.value.filter((slot) => uploads.value[slot.key]).length)

/** 必填槽位齐了才算能提交；没有任何必填项时，有表单控件或提示词即可 */
const uploadsReady = computed(() => {
  const required = slots.value.filter((slot) => slot.required)
  if (required.length) return required.every((slot) => Boolean(uploads.value[slot.key]))
  if (slots.value.length === 0) return schemaFields.value.length > 0
  return true
})

const missingRequiredFields = computed(() =>
  missingRequiredCommerceFields(schemaFields.value, fieldValues.value),
)

// 提示词不是必填：留空时后端会按工具的基准提示词 + 已选参数生成
const canSubmit = computed(
  () => !submitting.value && uploadsReady.value && missingRequiredFields.value.length === 0,
)

const SIZE_OPTIONS = [
  { value: '1024x1024', label: '1:1 方形' },
  { value: '1024x1536', label: '2:3 竖版' },
  { value: '1536x1024', label: '3:2 横版' },
]

/** 失败时仍然把用户的原图铺在底下，避免结果区整块空白 */
const sourcePreview = computed(() => {
  const first = slots.value.find((slot) => uploads.value[slot.key])
  return first ? (uploads.value[first.key]?.preview ?? '') : ''
})

const failureTitle = computed(() => {
  if (failureKind.value === 'moderation') return '内容未通过审核'
  if (failureKind.value === 'balance') return '余额不足'
  if (failureKind.value === 'timeout') return '生成超时'
  return '这次没有生成出来'
})

/* ---------------------------------------------------------------- 进度 */

/**
 * 假进度。真实进度拿不到（上游模型不报），所以按时间估算：
 * 前期匀速、后期递减逼近上限，永远不到 100%，收到结果才补满。
 *
 * 两条铁律：绝不倒退（`bumpProgress` 只升不降）、绝不卡在 99%（loading 阶段直接 96，
 * 完成瞬间补 100 并让出画面）。
 */
const progress = ref(0)

function bumpProgress(target: number) {
  if (target > progress.value) progress.value = Math.min(100, target)
}

function estimateProgress(): number {
  const seconds = elapsedSeconds.value
  if (phase.value === 'preparing') return Math.min(18, seconds * 4)
  // 18 起步，渐进逼近 92：20s ≈ 70%，40s ≈ 86%，再久也只慢慢爬
  if (phase.value === 'generating') return 18 + 74 * (1 - Math.exp(-seconds / 16))
  if (phase.value === 'loading') return 96
  if (phase.value === 'done') return 100
  return progress.value
}

type StepState = 'done' | 'active' | 'pending' | 'failed'

/** 三段步骤：状态直接由 phase 推导，不再单独存一份，避免两处不同步 */
const genSteps = computed<{ label: string; state: StepState }[]>(() => {
  const current = phase.value
  return [
    { label: '上传原图', state: 'done' },
    {
      label: '生成图片',
      state:
        current === 'failed'
          ? 'failed'
          : current === 'loading' || current === 'done'
            ? 'done'
            : 'active',
    },
    {
      label: '载入结果',
      state: current === 'done' ? 'done' : current === 'loading' ? 'active' : 'pending',
    },
  ]
})

/**
 * 超时看门狗。
 *
 * SSE 连上以后如果后端不再发事件，`reader.read()` 会一直挂着，转圈能转到天荒地老，
 * 而 `streamComposeTool` 自己不带任何超时 —— 这是唯一能兜住的地方。
 */
function startWatchdog() {
  stopWatchdog()
  elapsedSeconds.value = 0
  slowHint.value = false
  watchdogTimer = setInterval(() => {
    if (!submitting.value) return
    elapsedSeconds.value += 1
    if (elapsedSeconds.value >= GENERATE_HINT_SECONDS) slowHint.value = true
    bumpProgress(estimateProgress())
    if (elapsedSeconds.value >= GENERATE_TIMEOUT_SECONDS) {
      abortReason = 'timeout'
      composeController?.abort()
      stopWatchdog()
    }
  }, 1000)
}

function stopWatchdog() {
  if (watchdogTimer) {
    clearInterval(watchdogTimer)
    watchdogTimer = undefined
  }
}

/** 20–40 秒的等待必须留出口，否则用户只能刷新页面 */
function cancelCompose() {
  if (!submitting.value) return
  abortReason = 'user'
  composeController?.abort()
}

/** 审核拒绝后把光标送回提示词，用户改词比重新想一遍快 */
function focusPrompt() {
  promptInputRef.value?.focus()
}

// 阶段切换时给进度一个下限：从「润色」进「生成」不能还停在 6%，否则像卡住了
watch(phase, (next) => {
  if (next === 'preparing') bumpProgress(4)
  else if (next === 'generating') bumpProgress(20)
  else if (next === 'loading') bumpProgress(96)
  else if (next === 'done') progress.value = 100
})

function isGroupOpen(label: string) {
  if (keyword.value.trim()) return true
  return !collapsedGroups.value[label]
}

function toggleGroup(label: string) {
  collapsedGroups.value = {
    ...collapsedGroups.value,
    [label]: !collapsedGroups.value[label],
  }
}

function revokeUploads() {
  for (const item of Object.values(uploads.value)) {
    if (item) URL.revokeObjectURL(item.preview)
  }
  uploads.value = {}
}

function resetAccountState() {
  composeRunId += 1
  abortReason = 'account-switch'
  composeController?.abort()
  stopWatchdog()
  revokeUploads()
  prompt.value = ''
  extraRequirement.value = ''
  fieldValues.value = {}
  resultUrl.value = ''
  narration.value = ''
  toolStep.value = null
  errorText.value = ''
  phase.value = 'idle'
  failureKind.value = null
  worksPickerItems.value = []
  worksPickerVisible.value = false
  activeTool.value = null
}

interface CommerceDraft {
  prompt: string
  extraRequirement?: string
  size: string
  fieldValues: Record<string, string | string[]>
  savedAt: number
}

function readCommerceDrafts(): Record<string, CommerceDraft> {
  const key = commerceDraftStorageKey()
  if (!key) return {}
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return parsed as Record<string, CommerceDraft>
  } catch {
    return {}
  }
}

function persistActiveDraft() {
  const tool = activeTool.value
  const draftKey = commerceDraftStorageKey()
  const lastToolKey = commerceLastToolStorageKey()
  if (!tool || !draftKey || !lastToolKey) return
  try {
    const drafts = readCommerceDrafts()
    drafts[tool.value] = {
      prompt: prompt.value,
      extraRequirement: extraRequirement.value,
      size: size.value,
      fieldValues: fieldValues.value,
      savedAt: Date.now(),
    }
    const recent = Object.entries(drafts)
      .sort(([, a], [, b]) => (b?.savedAt ?? 0) - (a?.savedAt ?? 0))
      .slice(0, MAX_DRAFTS)
    window.localStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(recent)))
    window.localStorage.setItem(lastToolKey, tool.value)
  } catch {
    // Browser storage can be disabled or full; the in-memory form still remains usable.
  }
}

function selectTool(tool: CommerceTool, { restore = true }: { restore?: boolean } = {}) {
  if (activeTool.value && activeTool.value.value !== tool.value) persistActiveDraft()
  revokeUploads()
  activeTool.value = tool
  const draft = restore ? readCommerceDrafts()[tool.value] : undefined
  prompt.value = draft?.prompt ?? tool.prompt
  extraRequirement.value = draft?.extraRequirement ?? ''
  size.value = draft?.size ?? '1024x1024'
  resultUrl.value = ''
  errorText.value = ''
  narration.value = ''
  toolStep.value = null
  phase.value = 'idle'
  failureKind.value = null
  galleryIndex.value = 0
  resetFieldValues(tool)
  if (draft?.fieldValues && typeof draft.fieldValues === 'object') {
    fieldValues.value = { ...fieldValues.value, ...draft.fieldValues }
  }
  restoredUploads.value = Boolean(draft)
  persistActiveDraft()
  // 示例图是受保护资源，提前换成 blob 供轮播使用
  const urls = (tool.schema?.gallery ?? [])
    .map((item) => item.url)
    .filter((url): url is string => Boolean(url))
  if (urls.length) void media.loadMany(urls)
}

/** 按工具的 schema 初始化表单值：多选给空数组，其余给空串 */
function resetFieldValues(tool: CommerceTool) {
  const next: Record<string, string | string[]> = {}
  for (const field of tool.schema?.fields ?? []) {
    next[field.key] = field.type === 'chips' && field.multiple ? [] : ''
  }
  fieldValues.value = next
}

function resetTool() {
  persistActiveDraft()
  revokeUploads()
  activeTool.value = null
  restoredUploads.value = false
  try {
    const lastToolKey = commerceLastToolStorageKey()
    if (lastToolKey) window.localStorage.removeItem(lastToolKey)
  } catch {
    // Returning to the directory should not fail when storage is unavailable.
  }
  prompt.value = ''
  extraRequirement.value = ''
  resultUrl.value = ''
  errorText.value = ''
  narration.value = ''
  toolStep.value = null
  phase.value = 'idle'
  failureKind.value = null
  galleryIndex.value = 0
  fieldValues.value = {}
}

async function loadWorksPage(reset = false) {
  if (worksPickerLoading.value) return
  worksPickerLoading.value = true
  worksPickerError.value = ''
  const page = reset ? 0 : worksPickerPage.value + 1
  try {
    const result = await fetchImageWorks(page, WORKS_PICKER_PAGE_SIZE)
    worksPickerItems.value = reset ? result.items : [...worksPickerItems.value, ...result.items]
    worksPickerPage.value = page
    worksPickerTotal.value = result.total
    // 作品是受保护资源，必须先换成 blob 地址，否则缩略图会拿到空 src 显示成裂图
    const urls = result.items.map((item) => item.url)
    void media.loadMany(urls).then(() => {
      for (const item of result.items) {
        if (!media.displayUrl(item.url)) worksPreviewFailed.value.add(item.fileId)
      }
    })
  } catch (error) {
    worksPickerError.value = toUserFacingError(error, '作品列表加载失败')
  } finally {
    worksPickerLoading.value = false
  }
}

async function openWorksPicker(key: string) {
  if (!requireLogin()) return
  worksPickerSlotKey.value = key
  worksPickerItems.value = []
  worksPickerPage.value = -1
  worksPickerTotal.value = 0
  worksPreviewFailed.value.clear()
  worksPickerVisible.value = true
  await loadWorksPage(true)
}

async function selectExistingWork(work: ImageWorkItem) {
  const key = worksPickerSlotKey.value
  if (!key) return
  try {
    const blob = await fetchMediaBlob(work.url)
    const extension = work.mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'png'
    const file = new File([blob], work.originalName || `work-${work.fileId}.${extension}`, {
      type: work.mimeType || blob.type || 'image/png',
    })
    const previous = uploads.value[key]
    if (previous) URL.revokeObjectURL(previous.preview)
    uploads.value = { ...uploads.value, [key]: { file, preview: URL.createObjectURL(file) } }
    restoredUploads.value = false
    worksPickerVisible.value = false
  } catch (error) {
    showFacingErrorUnlessInsufficientBalance(error, '无法读取这张作品，请稍后重试')
  }
}

function pickFile(key: string) {
  if (!requireLogin()) return
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = 'image/png,image/jpeg,image/webp'
  input.onchange = () => {
    const file = input.files?.[0]
    if (!file) return
    if (file.size > 10 * 1024 * 1024) {
      ElMessage.warning('单张图片不能超过 10MB')
      return
    }
    const previous = uploads.value[key]
    if (previous) URL.revokeObjectURL(previous.preview)
  uploads.value = {
    ...uploads.value,
    [key]: { file, preview: URL.createObjectURL(file) },
  }
  restoredUploads.value = false
  }
  input.click()
}

function textValue(key: string): string {
  const raw = fieldValues.value[key]
  return typeof raw === 'string' ? raw : ''
}

function setTextValue(key: string, value: string) {
  fieldValues.value = { ...fieldValues.value, [key]: value }
  persistActiveDraft()
}

function isSelected(field: CommerceFieldSchema, option: string): boolean {
  const raw = fieldValues.value[field.key]
  if (field.multiple) return Array.isArray(raw) && raw.includes(option)
  return raw === option
}

/** chips 点选：multiple 时切换成员，单选时直接覆盖（再点一次取消） */
function toggleOption(field: CommerceFieldSchema, option: string) {
  if (field.multiple) {
    const current = Array.isArray(fieldValues.value[field.key])
      ? (fieldValues.value[field.key] as string[])
      : []
    const next = current.includes(option)
      ? current.filter((item) => item !== option)
      : [...current, option]
    fieldValues.value = { ...fieldValues.value, [field.key]: next }
    persistActiveDraft()
    return
  }
  fieldValues.value = {
    ...fieldValues.value,
    [field.key]: fieldValues.value[field.key] === option ? '' : option,
  }
  persistActiveDraft()
}

function clearFile(key: string) {
  const previous = uploads.value[key]
  if (previous) URL.revokeObjectURL(previous.preview)
  const next = { ...uploads.value }
  delete next[key]
  uploads.value = next
}

async function downloadResult(url = resultUrl.value, toolLabel = activeTool.value?.label) {
  if (!requireLogin()) return
  if (!url) return
  const name = `${toolLabel ?? 'commerce'}-${Date.now()}.png`
  try {
    await downloadMediaFile(url, name)
  } catch {
    ElMessage.error('下载失败，请稍后重试')
  }
}

/** 把表单控件摊成 [{label, value}] 交给模型；空值不传，分辨率用全局尺寸 */
function buildParams(): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = []
  for (const field of activeTool.value?.schema?.fields ?? []) {
    if (field.key === 'resolution') {
      out.push({ label: field.label, value: size.value })
      continue
    }
    const raw = fieldValues.value[field.key]
    if (Array.isArray(raw)) {
      if (raw.length) out.push({ label: field.label, value: raw.join('、') })
    } else if (typeof raw === 'string' && raw.trim()) {
      out.push({ label: field.label, value: raw.trim() })
    }
  }
  return out
}

async function submit() {
  if (!requireLogin()) return
  const requestOwnerId = auth.user?.id
  if (requestOwnerId == null) return
  const tool = activeTool.value
  if (!tool || !canSubmit.value) return

  // 按槽位顺序提交：第 1 张恒为商品图，与提示词的语义对应
  const files = slots.value
    .map((slot) => uploads.value[slot.key]?.file)
    .filter((file): file is File => Boolean(file))

  phase.value = 'preparing'
  failureKind.value = null
  progress.value = 0
  errorText.value = ''
  resultUrl.value = ''
  narration.value = ''
  toolStep.value = null
  abortReason = null
  const runId = ++composeRunId
  composeController = new AbortController()
  startWatchdog()

  try {
    const result = await streamComposeTool({
      toolKey: tool.value,
      files,
      prompt: prompt.value.trim(),
      extra: extraRequirement.value.trim(),
      size: size.value,
      params: buildParams(),
      signal: composeController.signal,
      onDelta: (text) => {
        narration.value += text
      },
      onToolCall: () => {
        toolStep.value = { status: 'running', error: '' }
        phase.value = 'generating'
      },
      onToolResult: (outcome) => {
        toolStep.value = { status: outcome.success ? 'done' : 'failed', error: outcome.error }
        if (outcome.success) phase.value = 'loading'
      },
    })

    if (runId !== composeRunId || auth.user?.id !== requestOwnerId) return

    const first = result.images[0]
    if (!first) throw new Error('模型没有返回可用图片')
    resultUrl.value = first
    phase.value = 'loading'
    history.add({
      toolValue: tool.value,
      toolLabel: tool.label,
      prompt: prompt.value.trim(),
      url: first,
    }, requestOwnerId)
    void history.loadRemote().catch(() => undefined)
    // 生成结果是受保护资源（/api/v1/files/{id}/content），需带 Bearer 换成 blob
    await media.load(first)
    if (runId !== composeRunId || auth.user?.id !== requestOwnerId) return
    // 同步进 AI 画布素材库，供画布侧直接当参考图用（失败静默）
    void syncImagesToCanvasLibrary(result.images, {
      prompt: prompt.value.trim(),
      label: tool.label,
    })
    phase.value = 'done'
    ElMessage.success('生成完成')
  } catch (error) {
    // 用户取消、离开页面都不算失败：静默退回就绪态，不能弹红条
    if (abortReason === 'user' || abortReason === 'unmount' || abortReason === 'account-switch') {
      phase.value = 'idle'
      return
    }

    // 工具已经明确失败时，它的原因（上游内容审核原话）比后面那句
    // 「模型没有返回可用图片」有用得多，别让泛化文案把它顶掉。
    // 断言绕开收窄：ref 的联合类型在 try 块赋值后会被推断成 never（见下方同款注释）。
    const step = toolStep.value as { status: string; error: string } | null
    const reported = step && step.status === 'failed' ? step.error : ''
    const detail = reported || error
    const message = toUserMessage(detail, 'generate')

    if (abortReason === 'timeout') {
      failureKind.value = 'timeout'
      errorText.value = `已等待 ${elapsedSeconds.value} 秒仍未收到结果，设置已保留，可以直接重试`
    } else if (isInsufficientBalanceError(detail) || isInsufficientBalanceError(message)) {
      // 全局「去充值」已弹出；页面失败态给充值入口，不叠第二句 toast、也不给无效重试
      failureKind.value = 'balance'
      errorText.value = '请充值后再试'
    } else if (isContentModerationError(message)) {
      // 审核拒绝重试必然再失败，只能改词换图，所以不给「重试」入口
      failureKind.value = 'moderation'
      errorText.value = message
    } else if (/超时/.test(message)) {
      // 后端自己判定的超时也归到同一类：可重试，且文案要说清设置没丢
      failureKind.value = 'timeout'
      errorText.value = `${message}，已等待 ${elapsedSeconds.value} 秒，设置已保留`
    } else {
      failureKind.value = 'network'
      errorText.value = message
    }

    // 用整体替换而不是改字段：ref 里的联合类型在控制流收窄后直接改属性会被推断成 never
    toolStep.value = toolStep.value ? { status: 'failed', error: errorText.value } : null
    phase.value = 'failed'
  } finally {
    if (runId === composeRunId) {
      stopWatchdog()
      composeController = null
      abortReason = null
    }
  }
}

async function openHistory(item: CommerceHistoryItem) {
  const tool = findTool(item.toolValue)
  if (tool) {
    selectTool(tool)
  } else {
    // 工具已下线（目录调整过）时，仍允许回看历史结果
    revokeUploads()
    activeTool.value = null
  }
  prompt.value = item.prompt
  resultUrl.value = item.url
  narration.value = ''
  toolStep.value = null
  phase.value = 'idle'
  failureKind.value = null
  errorText.value = ''
  await media.load(item.url)
}

watch(
  [prompt, extraRequirement, size, fieldValues],
  () => persistActiveDraft(),
  { deep: true },
)

watch(
  history.items,
  (list) => {
    if (!list.length) return
    void media.loadMany(list.map((item) => item.url))
  },
  { immediate: true },
)

watch(
  () => auth.user?.id,
  (userId) => {
    const nextOwner = auth.isLoggedIn && userId != null ? String(userId) : null
    if (nextOwner === activeCommerceOwnerId) return
    activeCommerceOwnerId = nextOwner
    history.setOwner(nextOwner)
    resetAccountState()
  },
  { immediate: true },
)

/** 进入页面先拉目录，再看是否需要按 `?tool=` 直达 */
onMounted(async () => {
  try {
    // These legacy keys contain no owner metadata, so they cannot be safely migrated.
    window.localStorage.removeItem('commerce:drafts:v1')
    window.localStorage.removeItem('commerce:last-tool:v1')
  } catch {
    // Storage can be unavailable; scoped v2 keys remain protected.
  }
  await auth.ensurePublicSession()
  activeCommerceOwnerId = auth.isLoggedIn && auth.user?.id != null ? String(auth.user.id) : null
  history.setOwner(activeCommerceOwnerId)
  await reload()
  showcaseTimer = setInterval(() => {
    const total = showcaseTools.value.length
    if (total > 1) activeShowcaseIndex.value = (activeShowcaseIndex.value + 1) % total
  }, 3200)
  const queryTool = typeof route.query.tool === 'string' ? route.query.tool : ''
  let lastTool = ''
  try {
    const lastToolKey = commerceLastToolStorageKey()
    lastTool = lastToolKey ? window.localStorage.getItem(lastToolKey) || '' : ''
  } catch {
    // Storage may be unavailable; continue with the normal workspace entry.
  }
  const key = queryTool || lastTool
  const tool = key ? findTool(key) : undefined
  if (tool) selectTool(tool)
})

onBeforeUnmount(() => {
  // 离开页面时断开流，避免回来时还被上一次生成的回调写状态。
  // 标记来源，否则 abort 抛出的 AbortError 会被当成真实失败弹红条。
  abortReason = 'unmount'
  composeController?.abort()
  stopWatchdog()
  if (showcaseTimer) clearInterval(showcaseTimer)
  revokeUploads()
})
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <!--
      顶栏：全站统一实现。这里刻意不接 `v-model:search` —— 顶栏搜索是「全站工具检索」，
      索引里不含本页这 56 个电商工具，输入只会弹出「共 0 个匹配工具」的空下拉；
      本页筛选仍由左栏自己的输入框负责。
    -->
    <AppTopBar />

  <!--
    电商工作台：顶栏之下的三栏区。缩进刻意不整体重排（与上方的 wrapper 同级书写），
    避免这次改动把 800 行内容变成纯空白 diff。
  -->
  <div class="commerce-workbench flex min-h-0 flex-1 select-none overflow-hidden bg-[#f8fafc] text-[#1e293b]">
    <!--
      棱镜光束：整页最底层的装饰。z-index:-1 靠根节点的 isolation 关在本页里，
      压在 #f8fafc 底色之上、所有白卡片之下，所以只在栏间距和留白里露出来。
      参数是「再淡一档、再慢一档」的结果：glow 2.2→1.7、saturation 1.7→1.1（颜色更内敛）、
      timeScale 0.25→0.12（转速减半）。resolution 0.35 是性能项，与观感无关，别为了调淡去动它。
    -->
    <PrismBackground light-mode :glow="1.7" :saturation="1.1" :resolution="0.35" :time-scale="0.12" />
    <!-- 左栏：工具目录 -->
    <aside class="flex w-[240px] shrink-0 flex-col border-r border-gray-100 bg-white">
      <div class="flex h-14 shrink-0 items-center justify-between border-b border-gray-100 px-4">
        <span class="text-[14px] font-semibold">电商工具</span>
        <span class="text-[11px] text-gray-400">{{ totalCount }} 个</span>
      </div>

      <!-- 页内筛选：只作用于左栏工具目录，与顶栏的「全站检索」是两件事 -->
      <div class="shrink-0 px-3 py-2">
        <el-input v-model="keyword" size="small" placeholder="搜索工具，如 换背景" clearable>
          <template #prefix>
            <svg
              class="h-3.5 w-3.5 text-gray-400"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" stroke-linecap="round" />
            </svg>
          </template>
        </el-input>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto pb-3">
        <p v-if="loading" class="px-4 py-8 text-center text-[12px] text-gray-400">加载中…</p>

        <div v-else-if="error" class="px-4 py-6 text-center">
          <p class="text-[12px] leading-5 text-red-500">{{ error }}</p>
          <el-button link size="small" class="mt-1" @click="reload()">重试</el-button>
        </div>

        <template v-else>
          <div v-for="group in filteredGroups" :key="group.label">
            <button
              type="button"
              class="flex w-full items-center gap-1.5 px-3 py-2 text-left transition hover:bg-gray-50"
              @click="toggleGroup(group.label)"
            >
              <svg
                class="h-3 w-3 shrink-0 text-gray-400 transition-transform"
                :class="isGroupOpen(group.label) ? '' : '-rotate-90'"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2.5"
              >
                <path d="M6 9l6 6 6-6" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
              <span class="min-w-0 flex-1 truncate text-[12px] font-medium text-gray-500">
                {{ group.label }}
              </span>
              <span class="shrink-0 text-[11px] text-gray-400">{{ group.items.length }}</span>
            </button>

            <div v-show="isGroupOpen(group.label)" class="pb-1">
              <button
                v-for="tool in group.items"
                :key="tool.value"
                type="button"
                class="flex w-full items-center gap-2 py-1.5 pl-7 pr-3 text-left transition"
                :class="activeToolKey === tool.value ? 'bg-[#409eff]/10' : 'hover:bg-gray-50'"
                @click="selectTool(tool)"
              >
                <span
                  class="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-semibold text-white"
                  :style="{ backgroundColor: tool.accent }"
                >
                  <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
                </span>
                <span
                  class="min-w-0 flex-1 truncate text-[13px]"
                  :class="
                    activeToolKey === tool.value ? 'font-medium text-[#409eff]' : 'text-gray-700'
                  "
                >
                  {{ tool.label }}
                </span>
              </button>
            </div>
          </div>

          <p v-if="!filteredGroups.length" class="px-4 py-8 text-center text-[12px] text-gray-400">
            没有匹配的工具
          </p>
        </template>
      </div>
    </aside>

    <!-- 中栏：操作面板 + 预览 -->
    <section class="flex min-w-0 flex-1 flex-col">
      <header
        class="flex h-14 shrink-0 items-center gap-2.5 border-b border-gray-100 bg-white px-5"
      >
        <template v-if="activeTool">
          <span
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[14px] font-semibold text-white"
            :style="{ backgroundColor: activeTool.accent }"
          >
            <CommerceIcon :glyph="activeTool.glyph" :icon-url="activeTool.iconUrl" />
          </span>
          <div class="min-w-0">
            <div class="flex items-center gap-1.5">
              <span class="shrink-0 text-[14px] font-medium">{{ activeTool.label }}</span>
              <span v-if="activeGroupLabel" class="shrink-0 text-[11px] text-gray-300">
                / {{ activeGroupLabel }}
              </span>
            </div>
            <div class="truncate text-[11px] text-gray-400">{{ activeTool.description }}</div>
          </div>
          <el-button link class="ml-auto shrink-0" @click="resetTool">返回目录</el-button>
        </template>
        <template v-else>
          <span class="text-[14px] font-medium">工作台</span>
          <span class="text-[11px] text-gray-400">从左侧选择一个工具开始</span>
        </template>
      </header>

      <div class="min-h-0 flex-1 overflow-y-auto">
        <div
          v-if="loading"
          class="flex h-full items-center justify-center text-[13px] text-gray-400"
        >
          正在加载工具目录…
        </div>

        <div v-else-if="error" class="flex h-full flex-col items-center justify-center gap-3">
          <p class="text-[13px] text-red-500">{{ error }}</p>
          <el-button size="small" @click="reload()">重新加载</el-button>
        </div>

        <!-- 未选中：动态工作台首页 -->
        <div v-else-if="!activeTool && !resultUrl" class="commerce-home">
          <section class="commerce-welcome">
            <div class="commerce-welcome__copy">
              <div class="commerce-welcome__eyebrow">
                <span class="commerce-live-dot"></span>
                AI 电商创作工作台
              </div>
              <h2>把商品素材快速变成可上架内容</h2>
              <p>
                从抠图、换背景、模特试穿到营销图生成，选择一个专用工具即可开始。
                参数和提示词已按场景预设，无需从空白提示词起步。
              </p>
              <div class="commerce-welcome__stats">
                <span
                  ><strong>{{ totalCount }}</strong> 个工具</span
                >
                <span
                  ><strong>{{ categories.length }}</strong> 个场景分类</span
                >
                <span><strong>3</strong> 步完成生成</span>
              </div>
              <button
                v-if="spotlightTool"
                type="button"
                class="commerce-primary-action"
                @click="selectTool(spotlightTool)"
              >
                立即使用 {{ spotlightTool.label }}
                <i class="ri-arrow-right-line"></i>
              </button>
            </div>

            <div class="commerce-spotlight" aria-live="polite">
              <div class="commerce-spotlight__rail" aria-label="切换推荐工具">
                <button
                  v-for="(tool, index) in showcaseTools.slice(0, 5)"
                  :key="tool.value"
                  type="button"
                  class="commerce-spotlight__rail-item"
                  :class="{ active: spotlightTool?.value === tool.value }"
                  :style="{ '--tool-accent': tool.accent }"
                  :title="tool.label"
                  @click="activateShowcase(index)"
                >
                  <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
                </button>
              </div>
              <Transition name="spotlight-swap" mode="out-in">
                <button
                  v-if="spotlightTool"
                  :key="spotlightTool.value"
                  type="button"
                  class="commerce-spotlight__current"
                  @click="selectTool(spotlightTool)"
                >
                  <span
                    class="commerce-spotlight__icon"
                    :style="{ backgroundColor: spotlightTool.accent }"
                  >
                    <CommerceIcon :glyph="spotlightTool.glyph" :icon-url="spotlightTool.iconUrl" />
                  </span>
                  <span class="commerce-spotlight__meta">
                    <small>当前推荐</small>
                    <strong>{{ spotlightTool.label }}</strong>
                    <span>{{ spotlightTool.description }}</span>
                  </span>
                  <i class="ri-arrow-right-up-line"></i>
                </button>
              </Transition>
              <div class="commerce-spotlight__progress">
                <span :key="activeShowcaseIndex"></span>
              </div>
            </div>
          </section>

          <div class="commerce-home__content">
            <section class="commerce-home-section">
              <div class="commerce-section-head">
                <div>
                  <h3>常用工具</h3>
                  <p>从高频电商任务直接开始</p>
                </div>
                <span>点击卡片进入参数面板</span>
              </div>
              <div class="commerce-tool-grid">
                <button
                  v-for="(tool, index) in showcaseTools"
                  :key="tool.value"
                  type="button"
                  class="commerce-tool-card"
                  :style="{ '--enter-delay': enterDelay(index) }"
                  @click="selectTool(tool)"
                >
                  <span class="commerce-tool-card__icon" :style="{ backgroundColor: tool.accent }">
                    <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
                  </span>
                  <span class="commerce-tool-card__copy">
                    <strong>{{ tool.label }}</strong>
                    <span>{{ tool.description }}</span>
                  </span>
                  <i class="ri-arrow-right-s-line"></i>
                </button>
              </div>
            </section>

            <section class="commerce-home-section commerce-category-section">
              <div class="commerce-section-head">
                <div>
                  <h3>按场景浏览</h3>
                  <p>每个分类都是独立的工具集合</p>
                </div>
              </div>
              <div class="commerce-category-list">
                <button
                  v-for="group in categoryHighlights"
                  :key="group.label"
                  type="button"
                  class="commerce-category-row"
                  @click="openCategory(group.label)"
                >
                  <span class="commerce-category-row__icons">
                    <span
                      v-for="tool in group.items.slice(0, 3)"
                      :key="tool.value"
                      :style="{ backgroundColor: tool.accent }"
                    >
                      <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
                    </span>
                  </span>
                  <span class="commerce-category-row__copy">
                    <strong>{{ group.label }}</strong>
                    <small>{{ group.items.length }} 个工具</small>
                  </span>
                  <i class="ri-arrow-right-s-line"></i>
                </button>
              </div>
            </section>
          </div>

          <section class="commerce-workflow" aria-label="电商工具使用流程">
            <div class="commerce-workflow__line"><span></span></div>
            <div class="commerce-workflow__step">
              <span>01</span>
              <div><strong>选择专用工具</strong><small>按商品与目标效果匹配能力</small></div>
            </div>
            <div class="commerce-workflow__step">
              <span>02</span>
              <div><strong>上传清晰素材</strong><small>系统自动读取预设参数与场景</small></div>
            </div>
            <div class="commerce-workflow__step">
              <span>03</span>
              <div><strong>生成并继续调整</strong><small>结果自动保存在右侧历史记录</small></div>
            </div>
          </section>
        </div>

        <!-- 已选中：操作面板 + 预览 -->
        <div
          v-else
          class="grid min-h-full grid-cols-1 gap-4 p-4 lg:grid-cols-[340px_minmax(0,1fr)]"
        >
          <div>
            <div class="rounded-xl border border-gray-100 bg-white p-4">
              <div v-if="restoredUploads" class="mb-3 flex items-start justify-between gap-3 rounded-md bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-800">
                <span>已恢复上次填写的参数；出于隐私保护，参考图片不会保存，请重新上传。</span>
                <button class="shrink-0 underline" type="button" @click="restoredUploads = false">知道了</button>
              </div>
              <!-- 参考图 -->
              <div class="mb-4">
                <div class="mb-2 flex items-center justify-between">
                  <span class="text-[13px] font-medium">参考图片</span>
                  <span class="text-[11px] text-gray-400"
                    >{{ filledCount }} / {{ slots.length }}</span
                  >
                </div>

                <div class="space-y-2">
                  <div
                    v-for="slot in slots"
                    :key="slot.key"
                    class="flex items-center gap-2.5 rounded-lg border border-gray-100 p-2"
                  >
                    <div
                      class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md bg-gray-50"
                    >
                      <img
                        v-if="uploads[slot.key]"
                        :src="uploads[slot.key]?.preview"
                        alt=""
                        class="h-full w-full object-cover"
                      />
                      <svg
                        v-else
                        class="h-4 w-4 text-gray-300"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="1.5"
                      >
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <circle cx="8.5" cy="9.5" r="1.5" />
                        <path d="M21 15l-5-5L5 20" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                    </div>
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-[12px] font-medium">
                        {{ slot.label }}<span v-if="slot.required" class="text-red-400">*</span>
                      </div>
                      <div class="truncate text-[11px] text-gray-400">
                        {{ uploads[slot.key]?.file.name ?? slot.description }}
                      </div>
                    </div>
                    <el-button
                      v-if="uploads[slot.key]"
                      link
                      size="small"
                      @click="clearFile(slot.key)"
                    >
                      移除
                    </el-button>
                    <div v-else class="flex shrink-0 items-center gap-1">
                      <el-button size="small" plain @click="pickFile(slot.key)">上传</el-button>
                      <el-button size="small" link @click="openWorksPicker(slot.key)">从作品选择</el-button>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 工具参数：按 schema 渲染，每个工具不一样 -->
              <div v-if="schemaFields.length" class="mb-4 space-y-3">
                <div v-for="field in schemaFields" :key="field.key">
                  <div class="mb-1.5 text-[13px] font-medium">
                    {{ field.label }}<span v-if="field.required" class="text-red-400">*</span>
                  </div>

                  <div v-if="field.type === 'chips'" class="flex flex-wrap gap-1.5">
                    <button
                      v-for="option in field.options ?? []"
                      :key="option"
                      type="button"
                      class="rounded-md border px-2.5 py-1 text-[12px] transition"
                      :class="
                        isSelected(field, option)
                          ? 'border-[#409eff] bg-[#409eff]/10 text-[#409eff]'
                          : 'border-gray-200 text-gray-600 hover:border-gray-300'
                      "
                      @click="toggleOption(field, option)"
                    >
                      {{ option }}
                    </button>
                  </div>

                  <el-select
                    v-else-if="field.type === 'select'"
                    v-model="fieldValues[field.key]"
                    size="small"
                    class="w-full"
                    :placeholder="field.placeholder ?? '请选择'"
                    clearable
                    @change="persistActiveDraft"
                  >
                    <el-option
                      v-for="option in field.options ?? []"
                      :key="option"
                      :label="option"
                      :value="option"
                    />
                  </el-select>

                  <el-input
                    v-else-if="field.type === 'textarea'"
                    :model-value="textValue(field.key)"
                    type="textarea"
                    :rows="3"
                    :placeholder="field.placeholder ?? '选填'"
                    @update:model-value="(value: string) => setTextValue(field.key, value)"
                  />

                  <el-input
                    v-else
                    :model-value="textValue(field.key)"
                    :placeholder="field.placeholder ?? '选填'"
                    @update:model-value="(value: string) => setTextValue(field.key, value)"
                  />
                </div>
              </div>

              <!-- 提示词 -->
              <div class="mb-4">
                <div class="mb-2 text-[13px] font-medium">提示词</div>
                <el-input
                  ref="promptInputRef"
                  v-model="prompt"
                  type="textarea"
                  :rows="5"
                  maxlength="4000"
                  show-word-limit
                  placeholder="补充你想要的成片效果；留空则按工具默认效果生成"
                />
                <p class="mt-1 text-[12px] leading-4 text-slate-400">
                  可以不写：留空时按工具的默认描述 + 你勾选的参数生成
                </p>
              </div>

              <div class="mb-4">
                <div class="mb-2 text-[13px] font-medium">补充要求 <span class="text-gray-400">（选填）</span></div>
                <el-input
                  v-model="extraRequirement"
                  type="textarea"
                  :rows="2"
                  maxlength="1000"
                  show-word-limit
                  placeholder="例如：保留商品标签文字，背景更简洁"
                />
                <p class="mt-1 text-[12px] leading-4 text-slate-400">
                  用一句话补充希望保留或调整的细节，不会替换上面的工具提示词。
                </p>
              </div>

              <!-- 尺寸 -->
              <div class="mb-4">
                <div class="mb-2 text-[13px] font-medium">尺寸</div>
                <el-select v-model="size" size="small" class="w-full" @change="persistActiveDraft">
                  <el-option
                    v-for="option in SIZE_OPTIONS"
                    :key="option.value"
                    :label="option.label"
                    :value="option.value"
                  />
                </el-select>
              </div>

              <el-button
                type="primary"
                class="w-full"
                :loading="submitting"
                :disabled="!canSubmit"
                @click="submit"
              >
                {{ submitting ? '生成中…' : '开始生成' }}
              </el-button>
              <p
                v-if="!canSubmit && !submitting"
                class="mt-2 text-center text-[11px] text-gray-400"
              >
                {{
                  missingRequiredFields.length
                    ? `请先填写：${missingRequiredFields.join('、')}`
                    : '上传必填参考图后可提交'
                }}
              </p>
              <p v-if="creditsNote" class="mt-2 text-center text-[11px] text-[#e6a23c]">
                {{ creditsNote }}
              </p>
            </div>
          </div>

          <div class="min-w-0">
            <div class="flex h-full flex-col rounded-xl border border-gray-100 bg-white p-4">
              <div class="mb-3 flex items-center justify-between">
                <span class="text-[13px] font-medium">生成结果</span>
                <div v-if="resultUrl" class="flex items-center gap-2">
                  <el-button type="primary" size="small" :icon="Download" @click="downloadResult()">
                    下载图片
                  </el-button>
                  <el-button
                    v-if="activeTool"
                    link
                    size="small"
                    :disabled="!canSubmit"
                    @click="submit"
                  >
                    再生成一次
                  </el-button>
                </div>
              </div>

              <div
                class="relative flex min-h-[380px] flex-1 items-center justify-center overflow-hidden rounded-lg bg-[#f8fafc]"
              >
                <div
                  v-if="resultUrl && media.displayUrl(resultUrl)"
                  class="commerce-result-image-wrap flex w-full flex-col items-center"
                >
                  <img
                    :src="media.displayUrl(resultUrl)"
                    alt="生成结果"
                    class="commerce-result-image max-h-[520px] w-full object-contain"
                    role="button"
                    tabindex="0"
                    @click="previewVisible = true"
                    @keydown.enter="previewVisible = true"
                    @keydown.space.prevent="previewVisible = true"
                  />
                  <el-button
                    class="commerce-result-zoom"
                    circle
                    :icon="ZoomIn"
                    aria-label="放大查看图片"
                    title="放大查看"
                    @click="previewVisible = true"
                  />
                  <p
                    v-if="narration"
                    class="mt-2 max-w-[520px] text-center text-[11px] leading-5 text-gray-400"
                  >
                    {{ narration }}
                  </p>
                </div>
                <div v-else-if="resultUrl" class="text-[12px] text-gray-400">正在加载图片…</div>
                <!--
                  生成中：用用户自己上传的原图占住画框，等待期就不是一片空白了。
                  结果出来后同一个画框位置换成成片，尺寸一致，所以不会跳版。
                -->
                <div v-else-if="submitting" class="flex w-full flex-col self-stretch">
                  <div class="commerce-gen-frame">
                    <img
                      v-if="sourcePreview"
                      :src="sourcePreview"
                      alt=""
                      class="commerce-gen-source"
                    />
                    <div v-else class="commerce-gen-empty">正在准备画布</div>
                    <span class="commerce-gen-scan" aria-hidden="true" />
                    <span class="commerce-gen-badge">
                      {{ toolStep?.status === 'done' ? '正在载入结果' : '原图 · 正在加工' }}
                    </span>
                    <span class="commerce-gen-clock">{{ elapsedSeconds }}s</span>
                  </div>

                  <div class="commerce-gen-status">
                    <div class="commerce-gen-steps">
                      <span
                        v-for="(step, index) in genSteps"
                        :key="step.label"
                        class="commerce-gen-step"
                        :class="`is-${step.state}`"
                      >
                        <i>{{ step.state === 'done' ? '✓' : step.state === 'failed' ? '!' : index + 1 }}</i>
                        {{ step.label }}
                      </span>
                    </div>

                    <div class="commerce-gen-bar" :class="{ 'is-slow': slowHint }">
                      <span :style="{ width: `${progress}%` }" />
                    </div>

                    <div class="commerce-gen-hint">
                      <span>
                        {{
                          toolStep?.status === 'done'
                            ? '图片已生成，正在载入…'
                            : slowHint
                              ? '比预期久一些，仍在生成…'
                              : '正在生成，约 20–40 秒…'
                        }}
                      </span>
                      <!-- 20–40 秒的等待必须有出口，否则用户只能刷新页面 -->
                      <el-button
                        v-if="phase === 'preparing' || phase === 'generating'"
                        link
                        size="small"
                        class="!text-gray-400"
                        @click="cancelCompose"
                      >
                        取消生成
                      </el-button>
                    </div>

                    <p v-if="narration" class="commerce-gen-narration">{{ narration }}</p>
                  </div>
                </div>

                <!--
                  失败态。原来失败信息只出现在左栏表单下方的 el-alert 里，
                  结果区直接空掉；而那段「失败原因」又挂在 v-if="submitting" 里，
                  finally 已经把 submitting 置 false，所以从来没渲染出来过。
                  这里把失败按类型分开：审核拒绝不给重试入口，重试必然再失败一次。
                -->
                <div v-else-if="phase === 'failed'" class="relative w-full self-stretch">
                  <div
                    v-if="sourcePreview"
                    class="pointer-events-none absolute inset-0 overflow-hidden rounded-lg"
                  >
                    <img
                      :src="sourcePreview"
                      alt=""
                      class="h-full w-full object-contain opacity-25 grayscale"
                    />
                  </div>
                  <div
                    class="relative flex min-h-[320px] flex-col items-center justify-center gap-3 px-6 text-center"
                  >
                    <div
                      class="flex h-9 w-9 items-center justify-center rounded-full bg-red-50 text-[15px] text-red-500"
                    >
                      !
                    </div>
                    <p class="text-[13px] font-medium text-gray-700">{{ failureTitle }}</p>
                    <p class="max-w-[420px] text-[12px] leading-6 text-gray-500">
                      {{ errorText }}
                    </p>
                    <p class="text-[11px] text-gray-400">已等待 {{ elapsedSeconds }} 秒</p>

                    <!-- 进度停在失败那一刻的位置，变色而不是归零：
                         归零会让人以为刚才几十秒白等了 -->
                    <div class="commerce-gen-bar is-failed w-full max-w-[260px]">
                      <span :style="{ width: `${progress}%` }" />
                    </div>

                    <div class="mt-1 flex items-center gap-2">
                      <template v-if="failureKind === 'moderation'">
                        <el-button type="primary" size="small" @click="focusPrompt">
                          修改提示词
                        </el-button>
                        <span class="text-[11px] text-gray-400">
                          改完或换一张参考图后再点生成
                        </span>
                      </template>
                      <template v-else-if="failureKind === 'balance'">
                        <el-button
                          type="primary"
                          size="small"
                          @click="router.push('/user-center/balance')"
                        >
                          去充值
                        </el-button>
                        <span class="text-[11px] text-gray-400">充值后设置仍保留，可直接再生成</span>
                      </template>
                      <el-button
                        v-else
                        type="primary"
                        size="small"
                        :disabled="!canSubmit"
                        @click="submit"
                      >
                        重试（设置已保留）
                      </el-button>
                    </div>
                  </div>
                </div>
                <!-- 示例效果轮播：schema 配了 gallery 且还没生成结果时展示 -->
                <div v-else-if="galleryItems.length" class="w-full px-5">
                  <div class="relative mx-auto max-w-[560px]">
                    <div class="relative overflow-hidden rounded-lg bg-gray-100">
                      <img
                        v-if="galleryUrl(currentGallery)"
                        :src="galleryUrl(currentGallery)"
                        :alt="currentGallery?.title ?? '效果展示'"
                        class="h-[340px] w-full object-cover"
                      />
                      <div v-else class="flex h-[340px] items-center justify-center text-gray-300">
                        <span
                          class="h-7 w-7 animate-spin rounded-full border-2 border-gray-200 border-t-[#409eff]"
                        />
                      </div>
                      <div
                        v-if="currentGallery?.title || currentGallery?.caption"
                        class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 to-transparent px-3 pb-2 pt-6"
                      >
                        <div class="text-[13px] font-medium text-white">
                          {{ currentGallery?.title }}
                        </div>
                        <div v-if="currentGallery?.caption" class="text-[11px] text-white/70">
                          {{ currentGallery?.caption }}
                        </div>
                      </div>
                    </div>

                    <button
                      v-if="galleryItems.length > 1"
                      type="button"
                      class="absolute left-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-gray-500 shadow-sm transition hover:text-[#409eff]"
                      aria-label="上一张"
                      @click="moveGallery(-1)"
                    >
                      <svg
                        class="h-4 w-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                      >
                        <path d="M15 5l-7 7 7 7" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                    </button>
                    <button
                      v-if="galleryItems.length > 1"
                      type="button"
                      class="absolute right-2 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-gray-500 shadow-sm transition hover:text-[#409eff]"
                      aria-label="下一张"
                      @click="moveGallery(1)"
                    >
                      <svg
                        class="h-4 w-4"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        stroke-width="2"
                      >
                        <path d="M9 5l7 7-7 7" stroke-linecap="round" stroke-linejoin="round" />
                      </svg>
                    </button>
                    <span
                      v-if="galleryItems.length > 1"
                      class="absolute right-2 top-2 rounded bg-black/45 px-1.5 py-0.5 text-[11px] text-white"
                    >
                      {{ galleryIndex + 1 }}/{{ galleryItems.length }}
                    </span>
                  </div>
                </div>
                <div v-else class="max-w-[280px] text-center">
                  <div class="text-[13px] font-medium text-gray-500">生成结果将出现在这里</div>
                  <p class="mt-1 text-[11px] leading-5 text-gray-400">
                    完成左侧的参考图上传与提示词填写后点击「开始生成」
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 右栏：历史 + 帮助 -->
    <aside class="hidden w-[280px] shrink-0 flex-col border-l border-gray-100 bg-white xl:flex">
      <div class="flex h-14 shrink-0 items-center justify-between border-b border-gray-100 px-4">
        <div class="min-w-0">
          <span class="block text-[14px] font-semibold">历史记录</span>
          <span class="block truncate text-[10px] text-gray-400">登录后按账号保存</span>
        </div>
        <el-button v-if="history.items.value.length" link size="small" @click="history.clear()">
          清空
        </el-button>
      </div>

      <div class="min-h-0 flex-1 overflow-y-auto p-2">
        <!-- 当前工具的使用说明：schema 下发，没配就不显示 -->
        <div v-if="guide" class="mb-2 rounded-lg border border-gray-100 bg-gray-50/60 p-3">
          <div class="text-[13px] font-medium text-gray-700">功能介绍</div>
          <p v-if="guide.intro" class="mt-1 text-[11px] leading-5 text-gray-500">
            {{ guide.intro }}
          </p>

          <template v-if="guide.steps?.length">
            <div class="mt-2.5 text-[12px] font-medium text-gray-600">使用步骤</div>
            <ol class="mt-1 space-y-1">
              <li
                v-for="(step, index) in guide.steps"
                :key="step"
                class="flex gap-1.5 text-[11px] leading-5 text-gray-500"
              >
                <span class="shrink-0 font-medium text-[#409eff]">{{ index + 1 }}.</span>
                <span>{{ step }}</span>
              </li>
            </ol>
          </template>

          <template v-if="guide.tips?.length">
            <div class="mt-2.5 text-[12px] font-medium text-gray-600">使用技巧</div>
            <ul class="mt-1 space-y-1">
              <li
                v-for="tip in guide.tips"
                :key="tip"
                class="flex gap-1.5 text-[11px] leading-5 text-gray-500"
              >
                <span class="shrink-0 text-green-500">·</span>
                <span>{{ tip }}</span>
              </li>
            </ul>
          </template>
        </div>

        <div
          v-for="item in history.items.value"
          :key="item.id"
          class="group flex items-center gap-2 rounded-lg p-2 transition hover:bg-gray-50"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-2 text-left"
            @click="openHistory(item)"
          >
            <span class="h-9 w-9 shrink-0 overflow-hidden rounded-md bg-gray-100">
              <img
                v-if="media.displayUrl(item.url)"
                :src="media.displayUrl(item.url)"
                alt=""
                class="h-full w-full object-cover"
              />
            </span>
            <span class="min-w-0">
              <span class="block truncate text-[12px] font-medium text-gray-700">{{
                item.toolLabel
              }}</span>
              <span class="block text-[11px] text-gray-400">{{ formatHistoryTime(item.at) }}</span>
            </span>
          </button>
          <button
            type="button"
            class="shrink-0 text-[11px] text-gray-300 opacity-0 transition group-hover:opacity-100 hover:text-red-400"
            @click="history.remove(item.id)"
          >
            删除
          </button>
        </div>

        <p
          v-if="!history.items.value.length"
          class="px-3 py-8 text-center text-[12px] text-gray-400"
        >
          还没有生成记录
        </p>
      </div>

      <div class="shrink-0 border-t border-gray-100 p-3">
        <div class="mb-1.5 text-[12px] font-medium text-gray-600">常见问题</div>
        <details class="border-b border-gray-50 py-1.5">
          <summary class="cursor-pointer list-none text-[11px] text-gray-500">
            支持哪些图片格式
          </summary>
          <p class="mt-1 text-[11px] leading-5 text-gray-400">
            PNG / JPEG / WebP，单张不超过 10MB，最多 4 张。
          </p>
        </details>
        <details class="border-b border-gray-50 py-1.5">
          <summary class="cursor-pointer list-none text-[11px] text-gray-500">生成需要多久</summary>
          <p class="mt-1 text-[11px] leading-5 text-gray-400">
            通常 20–40 秒，取决于素材大小与当前排队情况。
          </p>
        </details>
        <details class="py-1.5">
          <summary class="cursor-pointer list-none text-[11px] text-gray-500">
            结果保存在哪里
          </summary>
          <p class="mt-1 text-[11px] leading-5 text-gray-400">
            生成后自动同步到账号历史，右侧展示最近 20 条，也可直接下载到本地。
          </p>
        </details>
      </div>
    </aside>
  </div>
  </div>

  <el-dialog
    v-model="worksPickerVisible"
    title="从已有作品选择"
    width="min(92vw, 760px)"
    append-to-body
  >
    <div v-if="worksPickerError" class="py-8 text-center text-sm text-red-500">{{ worksPickerError }}</div>
    <div v-else-if="!worksPickerItems.length && worksPickerLoading" class="py-10 text-center text-sm text-gray-400">正在加载作品…</div>
    <div v-else-if="!worksPickerItems.length" class="py-10 text-center text-sm text-gray-400">暂无可选作品</div>
    <div v-else class="grid max-h-[55vh] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4">
      <button
        v-for="work in worksPickerItems"
        :key="work.fileId"
        type="button"
        class="group overflow-hidden rounded-md border border-gray-200 text-left hover:border-[#409eff]"
        @click="selectExistingWork(work)"
      >
        <div class="aspect-square bg-gray-50">
          <img
            v-if="media.displayUrl(work.url)"
            :src="media.displayUrl(work.url)"
            alt=""
            class="h-full w-full object-cover"
            loading="lazy"
          />
          <div v-else-if="worksPreviewFailed.has(work.fileId)" class="flex h-full w-full items-center justify-center px-2 text-center text-[11px] text-gray-400">
            无法预览，仍可直接选用
          </div>
          <div v-else class="commerce-work-pending h-full w-full" aria-label="作品加载中"></div>
        </div>
        <div class="truncate px-2 py-1.5 text-[11px] text-gray-600">{{ work.originalName || work.source || '作品' }}</div>
      </button>
    </div>
    <div v-if="worksPickerItems.length < worksPickerTotal" class="mt-3 text-center">
      <el-button size="small" :loading="worksPickerLoading" @click="loadWorksPage()">加载更多</el-button>
    </div>
    <template #footer>
      <el-button @click="worksPickerVisible = false">取消</el-button>
    </template>
  </el-dialog>

  <el-dialog
    v-model="previewVisible"
    title="生成图片预览"
    width="min(92vw, 1100px)"
    class="commerce-image-preview-dialog"
    append-to-body
    destroy-on-close
  >
    <div v-if="media.displayUrl(resultUrl)" class="commerce-image-preview">
      <img :src="media.displayUrl(resultUrl)" alt="生成结果大图预览" />
    </div>
  </el-dialog>
</template>

<style scoped>
/*
 * 棱镜背景是 z-index:-1 的绝对定位层，父级必须是层叠上下文，
 * 否则它会沉到下面的 bg-[#f8fafc] 之下，整层看不见。
 */
.commerce-workbench {
  position: relative;
  isolation: isolate;
}

.commerce-result-image-wrap {
  position: relative;
}

.commerce-result-image {
  cursor: zoom-in;
}

.commerce-result-zoom {
  position: absolute;
  top: 10px;
  right: 10px;
  opacity: 0.9;
  transition: opacity 0.16s ease;
}

.commerce-result-image-wrap:hover .commerce-result-zoom,
.commerce-result-image-wrap:focus-within .commerce-result-zoom {
  opacity: 1;
}

/* ============================================================
 * 生成中：原图占位 + 扫描带 + 假进度
 *
 * 设计取舍：
 * - 底图就是用户刚上传的那张，等待期画面不空、出图时同一位置替换；
 * - 扫描带只动 transform（不碰 background-position），避免每帧重绘整张图；
 * - 进度条是估算值，只升不降，失败时停在原位变色（见 .is-failed）。
 * ============================================================ */

.commerce-gen-frame {
  position: relative;
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 240px;
  overflow: hidden;
  border: 1px solid #e6ecf2;
  border-radius: 8px;
  background: #fff;
  animation: commerce-gen-in 0.28s ease-out;
}

/*
 * 绝对定位而不是留白撑开：`height: 100%` 在高度未定的父级里会退化成自适应，
 * 图片按原始比例把画框顶高，下面的步骤条和进度条就被挤出可视区了。
 */
.commerce-gen-source {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.commerce-gen-empty {
  color: #a9b4c0;
  font-size: 12px;
}

.commerce-gen-scan {
  display: block;
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
}

.commerce-gen-scan::before {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 100%;
  background: linear-gradient(
    180deg,
    transparent 0%,
    transparent 44%,
    rgba(64, 158, 255, 0.12) 47%,
    rgba(64, 158, 255, 0.42) 50%,
    rgba(64, 158, 255, 0.12) 53%,
    transparent 56%,
    transparent 100%
  );
  transform: translateY(-100%);
  animation: commerce-gen-scan 2.6s cubic-bezier(0.4, 0, 0.6, 1) infinite;
}

.commerce-gen-badge,
.commerce-gen-clock {
  position: absolute;
  top: 8px;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.86);
  color: #64748b;
  font-size: 11px;
  line-height: 16px;
}

.commerce-gen-badge {
  left: 8px;
}

.commerce-gen-clock {
  right: 8px;
  font-variant-numeric: tabular-nums;
}

.commerce-gen-status {
  display: flex;
  flex-direction: column;
  gap: 7px;
  margin-top: 10px;
}

.commerce-gen-steps {
  display: flex;
  align-items: center;
  gap: 14px;
  color: #9aa6b4;
  font-size: 11px;
}

.commerce-gen-step {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.commerce-gen-step i {
  display: inline-flex;
  width: 14px;
  height: 14px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #f1f4f8;
  color: #9aa6b4;
  font-size: 10px;
  font-style: normal;
}

.commerce-gen-step.is-done i {
  background: #eaf3de;
  color: #3b6d11;
}

.commerce-gen-step.is-active {
  color: #1f6fb2;
}

.commerce-gen-step.is-active i {
  background: #e6f1fb;
  color: #185fa5;
}

.commerce-gen-step.is-failed {
  color: #b23c3c;
}

.commerce-gen-step.is-failed i {
  background: #fcebeb;
  color: #a32d2d;
}

.commerce-gen-bar {
  height: 3px;
  overflow: hidden;
  border-radius: 2px;
  background: #eef2f7;
}

.commerce-gen-bar > span {
  display: block;
  height: 100%;
  border-radius: 2px;
  background: #409eff;
  transition: width 0.9s cubic-bezier(0.22, 1, 0.36, 1);
}

.commerce-gen-bar.is-slow > span {
  background: #e6a23c;
}

.commerce-gen-bar.is-failed > span {
  background: #e06767;
  transition: none;
}

.commerce-gen-hint {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 0;
  color: #64748b;
  font-size: 12px;
  line-height: 1.6;
}

.commerce-gen-narration {
  max-height: 44px;
  margin: 0;
  overflow-y: auto;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.6;
}

.commerce-result-image {
  animation: commerce-gen-in 0.32s ease-out;
}

@keyframes commerce-gen-scan {
  from {
    transform: translateY(-100%);
  }
  to {
    transform: translateY(100%);
  }
}

@keyframes commerce-gen-in {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

.commerce-image-preview {
  display: flex;
  max-height: calc(90vh - 120px);
  align-items: center;
  justify-content: center;
  overflow: auto;
  background: #f4f6f8;
}

.commerce-image-preview img {
  display: block;
  max-width: 100%;
  max-height: calc(90vh - 120px);
  object-fit: contain;
}

/* 受保护作品图未就绪时的占位，避免 <img src=""> 被浏览器渲染成裂图 */
.commerce-work-pending {
  background: linear-gradient(100deg, #f1f5f9 30%, #e9eef5 50%, #f1f5f9 70%);
  background-size: 220% 100%;
  animation: commerce-work-pending-shimmer 1.2s ease-in-out infinite;
}

@keyframes commerce-work-pending-shimmer {
  from {
    background-position: 120% 0;
  }
  to {
    background-position: -120% 0;
  }
}

@media (prefers-reduced-motion: reduce) {
  .commerce-work-pending {
    animation: none;
  }
}

.commerce-home {
  width: min(1180px, 100%);
  min-height: 100%;
  margin: 0 auto;
  padding: 28px 30px 36px;
}

.commerce-welcome {
  display: grid;
  grid-template-columns: minmax(0, 1.28fr) minmax(330px, 0.72fr);
  gap: 34px;
  align-items: center;
  padding: 28px 30px;
  border: 1px solid #dce8ef;
  border-radius: 8px;
  background: #eef7fb;
}

.commerce-welcome__copy h2 {
  margin: 10px 0 9px;
  color: #172033;
  font-size: 27px;
  line-height: 1.3;
  font-weight: 650;
  letter-spacing: 0;
}

.commerce-welcome__copy > p {
  max-width: 610px;
  margin: 0;
  color: #607086;
  font-size: 13px;
  line-height: 1.8;
}

.commerce-welcome__eyebrow {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #177c67;
  font-size: 12px;
  font-weight: 600;
}

.commerce-live-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #18a77b;
  box-shadow: 0 0 0 4px rgba(24, 167, 123, 0.11);
  animation: commerce-live-pulse 2.4s ease-in-out infinite;
}

.commerce-welcome__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 9px 22px;
  margin-top: 18px;
  color: #6c7b8e;
  font-size: 12px;
}

.commerce-welcome__stats strong {
  margin-right: 3px;
  color: #26354a;
  font-size: 14px;
}

.commerce-primary-action {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  margin-top: 19px;
  padding: 9px 15px;
  border: 0;
  border-radius: 7px;
  background: #16876f;
  color: #fff;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    transform 0.18s ease;
}

.commerce-primary-action:hover {
  background: #10725e;
  transform: translateY(-1px);
}

.commerce-spotlight {
  position: relative;
  min-width: 0;
  padding: 18px;
  overflow: hidden;
  border: 1px solid rgba(120, 151, 169, 0.24);
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.86);
  box-shadow: 0 14px 32px rgba(37, 67, 87, 0.08);
}

.commerce-spotlight__rail {
  display: flex;
  gap: 7px;
  margin-bottom: 16px;
}

.commerce-spotlight__rail-item {
  display: inline-flex;
  width: 30px;
  height: 30px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid #e5ebf0;
  border-radius: 7px;
  background: #fff;
  color: #8190a2;
  font-size: 14px;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    color 0.18s ease,
    transform 0.18s ease;
}

.commerce-spotlight__rail-item:hover,
.commerce-spotlight__rail-item.active {
  border-color: var(--tool-accent);
  color: var(--tool-accent);
  transform: translateY(-2px);
}

.commerce-spotlight__current {
  display: grid;
  width: 100%;
  grid-template-columns: 48px minmax(0, 1fr) auto;
  gap: 13px;
  align-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.commerce-spotlight__current > i {
  color: #96a4b4;
  font-size: 17px;
  transition:
    color 0.18s ease,
    transform 0.18s ease;
}

.commerce-spotlight__current:hover > i {
  color: #16876f;
  transform: translate(2px, -2px);
}

.commerce-spotlight__icon {
  display: inline-flex;
  width: 48px;
  height: 48px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  color: #fff;
  font-size: 22px;
}

.commerce-spotlight__meta {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.commerce-spotlight__meta small {
  margin-bottom: 2px;
  color: #96a3b3;
  font-size: 10px;
}

.commerce-spotlight__meta strong {
  color: #223047;
  font-size: 14px;
  font-weight: 650;
}

.commerce-spotlight__meta span {
  overflow: hidden;
  margin-top: 3px;
  color: #768598;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commerce-spotlight__progress {
  height: 2px;
  margin-top: 17px;
  overflow: hidden;
  border-radius: 2px;
  background: #e8eef2;
}

.commerce-spotlight__progress span {
  display: block;
  width: 100%;
  height: 100%;
  transform-origin: left center;
  background: #16876f;
  animation: commerce-progress 3.2s linear forwards;
}

.spotlight-swap-enter-active,
.spotlight-swap-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.18s ease;
}

.spotlight-swap-enter-from {
  opacity: 0;
  transform: translateY(7px);
}

.spotlight-swap-leave-to {
  opacity: 0;
  transform: translateY(-5px);
}

.commerce-home__content {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(280px, 1fr);
  gap: 28px;
  margin-top: 28px;
}

.commerce-home-section {
  min-width: 0;
}

.commerce-section-head {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 13px;
}

.commerce-section-head h3 {
  margin: 0;
  color: #202c3f;
  font-size: 15px;
  font-weight: 650;
}

.commerce-section-head p {
  margin: 3px 0 0;
  color: #98a4b3;
  font-size: 11px;
}

.commerce-section-head > span {
  color: #a2adbb;
  font-size: 10px;
}

.commerce-tool-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.commerce-tool-card {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  gap: 11px;
  align-items: center;
  min-width: 0;
  padding: 13px;
  border: 1px solid #e8ecf1;
  border-radius: 8px;
  background: #fff;
  text-align: left;
  cursor: pointer;
  opacity: 0;
  animation: commerce-card-enter 0.42s ease forwards;
  animation-delay: var(--enter-delay);
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    transform 0.18s ease;
}

.commerce-tool-card:hover {
  border-color: #cddbe3;
  box-shadow: 0 8px 18px rgba(37, 57, 78, 0.07);
  transform: translateY(-2px);
}

.commerce-tool-card > i {
  color: #a6b0bd;
  font-size: 15px;
}

.commerce-tool-card__icon {
  display: inline-flex;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
  border-radius: 7px;
  color: #fff;
  font-size: 18px;
}

.commerce-tool-card__copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.commerce-tool-card__copy strong {
  overflow: hidden;
  color: #263449;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commerce-tool-card__copy span {
  overflow: hidden;
  margin-top: 3px;
  color: #8a97a7;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commerce-category-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.commerce-category-row {
  display: grid;
  grid-template-columns: 68px minmax(0, 1fr) auto;
  gap: 10px;
  align-items: center;
  min-height: 48px;
  padding: 8px 10px;
  border: 1px solid #e9edf1;
  border-radius: 8px;
  background: #fff;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease;
}

.commerce-category-row:hover {
  border-color: #d7e1e7;
  background: #f8fbfc;
}

.commerce-category-row > i {
  color: #a8b2be;
}

.commerce-category-row__icons {
  display: flex;
}

.commerce-category-row__icons > span {
  display: inline-flex;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  margin-left: -7px;
  border: 2px solid #fff;
  border-radius: 7px;
  color: #fff;
  font-size: 12px;
}

.commerce-category-row__icons > span:first-child {
  margin-left: 0;
}

.commerce-category-row__copy {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.commerce-category-row__copy strong {
  overflow: hidden;
  color: #344156;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.commerce-category-row__copy small {
  margin-top: 2px;
  color: #9ba7b5;
  font-size: 10px;
}

.commerce-workflow {
  display: grid;
  position: relative;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  margin-top: 31px;
  padding: 18px 20px;
  overflow: hidden;
  border: 1px solid #e7ebef;
  border-radius: 8px;
  background: #fff;
}

.commerce-workflow__line {
  position: absolute;
  top: 0;
  right: 0;
  left: 0;
  height: 2px;
  overflow: hidden;
  background: #edf1f4;
}

.commerce-workflow__line span {
  position: absolute;
  top: -2px;
  left: 0;
  width: 30px;
  height: 6px;
  border-radius: 6px;
  background: #f0a33b;
  animation: commerce-workflow-run 4.4s ease-in-out infinite;
}

.commerce-workflow__step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.commerce-workflow__step > span {
  color: #16876f;
  font-size: 11px;
  font-weight: 700;
}

.commerce-workflow__step div {
  display: flex;
  min-width: 0;
  flex-direction: column;
}

.commerce-workflow__step strong {
  color: #334056;
  font-size: 12px;
  font-weight: 600;
}

.commerce-workflow__step small {
  margin-top: 3px;
  color: #98a4b2;
  font-size: 10px;
  line-height: 1.5;
}

@keyframes commerce-live-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 3px rgba(24, 167, 123, 0.09);
  }
  50% {
    box-shadow: 0 0 0 6px rgba(24, 167, 123, 0.02);
  }
}

@keyframes commerce-progress {
  from {
    transform: scaleX(0);
  }
  to {
    transform: scaleX(1);
  }
}

@keyframes commerce-card-enter {
  from {
    opacity: 0;
    transform: translateY(8px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@keyframes commerce-workflow-run {
  0% {
    transform: translateX(-30px);
  }
  50%,
  100% {
    transform: translateX(calc(1180px - 30px));
  }
}

@media (max-width: 1050px) {
  .commerce-welcome {
    grid-template-columns: 1fr;
  }

  .commerce-home__content {
    grid-template-columns: 1fr;
  }

  .commerce-category-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 760px) {
  .commerce-home {
    padding: 18px 16px 28px;
  }

  .commerce-welcome {
    padding: 22px 20px;
  }

  .commerce-tool-grid,
  .commerce-category-list,
  .commerce-workflow {
    grid-template-columns: 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .commerce-live-dot,
  .commerce-spotlight__progress span,
  .commerce-tool-card,
  .commerce-workflow__line span,
  .commerce-gen-frame,
  .commerce-result-image {
    animation: none;
  }

  /* 关掉动效也要留住信息：扫描带隐藏，进度条直接跳到终点，不做过渡 */
  .commerce-gen-scan {
    display: none;
  }

  .commerce-gen-bar > span {
    transition: none;
  }

  .commerce-tool-card {
    opacity: 1;
  }

  .spotlight-swap-enter-active,
  .spotlight-swap-leave-active {
    transition: none;
  }
}
</style>
