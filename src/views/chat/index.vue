<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { PanelLeftOpen } from 'lucide-vue-next'
import FeatureToast from './components/FeatureToast.vue'
import SideNav from '@/components/layout/SideNav.vue'
import HistoryDrawer from './components/HistoryDrawer.vue'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import AuroraBackground from '@/components/AuroraBackground.vue'
import ModelPicker from './components/ModelPicker.vue'
import NotificationBell from '@/components/layout/NotificationBell.vue'
import ImageGenPlaceholder from './components/ImageGenPlaceholder.vue'
import { useGenerationJobs } from './composables/useGenerationJobs'
import {
  bagOf,
  findInBag,
  historyPageMeta,
  isViewingSession,
  messageBags,
  nextLocalMessageId,
  ensureChatAuthBridge,
  resetChatRuntime,
  setChatViewAlive,
  setChatViewSessionId,
} from './chatRuntime'
import { useRoute, useRouter } from 'vue-router'
import { setDynamicDocumentTitle } from '@/router/seo'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { useNavigationVisibility } from '@/composables/useNavigationVisibility'
import {
  activateChatMessage,
  appendChatMessages,
  appendChatUserMessage,
  batchDeleteChatSessions,
  CHAT_STREAM_MAX_RETRIES,
  CHAT_STREAM_RETRY_BASE_MS,
  ChatStreamFailedError,
  createChatSession,
  deleteChatSession,
  generateImage,
  fetchChatMessagesPage,
  getChatSession,
  isNetworkChatError,
  isRetryableChatError,
  listChatSessions,
  recordFailedChatTurn,
  shouldBackfillFailedChatTurn,
  renameChatSession,
  sleepWithAbort,
  streamChat,
  fetchImageModelFamilies,
  type ChatMsg,
  type ChatSessionItem,
  type ChatSessionMessage,
  type StreamChatResult,
} from '@/api/chat'
import { ApiError } from '@/api/backend'
import {
  fetchModelCatalog,
  fetchModelFamilies,
  type ModelSummary,
  type PublicModelFamily,
} from '@/api/modelCatalog'
import { DEFAULT_AVATAR_URL } from '@/assets/defaultAvatar'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { copyToClipboard } from '@/utils/clipboard'
import { isWorkbenchConversationTitle } from '@/utils/conversationKind'
import MarkdownHtml from '@/components/MarkdownHtml.vue'
import { resolveMediaUrl, resolveMediaUrls } from '@/utils/mediaUrl'
import { downloadMediaFile } from '@/utils/protectedMedia'
import { CHAT_ERROR_GENERIC, toUserFacingChatError, toUserFacingError } from '@/utils/backendError'
import { readLastChatConversationId, storeLastChatConversationId } from '@/utils/chatNavigation'
import { fetchCurrentBanner } from '@/api/banner'
import type { BannerConfig } from '@/api/bannerAdmin'
import ComposerBox, {
  type CreativeModelOption,
  type PendingImage,
} from './components/ComposerBox.vue'
import { CHAT_MAX_CONTENT_CHARS } from '@/constants/chatLimits'
import {
  DEFAULT_IMAGE_SIZE,
  charts,
  parseImageCountFromText,
  promptPool,
  quickActions,
  resolveImageCount,
  type ChatAttachment,
  type ChatMessage,
  type ChatMode,
  type QuickAction,
} from './data'
import { buildMessageTimeLabels } from './formatMessageTime'
import { resolveChatModelKey } from './modelSelection'
import {
  CHAT_INFLIGHT_MAX_WAIT_MS,
  CHAT_INFLIGHT_POLL_MS,
  forgetChatInflight,
  inflightTurnSettled,
  readChatInflight,
  rememberChatInflight,
} from './chatInflight'
import { useShellTheme } from '@/composables/useShellTheme'
import '@/styles/shell.css'
import './new-chat.css'

const router = useRouter()
const route = useRoute()
const app = useAppStore()
const auth = useAuthStore()
const media = useProtectedMedia()
const message = useMessage()
const { requireLogin } = useLoginGate()
const { sections: visibleNavSections } = useNavigationVisibility()
const chatLogo = computed(() => app.logoUrl('chat'))
const assistantLogo = computed(() => app.logoUrl('assistant'))
const {
  isRunning,
  startJob,
  stopJob,
  finishJob,
  clearUnread,
  clearFailed,
  badgeMap,
  stopAll,
  getJob,
} = useGenerationJobs()

/**
 * 刷新 / 关页中：fetch 常变成 Failed to fetch（不是 AbortError）。
 * 只用来禁止 failed-turn 补写；不要 abort —— GPT 式续跑靠服务端，前端重开后轮询接回。
 */
let pageUnloading = false
let inflightPollTimer: ReturnType<typeof setInterval> | null = null

watch(
  () => auth.user?.avatarUrl,
  (url) => {
    if (url) void media.load(url)
  },
  { immediate: true },
)

const userAvatarUrl = computed(() => {
  const url = auth.user?.avatarUrl
  if (!url) return DEFAULT_AVATAR_URL
  return media.displayUrl(url) || DEFAULT_AVATAR_URL
})

const { isLight: chatThemeIsLight, toggleTheme: toggleChatTheme } = useShellTheme()

const bannerHidden = ref(true)
const currentBanner = ref<BannerConfig | null>(null)
const siderCollapsed = ref(false)
const siderOpen = ref(false)
const CHAT_HISTORY_PANEL_STORAGE_KEY = 'chat-history-panel-open'
const historyDocked = ref(
  typeof window !== 'undefined' && window.matchMedia('(min-width: 901px)').matches,
)
const historyOpen = ref(historyDocked.value && readHistoryPanelOpen())
const activeNavKey = ref('chat')
const modelPanelOpen = ref(false)
const headerQuery = ref('')
const quickMoreOpen = ref(false)

const models = ref<ModelSummary[]>([])
const modelFamilies = ref<PublicModelFamily[]>([])
const selectedModelKey = ref('')
const modelsLoading = ref(false)
const chatMode = ref<ChatMode>('default')
const deepThink = ref(false)
const internet = ref(false)
const imageSize = ref(DEFAULT_IMAGE_SIZE)
const creativeOpen = ref(false)
const selectedImageModelKey = ref('')
const imageCount = ref(1)
const imageModelOptions = ref<CreativeModelOption[]>([])

const currentModel = computed(
  () => models.value.find((model) => model.modelKey === selectedModelKey.value) || null,
)
const currentModelLabel = computed(
  () => currentModel.value?.modelName || (selectedModelKey.value ? '模型不可用' : '暂无可用模型'),
)
const isImageModel = computed(() => currentModel.value?.modelType === 'IMAGE')
const supportsThinking = computed(() => currentModel.value?.thinking === true)
watch(supportsThinking, (supported) => {
  if (!supported) deepThink.value = false
})
const supportsWebSearch = computed(() => currentModel.value?.supportsWebSearch === true)
watch(supportsWebSearch, (supported) => {
  if (!supported) internet.value = false
})

const inputTop = ref('')
const inputDock = ref('')
const pendingImages = ref<PendingImage[]>([])
const imageUploading = ref(false)
const currentSessionId = ref<number | null>(null)
const sessions = ref<ChatSessionItem[]>([])

/** 各会话消息缓存 / 翻页 meta：模块单例，切路由卸载后后台任务仍能写入 */
const draftMessages = ref<ChatMessage[]>([])

function turnGroupKey(m: ChatMessage): number {
  return m.turnGroupId ?? m.id
}

/** 时间线：每组只展示 active 版本；整组都 inactive（被编辑截断）则隐藏 */
function timelineOf(bag: ChatMessage[]): ChatMessage[] {
  const groups = new Map<number, ChatMessage[]>()
  const order: number[] = []
  for (const m of bag) {
    const g = turnGroupKey(m)
    if (!groups.has(g)) {
      groups.set(g, [])
      order.push(g)
    }
    groups.get(g)!.push(m)
  }
  const out: ChatMessage[] = []
  for (const g of order) {
    const versions = groups.get(g)!
    if (!versions.some((v) => v.active !== false)) continue
    const active = versions.find((v) => v.active !== false) ?? versions[versions.length - 1]!
    active.versionCount = Math.max(active.versionCount || 1, versions.length)
    out.push(active)
  }
  return out
}

function versionsOf(bag: ChatMessage[], m: ChatMessage): ChatMessage[] {
  const g = turnGroupKey(m)
  return bag
    .filter((x) => turnGroupKey(x) === g)
    .slice()
    .sort((a, b) => (a.version || 1) - (b.version || 1) || a.id - b.id)
}

/** 仅正数视为服务端 id；同组旧版本也可能已落库（失败后重试场景） */
function serverMessageId(m: ChatMessage, bag: ChatMessage[]): number | undefined {
  if (m.id > 0) return m.id
  const siblings = versionsOf(bag, m)
  for (let i = siblings.length - 1; i >= 0; i--) {
    const id = siblings[i]!.id
    if (id > 0) return id
  }
  return undefined
}

const messages = computed<ChatMessage[]>(() => {
  const id = currentSessionId.value
  if (id == null) return draftMessages.value
  return timelineOf(bagOf(id))
})

/** 微信风格：间隔超过 5 分钟（或首条）插入时间条文案 */
const messageTimeLabels = computed(() => buildMessageTimeLabels(messages.value))

/** 有会话 ID 即进入对话页（含失败后仅有错误气泡、或历史空壳补写前），避免点历史仍停在欢迎页 */
const inChat = computed(() => currentSessionId.value != null)
/**
 * 首屏 composer 与对话态 dock 共用同一个 creativeOpen。
 * 若不主动收起，从首屏发第一条消息后，dock 的创作浮层会「凭空」处于展开态。
 */
watch(inChat, () => {
  creativeOpen.value = false
})
watch(isImageModel, () => {
  creativeOpen.value = false
})
const isChatPage = computed(() => activeNavKey.value === 'chat')
const streaming = computed(() => isRunning(currentSessionId.value))
const sessionBadges = computed(() => badgeMap())

const copyHint = ref('')
/** 消息操作栏「复制」成功态：图标切对勾，按钮旁浮层提示 */
const copiedMessageId = ref<number | null>(null)
let copiedMessageTimer: ReturnType<typeof setTimeout> | null = null
const lightboxUrl = ref<string | null>(null)
/** 贴底才跟随流式滚动 */
const stickToBottom = ref(true)
const editingUserId = ref<number | null>(null)
const editDraft = ref('')
const editTextareaRef = ref<HTMLTextAreaElement | null>(null)
const softToast = ref<{ text: string; sessionId: number } | null>(null)
let softToastTimer: ReturnType<typeof setTimeout> | null = null

/** 提示条「查看」：先跳会话再收起（模板里不写多语句 handler，见 pickQuickMore） */
function openSoftToastSession() {
  const toast = softToast.value
  if (!toast) return
  void openSession(toast.sessionId)
  softToast.value = null
}
const PAGE_TITLE = 'Aurora AI'
let titleFlashTimer: ReturnType<typeof setInterval> | null = null
const BANNER_DISMISS_STORAGE_PREFIX = 'boundary_banner_dismissed_'

const bannerContentParts = computed(() => {
  const content = currentBanner.value?.content || ''
  const highlight = currentBanner.value?.highlightText?.trim() || ''
  if (!highlight || !content.includes(highlight)) return [{ text: content, highlight: false }]
  return content.split(highlight).flatMap((part, index, all) => {
    const chunks = [{ text: part, highlight: false }]
    if (index < all.length - 1) chunks.push({ text: highlight, highlight: true })
    return chunks
  })
})

function bannerDismissKey(id: number) {
  return `${BANNER_DISMISS_STORAGE_PREFIX}${id}`
}

function closeBanner() {
  bannerHidden.value = true
  const banner = currentBanner.value
  if (!banner || banner.dismissible === false) return
  try {
    localStorage.setItem(bannerDismissKey(banner.id), '1')
  } catch {
    /* localStorage 不可写时只关闭当前页面 */
  }
}

function openBannerLink() {
  const url = currentBanner.value?.linkUrl?.trim()
  if (!url) return
  if (/^https?:\/\//i.test(url)) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  if (url.startsWith('#')) {
    window.location.hash = url
    return
  }
  void router.push(url)
}

async function loadCurrentBanner() {
  const banner = await fetchCurrentBanner()
  if (!banner) return
  if (banner.status && String(banner.status).toUpperCase() !== 'ACTIVE') return
  if (!banner.title && !banner.content && !banner.imageUrl) return
  currentBanner.value = banner
  let dismissed = false
  if (banner.dismissible !== false) {
    try {
      dismissed = localStorage.getItem(bannerDismissKey(banner.id)) === '1'
    } catch {
      dismissed = false
    }
  }
  bannerHidden.value = dismissed
}

function mapStoredMessage(m: ChatSessionMessage): ChatMessage {
  const st = (m.status || '').toUpperCase()
  const role = m.role as 'user' | 'assistant'
  const fromApi = (m.attachments || [])
    .filter((a) => !!a.url)
    .map((a) => ({
      id: a.id,
      url: resolveMediaUrl(a.url),
      name: a.name || '附件',
      mimeType: a.mimeType,
      sizeBytes: a.sizeBytes,
    }))
  const imageUrls = fromApi
    .filter(isImageAttachmentMeta)
    .map((a) => a.url)
    .filter(Boolean)
  const attachmentIds = fromApi
    .map((a) => a.id)
    .filter((id): id is number => typeof id === 'number' && id > 0)
  const thinking = (m.thinking || '').trim()
  const id = m.id > 0 ? m.id : nextLocalMessageId()
  // 仅有思考、无正文/附件的 COMPLETED（上游提前结束）也按失败展示，否则重开后空白且无重试/版本切换
  const emptyAssistant =
    role === 'assistant' &&
    st === 'COMPLETED' &&
    !(m.content || '').trim() &&
    !fromApi.length &&
    !imageUrls.length
  const failed = st === 'FAILED' || emptyAssistant
  const cancelled = st === 'CANCELLED'
  const rawFail = m.errorMessage || m.content || (emptyAssistant ? CHAT_ERROR_GENERIC : '')
  return {
    id,
    role,
    content: failed ? toUserFacingChatError(rawFail || CHAT_ERROR_GENERIC) : m.content || '',
    createdAt: m.createdAt || undefined,
    turnGroupId: m.turnGroupId ?? id,
    version: m.version ?? 1,
    active: m.active !== false,
    versionCount: m.versionCount ?? 1,
    thinking: thinking || undefined,
    images: imageUrls.length ? imageUrls : undefined,
    attachments: fromApi.length ? fromApi : undefined,
    attachmentIds: attachmentIds.length ? attachmentIds : undefined,
    modelLabel:
      (m.modelName || '').trim() ||
      modelLabelFor(m.modelId || '') ||
      (m.modelId || '').trim() ||
      undefined,
    status: (failed ? 'error' : cancelled ? 'stopped' : 'done') as ChatMessage['status'],
    // 刷新中断后服务端写 CANCELLED：重开要能看到「已停止」并点再生成（GPT 式）
    stopped: cancelled || undefined,
  }
}

const DOC_EXT_RE = /\.(txt|md|csv|json|pdf|docx|xlsx|pptx)$/i
const IMG_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg)$/i

function isImageAttachmentMeta(item: { name?: string; mimeType?: string; url?: string }) {
  const mime = (item.mimeType || '').toLowerCase().trim()
  const name = (item.name || '').toLowerCase()
  if (DOC_EXT_RE.test(name)) return false
  if (mime.startsWith('image/')) return true
  if (mime && mime !== 'application/octet-stream') return false
  if (IMG_EXT_RE.test(name)) return true
  if (item.url && IMG_EXT_RE.test(item.url)) return true
  return false
}

function attachmentDisplaySrc(att: ChatAttachment) {
  if (!isImageAttachmentMeta(att)) return ''
  if (att.previewUrl) return att.previewUrl
  if (!att.url) return ''
  return media.displayUrl(att.url) || ''
}

function messageImageSrc(url: string) {
  return media.displayUrl(url) || ''
}

function fileIconClass(name: string) {
  const n = name.toLowerCase()
  if (n.endsWith('.pdf')) return 'ri-file-pdf-2-line'
  if (n.endsWith('.ppt') || n.endsWith('.pptx')) return 'ri-file-ppt-2-line'
  if (n.endsWith('.doc') || n.endsWith('.docx')) return 'ri-file-word-2-line'
  if (n.endsWith('.xls') || n.endsWith('.xlsx') || n.endsWith('.csv')) return 'ri-file-excel-2-line'
  if (n.endsWith('.md')) return 'ri-markdown-line'
  return 'ri-file-text-line'
}

function fileTypeLabel(att: { name: string; mimeType?: string }) {
  const n = (att.name || '').toLowerCase()
  if (n.endsWith('.xlsx') || n.endsWith('.xls') || n.endsWith('.csv')) return 'Excel 表格'
  if (n.endsWith('.md')) return 'Markdown 文档'
  if (n.endsWith('.pdf')) return 'PDF'
  if (n.endsWith('.doc') || n.endsWith('.docx')) return 'Word 文档'
  if (att.mimeType?.startsWith('image/')) return '图片'
  return '文件'
}

function formatFileSize(bytes?: number) {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/** 助手消息里可下载的非图片附件（模型生成的 md/xlsx 等） */
function downloadableFiles(m: ChatMessage) {
  return (m.attachments || []).filter((att) => !!att.url && !isImageAttachmentMeta(att))
}

const downloadingUrls = ref<Record<string, boolean>>({})

watch(
  messages,
  (list) => {
    const urls: string[] = []
    for (const m of list) {
      for (const url of m.images || []) urls.push(url)
      for (const att of m.attachments || []) {
        if (isImageAttachmentMeta(att) && att.url && !att.previewUrl) urls.push(att.url)
      }
    }
    if (urls.length) void media.loadMany(urls)
  },
  { deep: true },
)

const palette = ['#4D6BFE', '#00B3A5', '#F5A623', '#7C5CFF', '#E85D4C', '#2F6F4E']

/** 对话记录展示条数 */
const CHAT_HISTORY_LIMIT = 50

/**
 * 加载对话记录。
 *
 * <p>隔离以后端 `conversation_type` 为准：`listChatSessions` 只查 `CHAT`，绘画（`PAINTING`）
 * 和早期视频工作台（`VIDEO`）的作品容器都不会进对话记录。这里再按标题前缀兜一层，只为
 * 「前端先上、后端未升级」的灰度期兜底（见 `@/utils/conversationKind`），后端就绪后它是空操作。</p>
 */
async function loadSessions() {
  try {
    const all = await listChatSessions(CHAT_HISTORY_LIMIT)
    sessions.value = all.filter((item) => !isWorkbenchConversationTitle(item.title))
  } catch {
    sessions.value = []
  }
}

/** 从地址栏解析会话 ID（`?conversation=123`），刷新后据此恢复当前对话。 */
function parseConversationQuery(raw: unknown): number | null {
  const s = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw[0] : null
  if (typeof s !== 'string' || !s) return null
  const id = Number(s)
  return Number.isInteger(id) && id > 0 ? id : null
}

function syncConversationInUrl(id: number | null) {
  // 与地址栏同步记住上次会话，从绘画/智能体等模块返回时可恢复
  storeLastChatConversationId(id)
  const next = id != null && id > 0 ? String(id) : undefined
  const cur = parseConversationQuery(route.query.conversation)
  const curStr = cur != null ? String(cur) : undefined
  if (next === curStr) return
  void router.replace({
    query: {
      ...route.query,
      conversation: next,
    },
  })
}

const CHAT_MODEL_STORAGE_KEY = 'boundary_chat_model_key'

function readStoredModelKey(): string {
  try {
    return localStorage.getItem(CHAT_MODEL_STORAGE_KEY)?.trim() || ''
  } catch {
    return ''
  }
}

function storeModelKey(modelKey: string) {
  try {
    if (modelKey) localStorage.setItem(CHAT_MODEL_STORAGE_KEY, modelKey)
    else localStorage.removeItem(CHAT_MODEL_STORAGE_KEY)
  } catch {
    /* 持久化不可用时仍允许当前页面选择 */
  }
}

function modelLabelFor(modelKey: string): string | undefined {
  if (!modelKey) return undefined
  return models.value.find((model) => model.modelKey === modelKey)?.modelName
}

/** 历史气泡固定用消息上的模型名；没有才退回通用文案，绝不跟当前选择器联动 */
function assistantModelLabel(message: { modelLabel?: string }) {
  const label = (message.modelLabel || '').trim()
  return label || '模型'
}

function setSelectedModelKey(modelKey: string) {
  const nextKey = resolveChatModelKey(models.value, modelKey)
  selectedModelKey.value = nextKey
  storeModelKey(nextKey)
}

async function loadImageModels() {
  try {
    const families = await fetchImageModelFamilies()
    const options: CreativeModelOption[] = []
    for (const family of families) {
      for (const variant of family.variants || []) {
        const key = (variant.modelId || '').trim()
        if (!key) continue
        options.push({
          value: key,
          label: variant.name || family.name || key,
        })
      }
    }
    imageModelOptions.value = options
    ensureImageModelKey(selectedImageModelKey.value)
  } catch {
    imageModelOptions.value = []
  }
}

/**
 * 图片模型始终给一个明确的值。
 *
 * <p>以前用户没选就是 undefined，由后端「站点默认」替他挑 —— 那是运维配置（本地这份默认还指向一个
 * 没有成员的组），界面上看不到、会话里也不存，出图换了模型没人察觉。改成「没选就落到当前可用的
 * 第一个」，界面上看得见、请求里带得走，后端就不用替对话模块猜了。</p>
 *
 * @param preferred 调用方手上的候选值（会话里存过的、或当前已选的）
 */
function ensureImageModelKey(preferred?: string) {
  const options = imageModelOptions.value
  const candidate = (preferred || '').trim()
  const first = options[0]
  if (!first) {
    // 目录还没回来（打开已有会话时常是这种顺序）：先留着会话里存的值，
    // 等 loadImageModels 拿到列表后再校正，别在这里把它抹掉。
    selectedImageModelKey.value = candidate
    return
  }
  if (options.some((item) => item.value === candidate)) {
    selectedImageModelKey.value = candidate
    return
  }
  selectedImageModelKey.value = first.value
}

async function loadModels(force = false, notifyInvalid = false) {
  if (modelsLoading.value) return
  modelsLoading.value = true
  try {
    const [catalog, families] = await Promise.all([
      fetchModelCatalog('CHAT', { force }),
      fetchModelFamilies('CHAT', { force }).catch(() => null),
    ])
    models.value = catalog.models
    modelFamilies.value = families?.families ?? []
    const previous = selectedModelKey.value.trim() || readStoredModelKey()
    const nextKey = resolveChatModelKey(catalog.models, previous)
    setSelectedModelKey(nextKey)
    if (previous && nextKey !== previous && notifyInvalid) {
      showToast('模型不可用')
      toastDesc.value = '原模型已停用或不在当前站点目录中，请重新选择。'
    }
    void loadImageModels()
  } catch (error) {
    models.value = []
    modelFamilies.value = []
    setSelectedModelKey('')
    showToast('模型加载失败')
    toastDesc.value = toUserFacingError(error, '请确认后端服务正常。')
  } finally {
    modelsLoading.value = false
  }
}

watch(modelPanelOpen, (open) => {
  if (open) void loadModels(true, true)
})

/**
 * 只有「模型真的不可用」才清空选择并重载目录。
 *
 * <p>早前这里把 400 一律当成「模型类型不匹配」：任何参数错误（例如消息过长触发的
 * title 校验）都会弹一个跟原因无关的框，还顺手把用户选好的模型清掉，只能重新选一遍。
 * 现在先看业务码/文案是否真的指向模型，其余 400 交给通用的失败文案。</p>
 */
async function handleModelSelectionError(error: unknown): Promise<boolean> {
  if (!(error instanceof ApiError)) return false
  if (error.status !== 400 && error.status !== 404) return false
  const code = (error.code || '').toUpperCase()
  const modelScoped =
    error.status === 404 ||
    code === 'MODEL_UNAVAILABLE' ||
    /模型/.test(error.message || '')
  if (!modelScoped) return false
  setSelectedModelKey('')
  showToast('模型不可用')
  toastDesc.value = '该模型已停用或不在当前站点，请重新选择后再发送。'
  await loadModels(true, false)
  return true
}

const promptOffset = ref(0)
const chartsExpanded = ref(false)
const workspaceRef = ref<HTMLElement | null>(null)
const composerTopRef = ref<InstanceType<typeof ComposerBox> | null>(null)
const composerDockRef = ref<InstanceType<typeof ComposerBox> | null>(null)
/**
 * 底部输入区（.composer-dock）的实际高度。
 * dock 是绝对定位、浮在消息流之上，必须把它量出来写回消息区的 padding-bottom，
 * 否则输入框随内容长高时会直接盖住最后几条已生成的消息。
 */
const dockRef = ref<HTMLElement | null>(null)
const dockHeight = ref(0)
let dockObserver: ResizeObserver | null = null
const workspaceStyle = computed<Record<string, string>>(() => {
  const style: Record<string, string> = {}
  if (dockHeight.value > 0) style['--dock-h'] = `${dockHeight.value}px`
  return style
})

/** 持续量 dock 高度：输入框自动增高、贴图提示条出现/消失都会改变它 */
function observeDock() {
  if (typeof ResizeObserver === 'undefined' || !dockRef.value) return
  dockObserver?.disconnect()
  dockObserver = new ResizeObserver((entries) => {
    const entry = entries[0]
    if (!entry) return
    // borderBoxSize 在新浏览器是数组、旧实现是对象，两种都兼容
    const box = entry.borderBoxSize as unknown as
      | ResizeObserverSize[]
      | ResizeObserverSize
      | undefined
    const size = Array.isArray(box) ? box[0]?.blockSize : box?.blockSize
    const next = Math.round(size ?? (entry.target as HTMLElement).offsetHeight)
    if (next !== dockHeight.value) dockHeight.value = next
  })
  dockObserver.observe(dockRef.value)
}

// 输入框长高或收起后，原本贴底的要继续贴底；正在翻历史的保持不动（底部留白变化不影响可视区）
watch(dockHeight, () => {
  if (stickToBottom.value) scrollBottom(true)
})

const PRIMARY_QUICK = new Set(['create_report', 'create_ppt'])
const CHART_PREVIEW = 6

const toastShow = ref(false)
const toastTitle = ref('即将开放')
const toastDesc = ref('该功能即将上线，敬请期待。')

const flatQuick = quickActions.slice(0, 5)
const restQuick = quickActions.slice(5)

const visiblePrompts = computed(() => {
  const list = []
  for (let i = 0; i < 4; i++) {
    list.push(promptPool[(promptOffset.value + i) % promptPool.length]!)
  }
  return list
})

const visibleCharts = computed(() =>
  chartsExpanded.value ? charts : charts.slice(0, CHART_PREVIEW),
)

function quickAccent(key: string) {
  return PRIMARY_QUICK.has(key) ? 'accent' : ''
}

const IMAGE_GUIDE =
  '当前是生图模型，不能直接回答这类问题。请描述想生成的画面（如「二次元风格的今日新闻海报」），或切换到对话模型。'
const IMAGE_FAIL_FALLBACK = '这次没有生成出图片，换个描述或稍后再试一次'

function cleanDisplayText(raw: string, maxLen = 200): string {
  let s = String(raw || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\[\]/g, '')
    .replace(/\b(?:cite|turn\d+\w*|image_group)\b/gi, '')
    .replace(/\\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length > maxLen) s = `${s.slice(0, maxLen)}…`
  return s
}

function looksLikeChatQuestion(text: string): boolean {
  const t = text.trim()
  if (!t) return false
  const hasDrawIntent =
    /画|生成|绘制|创作|做一[张幅]|来一[张幅]|海报|插画|壁纸|封面|图标|logo|示意图|渲染|文生图|出图|图片|image|photo|illustration|poster/i.test(
      t,
    )
  if (hasDrawIntent) return false
  if (/[?？]/.test(t)) return true
  if (/[吗么呢呀]$/.test(t)) return true
  if (/^(什么|怎么|为什么|为何|多少|有没有|是否|能否|可以|帮我查|请问|今天|昨日|明天)/.test(t)) {
    return true
  }
  if (/(新闻|天气|几点|几号|是谁|怎么样|如何|聊聊|解释一下)/.test(t)) return true
  return false
}

function friendlyErrorMessage(err: unknown, forImage: boolean): string {
  if (!forImage) return toUserFacingChatError(err)
  const raw = err instanceof Error ? err.message : String(err || '')
  const msg = raw.trim()
  if (!msg) return IMAGE_FAIL_FALLBACK
  const looksLeaked =
    msg.includes('{') ||
    msg.includes('upstream_') ||
    /invalid_request/i.test(msg) ||
    /生图厂商错误/i.test(msg) ||
    /请求失败\s*\d+/i.test(msg) ||
    /HTTP\s*\d+/i.test(msg) ||
    msg.length > 120
  if (looksLeaked) return IMAGE_FAIL_FALLBACK
  return msg.startsWith('当前模型') || msg.includes('生图') ? msg : IMAGE_FAIL_FALLBACK
}

const placeholder = computed(() => {
  if (isImageModel.value) {
    return '描述你想生成的画面…'
  }
  if (chatMode.value === 'groups') {
    return '你可以选择多个模型同时提问，每个模型都有不同的特点和能力，你可以根据你的需求选择最适合的模型。'
  }
  return `给 ${currentModelLabel.value} 发消息`
})

const dockPlaceholder = computed(() =>
  isImageModel.value
    ? placeholder.value
    : chatMode.value === 'default'
      ? '有问题，尽管问'
      : placeholder.value,
)

function showToast(name: string) {
  toastTitle.value = name || '即将开放'
  toastDesc.value = name ? `「${name}」即将上线，敬请期待。` : '该功能即将上线，敬请期待。'
  toastShow.value = true
}

function onNavSelect(payload: { key: string; name: string; page?: boolean; route?: string }) {
  if (payload.page) {
    activeNavKey.value = payload.key
    siderOpen.value = false
    // 「模型对话」：停留当前会话，不自动新建（新建只走顶栏「新对话」）
    if (payload.key === 'chat') return
    // 已接入的独立页面：直接跳转路由
    if (payload.route) {
      router.push(payload.route)
      return
    }
    return
  }
  showToast(payload.name)
}

function bumpSession(brief: ChatSessionItem) {
  const idx = sessions.value.findIndex((s) => s.id === brief.id)
  if (idx >= 0) sessions.value.splice(idx, 1)
  sessions.value.unshift(brief)
}

async function persistRound(
  sessionId: number,
  userText: string,
  attachImgs: string[],
  assistant: ChatMessage,
  modelKey: string,
) {
  try {
    const detail = await appendChatMessages(sessionId, [
      {
        role: 'user',
        content: userText,
        images: attachImgs.length ? attachImgs : undefined,
      },
      {
        role: 'assistant',
        content: assistant.content,
        images: assistant.images,
        modelId: modelKey,
      },
    ])
    bumpSession({
      id: detail.id,
      title: detail.title,
      modelId: detail.modelId,
      createdAt: detail.createdAt,
      updatedAt: detail.updatedAt,
    })
  } catch {
    /* 持久化失败不影响当前展示 */
  }
}

async function openSession(id: number) {
  if (!requireLogin()) return
  clearUnread(id)
  clearFailed(id)
  activeNavKey.value = 'chat'
  siderOpen.value = false
  currentSessionId.value = id
  syncConversationInUrl(id)

  // 生成中或内存已有该会话消息：直接展示缓存，避免打断/覆盖后台结果
  if (isRunning(id) || (messageBags.has(id) && bagOf(id).length > 0)) {
    stickToBottom.value = true
    scrollBottom(true)
    return
  }

  try {
    const detail = await getChatSession(id)
    messageBags.set(
      id,
      (detail.messages || [])
        .filter((m) => m.role === 'user' || m.role === 'assistant')
        .map((m) => mapStoredMessage(m)),
    )
    historyPageMeta.set(id, {
      prevCursor: detail.prevCursor,
      hasOlder: detail.hasOlder,
      loading: false,
    })
    const restoredModelKey =
      [...(detail.messages || [])]
        .reverse()
        .find((m) => m.role === 'assistant' && (m.modelId || '').trim())?.modelId || detail.modelId
    if (restoredModelKey && models.value.some((model) => model.modelKey === restoredModelKey)) {
      setSelectedModelKey(restoredModelKey)
    }
    // 会话没存过图片模型时也要落到一个明确的可用模型，而不是空着交给后端站点默认
    ensureImageModelKey(detail.imageModelKey || '')
    stickToBottom.value = true
    scrollBottom(true)
    // 打开的正是刷新前那轮：助手还没落库则接上轮询占位
    const snap = readChatInflight(auth.user?.id)
    if (snap?.conversationId === id) {
      const rows = bagOf(id).map((m) => ({ id: m.id, role: m.role }))
      if (inflightTurnSettled(rows, snap.userMessageId)) forgetChatInflight()
      else void resumeChatInflight(id)
    }
  } catch (e) {
    const status = e instanceof ApiError ? e.status : null
    const raw = e instanceof Error ? e.message : ''
    // 会话已删、换了账号或后端库重置时，恢复出来的 id 会 404/403：
    // 这类过期记忆属于正常情况，静默退回空白新对话，不用弹窗打断。
    const stale =
      status === 404 || status === 403 || /not\s*found|不存在|无权|无权限|forbidden/i.test(raw)
    if (stale) {
      newChat()
      return
    }
    // 其他失败（网络/服务端异常）保留提示，同时清掉可能已失效的会话记忆
    if (currentSessionId.value === id) {
      currentSessionId.value = null
      syncConversationInUrl(null)
    } else if (readLastChatConversationId() === id) {
      storeLastChatConversationId(null)
    }
    showToast('加载失败')
    toastDesc.value = raw || '无法打开该对话'
  }
}

async function onRenameSession(payload: { id: number; title: string }) {
  if (!requireLogin()) return
  try {
    const brief = await renameChatSession(payload.id, payload.title)
    const idx = sessions.value.findIndex((s) => s.id === brief.id)
    if (idx >= 0) sessions.value[idx] = { ...sessions.value[idx]!, ...brief }
  } catch (e) {
    showToast('重命名失败')
    toastDesc.value = toUserFacingError(e, '请稍后重试')
  }
}

async function removeSession(id: number) {
  if (!requireLogin()) return
  if (isRunning(id)) stopJob(id)
  try {
    await deleteChatSession(id)
    sessions.value = sessions.value.filter((s) => s.id !== id)
    messageBags.delete(id)
    historyPageMeta.delete(id)
    if (currentSessionId.value === id) newChat()
  } catch (e) {
    showToast('删除失败')
    toastDesc.value = toUserFacingError(e, '请稍后重试')
  }
}

async function removeSessions(ids: number[]) {
  if (!requireLogin()) return
  const uniq = [...new Set(ids.filter((id) => id > 0))]
  if (!uniq.length) return
  for (const id of uniq) {
    if (isRunning(id)) stopJob(id)
  }
  try {
    await batchDeleteChatSessions(uniq)
    const drop = new Set(uniq)
    sessions.value = sessions.value.filter((s) => !drop.has(s.id))
    for (const id of uniq) {
      messageBags.delete(id)
      historyPageMeta.delete(id)
    }
    if (currentSessionId.value != null && drop.has(currentSessionId.value)) newChat()
  } catch (e) {
    showToast('删除失败')
    toastDesc.value = toUserFacingError(e, '请稍后重试')
  }
}

async function clearAllSessions() {
  if (!requireLogin()) return
  const ids = sessions.value.map((s) => s.id)
  if (!ids.length) return
  await removeSessions(ids)
}

function selectModel(model: ModelSummary) {
  setSelectedModelKey(model.modelKey)
}

function shufflePrompts() {
  promptOffset.value = (promptOffset.value + 4) % promptPool.length
}

/** 「更多」快捷指令：模板里只留单条表达式，避免多语句内联 handler 被格式化后失效 */
function pickQuickMore(action: QuickAction) {
  quickMoreOpen.value = false
  fillInput(action.q)
}

function fillInput(text: string) {
  if (inChat.value) {
    inputDock.value = text
    nextTick(() => {
      composerDockRef.value?.focus()
      composerDockRef.value?.setCursorEnd()
    })
  } else {
    inputTop.value = text
    nextTick(() => {
      composerTopRef.value?.focus()
      composerTopRef.value?.setCursorEnd()
    })
  }
}

function appendChart(name: string) {
  const suffix = `使用${name}图表`
  const elVal = inChat.value ? inputDock.value : inputTop.value
  const base = elVal
    .replace(/(?:\s*)使用.+?图表/g, '')
    .replace(/\s+$/, '')
    .replace(/^\s+/, '')
  const next = base ? `${base} ${suffix}` : suffix
  if (inChat.value) inputDock.value = next
  else inputTop.value = next
  nextTick(() => {
    const refBox = inChat.value ? composerDockRef.value : composerTopRef.value
    refBox?.focus()
    refBox?.setCursorEnd()
  })
}

function onWorkspaceScroll() {
  const el = workspaceRef.value
  if (!el) return
  const dist = el.scrollHeight - el.scrollTop - el.clientHeight
  stickToBottom.value = dist < 96
  if (el.scrollTop < 80) void loadOlderMessages()
}

async function loadOlderMessages() {
  const id = currentSessionId.value
  if (id == null) return
  const meta = historyPageMeta.get(id)
  if (!meta?.hasOlder || meta.loading || meta.prevCursor == null) return
  meta.loading = true
  const el = workspaceRef.value
  const prevHeight = el?.scrollHeight ?? 0
  const prevTop = el?.scrollTop ?? 0
  try {
    const page = await fetchChatMessagesPage(id, { before: meta.prevCursor })
    const older = (page.messages || [])
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => mapStoredMessage(m))
    if (older.length) {
      const bag = bagOf(id)
      const seen = new Set(bag.map((m) => m.id))
      const merged = [...older.filter((m) => !seen.has(m.id)), ...bag]
      messageBags.set(id, merged)
    }
    historyPageMeta.set(id, {
      prevCursor: page.prevCursor,
      hasOlder: page.hasOlder,
      loading: false,
    })
    await nextTick()
    if (el) el.scrollTop = el.scrollHeight - prevHeight + prevTop
  } catch {
    meta.loading = false
  }
}

function scrollBottom(force = false) {
  if (!force && !stickToBottom.value) return
  nextTick(() => {
    const el = workspaceRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

function showSoftToast(text: string, sessionId: number) {
  softToast.value = { text, sessionId }
  if (softToastTimer) clearTimeout(softToastTimer)
  softToastTimer = setTimeout(() => {
    softToast.value = null
  }, 4500)
}

function notifyBackgroundDone(sessionId: number) {
  const title = sessions.value.find((s) => s.id === sessionId)?.title || '对话'
  const text = `「${title}」已生成完毕`
  showSoftToast(text, sessionId)
  bumpDocTitle()
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      const n = new Notification('Aurora AI', { body: text, silent: true })
      n.onclick = () => {
        window.focus()
        openSession(sessionId)
        n.close()
      }
    }
  } catch {
    /* 通知失败忽略 */
  }
}

function bumpDocTitle() {
  const unread = Object.values(badgeMap()).filter((b) => b === 'unread').length
  if (unread <= 0) {
    setDynamicDocumentTitle()
    if (titleFlashTimer) {
      clearInterval(titleFlashTimer)
      titleFlashTimer = null
    }
    return
  }
  setDynamicDocumentTitle(`(${unread}) ${PAGE_TITLE}`)
  if (titleFlashTimer) return
  let on = true
  titleFlashTimer = setInterval(() => {
    const n = Object.values(badgeMap()).filter((b) => b === 'unread').length
    if (n <= 0) {
      setDynamicDocumentTitle()
      if (titleFlashTimer) clearInterval(titleFlashTimer)
      titleFlashTimer = null
      return
    }
    setDynamicDocumentTitle(on ? `(${n}) ${PAGE_TITLE}` : undefined)
    on = !on
  }, 1200)
}

function maybeNotifyDone(sessionId: number, viewing: boolean) {
  if (!viewing) notifyBackgroundDone(sessionId)
}

watch(
  () => badgeMap(),
  () => bumpDocTitle(),
  { deep: true },
)

/** 把助手气泡收成「已停止」：空内容不写进 Markdown，交给 .m-stopped + 再生成按钮 */
function markAssistantStopped(msg: ChatMessage, forImage = false) {
  msg.streaming = false
  msg.waiting = false
  msg.waitingHint = undefined
  msg.stopped = true
  msg.status = 'stopped'
  if (forImage && !msg.images?.length) {
    msg.content = '已停止生成'
    msg.images = undefined
  }
}

function stopInflightPoll() {
  if (inflightPollTimer != null) {
    clearInterval(inflightPollTimer)
    inflightPollTimer = null
  }
}

/** 刷新后：若只有 user、助手还没落库，补一条本地「正在生成」占位 */
function ensureInflightPlaceholder(sessionId: number, userMessageId: number) {
  const bag = bagOf(sessionId)
  const userIdx = bag.findIndex((m) => m.id === userMessageId && m.role === 'user')
  if (userIdx < 0) return
  const hasAssistantAfter = bag.slice(userIdx + 1).some((m) => m.role === 'assistant')
  if (hasAssistantAfter) return
  const placeholderId = nextLocalMessageId()
  bag.push({
    id: placeholderId,
    role: 'assistant',
    content: '',
    createdAt: new Date().toISOString(),
    turnGroupId: placeholderId,
    version: 1,
    active: true,
    versionCount: 1,
    modelLabel: currentModelLabel.value,
    streaming: true,
    waiting: true,
    waitingHint: '正在生成',
    status: 'generating',
  })
  stickToBottom.value = true
  scrollBottom(true)
}

/**
 * 接回服务端仍在跑 / 刚跑完的一轮（对齐绘画页 inflight 轮询）。
 * 不调用 openSession，避免和打开会话逻辑互相重入。
 */
async function resumeChatInflight(preferSessionId?: number | null) {
  const owner = auth.user?.id
  const snap = readChatInflight(owner)
  if (!snap) return
  if (preferSessionId != null && preferSessionId !== snap.conversationId) return

  const sid = snap.conversationId
  stopInflightPoll()

  if (currentSessionId.value !== sid) {
    currentSessionId.value = sid
    syncConversationInUrl(sid)
  }
  if (!messageBags.has(sid) || bagOf(sid).length === 0) {
    try {
      await reloadSessionMessages(sid)
    } catch {
      /* 先占位，下一轮 tick 再拉 */
    }
  }

  const applySettled = async () => {
    try {
      await reloadSessionMessages(sid)
    } catch {
      /* ignore */
    }
    forgetChatInflight()
    stopInflightPoll()
    clearFailed(sid)
    scrollBottom(true)
  }

  const tick = async () => {
    if (Date.now() - snap.startedAt > CHAT_INFLIGHT_MAX_WAIT_MS) {
      await applySettled()
      return
    }
    try {
      const detail = await getChatSession(sid)
      const rows = detail.messages || []
      if (inflightTurnSettled(rows, snap.userMessageId)) {
        await applySettled()
        return
      }
      if (currentSessionId.value === sid) {
        ensureInflightPlaceholder(sid, snap.userMessageId)
      }
    } catch {
      /* 短暂失败继续轮询 */
    }
  }

  ensureInflightPlaceholder(sid, snap.userMessageId)
  void tick()
  inflightPollTimer = setInterval(() => void tick(), CHAT_INFLIGHT_POLL_MS)
}

function stopCurrentStream() {
  const sid = currentSessionId.value
  if (sid == null) return
  const job = getJob(sid)
  if (!job || job.status !== 'running') return
  const aid = job.assistantMsgId
  // 只停自己这一轮：拿到 job 后会话里可能已经换成新任务
  stopJob(sid, job)
  forgetChatInflight()
  stopInflightPoll()
  const msg = findInBag(sid, aid)
  if (msg) {
    markAssistantStopped(msg, job.kind === 'image')
  }
}

function onEscStop(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (lightboxUrl.value) {
      lightboxUrl.value = null
      return
    }
    if (streaming.value) stopCurrentStream()
  }
}

/**
 * 取当前会话 ID，没有则先占一个。
 * 调 /conversations 预创建，拿到真实 ID。
 */
async function ensureSession(title: string): Promise<number | null> {
  if (currentSessionId.value) return currentSessionId.value
  try {
    const sess = await createChatSession({
      title: title.slice(0, 32),
      modelId: selectedModelKey.value,
    })
    currentSessionId.value = sess.id
    syncConversationInUrl(sess.id)
    messageBags.set(sess.id, [])
    bumpSession(sess)
    return sess.id
  } catch {
    return null
  }
}

type SendVersionOpts = {
  editOfMessageId?: number
  regenerateOfMessageId?: number
  /** 调用方已写入 bag（编辑/重生成）；此处为助手气泡 id */
  preparedAssistantId?: number
  /** 重生成时不新增 user 气泡 */
  skipPushUser?: boolean
  /** 新版本所属 turn group */
  turnGroupId?: number
  version?: number
}

async function send(fromDock = false, text?: string, versionOpts?: SendVersionOpts) {
  if (!requireLogin()) return
  // 发出即收起创作浮层，避免盖住消息流
  creativeOpen.value = false
  const raw = text ?? (fromDock ? inputDock.value : inputTop.value)
  const q = raw.trim()
  const pending = [...pendingImages.value]
  const attachmentIds = pending
    .map((x) => x.id)
    .filter((id): id is number => typeof id === 'number' && id > 0)
  const prepared = versionOpts?.preparedAssistantId != null
  if (!prepared && !q && !pending.length) return
  if (imageUploading.value) return
  if (streaming.value && !prepared) return
  if (q.length > CHAT_MAX_CONTENT_CHARS) {
    showToast('文本过长')
    toastDesc.value = `单条消息最多 ${CHAT_MAX_CONTENT_CHARS} 个字符，当前 ${q.length} 个，请精简后再发送。`
    return
  }
  if (!models.value.length || !selectedModelKey.value) {
    showToast('暂无可用模型')
    toastDesc.value = '当前站点没有可用的对话模型，请稍后重试或联系管理员。'
    return
  }

  if (isImageModel.value && !q && !prepared) {
    showToast('请输入描述')
    toastDesc.value = '生图模型需要文字描述，例如「一只坐在窗台的橘猫」。'
    return
  }

  const onlyImages = pending.length > 0 && pending.every((p) => isImageAttachmentMeta(p))
  const imageUrls = pending.filter((p) => isImageAttachmentMeta(p)).map((p) => p.url)
  const userText =
    q || (pending.length ? (onlyImages ? '请分析这张图片' : '请根据附件内容回答') : '')
  if (!text) {
    if (fromDock) inputDock.value = ''
    else inputTop.value = ''
  } else {
    inputTop.value = ''
    inputDock.value = ''
  }
  const attachImgs = isImageModel.value ? [] : imageUrls
  const attachIds = isImageModel.value ? [] : attachmentIds
  // 「画三张」这类显式指令优先于创作设置里的默认张数，占位与出图都按它走
  const spokenImageCount = parseImageCountFromText(userText)
  const effectiveImageCount = resolveImageCount(spokenImageCount, imageCount.value)
  // 用户说了不支持的张数（3 张、6 张…）：一句轻提示即可，不解释规则
  if (spokenImageCount != null && spokenImageCount !== effectiveImageCount) {
    message.warning(`不支持 ${spokenImageCount} 张`)
  }
  // 消息气泡不要沿用输入框里的 blob 预览：清空 pending 时会 revoke，沿用会碎图。
  // 展示改走服务端受保护地址 + 鉴权 blob。
  const userAttachments: ChatAttachment[] | undefined = isImageModel.value
    ? undefined
    : pending.map((p) => ({
        id: p.id,
        url: p.url,
        name: p.name,
        mimeType: p.mimeType,
      }))
  if (attachImgs.length) void media.loadMany(attachImgs)
  const sizeForJob = imageSize.value || DEFAULT_IMAGE_SIZE
  pendingImages.value = []

  // 标题只用于会话列表的一行字，取前 60 个字符即可。
  // 早前这里是整段用户输入（一条长 prompt 上千字），会被后端 255 字上限判成 400，
  // 整轮对话在入口就被打回，用户只看到「请求参数有误」。
  const titleSeed = Array.from(
    userText || (isImageModel.value ? '图片生成' : '图片分析'),
  )
    .slice(0, 60)
    .join('')
  const sessionId = await ensureSession(titleSeed)
  if (sessionId == null) {
    showToast('无法创建会话')
    toastDesc.value = '请检查网络后重试。'
    return
  }

  // 同会话未结束前禁止再发
  if (isRunning(sessionId) && !prepared) {
    showToast('请稍候')
    toastDesc.value = '当前对话仍在生成中，可先停止或新建对话。'
    return
  }

  const bag = bagOf(sessionId)
  const nowIso = new Date().toISOString()
  let aid = versionOpts?.preparedAssistantId ?? 0
  if (!prepared) {
    if (!versionOpts?.skipPushUser) {
      const userLocalId = nextLocalMessageId()
      bag.push({
        id: userLocalId,
        role: 'user',
        content: userText,
        createdAt: nowIso,
        turnGroupId: userLocalId,
        version: 1,
        active: true,
        versionCount: 1,
        // 气泡展示走 attachments；images 仅保留真实图片 URL（兼容旧逻辑 / 持久化）
        images: attachImgs.length ? [...attachImgs] : undefined,
        attachments: userAttachments?.length ? userAttachments : undefined,
        attachmentIds: attachIds.length ? [...attachIds] : undefined,
      })
    }

    aid = nextLocalMessageId()
    const forImage = isImageModel.value
    const searching = !forImage && internet.value && supportsWebSearch.value
    bag.push({
      id: aid,
      role: 'assistant',
      content: '',
      createdAt: nowIso,
      turnGroupId: versionOpts?.turnGroupId ?? aid,
      version: versionOpts?.version ?? 1,
      active: true,
      versionCount: versionOpts?.version ?? 1,
      modelLabel: currentModelLabel.value,
      streaming: true,
      waiting: !forImage,
      waitingHint: searching ? '正在联网搜索' : undefined,
      status: 'generating',
      imageSize: forImage ? sizeForJob : undefined,
      imageCount: forImage ? effectiveImageCount : undefined,
    })
  } else if (internet.value && supportsWebSearch.value) {
    const preparedMsg = findInBag(sessionId, aid)
    if (preparedMsg && !preparedMsg.waitingHint) {
      preparedMsg.waiting = true
      preparedMsg.waitingHint = '正在联网搜索'
    }
  }
  const forImage = isImageModel.value
  stickToBottom.value = true
  scrollBottom(true)

  const modelKey = selectedModelKey.value
  const modelLabel = currentModelLabel.value
  const job = startJob(sessionId, aid, forImage ? 'image' : 'chat')
  /** Java 后端会在流式过程中把临时会话 ID 换成真实 ID，这里跟随变化 */
  let activeId = sessionId
  const viewingThis = () => isViewingSession(activeId)
  /** message.created 已到 / 生图已开始落库：中断时禁止 failed-turn 再写一份 user */
  let turnOnServer = false

  try {
    if (forImage) {
      if (looksLikeChatQuestion(userText)) {
        const msg = findInBag(sessionId, aid)
        if (msg) {
          msg.content = IMAGE_GUIDE
          msg.images = undefined
          msg.waiting = false
          msg.streaming = false
          msg.status = 'done'
        }
        if (msg) await persistRound(sessionId, userText, [], msg, modelKey)
        finishJob(sessionId, 'done', { markUnread: !viewingThis(), job })
        maybeNotifyDone(sessionId, viewingThis())
        return
      }

      const result = await generateImage({
        model: modelKey,
        prompt: userText,
        size: sizeForJob,
        // 图像模型直连路径也要跟「用户说的张数 / 创作设置」走，否则选了 4 张也只出一张
        count: effectiveImageCount,
        conversationId: sessionId,
        // 归属到聊天：否则这张图会出现在绘画页的作品广场里（那里只认 source=painting）。
        source: 'chat',
        signal: job.abortCtrl.signal,
      })
      const msg = findInBag(sessionId, aid)
      if (msg) {
        const revised = cleanDisplayText(result.revisedPrompt || '')
        msg.content = revised ? `已生成（提示词已优化）：${revised}` : '已生成图片'
        msg.images = resolveMediaUrls(result.images || [])
        msg.waiting = false
        if (!msg.images.length) {
          // 只说结果，不解释原因：厂商 / 额度 / 网关都是内部信息，不该出现在对话里。
          msg.content = '这次没有生成出图片，可以再试一次'
          msg.status = 'error'
        } else {
          msg.status = 'done'
        }
      }
      // 生图后端只把图片作为附件挂到会话；成功时补用户消息，失败时整轮写入历史
      if (msg?.status === 'done') {
        await appendChatUserMessage(sessionId, userText)
        if (msg) await persistRound(sessionId, userText, [], msg, modelKey)
      } else if (msg?.status === 'error' && userText) {
        try {
          const brief = await recordFailedChatTurn(
            sessionId,
            userText,
            msg.content || '这次没有生成出图片',
            attachIds,
          )
          bumpSession(brief)
        } catch {
          /* 补写失败不影响当前页展示 */
        }
      }
      const ok = msg?.status !== 'error'
      finishJob(sessionId, ok ? 'done' : 'error', {
        markUnread: !viewingThis(),
        job,
      })
      if (ok) maybeNotifyDone(sessionId, viewingThis())
      if (viewingThis()) scrollBottom()
    } else {
      // 失败/停止的助手回复只给用户看，不进模型上下文，避免污染后续对话。
      // GPT 式改图：content 只发纯文字（不把图拍成 `[图片] url`）；
      // attachmentIds 只挂「请求里最后一条 user」（本轮上传 / 重试原图），更早轮次不带。
      // 历史图由后端近图 / 最新焦点承接，对话页不传 focusFileIds。
      const historySource = timelineOf(bag).filter(
        (m) =>
          m.id !== aid &&
          m.active !== false &&
          m.status !== 'error' &&
          m.status !== 'stopped' &&
          (m.role === 'user' || m.role === 'assistant') &&
          (m.content || m.images?.length || m.attachments?.length || m.attachmentIds?.length),
      )
      let lastUserIndex = -1
      for (let i = historySource.length - 1; i >= 0; i--) {
        if (historySource[i]!.role === 'user') {
          lastUserIndex = i
          break
        }
      }
      const history: ChatMsg[] = historySource.map((m, index) => {
        const row: ChatMsg = {
          role: m.role as 'user' | 'assistant',
          content: m.content || '',
        }
        if (index === lastUserIndex && m.attachmentIds?.length) {
          row.attachmentIds = [...m.attachmentIds]
        } else if (index === lastUserIndex && attachIds.length && !m.attachmentIds?.length) {
          // 本轮刚从 pending 读出、尚未写回气泡时的兜底（极少）
          row.attachmentIds = [...attachIds]
        }
        return row
      })

      /** 工具参数流式拼装时前端无 delta，用空闲切换到状态条，避免只剩闪烁光标 */
      let streamIdleTimer: ReturnType<typeof setTimeout> | null = null
      const clearStreamIdle = () => {
        if (streamIdleTimer != null) {
          clearTimeout(streamIdleTimer)
          streamIdleTimer = null
        }
      }
      const armStreamIdle = () => {
        clearStreamIdle()
        streamIdleTimer = setTimeout(() => {
          const msg = findInBag(activeId, aid)
          if (!msg?.streaming || msg.waiting) return
          msg.waiting = true
          if (!msg.waitingHint) msg.waitingHint = msg.content ? '正在整理内容' : '正在思考'
          if (viewingThis()) scrollBottom()
        }, 900)
      }

      const resetAssistantForRetry = () => {
        const msg = findInBag(activeId, aid)
        if (!msg) return
        msg.content = ''
        msg.thinking = undefined
        msg.sources = undefined
        msg.searchError = undefined
        msg.attachments = undefined
        msg.images = undefined
        msg.imageSize = undefined
        msg.imageCount = undefined
        msg.status = 'generating'
        msg.streaming = true
        msg.waiting = true
        msg.waitingHint = '连接不稳定，正在重试'
      }

      let created: StreamChatResult | void
      let attempt = 0
      while (true) {
        if (pageUnloading || job.abortCtrl.signal.aborted) {
          const aborted = new Error('Aborted')
          aborted.name = 'AbortError'
          throw aborted
        }
        let streamPersisted = false
        let producedOutput = false
        try {
          created = await streamChat({
            model: modelKey,
            messages: history,
            signal: job.abortCtrl.signal,
            // Java 后端：临时会话不传 conversationId，由服务端新建；标题取首条消息
            conversationId: sessionId > 0 ? sessionId : null,
            title: titleSeed,
            webSearch: internet.value && supportsWebSearch.value,
            thinking: deepThink.value && supportsThinking.value,
            imageModel: selectedImageModelKey.value || undefined,
            // 已按「用户说的张数 > 创作设置」收敛过，后端再收敛一次也不会变
            imageCount: effectiveImageCount,
            imageSize: imageSize.value || undefined,
            regenerateOfMessageId: versionOpts?.regenerateOfMessageId,
            editOfMessageId: versionOpts?.editOfMessageId,
            onCreated: (info) => {
              streamPersisted = true
              turnOnServer = true
              stampServerIds(activeId, aid, info, versionOpts?.skipPushUser === true)
              // 刷新后续跑：一拿到会话/user id 就记快照（与绘画 inflight 同思路）
              const cid = info.conversationId ?? (sessionId > 0 ? sessionId : null)
              const uid = info.userMessageId
              const rid = info.requestId
              const owner = auth.user?.id
              if (cid != null && uid != null && uid > 0 && rid && owner != null) {
                rememberChatInflight({
                  ownerId: String(owner),
                  conversationId: cid,
                  userMessageId: uid,
                  requestId: rid,
                  startedAt: Date.now(),
                })
                if (cid !== activeId && cid > 0) activeId = cid
              }
            },
            onCompleted: (info) => {
              // completed/failed 会把本地助手 id 换成服务端 messageId；同步 aid，
              // 否则后面 findInBag(sessionId, aid) / finally 清 streaming 会找不到气泡，光标一直跳。
              stampServerIds(activeId, aid, info, versionOpts?.skipPushUser === true)
              if (info.version != null && info.messageId != null && info.messageId > 0) {
                aid = info.messageId
                const running = getJob(sessionId)
                if (running) running.assistantMsgId = info.messageId
              }
            },
            onThinking: (delta) => {
              producedOutput = true
              const msg = findInBag(activeId, aid)
              if (!msg) return
              msg.thinking = (msg.thinking || '') + delta
              armStreamIdle()
              if (viewingThis()) scrollBottom()
            },
            onToolCall: (call) => {
              producedOutput = true
              const msg = findInBag(activeId, aid)
              if (!msg) return
              clearStreamIdle()
              msg.waiting = true
              if (call.name === 'web_search') {
                msg.waitingHint = '正在联网搜索'
              } else if (call.name === 'generate_image') {
                msg.waitingHint = '正在生成图片'
                msg.imageSize = imageSize.value || DEFAULT_IMAGE_SIZE
                // 本轮总张数上限；已出图的要从占位里扣掉，避免多次 tool.call 都按满额铺占位
                const already = Array.isArray(msg.images) ? msg.images.length : 0
                msg.imageCount = Math.max(1, effectiveImageCount - already)
              } else if (call.name === 'edit_image') {
                msg.waitingHint = '正在修改图片'
                msg.imageSize = imageSize.value || DEFAULT_IMAGE_SIZE
                // 改图固定 1 张，占位只铺一个
                msg.imageCount = 1
              } else if (call.name === 'generate_spreadsheet') {
                msg.waitingHint = '正在生成 Excel 表格'
              } else if (call.name === 'generate_markdown') {
                msg.waitingHint = '正在生成文档'
              } else if (call.name === 'generate_docx') {
                msg.waitingHint = '正在生成 Word 文档'
              } else {
                msg.waitingHint = '正在处理'
              }
              if (viewingThis()) scrollBottom()
            },
            onToolResult: (result) => {
              producedOutput = true
              const msg = findInBag(activeId, aid)
              if (!msg) return
              clearStreamIdle()
              if (result.name === 'web_search') {
                if (!result.success) {
                  const fromMeta =
                    result.meta &&
                    typeof result.meta.userMessage === 'string' &&
                    result.meta.userMessage.trim()
                      ? result.meta.userMessage.trim()
                      : ''
                  msg.searchError = fromMeta || '联网搜索失败，请稍后重试'
                } else {
                  msg.searchError = undefined
                  const meta = result.meta?.results
                  if (Array.isArray(meta)) {
                    const sources = meta
                      .filter(
                        (item): item is Record<string, unknown> =>
                          !!item && typeof item === 'object',
                      )
                      .map((item) => ({
                        title: typeof item.title === 'string' ? item.title : '',
                        url: typeof item.url === 'string' ? item.url : '',
                        snippet: typeof item.snippet === 'string' ? item.snippet : undefined,
                        site: typeof item.site === 'string' ? item.site : undefined,
                        publishedAt:
                          typeof item.publishedAt === 'string' ? item.publishedAt : undefined,
                        crawledAt: typeof item.crawledAt === 'string' ? item.crawledAt : undefined,
                      }))
                      .filter((item) => /^https?:\/\//i.test(item.url))
                    msg.sources = [...(msg.sources || []), ...sources]
                  }
                }
              }
              if (
                (result.name === 'generate_markdown' ||
                  result.name === 'generate_spreadsheet' ||
                  result.name === 'generate_docx') &&
                result.success
              ) {
                const files = Array.isArray(result.meta?.files) ? result.meta.files : []
                const next = files
                  .filter(
                    (item): item is Record<string, unknown> => !!item && typeof item === 'object',
                  )
                  .map((item) => ({
                    id: typeof item.fileId === 'number' ? item.fileId : undefined,
                    url: typeof item.url === 'string' ? item.url : '',
                    name: typeof item.name === 'string' ? item.name : 'download',
                    mimeType: typeof item.mimeType === 'string' ? item.mimeType : undefined,
                    sizeBytes: typeof item.sizeBytes === 'number' ? item.sizeBytes : undefined,
                  }))
                  .filter((item) => !!item.url)
                if (next.length) {
                  msg.attachments = [...(msg.attachments || []), ...next]
                }
              }
              if (result.name === 'generate_image' || result.name === 'edit_image') {
                if (!result.success) {
                  // 生图失败不弹窗、不挂红色错误条：模型会在正文里用一句话说明「这次没成功」，
                  // 界面只负责把占位收掉，让下一次重试是干净的。
                  // 错误原文也不再往界面上贴 —— 里面有网关 / 服务商字样，不该让用户看到。
                  msg.imageSize = undefined
                  msg.imageCount = undefined
                } else {
                  msg.imageSize = undefined
                  msg.imageCount = undefined
                  const images = Array.isArray(result.meta?.images) ? result.meta.images : []
                  const nextAtt: ChatAttachment[] = []
                  const nextUrls: string[] = []
                  for (const item of images) {
                    if (!item || typeof item !== 'object') continue
                    const row = item as Record<string, unknown>
                    const url = typeof row.url === 'string' ? resolveMediaUrl(row.url) : ''
                    if (!url) continue
                    const fileId =
                      typeof row.fileId === 'number'
                        ? row.fileId
                        : typeof row.fileId === 'string'
                          ? Number(row.fileId)
                          : undefined
                    nextUrls.push(url)
                    nextAtt.push({
                      id:
                        Number.isSafeInteger(fileId) && (fileId as number) > 0
                          ? (fileId as number)
                          : undefined,
                      url,
                      name: 'generated.png',
                      mimeType: 'image/png',
                    })
                  }
                  if (nextUrls.length) {
                    const resolved = resolveMediaUrls(nextUrls)
                    msg.images = [...(msg.images || []), ...resolved]
                    msg.attachments = [...(msg.attachments || []), ...nextAtt]
                    // 平台附件要鉴权拉 blob；立刻 load，避免 deep watch 晚一拍时气泡里先空一截
                    void media.loadMany(resolved)
                  }
                }
              }
              msg.waiting = true
              msg.waitingHint = '继续整理回答'
              armStreamIdle()
              if (viewingThis()) scrollBottom()
            },
            onDelta: (delta) => {
              producedOutput = true
              const msg = findInBag(activeId, aid)
              if (!msg) return
              if (msg.waiting) msg.waiting = false
              msg.waitingHint = undefined
              msg.content += delta
              armStreamIdle()
              if (viewingThis()) scrollBottom()
            },
          })
          clearStreamIdle()
          if (created?.conversationId || created?.requestId) streamPersisted = true

          const msg = findInBag(activeId, aid)
          if (msg && !msg.content) {
            const canRetryEmpty =
              attempt < CHAT_STREAM_MAX_RETRIES && !streamPersisted && !producedOutput
            if (canRetryEmpty) {
              attempt += 1
              resetAssistantForRetry()
              if (viewingThis()) scrollBottom()
              await sleepWithAbort(CHAT_STREAM_RETRY_BASE_MS * attempt, job.abortCtrl.signal)
              continue
            }
            msg.content = CHAT_ERROR_GENERIC
            msg.status = 'error'
            msg.waiting = false
            msg.waitingHint = undefined
            // 未收到 message.created 时服务端还没落库；补写失败轮次并带上附件，
            // 否则历史重开只剩空会话 / 纯文本。
            if (!streamPersisted && userText) {
              try {
                const brief = await recordFailedChatTurn(
                  sessionId,
                  userText,
                  CHAT_ERROR_GENERIC,
                  attachIds,
                )
                bumpSession(brief)
              } catch {
                /* 补写失败不影响当前页展示 */
              }
            }
            finishJob(sessionId, 'error', { markUnread: !viewingThis(), job })
            if (viewingThis()) scrollBottom()
            return
          }
          if (msg) {
            msg.status = 'done'
            msg.waiting = false
            msg.waitingHint = undefined
            await persistRound(activeId, userText, attachImgs, msg, modelKey)
          }
          // 编辑/重生成后本地版本 id 容易与服务端不一致，重拉保证 1/N 切换用真实 messageId
          if (versionOpts?.editOfMessageId != null || versionOpts?.regenerateOfMessageId != null) {
            try {
              await reloadSessionMessages(activeId)
            } catch {
              /* 展示已完成，重拉失败不挡当前轮 */
            }
          }
          forgetChatInflight()
          finishJob(sessionId, 'done', { markUnread: !viewingThis(), job })
          maybeNotifyDone(activeId, viewingThis())
          break
        } catch (streamErr) {
          clearStreamIdle()
          const canRetry =
            !pageUnloading &&
            attempt < CHAT_STREAM_MAX_RETRIES &&
            !streamPersisted &&
            !producedOutput &&
            isRetryableChatError(streamErr)
          if (canRetry) {
            attempt += 1
            resetAssistantForRetry()
            if (viewingThis()) scrollBottom()
            await sleepWithAbort(CHAT_STREAM_RETRY_BASE_MS * attempt, job.abortCtrl.signal)
            continue
          }
          throw streamErr
        }
      }
    }
  } catch (e) {
    const unloading = pageUnloading
    // 用户点「停止」：本地 Abort + 后端 cancel。刷新关页不要走这里冒充停止。
    if ((e as Error).name === 'AbortError' && !unloading) {
      const msg = findInBag(sessionId, aid)
      if (msg) markAssistantStopped(msg, forImage)
      forgetChatInflight()
      finishJob(sessionId, 'stopped', { job })
      return
    }
    if (unloading) {
      // 刷新只掐断 SSE；服务端继续跑。快照已在 onCreated 写入，重开后轮询接回。
      finishJob(sessionId, 'stopped', { job })
      return
    }
    // 同页网络闪断且本轮已落库：保持「生成中」，轮询等服务端写完（GPT 式）
    if (turnOnServer && isNetworkChatError(e)) {
      const msg = findInBag(sessionId, aid)
      if (msg) {
        msg.streaming = true
        msg.waiting = true
        msg.waitingHint = '正在生成'
        msg.status = 'generating'
        msg.stopped = false
      }
      finishJob(sessionId, 'stopped', { job })
      void resumeChatInflight(sessionId)
      return
    }
    const msg = findInBag(sessionId, aid)
    await handleModelSelectionError(e)
    const errText = friendlyErrorMessage(e, forImage)
    if (msg) {
      msg.content = errText
      msg.images = undefined
      msg.status = 'error'
      msg.waiting = false
      msg.waitingHint = undefined
    }
    // message.failed：服务端在调模型前已写入 user（含附件）+ FAILED assistant。
    // 其它失败且尚未落库：才补写；已落库再补会多出一条相同用户消息（刷新场景的老坑）。
    const streamFailedPersisted = e instanceof ChatStreamFailedError && e.persisted
    const canBackfill = shouldBackfillFailedChatTurn({
      turnOnServer,
      pageUnloading: unloading,
      streamFailedPersisted,
    })
    if (canBackfill && userText) {
      try {
        const brief = await recordFailedChatTurn(sessionId, userText, errText, attachIds)
        bumpSession(brief)
      } catch {
        /* 补写失败不影响当前页展示 */
      }
    } else if (streamFailedPersisted) {
      // Java 的 persistRound 不会重写消息；只刷新侧栏时间即可
      void persistRound(
        sessionId,
        userText,
        attachImgs,
        msg || {
          id: aid,
          role: 'assistant',
          content: errText,
          status: 'error',
        },
        modelKey,
      )
    } else if (canBackfill && (userText || attachIds.length)) {
      // 仅有附件、正文被滤空时也要尽量补写
      try {
        const brief = await recordFailedChatTurn(
          sessionId,
          userText || '请分析这张图片',
          errText,
          attachIds,
        )
        bumpSession(brief)
      } catch {
        /* ignore */
      }
    }
    forgetChatInflight()
    finishJob(sessionId, 'error', { markUnread: !viewingThis(), job })
  } finally {
    const msg = findInBag(sessionId, aid)
    if (msg) {
      // 同页闪断接回轮询时仍保持 generating，不要在 finally 里抹成 done
      if (msg.status === 'generating' && msg.streaming) {
        /* resumeChatInflight 占位中 */
      } else {
        msg.streaming = false
        msg.waiting = false
        msg.waitingHint = undefined
        if (!msg.status || msg.status === 'generating') {
          msg.status = msg.stopped ? 'stopped' : 'done'
        }
      }
    }
    // 修正 modelLabel（切走期间可能变型号，仍记发送时的）
    if (msg && !msg.modelLabel) msg.modelLabel = modelLabel
  }
}

function newChat() {
  // 不中断其他会话的后台任务
  currentSessionId.value = null
  syncConversationInUrl(null)
  draftMessages.value = []
  inputTop.value = ''
  inputDock.value = ''
  pendingImages.value = []
  chartsExpanded.value = false
  activeNavKey.value = 'chat'
  nextTick(() => {
    if (workspaceRef.value) workspaceRef.value.scrollTop = 0
  })
}

async function logout() {
  // AppTopBar 已 auth.logout；桥接与这里都会清，幂等
  stopAll()
  resetChatRuntime()
}

/** 生图占位展示中：骨架已够说明状态，勿再叠流式「正在思考」条 */
function isImageGenPending(m: ChatMessage) {
  return m.status === 'generating' && !!m.imageSize && !m.images?.length
}

function openHistory() {
  if (!requireLogin()) return
  setHistoryOpen(true)
}

function readHistoryPanelOpen(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const stored = window.localStorage.getItem(CHAT_HISTORY_PANEL_STORAGE_KEY)
    return stored == null ? true : stored === '1'
  } catch {
    return true
  }
}

function setHistoryOpen(open: boolean, persist = historyDocked.value) {
  historyOpen.value = open
  if (!persist || typeof window === 'undefined') return
  try {
    window.localStorage.setItem(CHAT_HISTORY_PANEL_STORAGE_KEY, open ? '1' : '0')
  } catch {
    /* 本地存储不可用时仅保留当前页面状态 */
  }
}

function onHistoryBreakpointChange(event: MediaQueryListEvent) {
  historyDocked.value = event.matches
  historyOpen.value = event.matches ? readHistoryPanelOpen() : false
}

function onDocClick() {
  quickMoreOpen.value = false
}

async function copyText(text: string): Promise<boolean> {
  const ok = await copyToClipboard(text)
  if (ok) {
    copyHint.value = '已复制'
    setTimeout(() => {
      copyHint.value = ''
    }, 1500)
    return true
  }
  showToast('复制失败')
  toastDesc.value = '请检查浏览器剪贴板权限'
  return false
}

async function copyMessage(m: ChatMessage) {
  const ok = await copyToClipboard(m.content || '')
  if (!ok) {
    showToast('复制失败')
    toastDesc.value = '请检查浏览器剪贴板权限'
    return
  }
  copiedMessageId.value = m.id
  if (copiedMessageTimer) clearTimeout(copiedMessageTimer)
  copiedMessageTimer = setTimeout(() => {
    if (copiedMessageId.value === m.id) copiedMessageId.value = null
    copiedMessageTimer = null
  }, 2000)
}

function stampServerIds(
  sessionId: number,
  localAssistantId: number,
  info: StreamChatResult,
  regenerate: boolean,
) {
  const bag = bagOf(sessionId)
  const assistantIdx = bag.findIndex((m) => m.id === localAssistantId)
  // created：messageId/userMessageId 都是 user 落库 id；completed：只有 userMessageId 仍指向 user
  const userServerId = info.userMessageId ?? (info.version == null ? info.messageId : undefined)
  if (userServerId != null && userServerId > 0 && !regenerate) {
    const stampUser = (m: ChatMessage) => {
      const prevId = m.id
      m.id = userServerId
      // 仅在尚未归属真实 turn group（本地临时 id / 空）时回写成服务端 id，
      // 编辑重发已带上原组 id，绝不能改成新 messageId，否则 1/N 会拆组并 activate 404
      if (m.turnGroupId == null || m.turnGroupId <= 0 || m.turnGroupId === prevId) {
        m.turnGroupId = userServerId
      }
    }
    let stamped = false
    if (assistantIdx > 0) {
      for (let i = assistantIdx - 1; i >= 0; i--) {
        const m = bag[i]!
        if (m.role === 'user' && m.active !== false) {
          stampUser(m)
          stamped = true
          break
        }
      }
    }
    // 助手气泡偶发找不到时，仍把最近一条未落库的 user 补上服务端 id，避免编辑时报「尚未保存」
    if (!stamped) {
      for (let i = bag.length - 1; i >= 0; i--) {
        const m = bag[i]!
        if (m.role === 'user' && m.active !== false && m.id <= 0) {
          stampUser(m)
          break
        }
      }
    }
  }
  if (assistantIdx < 0) return
  const assistant = bag[assistantIdx]!
  if (info.turnGroupId != null) assistant.turnGroupId = info.turnGroupId
  // message.created 里的 messageId 实际是 user 轮次 id，绝不能写到助手气泡上，
  // 否则后续 onDelta / 收尾用本地 aid 找不到消息，会一直停在「正在思考」。
  // 只有 completed / failed（带 version）才带回助手自己的 messageId。
  if (info.version != null) {
    assistant.version = info.version
    if (info.messageId != null && info.messageId > 0) {
      assistant.id = info.messageId
    }
  }
  assistant.active = true
}

function softDeactivateFrom(bag: ChatMessage[], fromIndex: number) {
  for (let i = fromIndex; i < bag.length; i++) {
    bag[i]!.active = false
  }
}

async function regenerate(assistantId: number) {
  if (!requireLogin()) return
  const sid = currentSessionId.value
  if (sid == null) return
  // 重生成前先停掉仍在跑的那一轮，并且只停它自己
  const prevJob = getJob(sid)
  if (prevJob) stopJob(sid, prevJob)
  let bag = bagOf(sid)
  let idx = bag.findIndex((m) => m.id === assistantId)
  if (idx < 0) return
  let assistant = bag[idx]!
  if (assistant.role !== 'assistant') return

  let regenerateOf = serverMessageId(assistant, bag)
  if (regenerateOf == null) {
    const originalContent = assistant.content || ''
    try {
      await reloadSessionMessages(sid)
      bag = bagOf(sid)
      const matched =
        bag.find(
          (m) =>
            m.role === 'assistant' &&
            m.active !== false &&
            m.id > 0 &&
            (m.content || '') === originalContent,
        ) ??
        [...bag].reverse().find((m) => m.role === 'assistant' && m.active !== false && m.id > 0)
      if (matched) {
        regenerateOf = matched.id
        assistant = matched
        idx = bag.findIndex((m) => m.id === matched.id)
      }
    } catch {
      /* 重拉失败则走下方提示 */
    }
  }
  if (regenerateOf == null || idx < 0) {
    showToast('无法重新生成')
    toastDesc.value = '该回复尚未保存到服务器，请刷新会话后再试。'
    return
  }

  let userMsg: ChatMessage | undefined
  for (let i = idx - 1; i >= 0; i--) {
    if (bag[i]!.role === 'user' && bag[i]!.active !== false) {
      userMsg = bag[i]
      break
    }
  }
  if (!userMsg) return

  const groupId = turnGroupKey(assistant)
  const siblings = versionsOf(bag, assistant)
  const nextVersion = Math.max(0, ...siblings.map((v) => v.version || 1)) + 1
  softDeactivateFrom(bag, idx)
  cancelEditUser()

  const nowIso = new Date().toISOString()
  const aid = nextLocalMessageId()
  bag.push({
    id: aid,
    role: 'assistant',
    content: '',
    createdAt: nowIso,
    turnGroupId: groupId,
    version: nextVersion,
    active: true,
    versionCount: nextVersion,
    modelLabel: currentModelLabel.value,
    streaming: true,
    waiting: true,
    status: 'generating',
  })

  const prompt = userMsg.content
  restorePendingAttachments(userMsg)
  await send(true, prompt, {
    regenerateOfMessageId: regenerateOf,
    preparedAssistantId: aid,
    skipPushUser: true,
    turnGroupId: groupId,
    version: nextVersion,
  })
}

/** 失败气泡「重试」：等同对该助手消息重新生成 */
async function retryMessage(assistantId: number) {
  await regenerate(assistantId)
}

async function startEditUser(m: ChatMessage) {
  if (m.role !== 'user') return
  if (isRunning(currentSessionId.value)) {
    showToast('请稍候')
    toastDesc.value = '当前对话仍在生成中，请先停止后再编辑。'
    return
  }
  editingUserId.value = m.id
  editDraft.value = m.content || ''
  await nextTick()
  // v-for 内的 template ref 可能是数组，不能直接 .focus()
  const raw = editTextareaRef.value as HTMLTextAreaElement | HTMLTextAreaElement[] | null
  const el = (Array.isArray(raw) ? raw.find(Boolean) : raw) || null
  if (!el || typeof el.focus !== 'function') return
  el.focus()
  try {
    const len = el.value.length
    el.setSelectionRange(len, len)
  } catch {
    /* ignore */
  }
  // 长文编辑时让文本框完整露出
  el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

function cancelEditUser() {
  editingUserId.value = null
  editDraft.value = ''
}

function onEditKeydown(e: KeyboardEvent) {
  // 中文输入法选词时 Enter 不应提交
  if (e.isComposing || e.keyCode === 229) return
  if (e.key === 'Escape') {
    e.preventDefault()
    cancelEditUser()
    return
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    void commitEditUser()
  }
}

async function commitEditUser() {
  if (!requireLogin()) return
  const sid = currentSessionId.value
  const uid = editingUserId.value
  if (sid == null || uid == null) return
  const text = editDraft.value.trim()
  if (!text) {
    showToast('请输入内容')
    toastDesc.value = '编辑后的消息不能为空。'
    return
  }

  // 与后台 job 冲突：先停该会话
  if (isRunning(sid)) stopJob(sid)

  let bag = bagOf(sid)
  let idx = bag.findIndex((m) => m.id === uid)
  let userMsg = idx >= 0 ? bag[idx] : undefined
  if (!userMsg || userMsg.role !== 'user') return

  let editOf = serverMessageId(userMsg, bag)
  // 本地仍是临时 id：从服务端重拉后按原文匹配，避免「已落库但前端未回写」拦编辑
  if (editOf == null) {
    const originalContent = userMsg.content || ''
    try {
      await reloadSessionMessages(sid)
      bag = bagOf(sid)
      const candidates = bag.filter((m) => m.role === 'user' && m.active !== false && m.id > 0)
      const matched =
        candidates.filter((m) => (m.content || '') === originalContent).at(-1) ?? candidates.at(-1)
      if (matched) {
        editOf = matched.id
        idx = bag.findIndex((m) => m.id === matched.id)
        userMsg = matched
        editingUserId.value = matched.id
      }
    } catch {
      /* 重拉失败则走下方提示 */
    }
  }
  if (editOf == null || !userMsg || idx < 0) {
    showToast('无法编辑')
    toastDesc.value = '该消息尚未保存到服务器，请刷新会话后再试。'
    return
  }

  const groupId = turnGroupKey(userMsg)
  const siblings = versionsOf(bag, userMsg)
  const nextVersion = Math.max(0, ...siblings.map((v) => v.version || 1)) + 1
  // 软隐藏本条及之后，保留版本供切换
  softDeactivateFrom(bag, idx)
  editingUserId.value = null
  editDraft.value = ''

  // 首条用户消息编辑时同步标题
  const isFirstVisible = timelineOf(bag).length === 0
  if (idx === 0 || isFirstVisible) {
    const title = text.slice(0, 32)
    try {
      const brief = await renameChatSession(sid, title)
      bumpSession(brief)
    } catch {
      /* 标题失败不影响重发 */
    }
  }

  const nowIso = new Date().toISOString()
  const newUserId = nextLocalMessageId()
  bag.push({
    id: newUserId,
    role: 'user',
    content: text,
    createdAt: nowIso,
    turnGroupId: groupId,
    version: nextVersion,
    active: true,
    versionCount: nextVersion,
    images: userMsg.images ? [...userMsg.images] : undefined,
    attachments: userMsg.attachments ? [...userMsg.attachments] : undefined,
    attachmentIds: userMsg.attachmentIds ? [...userMsg.attachmentIds] : undefined,
  })
  const aid = nextLocalMessageId()
  bag.push({
    id: aid,
    role: 'assistant',
    content: '',
    createdAt: nowIso,
    turnGroupId: aid,
    version: 1,
    active: true,
    versionCount: 1,
    modelLabel: currentModelLabel.value,
    streaming: true,
    waiting: true,
    status: 'generating',
  })

  restorePendingAttachments(userMsg)
  await send(true, text, {
    editOfMessageId: editOf,
    preparedAssistantId: aid,
    turnGroupId: aid,
    version: 1,
  })
}

async function reloadSessionMessages(id: number) {
  const detail = await getChatSession(id)
  messageBags.set(
    id,
    (detail.messages || [])
      .filter((row) => row.role === 'user' || row.role === 'assistant')
      .map((row) => mapStoredMessage(row)),
  )
  historyPageMeta.set(id, {
    prevCursor: detail.prevCursor,
    hasOlder: detail.hasOlder,
    loading: false,
  })
}

async function switchMessageVersion(m: ChatMessage, direction: -1 | 1) {
  const sid = currentSessionId.value
  if (sid == null || isRunning(sid)) return
  let bag = bagOf(sid)
  let versions = versionsOf(bag, m)
  if (versions.length <= 1) return
  const cur = versions.findIndex((v) => v.id === m.id)
  if (cur < 0) return
  const targetVersion = versions[cur + direction]?.version || 1
  let next = versions[cur + direction]
  if (!next) return
  // 切换版本时退出编辑，避免 editingUserId 指向已隐藏的气泡
  cancelEditUser()
  if (next.id <= 0) {
    for (const v of versions) {
      v.active = v.id === next.id
      v.versionCount = versions.length
    }
    return
  }

  const activateById = async (messageId: number) => {
    await activateChatMessage(sid, messageId)
    await reloadSessionMessages(sid)
  }

  try {
    await activateById(next.id)
  } catch {
    // 本地 bag 可能仍是编辑后未同步的临时/错 id；重拉后再按 version 匹配一次
    try {
      await reloadSessionMessages(sid)
      bag = bagOf(sid)
      // 用同一 turn group + 目标 version 找服务端真实 id
      const group = turnGroupKey(m)
      versions = bag
        .filter((x) => turnGroupKey(x) === group)
        .slice()
        .sort((a, b) => (a.version || 1) - (b.version || 1) || a.id - b.id)
      next =
        versions.find((v) => (v.version || 1) === targetVersion && v.id > 0) ??
        versions[cur + direction]
      if (!next || next.id <= 0) throw new Error('version missing after reload')
      await activateById(next.id)
    } catch {
      showToast('切换版本失败')
      toastDesc.value = '该版本在服务器上不存在或已失效，请刷新会话后再试'
    }
  }
}

/** 重发/编辑时带回附件：优先保留 file id，否则模型看不到原附件 */
function restorePendingAttachments(userMsg: ChatMessage) {
  const atts = userMsg.attachments || []
  const imgs = userMsg.images || []
  const ids = userMsg.attachmentIds || []
  if (!atts.length && !imgs.length && !ids.length) return
  if (atts.length) {
    pendingImages.value = atts.map((a) => ({
      id: a.id,
      url: a.url,
      name: a.name,
      mimeType: a.mimeType,
      previewUrl: a.previewUrl,
    }))
    return
  }
  if (ids.length) {
    pendingImages.value = ids.map((id, i) => {
      const url = imgs[i] || ''
      const asImage = Boolean(url)
      return {
        id,
        url,
        name: asImage ? `ref-${i}.png` : `file-${id}`,
        mimeType: asImage ? 'image/png' : 'application/octet-stream',
      }
    })
    return
  }
  pendingImages.value = imgs.map((url, i) => ({
    url,
    name: `ref-${i}.png`,
    mimeType: 'image/png',
  }))
}

function onMdClick(e: MouseEvent) {
  const btn = (e.target as HTMLElement | null)?.closest?.('.md-code-copy') as HTMLElement | null
  if (!btn) return
  e.preventDefault()
  e.stopPropagation()
  const encoded = btn.getAttribute('data-code')
  let code = ''
  if (encoded) {
    try {
      code = decodeURIComponent(encoded)
    } catch {
      code = ''
    }
  }
  if (!code) {
    code = btn.closest('.md-code-block')?.querySelector('code')?.textContent || ''
  }
  if (!code) return
  void copyText(code).then((ok) => {
    if (!ok) return
    btn.classList.add('copied')
    btn.textContent = '已复制'
    setTimeout(() => {
      btn.classList.remove('copied')
      btn.textContent = '复制'
    }, 1500)
  })
}

function openLightbox(url: string) {
  if (!url) return
  // 与缩略图同源：受保护附件必须用已鉴权的 blob URL，不能直接塞 /files/.../content
  lightboxUrl.value =
    url.startsWith('blob:') || url.startsWith('data:') ? url : media.displayUrl(url) || url
}

async function downloadAttachment(att: { url: string; name: string }) {
  if (!att?.url || downloadingUrls.value[att.url]) return
  downloadingUrls.value = { ...downloadingUrls.value, [att.url]: true }
  try {
    await downloadMediaFile(att.url, att.name || 'download')
  } catch {
    /* ignore */
  } finally {
    const next = { ...downloadingUrls.value }
    delete next[att.url]
    downloadingUrls.value = next
  }
}

function imageDownloadFilename(url: string) {
  const match = String(url).match(/\.(png|jpe?g|webp|gif)(?:\?|#|$)/i)
  let ext = (match?.[1] || 'png').toLowerCase()
  if (ext === 'jpeg') ext = 'jpg'
  return `aurora-${Date.now()}.${ext}`
}

async function downloadImage(url: string) {
  if (!url) return
  try {
    // 优先用已鉴权展示的 blob；跨域临时直链则由 downloadMediaFile → 服务端代理拉取
    const shown = media.displayUrl(url)
    const source =
      shown.startsWith('blob:') || shown.startsWith('data:') ? shown : url
    await downloadMediaFile(source, imageDownloadFilename(url))
  } catch (err) {
    const detail = err instanceof Error && err.message ? err.message : ''
    message.error(detail.includes('代理') || detail.includes('HTTP')
      ? `图片下载失败：${detail}`
      : '图片下载失败：这张图还是上游临时链接（未落库），请重新生成后再试')
  }
}

/** 标记离开：禁止 failed-turn 补写；不 abort、不 cancel —— 服务端继续生成 */
function onPageHide() {
  pageUnloading = true
}

/**
 * 地址栏会话 ID ↔ 当前会话：
 * - 刷新 / 分享链接：按 `?conversation=` 恢复
 * - 裸 `/` 或从其他模块返回：恢复上次停留的会话（localStorage）
 * - 点过「新对话」会清掉记忆，保持空白新对话态
 * - 浏览器前进后退：跟着切会话
 */
watch(
  [() => parseConversationQuery(route.query.conversation), () => auth.isLoggedIn],
  ([id, loggedIn]) => {
    if (!loggedIn) return
    if (id != null) {
      if (currentSessionId.value !== id) void openSession(id)
      return
    }
    const last = readLastChatConversationId()
    if (last != null) {
      if (currentSessionId.value !== last) void openSession(last)
      return
    }
    if (currentSessionId.value != null) newChat()
  },
  { immediate: true },
)

watch(
  currentSessionId,
  (id) => {
    setChatViewSessionId(id)
  },
  { immediate: true },
)

ensureChatAuthBridge()

onMounted(() => {
  setChatViewAlive(true)
  loadModels()
  if (auth.isLoggedIn) loadSessions()
  void loadCurrentBanner()
  observeDock()
  window.addEventListener('keydown', onEscStop)
  window.addEventListener('pagehide', onPageHide)
  window.matchMedia('(min-width: 901px)').addEventListener('change', onHistoryBreakpointChange)
  // 后台完成通知：已授权则用；未决定时轻量请求一次
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
      void Notification.requestPermission()
    }
  } catch {
    /* ignore */
  }
  // 刷新进来：若上一轮还在服务端跑，接回轮询
  void resumeChatInflight()
})

onUnmounted(() => {
  // 切路由不 abort：任务与 messageBags 在模块单例里继续跑，回来还能看到占位/结果
  setChatViewAlive(false)
  stopInflightPoll()
  window.removeEventListener('keydown', onEscStop)
  window.removeEventListener('pagehide', onPageHide)
  window.matchMedia('(min-width: 901px)').removeEventListener('change', onHistoryBreakpointChange)
  dockObserver?.disconnect()
  dockObserver = null
  if (softToastTimer) clearTimeout(softToastTimer)
  if (copiedMessageTimer) clearTimeout(copiedMessageTimer)
  if (titleFlashTimer) clearInterval(titleFlashTimer)
  setDynamicDocumentTitle()
})
</script>

<template>
  <div class="chat-page chat-theme" :class="{ 'is-light': chatThemeIsLight }" @click="onDocClick">
    <div class="mask" :class="{ show: siderOpen }" @click="siderOpen = false"></div>

    <FeatureToast
      :show="toastShow"
      :title="toastTitle"
      :desc="toastDesc"
      @close="toastShow = false"
    />

    <div v-if="copyHint" class="copy-toast">{{ copyHint }}</div>

    <div v-if="softToast" class="soft-toast" role="status">
      <span>{{ softToast.text }}</span>
      <button type="button" @click="openSoftToastSession">查看</button>
    </div>

    <div
      v-if="lightboxUrl"
      class="lightbox"
      role="dialog"
      aria-modal="true"
      @click.self="lightboxUrl = null"
    >
      <button class="lightbox-close" type="button" aria-label="关闭" @click="lightboxUrl = null">
        <i class="ri-close-line"></i>
      </button>
      <img :src="lightboxUrl" alt="预览" />
    </div>

    <div class="app" :class="{ 'banner-hidden': bannerHidden }">
      <div v-if="currentBanner" class="top-banner" :class="{ 'has-image': currentBanner.imageUrl }">
        <img
          v-if="currentBanner.imageUrl"
          class="top-banner__media"
          :src="resolveMediaUrl(currentBanner.imageUrl)"
          alt=""
        />
        <div class="top-banner__inner">
          <div class="top-banner__copy">
            <strong v-if="currentBanner.title" class="top-banner__title">{{
              currentBanner.title
            }}</strong>
            <span v-if="currentBanner.content" class="top-banner__text">
              <template v-for="(part, index) in bannerContentParts" :key="index">
                <strong v-if="part.highlight">{{ part.text }}</strong>
                <template v-else>{{ part.text }}</template>
              </template>
            </span>
          </div>
          <button
            v-if="currentBanner.buttonText && currentBanner.linkUrl"
            class="top-banner__action"
            type="button"
            @click.stop="openBannerLink"
          >
            {{ currentBanner.buttonText }}
          </button>
        </div>
        <button
          v-if="currentBanner.dismissible !== false"
          class="banner-close"
          type="button"
          aria-label="关闭"
          @click.stop="closeBanner"
        >
          <i class="ri-close-line"></i>
        </button>
      </div>

      <div class="shell">
        <SideNav
          :sections="visibleNavSections"
          :collapsed="siderCollapsed"
          :open="siderOpen"
          :active-key="activeNavKey"
          :light="chatThemeIsLight"
          @toggle-collapse="siderCollapsed = !siderCollapsed"
          @navigate="siderOpen = false"
          @select="onNavSelect"
        />

        <HistoryDrawer
          :open="historyOpen"
          :docked="historyDocked"
          :history="sessions"
          :active-session-id="currentSessionId"
          :session-badges="sessionBadges"
          @close="setHistoryOpen(false)"
          @new-chat="newChat"
          @refresh="loadSessions"
          @select-session="openSession"
          @delete-session="removeSession"
          @batch-delete-sessions="removeSessions"
          @rename-session="onRenameSession"
          @clear-all="clearAllSessions"
        />

        <main class="main">
          <!--
            Aurora背景：铺在整块对话区最底下，不拦点击、不参与布局。
            深色/浅色由主题决定 —— 源的 dark: 分支是靠换渐变色 + 取消 invert 实现的。

            暂时隐藏（2026-11-05，用户要求）：恢复时取消下面这一行的注释即可，
            组件本体（components/AuroraBackground.vue）与 import 都完整保留。
          -->
          <!-- <AuroraBackground :light-mode="chatThemeIsLight" /> -->

          <div class="mobile-bar">
            <button class="icon-btn" type="button" aria-label="菜单" @click="siderOpen = true">
              <i class="ri-menu-line"></i>
            </button>
            <div class="brand">
              <img :src="chatLogo" alt="" />
              Aurora AI
            </div>
            <button
              v-if="isChatPage"
              class="theme-toggle"
              type="button"
              :title="chatThemeIsLight ? '切换极夜主题' : '切换浅色主题'"
              :aria-label="chatThemeIsLight ? '切换极夜主题' : '切换浅色主题'"
              @click="toggleChatTheme"
            >
              <i :class="chatThemeIsLight ? 'ri-moon-line' : 'ri-sun-line'" aria-hidden="true" />
            </button>
            <NotificationBell />
            <button
              class="icon-btn mobile-history"
              type="button"
              title="展开对话记录"
              aria-label="展开对话记录"
              @click="openHistory"
            >
              <PanelLeftOpen :size="19" :stroke-width="1.8" aria-hidden="true" />
            </button>
          </div>

          <AppTopBar variant="chat" v-model:search="headerQuery" @logout="logout">
            <template #leading>
              <button
                v-if="!historyOpen"
                class="icon-btn history-panel-toggle"
                type="button"
                title="展开对话记录"
                aria-label="展开对话记录"
                @click="openHistory"
              >
                <PanelLeftOpen :size="19" :stroke-width="1.8" aria-hidden="true" />
              </button>
            </template>
            <!--
              主题切换已内建进 AppTopBar（全站统一位置），页面不再通过 #actions 插槽单独塞一个。
              窄屏 mobile-bar 里那个仍然保留：窄屏下 AppTopBar 整条收起，否则没有切换入口。
            -->
          </AppTopBar>

          <!-- 对话专属工具栏：新建 / 模型选择（左）+ 模式切换（中） -->
          <div v-show="isChatPage" class="chat-toolbar">
            <div class="chat-toolbar__left">
              <button v-if="!historyOpen" class="btn-new" type="button" @click="newChat">
                <i class="ri-add-line"></i>新建对话
              </button>
              <ModelPicker
                :open="modelPanelOpen"
                :model="currentModel"
                :models="models"
                :families="modelFamilies"
                :loading="modelsLoading"
                :display-name="currentModelLabel"
                @update:open="modelPanelOpen = $event"
                @select="selectModel"
              />
            </div>
            <!-- 模式切换（模型对话 / 超级对话）暂不开放，先隐藏 -->
            <div v-if="false" class="chat-toolbar__center">
              <div class="switch-mode">
                <button
                  type="button"
                  :class="{ active: chatMode === 'default' }"
                  @click="chatMode = 'default'"
                >
                  模型对话
                </button>
                <button
                  type="button"
                  :class="{ active: chatMode === 'groups' }"
                  @click="chatMode = 'groups'"
                >
                  超级对话
                </button>
              </div>
            </div>
          </div>

          <div v-if="!isChatPage" class="feature-blank">
            <!-- 能力页暂未实现，先留白占位 -->
          </div>

          <div
            v-show="isChatPage"
            ref="workspaceRef"
            class="workspace"
            :style="workspaceStyle"
            @scroll="onWorkspaceScroll"
            @click="onMdClick"
          >
            <div class="ws-inner" :class="{ 'ws-welcome': !inChat }">
              <div v-show="!inChat" class="welcome">
                <div class="hero">
                  <h1 class="hero-greet">
                    <span class="sr-only">Aurora AI，一站式 AI 对话、写作与绘画生成平台</span>
                    <span class="hero-brand" aria-hidden="true">
                      <img class="hero-logo" :src="chatLogo" alt="" />
                      <span class="greet">你好，我是Aurora AI</span>
                    </span>
                  </h1>
                  <p class="hero-models">
                    <span>已接入 100+ 模型</span>
                    <span class="hero-models__sep" aria-hidden="true">·</span>
                    <span>GPT</span>
                    <span class="hero-models__sep" aria-hidden="true">·</span>
                    <span>Claude</span>
                    <span class="hero-models__sep" aria-hidden="true">·</span>
                    <span>DeepSeek</span>
                    <span class="hero-models__sep" aria-hidden="true">·</span>
                    <span>通义</span>
                    <span class="hero-models__sep" aria-hidden="true">·</span>
                    <span>智谱</span>
                    <span class="hero-models__sep" aria-hidden="true">·</span>
                    <span>Kimi</span>
                  </p>
                </div>

                <div class="composer-stack">
                  <ComposerBox
                    ref="composerTopRef"
                    v-model="inputTop"
                    v-model:images="pendingImages"
                    v-model:deep-think="deepThink"
                    v-model:internet="internet"
                    v-model:uploading="imageUploading"
                    v-model:image-size="imageSize"
                    v-model:creative-open="creativeOpen"
                    v-model:image-model="selectedImageModelKey"
                    v-model:image-count="imageCount"
                    :image-models="imageModelOptions"
                    :show-creative-settings="!isImageModel"
                    :image-mode="isImageModel"
                    :thinking-supported="supportsThinking"
                    :internet-supported="supportsWebSearch"
                    :placeholder="placeholder"
                    :streaming="streaming"
                    @send="send(false)"
                    @stop="stopCurrentStream"
                  />
                </div>

                <!-- 快捷入口 / 示例提示词 / 图表类型：暂隐，需要时改回 true -->
                <div v-if="false" class="quick-row" @click.stop>
                  <div class="quick-group">
                    <button
                      v-for="q in flatQuick.slice(0, 2)"
                      :key="q.key"
                      class="quick-chip"
                      :class="quickAccent(q.key)"
                      type="button"
                      @click="fillInput(q.q)"
                    >
                      <i :class="q.icon" aria-hidden="true"></i>{{ q.name }}
                    </button>
                  </div>
                  <span class="quick-sep" aria-hidden="true"></span>
                  <div class="quick-group">
                    <button
                      v-for="q in flatQuick.slice(2)"
                      :key="q.key"
                      class="quick-chip"
                      type="button"
                      @click="fillInput(q.q)"
                    >
                      <i :class="q.icon" aria-hidden="true"></i>{{ q.name }}
                    </button>
                  </div>
                  <template v-if="restQuick.length">
                    <button
                      class="quick-more"
                      type="button"
                      @click="quickMoreOpen = !quickMoreOpen"
                    >
                      更多 <i class="ri-arrow-down-s-line"></i>
                    </button>
                    <div class="quick-pop" :class="{ open: quickMoreOpen }">
                      <button
                        v-for="q in restQuick"
                        :key="q.key"
                        class="quick-chip"
                        type="button"
                        @click="pickQuickMore(q)"
                      >
                        <i :class="q.icon" aria-hidden="true"></i>{{ q.name }}
                      </button>
                    </div>
                  </template>
                </div>

                <div v-if="false" class="discover">
                  <div class="section-block">
                    <div class="section-hd">
                      <div class="section-title">
                        <span class="section-bar" aria-hidden="true"></span>
                        示例提示词
                      </div>
                      <button class="more-pill" type="button" @click="shufflePrompts">
                        换一批 <i class="ri-refresh-line"></i>
                      </button>
                    </div>
                    <div class="prompt-grid">
                      <button
                        v-for="(p, idx) in visiblePrompts"
                        :key="`${promptOffset}-${idx}`"
                        class="prompt-card"
                        type="button"
                        @click="fillInput(p.message)"
                      >
                        <div class="pt">{{ p.title }}</div>
                        <i class="corner ri-arrow-right-up-line" aria-hidden="true"></i>
                      </button>
                    </div>
                  </div>

                  <div class="section-block">
                    <div class="section-hd">
                      <div class="section-title">
                        <span class="section-bar" aria-hidden="true"></span>
                        支持图表类型
                      </div>
                      <button
                        v-if="charts.length > CHART_PREVIEW"
                        class="more-pill"
                        type="button"
                        @click="chartsExpanded = !chartsExpanded"
                      >
                        {{ chartsExpanded ? '收起' : `展开全部 · ${charts.length}` }}
                        <i
                          :class="chartsExpanded ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'"
                        ></i>
                      </button>
                    </div>
                    <div class="chart-grid">
                      <div
                        v-for="c in visibleCharts"
                        :key="c.name"
                        class="chart-item"
                        role="button"
                        tabindex="0"
                        @click="appendChart(c.name)"
                        @keydown.enter="appendChart(c.name)"
                      >
                        <div class="chart-thumb">
                          <img :src="c.image" :alt="c.name" loading="lazy" />
                        </div>
                        <span>{{ c.name }}</span>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div v-show="inChat" class="msgs show">
                <template v-for="(m, idx) in messages" :key="m.id">
                  <div v-if="messageTimeLabels[idx]" class="msg-time-divider">
                    <span>{{ messageTimeLabels[idx] }}</span>
                  </div>
                  <div class="msg" :class="m.role">
                    <div class="m-avatar">
                      <img v-if="m.role === 'user'" :src="userAvatarUrl" alt="" />
                      <img v-else :src="assistantLogo" alt="" />
                    </div>
                    <div class="m-body">
                      <div class="m-role">
                        {{ m.role === 'user' ? '你' : `Aurora AI · ${assistantModelLabel(m)}` }}
                      </div>

                      <!-- 生图占位 -->
                      <ImageGenPlaceholder
                        v-if="m.role === 'assistant' && isImageGenPending(m)"
                        :size="m.imageSize"
                        :count="m.imageCount || 1"
                      />

                      <!-- 用户上传附件：图片鉴权预览，文档显示文件卡片（勿一律当碎图） -->
                      <div v-if="m.role === 'user' && m.attachments?.length" class="m-attachments">
                        <template
                          v-for="(att, i) in m.attachments"
                          :key="(att.id ?? att.url) + '-' + i"
                        >
                          <div v-if="isImageAttachmentMeta(att)" class="m-image-wrap">
                            <button
                              v-if="attachmentDisplaySrc(att)"
                              class="m-image"
                              type="button"
                              title="预览图片"
                              @click="openLightbox(attachmentDisplaySrc(att))"
                            >
                              <img
                                :src="attachmentDisplaySrc(att)"
                                :alt="att.name"
                                loading="lazy"
                              />
                            </button>
                            <div v-else class="m-file-chip m-file-chip--loading" :title="att.name">
                              <i class="ri-loader-4-line app-spin-icon" aria-hidden="true"></i>
                              <span>加载中…</span>
                            </div>
                          </div>
                          <div v-else class="m-file-chip" :title="att.name">
                            <i :class="fileIconClass(att.name)" aria-hidden="true"></i>
                            <span>{{ att.name }}</span>
                          </div>
                        </template>
                      </div>
                      <!-- 助手生图仍走下方 images；附件里的图片也展示 -->
                      <div
                        v-else-if="
                          m.role === 'assistant' &&
                          m.attachments?.some((a) => isImageAttachmentMeta(a))
                        "
                        class="m-attachments"
                      >
                        <template
                          v-for="(att, i) in m.attachments"
                          :key="(att.id ?? att.url) + '-' + i"
                        >
                          <div v-if="isImageAttachmentMeta(att)" class="m-image-wrap">
                            <button
                              v-if="attachmentDisplaySrc(att)"
                              class="m-image"
                              type="button"
                              title="预览图片"
                              @click="openLightbox(attachmentDisplaySrc(att))"
                            >
                              <img
                                :src="attachmentDisplaySrc(att)"
                                :alt="att.name"
                                loading="lazy"
                              />
                            </button>
                            <div
                              v-else
                              class="m-file-chip m-file-chip--loading"
                              role="status"
                              aria-label="图片加载中"
                            >
                              <i class="ri-loader-4-line app-spin-icon" aria-hidden="true"></i>
                              <span>加载中…</span>
                            </div>
                            <div
                              v-if="
                                m.role === 'assistant' && !m.streaming && attachmentDisplaySrc(att)
                              "
                              class="m-image-actions"
                            >
                              <button type="button" title="下载" @click="downloadImage(att.url)">
                                <i class="ri-download-line"></i>
                              </button>
                              <button type="button" title="再生成" @click="regenerate(m.id)">
                                <i class="ri-refresh-line"></i>
                              </button>
                            </div>
                          </div>
                        </template>
                      </div>
                      <!-- 助手生图 / 历史仅有 images 字段 -->
                      <div v-else-if="m.images?.length" class="m-images">
                        <div
                          v-for="(src, i) in m.images"
                          :key="src + i"
                          class="m-image-wrap"
                        >
                          <button
                            v-if="messageImageSrc(src)"
                            class="m-image"
                            type="button"
                            title="预览图片"
                            @click="openLightbox(messageImageSrc(src))"
                          >
                            <img :src="messageImageSrc(src)" alt="图片" loading="lazy" />
                          </button>
                          <div v-else class="m-file-chip m-file-chip--loading">
                            <i class="ri-loader-4-line app-spin-icon" aria-hidden="true"></i>
                            <span>加载中…</span>
                          </div>
                          <div
                            v-if="m.role === 'assistant' && !m.streaming && messageImageSrc(src)"
                            class="m-image-actions"
                          >
                            <button type="button" title="下载" @click="downloadImage(src)">
                              <i class="ri-download-line"></i>
                            </button>
                            <button type="button" title="再生成" @click="regenerate(m.id)">
                              <i class="ri-refresh-line"></i>
                            </button>
                          </div>
                        </div>
                      </div>

                      <div v-if="m.role === 'assistant' && m.thinking" class="m-thinking">
                        <button
                          class="m-thinking-toggle"
                          type="button"
                          :aria-expanded="m.thinkingExpanded === true"
                          @click="m.thinkingExpanded = !m.thinkingExpanded"
                        >
                          <i class="ri-brain-line" aria-hidden="true"></i>
                          <span>{{ m.streaming ? '思考中' : '思考过程' }}</span>
                          <i
                            :class="
                              m.thinkingExpanded ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'
                            "
                            aria-hidden="true"
                          ></i>
                        </button>
                        <div v-if="m.thinkingExpanded" class="m-thinking-content">
                          {{ m.thinking }}
                        </div>
                      </div>
                      <div
                        v-if="m.role === 'assistant' && m.searchError"
                        class="m-search-error"
                        role="status"
                      >
                        <i class="ri-wifi-off-line" aria-hidden="true"></i>
                        <span>联网搜索失败：{{ m.searchError }}</span>
                      </div>
                      <div v-if="m.role === 'assistant' && m.sources?.length" class="m-sources">
                        <button
                          class="m-sources-toggle"
                          type="button"
                          :aria-expanded="m.sourcesExpanded === true"
                          @click="m.sourcesExpanded = !m.sourcesExpanded"
                        >
                          <i class="ri-global-line" aria-hidden="true"></i>
                          <span>搜索来源 · {{ m.sources.length }}</span>
                          <i
                            :class="
                              m.sourcesExpanded ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'
                            "
                            aria-hidden="true"
                          ></i>
                        </button>
                        <div v-if="m.sourcesExpanded" class="m-sources-list">
                          <a
                            v-for="(source, index) in m.sources"
                            :key="source.url + index"
                            :href="source.url"
                            target="_blank"
                            rel="noopener noreferrer"
                            class="m-source"
                          >
                            <span class="m-source-name">
                              {{ source.title || source.site || source.url }}
                            </span>
                            <span v-if="source.publishedAt" class="m-source-time">{{
                              source.publishedAt
                            }}</span>
                            <span
                              v-else-if="source.crawledAt"
                              class="m-source-time m-source-time--crawled"
                              >抓取 · {{ source.crawledAt }}</span
                            >
                            <span v-if="source.snippet" class="m-source-snippet">{{
                              source.snippet
                            }}</span>
                          </a>
                        </div>
                      </div>
                      <MarkdownHtml
                        v-if="m.role === 'assistant' && m.content && m.status !== 'error'"
                        class="m-content m-md"
                        :src="m.content"
                        :streaming="!!m.streaming"
                      />
                      <div
                        v-else-if="m.role === 'assistant' && m.status === 'error' && !m.streaming"
                        class="m-fail"
                      >
                        <div class="m-fail-msg">
                          <i class="ri-error-warning-line" aria-hidden="true"></i>
                          <span>{{ m.content || CHAT_ERROR_GENERIC }}</span>
                        </div>
                        <div class="m-fail-actions">
                          <div
                            v-if="(m.versionCount || 1) > 1"
                            class="m-version"
                            role="group"
                            :aria-label="'版本 ' + (m.version || 1) + '/' + m.versionCount"
                          >
                            <button
                              type="button"
                              title="上一版"
                              :disabled="streaming || (m.version || 1) <= 1"
                              @click="switchMessageVersion(m, -1)"
                            >
                              <i class="ri-arrow-left-s-line"></i>
                            </button>
                            <span>{{ m.version || 1 }}/{{ m.versionCount }}</span>
                            <button
                              type="button"
                              title="下一版"
                              :disabled="streaming || (m.version || 1) >= (m.versionCount || 1)"
                              @click="switchMessageVersion(m, 1)"
                            >
                              <i class="ri-arrow-right-s-line"></i>
                            </button>
                          </div>
                          <button class="m-retry" type="button" @click="retryMessage(m.id)">
                            <i class="ri-refresh-line" aria-hidden="true"></i>
                            <span>重试</span>
                          </button>
                        </div>
                      </div>
                      <div
                        v-else-if="m.role === 'user' && editingUserId === m.id"
                        class="m-edit-box"
                      >
                        <textarea
                          ref="editTextareaRef"
                          v-model="editDraft"
                          rows="3"
                          placeholder="编辑消息…"
                          @keydown="onEditKeydown"
                        />
                        <div class="m-edit-actions">
                          <button type="button" @click="cancelEditUser">取消</button>
                          <button class="m-edit-ok" type="button" @click="commitEditUser">
                            发送
                          </button>
                        </div>
                      </div>
                      <div v-else-if="m.role === 'user' && m.content" class="m-content">
                        {{ m.content }}
                      </div>

                      <!-- 模型生成文件：整卡可点，样式克制贴近对话流 -->
                      <div
                        v-if="m.role === 'assistant' && downloadableFiles(m).length"
                        class="m-file-cards"
                      >
                        <button
                          v-for="(att, i) in downloadableFiles(m)"
                          :key="(att.id ?? att.url) + '-dl-' + i"
                          class="m-file-card"
                          type="button"
                          :disabled="!!downloadingUrls[att.url]"
                          :aria-label="'下载 ' + att.name"
                          @click="downloadAttachment(att)"
                        >
                          <span
                            class="m-file-card-icon"
                            :class="{
                              'is-excel': /\.(xlsx?|csv)$/i.test(att.name),
                              'is-md': /\.md$/i.test(att.name),
                            }"
                          >
                            <i :class="fileIconClass(att.name)" aria-hidden="true"></i>
                          </span>
                          <span class="m-file-card-body">
                            <span class="m-file-card-name">{{ att.name }}</span>
                            <span class="m-file-card-sub">
                              {{ fileTypeLabel(att) }}
                              <template v-if="formatFileSize(att.sizeBytes)">
                                · {{ formatFileSize(att.sizeBytes) }}
                              </template>
                            </span>
                          </span>
                          <span class="m-file-card-action" aria-hidden="true">
                            <i
                              :class="
                                downloadingUrls[att.url]
                                  ? 'ri-loader-4-line app-spin-icon'
                                  : 'ri-download-line'
                              "
                            ></i>
                          </span>
                        </button>
                      </div>

                      <!-- 流式等待：有文案的状态条（工具/首包）优先于光标；生图占位已展示时不再叠「正在思考」 -->
                      <div
                        v-if="
                          m.role === 'assistant' &&
                          m.streaming &&
                          (m.waiting || !m.content) &&
                          !isImageGenPending(m)
                        "
                        class="m-stream-status"
                        aria-live="polite"
                      >
                        <span class="m-stream-orbit" aria-hidden="true"></span>
                        <span class="m-stream-label">{{
                          m.waitingHint || (m.content ? '继续生成中' : '正在思考')
                        }}</span>
                        <span class="m-stream-dots" aria-hidden="true">
                          <i></i><i></i><i></i>
                        </span>
                      </div>
                      <span
                        v-else-if="
                          m.role === 'assistant' && m.streaming && !m.waiting && !isImageGenPending(m)
                        "
                        class="m-stream-caret"
                        aria-hidden="true"
                      ></span>
                      <div v-if="m.stopped && !m.streaming" class="m-stopped">已停止生成</div>

                      <div
                        v-if="
                          m.role === 'assistant' &&
                          !m.streaming &&
                          m.status !== 'error' &&
                          (m.content ||
                            m.images?.length ||
                            m.attachments?.length ||
                            m.status === 'stopped')
                        "
                        class="m-actions"
                      >
                        <div
                          v-if="(m.versionCount || 1) > 1"
                          class="m-version"
                          role="group"
                          :aria-label="'版本 ' + (m.version || 1) + '/' + m.versionCount"
                        >
                          <button
                            type="button"
                            title="上一版"
                            :disabled="streaming || (m.version || 1) <= 1"
                            @click="switchMessageVersion(m, -1)"
                          >
                            <i class="ri-arrow-left-s-line"></i>
                          </button>
                          <span>{{ m.version || 1 }}/{{ m.versionCount }}</span>
                          <button
                            type="button"
                            title="下一版"
                            :disabled="streaming || (m.version || 1) >= (m.versionCount || 1)"
                            @click="switchMessageVersion(m, 1)"
                          >
                            <i class="ri-arrow-right-s-line"></i>
                          </button>
                        </div>
                        <button
                          class="m-action-btn m-copy-btn"
                          type="button"
                          :class="{ 'is-copied': copiedMessageId === m.id }"
                          :aria-label="copiedMessageId === m.id ? '已复制' : '复制回复'"
                          @click="copyMessage(m)"
                        >
                          <!-- GPT 风格：双矩形复制 / 勾选 -->
                          <svg
                            v-if="copiedMessageId === m.id"
                            class="m-action-ico"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M5 12.5l4.5 4.5L19 7.5"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                          </svg>
                          <svg
                            v-else
                            class="m-action-ico"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
                            <rect
                              x="9"
                              y="9"
                              width="11"
                              height="11"
                              rx="2"
                              stroke="currentColor"
                              stroke-width="1.75"
                            />
                            <path
                              d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"
                              stroke="currentColor"
                              stroke-width="1.75"
                              stroke-linecap="round"
                            />
                          </svg>
                          <span
                            class="m-action-tip"
                            :class="{ 'is-shown': copiedMessageId === m.id }"
                            role="status"
                            >{{ copiedMessageId === m.id ? '已复制' : '复制回复' }}</span
                          >
                        </button>
                        <button
                          class="m-action-btn"
                          type="button"
                          aria-label="重新生成"
                          :disabled="streaming"
                          @click="regenerate(m.id)"
                        >
                          <!-- GPT 风格：环状重试箭头 -->
                          <svg
                            class="m-action-ico"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M4.5 12a7.5 7.5 0 0 1 12.9-5.2L19.5 9"
                              stroke="currentColor"
                              stroke-width="1.75"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                            <path
                              d="M19.5 4.5V9H15"
                              stroke="currentColor"
                              stroke-width="1.75"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                            <path
                              d="M19.5 12a7.5 7.5 0 0 1-12.9 5.2L4.5 15"
                              stroke="currentColor"
                              stroke-width="1.75"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                            <path
                              d="M4.5 19.5V15H9"
                              stroke="currentColor"
                              stroke-width="1.75"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                          </svg>
                          <span class="m-action-tip">重新生成</span>
                        </button>
                      </div>
                      <div
                        v-else-if="m.role === 'user' && m.content && editingUserId !== m.id"
                        class="m-actions"
                      >
                        <div
                          v-if="(m.versionCount || 1) > 1"
                          class="m-version"
                          role="group"
                          :aria-label="'版本 ' + (m.version || 1) + '/' + m.versionCount"
                        >
                          <button
                            type="button"
                            title="上一版"
                            :disabled="streaming || (m.version || 1) <= 1"
                            @click="switchMessageVersion(m, -1)"
                          >
                            <i class="ri-arrow-left-s-line"></i>
                          </button>
                          <span>{{ m.version || 1 }}/{{ m.versionCount }}</span>
                          <button
                            type="button"
                            title="下一版"
                            :disabled="streaming || (m.version || 1) >= (m.versionCount || 1)"
                            @click="switchMessageVersion(m, 1)"
                          >
                            <i class="ri-arrow-right-s-line"></i>
                          </button>
                        </div>
                        <button
                          class="m-action-btn m-copy-btn"
                          type="button"
                          :class="{ 'is-copied': copiedMessageId === m.id }"
                          :aria-label="copiedMessageId === m.id ? '已复制' : '复制'"
                          @click="copyMessage(m)"
                        >
                          <svg
                            v-if="copiedMessageId === m.id"
                            class="m-action-ico"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
                            <path
                              d="M5 12.5l4.5 4.5L19 7.5"
                              stroke="currentColor"
                              stroke-width="2"
                              stroke-linecap="round"
                              stroke-linejoin="round"
                            />
                          </svg>
                          <svg
                            v-else
                            class="m-action-ico"
                            viewBox="0 0 24 24"
                            fill="none"
                            aria-hidden="true"
                          >
                            <rect
                              x="9"
                              y="9"
                              width="11"
                              height="11"
                              rx="2"
                              stroke="currentColor"
                              stroke-width="1.75"
                            />
                            <path
                              d="M6 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v1"
                              stroke="currentColor"
                              stroke-width="1.75"
                              stroke-linecap="round"
                            />
                          </svg>
                          <span
                            class="m-action-tip"
                            :class="{ 'is-shown': copiedMessageId === m.id }"
                            role="status"
                            >{{ copiedMessageId === m.id ? '已复制' : '复制' }}</span
                          >
                        </button>
                        <button
                          class="m-action-btn"
                          type="button"
                          aria-label="编辑"
                          :disabled="streaming"
                          @click="startEditUser(m)"
                        >
                          <i class="ri-edit-line"></i>
                          <span class="m-action-tip">编辑</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </template>
              </div>
            </div>
          </div>

          <div ref="dockRef" class="composer-dock" :class="{ show: isChatPage && inChat }">
            <div class="composer-stack">
              <ComposerBox
                ref="composerDockRef"
                v-model="inputDock"
                v-model:images="pendingImages"
                v-model:deep-think="deepThink"
                v-model:internet="internet"
                v-model:uploading="imageUploading"
                v-model:image-size="imageSize"
                v-model:creative-open="creativeOpen"
                v-model:image-model="selectedImageModelKey"
                v-model:image-count="imageCount"
                :image-models="imageModelOptions"
                :show-creative-settings="!isImageModel"
                :image-mode="isImageModel"
                :thinking-supported="supportsThinking"
                :internet-supported="supportsWebSearch"
                :placeholder="dockPlaceholder"
                :streaming="streaming"
                compact-attach
                @send="send(true)"
                @stop="stopCurrentStream"
              />
            </div>
            <div class="dock-tip">内容由 AI 生成，请仔细甄别</div>
          </div>
        </main>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-page {
  height: 100%;
  font-family: var(--font);
}
</style>
