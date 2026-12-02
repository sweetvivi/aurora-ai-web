<script setup lang="ts">
/**
 * 智能体对话页（/super-agent/:agentId 或 /ai-education/:agentId）
 * ===================================
 *
 * 仍在 ToolsShell 下嵌套渲染，全局侧栏与「所有会话」侧栏都保留。
 * 数据全部走后端 `modules/agent`：
 * - 详情：GET /agents/{reference}（reference 可为 sn 或数字 ID）；
 * - 会话：GET /agents/conversations?agentId=…，历史消息 GET /agents/conversations/{id}/messages；
 * - 发送：POST /agents/{sn}/chat/stream（具名 SSE），并回传 conversationId 以便刷新后恢复。
 *
 * 注意：上下文由服务端按会话从库里重建（最近 40 条 + 字符预算），
 * 前端每次只发当前这一句，不再把整段历史重放上去。
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLoginGate } from '@/composables/useLoginGate'
import { SHOW_POINTS } from '@/utils/billing'
import { useMessage } from '@/composables/useMessage'
import { DEFAULT_AVATAR_URL } from '@/assets/defaultAvatar'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { useAuthStore } from '@/stores/auth'
import {
  clearLastAgentChat,
  readLastAgentChat,
  readLastAgentConversationId,
  storeLastAgentChat,
  storeLastAgentConversationId,
} from '@/utils/agentNavigation'
import { copyToClipboard } from '@/utils/clipboard'
import MarkdownHtml from '@/components/MarkdownHtml.vue'
import { downloadMediaFile } from '@/utils/protectedMedia'
import { httpStatusOf } from '@/api/backend'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import { fetchCommerceTool } from '@/api/commerce'
import { streamComposeTool } from '@/api/eCommerce'
import type { CommerceTool } from '@/views/e-commerce/data'
import { isSendShortcut } from './composerShortcut'
import AgentToolPanel from './components/AgentToolPanel.vue'
import EducationAgentRail from './components/EducationAgentRail.vue'
import AgentConfigPanel from './components/AgentConfigPanel.vue'
import EducationTaskPanel, { type EducationTaskKind } from './components/EducationTaskPanel.vue'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { CHAT_CONTENT_WARN_CHARS, CHAT_MAX_CONTENT_CHARS } from '@/constants/chatLimits'
import {
  activateAgentMessage,
  deleteAgentConversation,
  getAgent,
  getAgentConversation,
  listAgentConversations,
  listAgentMessages,
  streamAgentChat,
  toToolImages,
  uploadAgentFile,
  type Agent,
  type AgentConversation,
  type AgentMessage,
} from '@/api/agent'

const route = useRoute()
const router = useRouter()
const message = useMessage()
const auth = useAuthStore()
const media = useProtectedMedia()
const { requireLogin } = useLoginGate()

interface ChatTurn {
  key: string
  /** 后端消息 id；本地新发的消息在落库前没有，不能对它做编辑/重新生成 */
  id?: number
  /** 版本组：同一问（或同一答）的多个版本共用一个组 */
  turnGroupId?: number | null
  /** 组内第几版 / 共几版；>1 时显示 1/N 切换 */
  version?: number
  versionCount?: number
  role: 'user' | 'assistant'
  content: string
  thinking: string
  /** 本轮对话里发生过的工具调用，按发生顺序 */
  toolSteps: ToolStep[]
  /** 用户随消息发出的图片或音频 */
  attachments: Array<{ url: string; mimeType: string; originalName: string }>
  status: 'streaming' | 'done' | 'error' | 'cancelled'
}

/** 待发送的图片：先本地预览，上传成功后才拿到 id */
interface PendingImage {
  key: string
  name: string
  mimeType: string
  /** objectURL，上传前后都能立刻看到 */
  preview: string
  /** 上传成功才有；为 null 时这条消息不能发出去 */
  id: number | null
  uploading: boolean
}

/** 一次工具调用在界面上的呈现：从「执行中」变为「成功/失败」 */
interface ToolStep {
  id: string
  name: string
  status: 'running' | 'done' | 'failed'
  /** 成功时由后端 meta 带来；图片是受保护资源，需转 blob 后显示 */
  images: string[]
  error: string
}

/** 单条消息最多几张图，与后端 ChatAttachmentLoader.MAX_IMAGES_PER_MESSAGE 保持一致 */
const MAX_IMAGES = 3
/** 单张图片送入模型的字节上限，与后端一致；超过就让用户先压缩 */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024

/** 工具名 → 中文动作文案。未登记的工具退化成「调用 xxx」 */
const TOOL_LABELS: Record<string, string> = {
  generate_image: '图片生成',
  run_commerce_tool: '电商图片工具',
}

function toolLabel(name: string): string {
  return TOOL_LABELS[name] || name
}

/** 工具产出的图片下载：文件名带序号，避免同轮多张互相覆盖 */
async function downloadToolImage(step: ToolStep, url: string, index: number) {
  if (!requireLogin()) return
  try {
    await downloadMediaFile(url, `${toolLabel(step.name)}-${Date.now()}-${index + 1}.png`)
  } catch (error) {
    message.error(toUserMessage(error, 'download'))
  }
}

/* ---------------------------- 状态 ---------------------------- */

const agent = ref<Agent | null>(null)
const agentLoading = ref(true)
const agentError = ref('')

const conversations = ref<AgentConversation[]>([])
const activeConversationId = ref<number | null>(null)
const sessionKeyword = ref('')

const turns = ref<ChatTurn[]>([])
/**
 * 完整消息列表（含被编辑/重新生成替换掉的旧版本）。
 *
 * <p>时间线只渲染活跃版本，但切换 1/N 时要拿到同组兄弟的 id，所以整份列表单独留一份。
 * 不进 `turns` 是为了避免旧版本被渲染出来。</p>
 */
const allMessages = ref<AgentMessage[]>([])
/** 正在编辑的用户消息 id；发送时作为 editOfMessageId 交给后端 */
const editingMessageId = ref<number | null>(null)
const draft = ref('')
const pendingImages = ref<PendingImage[]>([])
const fileInputRef = ref<HTMLInputElement | null>(null)
const streaming = ref(false)
const historyLoading = ref(false)
/** 当前选中的版本组 key；为空时后端用智能体默认模型 */
const selectedModelKey = ref('')
/** 这个智能体引用的电商工具；非空 = 表单形态，左侧渲染「开始创作」 */
const linkedTool = ref<CommerceTool | null>(null)
const educationTaskKind = computed<EducationTaskKind | null>(() => {
  if (!isEducationWorkspace.value || !agent.value) return null
  const kinds: Record<string, EducationTaskKind> = {
    'education-homework-review': 'homework',
    'education-quiz-maker': 'quiz',
    'education-lesson-planner': 'lesson',
    'education-student-behavior-guide': 'behavior',
  }
  return kinds[agent.value.sn] || null
})
const agentPanelConfig = computed(() => agent.value?.uiConfig ?? null)
const isEducationFormFirst = computed(
  () => isEducationWorkspace.value && Boolean(agentPanelConfig.value?.enabled),
)
const educationMissingRequired = ref<string[]>([])
const educationTaskStarted = ref(false)
const educationTaskReady = computed(() => educationMissingRequired.value.length === 0)
const educationSubmitLabel = computed(() => agentPanelConfig.value?.submitLabel || '开始生成')
const educationInputLocked = computed(
  () => isEducationFormFirst.value && !educationTaskStarted.value,
)
const educationGuideTitle = computed(() => {
  if (!educationTaskReady.value) {
    return `请先完成：${educationMissingRequired.value.join('、')}`
  }
  return '必要参数已填写完成'
})
const educationGuideDescription = computed(() =>
  educationTaskReady.value
    ? `请点击左侧“${educationSubmitLabel.value}”，随后可以在下方继续补充和修改。`
    : `填写完成后，点击左侧“${educationSubmitLabel.value}”提交本次教育任务。`,
)
const toolLoading = ref(false)
/** 表单生成中：与对话的 streaming 分开，两者可以各跑各的 */
const composing = ref(false)
/** 最近一次表单生成的产物。不落库（compose 链路本来就不写智能体会话），所以单独放 */
const composeResult = ref<{ images: string[]; content: string } | null>(null)
let controller: AbortController | null = null
let turnSeq = 0
/** 历史消息请求序号，避免快速切换会话时旧响应覆盖新内容 */
let historySeq = 0

/**
 * 思维链折叠：按 turn.key 记录「哪些是展开的」。
 *
 * 默认全部收起（新回答、历史记录都一样），用户点「思维链」才展开。
 * 推理模型会在思维链里复述系统提示词和补信息策略，默认收起既避免一进页面就把
 * 内部指令糊到用户脸上，也保证想看的人随时能看 —— 只是不再主动推送。
 */
const thinkingOpenKeys = ref(new Set<string>())

const bodyRef = ref<HTMLElement | null>(null)
const textareaRef = ref<HTMLTextAreaElement | null>(null)

/* ---------------------------- 计算属性 ---------------------------- */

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

const agentName = computed(() => agent.value?.name || '智能体')
const agentIcon = computed(() => agent.value?.iconUrl || '')
const agentInitial = computed(() => agentName.value.slice(0, 1))
const agentIntro = computed(
  () => agent.value?.chatPrologue || agent.value?.description || '你好，有什么可以帮你的？',
)

/**
 * 是否允许用户切换模型。
 *
 * <p><b>当前关闭。</b>一个智能体的 systemPrompt 和工具集是围着某个模型调过的，换模型
 * 等于换了个脑子；而且站内没有余额、限流、扣费任何一道闸，让用户切到贵档模型，
 * 成本全落在站点身上且无处可见。</p>
 *
 * <p>关掉用常量而不是靠「只配了一个模型所以不显示」这个隐式条件 —— 后者哪天运营多配一个
 * 就会悄悄冒出下拉，意图必须写在代码里。将来要放开，改 true 即可，下面的渲染逻辑都是现成的。</p>
 */
const SHOW_MODEL_SWITCHER = false

const modelOptions = computed(() => agent.value?.models ?? [])
const canSwitchModel = computed(() => SHOW_MODEL_SWITCHER && modelOptions.value.length > 1)

/** 开场白下的建议问题：点一下直接发出去，省得用户自己想怎么问 */
const suggestions = computed(() => agent.value?.questions ?? [])

const filteredConversations = computed(() => {
  const text = sessionKeyword.value.trim().toLowerCase()
  if (!text) return conversations.value
  return conversations.value.filter((item) => item.title.toLowerCase().includes(text))
})

/* ---------------------------- 工具 ---------------------------- */

function scrollToBottom() {
  void nextTick(() => {
    const el = bodyRef.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

const isEducationWorkspace = computed(() => route.path.startsWith('/ai-education/'))

function goBack() {
  void router.push(isEducationWorkspace.value ? '/ai-education' : '/super-agent')
}

function openEducationHistory() {
  if (!isEducationWorkspace.value || !requireLogin()) return
  void router.push({ name: 'AiEducationHistory' })
}

function isThinkingOpen(key: string): boolean {
  return thinkingOpenKeys.value.has(key)
}

function toggleThinking(key: string) {
  const next = new Set(thinkingOpenKeys.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  thinkingOpenKeys.value = next
}

/** 委托处理 Markdown 代码块「复制」按钮，逻辑与对话页保持一致 */
async function handleBodyClick(event: MouseEvent) {
  const target = event.target as HTMLElement | null
  const btn = target?.closest?.('.md-code-copy') as HTMLElement | null
  if (!btn) return
  event.preventDefault()
  event.stopPropagation()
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
  const ok = await copyToClipboard(code)
  if (!ok) {
    message.error('复制失败，请检查浏览器剪贴板权限')
    return
  }
  btn.classList.add('copied')
  btn.textContent = '已复制'
  window.setTimeout(() => {
    btn.classList.remove('copied')
    btn.textContent = '复制'
  }, 1500)
}

/* ---------------------------- 数据加载 ---------------------------- */

async function loadAgent() {
  agentLoading.value = true
  agentError.value = ''
  const reference = String(route.params.agentId || '')
  if (!reference) {
    agentError.value = '缺少智能体标识'
    agentLoading.value = false
    return
  }
  try {
    const loadedAgent = await getAgent(reference)
    if (String(route.params.agentId || '') !== reference) return
    agent.value = loadedAgent
    educationMissingRequired.value = (agent.value.uiConfig?.fields || [])
      .filter((field) => {
        if (!field.required) return false
        if (field.type === 'upload') return true
        return field.defaultValue == null || String(field.defaultValue).trim() === ''
      })
      .map((field) => field.label)
    // 默认模型跟着智能体配置走；没标默认就用返回顺序中的第一个版本组
    const fallback = agent.value.models.find((item) => item.defaultModel) || agent.value.models[0]
    selectedModelKey.value = fallback?.modelKey || ''
    await loadLinkedTool()
  } catch (error) {
    if (String(route.params.agentId || '') === reference) {
      agent.value = null
      agentError.value = toUserMessage(error, 'load')
    }
  } finally {
    agentLoading.value = false
  }
}

async function handleAgentModelFailure(error: unknown): Promise<number | null> {
  const status = httpStatusOf(error)
  if (status !== 400 && status !== 404) return null

  selectedModelKey.value = ''
  const reference = String(route.params.agentId || '')
  if (!reference) return status
  try {
    const latest = await getAgent(reference)
    agent.value = latest
    const fallback = latest.models.find((item) => item.defaultModel) || latest.models[0]
    selectedModelKey.value = fallback?.modelKey || ''
  } catch {
    // 详情刷新失败时保留当前智能体内容，只清空已经确认失效的模型选择。
  }
  return status
}

/** 引用了电商工具的智能体（表单形态）：只取被引用的那一个，不拉整份目录 */
async function loadLinkedTool() {
  const key = agent.value?.linkedToolKey
  composeResult.value = null
  if (!key) {
    linkedTool.value = null
    return
  }
  toolLoading.value = true
  try {
    linkedTool.value = await fetchCommerceTool(key)
  } catch (error) {
    // 工具被下架或删除时不要挡住整个对话页：退回纯对话形态
    linkedTool.value = null
    message.error(`${toUserMessage(error, 'load')}，已按纯对话模式打开`)
  } finally {
    toolLoading.value = false
  }
}

/**
 * 表单提交：走电商工具同一条 compose 链路（模型润色提示词 → 出图）。
 *
 * <p>产物只留在当前页（`composeResult`）—— compose 接口不写智能体会话表，
 * 硬塞进 turns 会让「刷新后消息没了」显得像 bug。</p>
 */
async function runCompose(payload: {
  files: File[]
  params: { label: string; value: string }[]
  prompt: string
}) {
  if (!requireLogin()) return
  if (!linkedTool.value || composing.value) return
  composing.value = true
  composeResult.value = { images: [], content: '' }
  try {
    const result = await streamComposeTool({
      toolKey: linkedTool.value.value,
      files: payload.files,
      prompt: payload.prompt,
      params: payload.params,
      onDelta: (text) => {
        if (composeResult.value) composeResult.value.content += text
      },
      onToolResult: (toolResult) => {
        if (!composeResult.value) return
        if (toolResult.images.length) {
          composeResult.value.images = [...composeResult.value.images, ...toolResult.images]
          void media.loadMany(toolResult.images)
        }
        if (toolResult.error) message.error(toUserMessage(toolResult.error, 'generate'))
      },
    })
    composeResult.value = { images: result.images, content: result.content }
    void media.loadMany(result.images)
    scrollToBottom()
  } catch (error) {
    composeResult.value = null
    message.error(toUserMessage(error, 'generate'))
  } finally {
    composing.value = false
  }
}

async function runEducationTask(payload: { prompt: string; files?: File[] }) {
  if (streaming.value || !payload.prompt.trim()) return
  if (!requireLogin()) return
  if (educationMissingRequired.value.length) {
    explainEducationInputLock()
    return
  }
  if (payload.files?.length) {
    const configuredAccept =
      agentPanelConfig.value?.fields
        .filter((field) => field.type === 'upload')
        .map((field) => field.accept || 'image/*')
        .join(',') || 'image/*'
    const uploadedCount = await addImages(payload.files, configuredAccept)
    if (uploadedCount !== payload.files.length) {
      if (!educationTaskStarted.value) clearPendingImages()
      message.warning('附件未完整上传，请检查支持格式与大小后重试')
      return
    }
  }
  educationTaskStarted.value = true
  await submit(payload.prompt)
}

function updateEducationPanelValidity(state: { ready: boolean; missingLabels: string[] }) {
  educationMissingRequired.value = state.ready ? [] : state.missingLabels
}

function explainEducationInputLock() {
  if (!educationInputLocked.value) return
  if (educationMissingRequired.value.length) {
    message.warning(`请先完成左侧必填项：${educationMissingRequired.value.join('、')}`)
    return
  }
  message.warning(`请先点击左侧“${educationSubmitLabel.value}”`)
}

/**
 * 记住当前这条会话，供「刷新 / 浏览器后退 / 从别的模块回来」恢复。
 *
 * <p>写两份：按角色的那份用于回到这个角色时定位；全局那份给目录页的「继续上次对话」卡片用。
 * 未登录、或还没拿到智能体详情时什么都不写。</p>
 *
 * @param touch 是否算一次「活动」而刷新时间。仅同步标题时传 false，
 *              否则每刷新一次列表卡片上的时间都会变成现在
 */
function rememberConversation(id: number, { touch = true }: { touch?: boolean } = {}) {
  const userId = auth.user?.id
  const current = agent.value
  if (!userId || !current || !id) return
  storeLastAgentConversationId(userId, current.id, id)
  const summary = conversations.value.find((item) => item.id === id)
  const previous = readLastAgentChat(userId)
  const sameOne = previous?.conversationId === id
  storeLastAgentChat({
    userId,
    agentId: current.id,
    // 路由参数优先：回跳的 URL 用它，是 sn 就不必依赖数字 id
    agentRef: String(route.params.agentId || current.sn || current.id),
    agentName: current.name || current.sn,
    conversationId: id,
    title: summary?.title?.trim() || (sameOne ? previous.title : '未命名对话'),
    at: touch || !sameOne ? new Date().toISOString() : previous.at,
  })
}

async function loadConversations({ resume = true }: { resume?: boolean } = {}) {
  const requestedAgentId = agent.value?.id
  if (requestedAgentId == null || !auth.isLoggedIn) {
    conversations.value = []
    return
  }
  try {
    const result = await listAgentConversations(requestedAgentId)
    if (agent.value?.id !== requestedAgentId) return
    conversations.value = result.items
    // 刷新后后端按 updatedAt 倒序返回，恢复最近一次会话，避免看到空白页。
    // 但「最近更新」不等于「我上次看的那条」：用户可能回看过一条旧会话，
    // 所以优先用按角色记下的那个 id，找不到（删了 / 不在第一页）才回落到第一条。
    // 从入口页带任务/会话过来时不能恢复：那条路要么开新对话，要么打开指定的一条。
    const remembered = readLastAgentConversationId(auth.user?.id, agent.value.id)
    const preferred =
      remembered != null && result.items.some((item) => item.id === remembered)
        ? remembered
        : result.items[0]?.id
    if (resume && preferred != null && activeConversationId.value == null && !streaming.value) {
      await selectConversation(preferred)
    }
    // 列表刷新后同步卡片标题（新会话的标题要等首条消息落库才有），不动时间
    if (activeConversationId.value != null) {
      rememberConversation(activeConversationId.value, { touch: false })
    }
  } catch {
    if (agent.value?.id === requestedAgentId) conversations.value = []
  }
}

async function selectConversation(id: number) {
  if (!requireLogin()) return
  if (id === activeConversationId.value) return
  activeConversationId.value = id
  turns.value = []
  historyLoading.value = true
  const seq = ++historySeq
  try {
    const page = await listAgentMessages(id, undefined, 100)
    if (seq !== historySeq) return
    allMessages.value = page.items
    const loaded: ChatTurn[] = page.items
      .filter((item) => item.role === 'user' || item.role === 'assistant')
      // 被编辑或重新生成替换掉的旧版本仍在库里（供 1/N 切换），时间线只显示活跃的那个
      .filter((item) => item.active !== false)
      .map((item, index) => ({
        key: `h-${item.id}-${index}`,
        id: item.id,
        turnGroupId: item.turnGroupId ?? null,
        version: item.version ?? 1,
        versionCount: item.versionCount ?? 1,
        role: item.role === 'user' ? ('user' as const) : ('assistant' as const),
        content: item.content,
        thinking: item.thinkingContent,
        // 工具调用已随消息落库，刷新后按同样形态还原成卡片
        toolSteps: (item.toolCalls || []).map((call) => ({
          id: call.id,
          name: call.name,
          status: call.success ? ('done' as const) : ('failed' as const),
          images: (toToolImages(call.meta) || []).map((image) => image.url),
          error: call.success ? '' : call.content,
        })),
        attachments: (item.attachments || []).map((file) => ({
          url: file.url,
          mimeType: file.mimeType,
          originalName: file.originalName,
        })),
        status: item.status === 'CANCELLED' ? ('cancelled' as const) : ('done' as const),
      }))
    turns.value = loaded
    if (isEducationFormFirst.value && loaded.length) {
      educationTaskStarted.value = true
    }
    // 历史里的图片（工具产出 + 用户附件）同样是受保护资源，需要换成本地 blob 才能显示
    const restored = loaded.flatMap((turn) => [
      ...turn.toolSteps.flatMap((step) => step.images),
      ...turn.attachments.map((file) => file.url),
    ])
    if (restored.length) {
      void media.loadMany(restored)
    }
    // 切换会话时清空展开状态：思维链一律默认收起，展开哪条由用户自己点
    thinkingOpenKeys.value = new Set()
    // 加载成功才记：拉不到的那条（比如刚被删）不该成为下次的恢复目标
    rememberConversation(id)
  } catch (error) {
    if (seq === historySeq) {
      message.error(toUserMessage(error, 'load'))
    }
  } finally {
    if (seq === historySeq) {
      historyLoading.value = false
      scrollToBottom()
    }
  }
}

/** 清空当前会话视图，不动记忆。路由切到另一个智能体时用这个。 */
function resetConversationState() {
  historySeq += 1
  activeConversationId.value = null
  turns.value = []
  allMessages.value = []
  historyLoading.value = false
  draft.value = ''
  educationTaskStarted.value = false
  clearPendingImages()
  void nextTick(() => textareaRef.value?.focus())
}

/**
 * 用户主动点「新对话」：连同记忆一起清掉。
 *
 * <p>不清的话，只要离开页面再回来就会被拉回刚才那条 —— 用户「想开个新的」的意图会失效。
 * 目录页那张「继续上次对话」卡片不受影响，它记的是最后一次真实对话。</p>
 */
function startNewChat() {
  if (auth.user?.id && agent.value) {
    storeLastAgentConversationId(auth.user.id, agent.value.id, null)
  }
  resetConversationState()
}

/* ---------------------------- 图片 ---------------------------- */

function pickImages() {
  if (!requireLogin()) return
  fileInputRef.value?.click()
}

async function onImagesPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const selected = Array.from(input.files ?? [])
  // 清空 value：否则连续选同一张图不会触发 change
  input.value = ''
  if (!selected.length) return
  await addImages(selected)
}

/**
 * 把一批本地文件加进待发图片（选图与入口页交接共用）。
 *
 * <p>逐张上传并占位：失败的那张立刻移除，不让它拖住整条消息。</p>
 */
async function addImages(files: File[], acceptedTypes = 'image/*'): Promise<number> {
  if (!requireLogin()) return 0
  const room = MAX_IMAGES - pendingImages.value.length
  if (room <= 0) {
    message.warning(`一条消息最多 ${MAX_IMAGES} 个附件`)
    return 0
  }
  if (files.length > room) {
    message.warning(`已选 ${pendingImages.value.length} 张，还能再加 ${room} 张`)
  }

  let uploadedCount = 0
  for (const file of files.slice(0, room)) {
    const extension = file.name.split('.').pop()?.toLowerCase() || ''
    const isImage =
      file.type.startsWith('image/') ||
      ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp'].includes(extension)
    const isAudio = file.type.startsWith('audio/') || ['mp3', 'wav'].includes(extension)
    if ((!isImage && !isAudio) || !matchesAcceptedType(file, acceptedTypes)) {
      message.warning(`${file.name} 不符合此智能体配置的附件类型`)
      continue
    }
    const maxBytes = isAudio ? 25 * 1024 * 1024 : MAX_IMAGE_BYTES
    if (file.size > maxBytes) {
      message.warning(`${file.name} 超过 ${isAudio ? '25MB' : '8MB'} 上限`)
      continue
    }

    const item = reactive<PendingImage>({
      key: `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: file.name,
      mimeType: file.type,
      preview: URL.createObjectURL(file),
      id: null,
      uploading: true,
    })
    pendingImages.value.push(item)

    try {
      const uploaded = await uploadAgentFile(file)
      item.id = uploaded.id
      uploadedCount += 1
    } catch (error) {
      message.error(toUserMessage(error, 'upload'))
      removePendingImage(item)
    } finally {
      item.uploading = false
    }
  }
  return uploadedCount
}

function matchesAcceptedType(file: File, accept: string): boolean {
  const mime = file.type.toLowerCase()
  const name = file.name.toLowerCase()
  const rules = accept
    .split(',')
    .map((rule) => rule.trim().toLowerCase())
    .filter(Boolean)
  return rules.some((rule) => {
    if (rule.startsWith('.')) return name.endsWith(rule)
    if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1))
    return mime === rule
  })
}

function removePendingImage(target: PendingImage) {
  const index = pendingImages.value.findIndex((item) => item.key === target.key)
  if (index < 0) return
  URL.revokeObjectURL(target.preview)
  pendingImages.value.splice(index, 1)
}

function clearPendingImages() {
  pendingImages.value.forEach((item) => URL.revokeObjectURL(item.preview))
  pendingImages.value = []
}

/** 有图才能发；有图但还在上传时不能发（否则 attachmentIds 是空的，图会被静默丢掉） */
const hasPendingImages = computed(() => pendingImages.value.length > 0)
const imagesReady = computed(() => pendingImages.value.every((item) => item.id != null))
const draftOverLimit = computed(() => draft.value.length > CHAT_MAX_CONTENT_CHARS)
const showDraftLimitHint = computed(
  () => draft.value.length >= CHAT_CONTENT_WARN_CHARS || draftOverLimit.value,
)
const canSend = computed(
  () =>
    !streaming.value &&
    !educationInputLocked.value &&
    imagesReady.value &&
    !draftOverLimit.value &&
    (draft.value.trim() !== '' || hasPendingImages.value),
)

/** blob: 是本地预览；其余是要带 Bearer 才能读的平台附件 */
function attachmentSrc(src: string): string {
  return src.startsWith('blob:') ? src : media.displayUrl(src) || ''
}

/* ---------------------------- 发送 / 停止 ---------------------------- */

function onComposerKeydown(event: KeyboardEvent) {
  if (isSendShortcut(event)) {
    event.preventDefault()
    if (canSend.value) void sendMessage()
  }
}

async function sendMessage() {
  // 正在编辑某条历史提问时，把它的 id 一并交给后端，作为那条提问的新版本
  await submit(
    draft.value,
    editingMessageId.value != null ? { editOfMessageId: editingMessageId.value } : undefined,
  )
}

/** 建议问题：点一下直接发出去，不经过输入框 */
async function askQuestion(question: string) {
  if (streaming.value) return
  await submit(question)
}

/**
 * 真正发一轮对话。
 *
 * <p>抽出来的原因：输入框发送和建议问题胶囊走的是同一条路，只是文本来源不同。校验条件
 * 写在这里而不是看 {@code canSend}，否则胶囊那条路径会因为输入框是空的而被判为不能发。</p>
 */
async function submit(rawText: string, versionOpts?: VersionOptions) {
  if (!requireLogin()) return
  const text = rawText.trim()
  const attachmentIds = pendingImages.value
    .map((item) => item.id)
    .filter((id): id is number => id != null)
  const sentAttachments = pendingImages.value.map((item) => ({
    url: item.preview,
    mimeType: item.mimeType,
    originalName: item.name,
  }))

  if (educationInputLocked.value) {
    explainEducationInputLock()
    return
  }
  if (streaming.value || !agent.value || !imagesReady.value) return
  if (!text && !attachmentIds.length) return
  if (text.length > CHAT_MAX_CONTENT_CHARS) {
    message.warning(
      `单条消息最多 ${CHAT_MAX_CONTENT_CHARS} 个字符，当前 ${text.length} 个，请精简后再发送`,
    )
    return
  }

  draft.value = ''
  pendingImages.value = []
  editingMessageId.value = null
  // 重新生成时用户消息没变，不再插一条重复的问题气泡
  if (!versionOpts?.regenerateOfMessageId) {
    turns.value.push({
      key: `u-${++turnSeq}`,
      role: 'user',
      content: text,
      thinking: '',
      toolSteps: [],
      attachments: sentAttachments,
      status: 'done',
    })
  }

  // 上下文由服务端按 conversationId 从库里重建，这里只发本次这一句。
  // 这样刷新/换设备不会丢上下文，也不会撞上请求体 messages 最多 100 条的上限。
  // 图片只发本次新选的，历史图片由服务端按配额从库里重建。
  const messages = [{ role: 'user' as const, content: text, attachmentIds }]

  // 必须用 reactive：直接 push 裸对象后再改它的字段不会触发 Vue 依赖收集，
  // 会导致整段回答只在结束时一次性渲染（表现为「没有流式」）。
  const assistantTurn = reactive<ChatTurn>({
    key: `a-${++turnSeq}`,
    role: 'assistant',
    content: '',
    thinking: '',
    toolSteps: [],
    attachments: [],
    status: 'streaming',
  })
  turns.value.push(assistantTurn)
  // 新一轮的思维链同样默认收起：标题行上会显示「思考中」，要点开才展开原文
  streaming.value = true
  scrollToBottom()

  controller = new AbortController()
  try {
    const result = await streamAgentChat({
      agentSn: agent.value.sn,
      ...(isEducationWorkspace.value ? { workspace: 'ai-education' } : {}),
      // 后端只认「这个智能体启用的模型」；提交版本组 key，由后端决定组内降级成员
      model: selectedModelKey.value || undefined,
      messages,
      conversationId: activeConversationId.value,
      title: (text || '图片对话').slice(0, 30),
      regenerateOfMessageId: versionOpts?.regenerateOfMessageId,
      editOfMessageId: versionOpts?.editOfMessageId,
      signal: controller.signal,
      onDelta: (delta) => {
        assistantTurn.content += delta
        scrollToBottom()
      },
      onThinking: (delta) => {
        assistantTurn.thinking += delta
      },
      onToolCall: (call) => {
        assistantTurn.toolSteps.push({
          id: call.id,
          name: call.name,
          status: 'running',
          images: [],
          error: '',
        })
        scrollToBottom()
      },
      onToolResult: (result) => {
        // 用 id 对齐，模型并行调用多个工具时也不会串位
        const step = assistantTurn.toolSteps.find((item) => item.id === result.id)
        if (!step) return
        step.status = result.success ? 'done' : 'failed'
        step.images = (result.images || []).map((image) => image.url)
        step.error = result.success ? '' : result.content
        void media.loadMany(step.images)
        scrollToBottom()
      },
    })
    if (result.conversationId != null) {
      activeConversationId.value = result.conversationId
      // 新会话要立刻记下：此刻用户可能直接切去别的模块，回来得能续上
      rememberConversation(result.conversationId)
    }
    if (result.content) assistantTurn.content = result.content
    assistantTurn.status = 'done'
    if (!assistantTurn.content) {
      assistantTurn.content = '（模型没有返回内容）'
    }
  } catch (error) {
    if (controller.signal.aborted) {
      assistantTurn.status = 'cancelled'
      if (!assistantTurn.content) assistantTurn.content = '（已停止生成）'
    } else {
      assistantTurn.status = 'error'
      const reason = toUserMessage(error, 'generate')
      const modelStatus = await handleAgentModelFailure(error)
      const recoveryHint = modelStatus ? '；已刷新可选模型，请重新发送' : ''
      // 不再拼「生成失败：」前缀：气泡下方本来就有失败标签，前缀会让同一句话说两遍。
      assistantTurn.content = assistantTurn.content || `${reason}${recoveryHint}`
      if (modelStatus) message.warning(`${reason}${recoveryHint}`)
      else message.error(reason)
    }
  } finally {
    streaming.value = false
    controller = null
    scrollToBottom()
    void loadConversations()
    // 编辑/重新生成改了版本组，重拉一次才能拿到 N 和配对后的答案
    if (versionOpts && activeConversationId.value != null) {
      void reloadHistory()
    }
  }
}

/** 版本相关请求参数；不传就是普通的一轮 */
interface VersionOptions {
  /** 重新生成：要替换的助手消息 */
  regenerateOfMessageId?: number
  /** 编辑重发：要改的用户消息 */
  editOfMessageId?: number
}

/** 重新生成某个答案：把上面那条提问原样再发一次，新答案进同一版本组 */
async function regenerateTurn(turn: ChatTurn) {
  if (streaming.value) return
  if (turn.id == null) {
    message.warning('这条回答还没保存到服务器，请稍后再试')
    return
  }
  const index = turns.value.findIndex((item) => item.key === turn.key)
  const question = index > 0 ? turns.value[index - 1] : undefined
  if (!question || question.role !== 'user') {
    message.warning('找不到这条回答对应的提问')
    return
  }
  await submit(question.content, { regenerateOfMessageId: turn.id })
}

/** 编辑某条提问：内容放回输入框，发送时告诉后端替换哪一条 */
function startEdit(turn: ChatTurn) {
  if (streaming.value) return
  if (turn.id == null) {
    message.warning('这条提问还没保存到服务器，请稍后再试')
    return
  }
  draft.value = turn.content
  editingMessageId.value = turn.id
  // 附件不回填：图片引用属于旧版本，重发时要用户自己再选，避免把旧图带进新问题
  message.info('修改后发送，将作为这条提问的新版本')
}

function cancelEdit() {
  editingMessageId.value = null
}

/** 同组里另一个方向的版本 */
function siblingOf(turn: ChatTurn, direction: -1 | 1): AgentMessage | undefined {
  if (turn.turnGroupId == null || turn.id == null) return undefined
  const group = allMessages.value
    .filter((item) => item.turnGroupId === turn.turnGroupId)
    .sort((left, right) => (left.version ?? 1) - (right.version ?? 1))
  const current = group.findIndex((item) => item.id === turn.id)
  if (current < 0) return undefined
  return group[current + direction]
}

function hasSibling(turn: ChatTurn, direction: -1 | 1): boolean {
  return siblingOf(turn, direction) != null
}

/** 切到同组的另一个版本，再重拉历史让时间线与配对答案一起对齐 */
async function switchVersion(turn: ChatTurn, direction: -1 | 1) {
  const conversationId = activeConversationId.value
  const target = siblingOf(turn, direction)
  if (conversationId == null || !target || streaming.value) return
  try {
    await activateAgentMessage(conversationId, target.id)
    await reloadHistory()
  } catch (error) {
    message.error(toUserFacingError(error, '切换版本失败'))
  }
}

/**
 * 重新加载当前会话。
 *
 * <p>版本切换或编辑/重新生成之后，哪一条算 active 由后端决定（切用户版本还会连带换答案），
 * 前端按返回结果重拉一次比在本地推算可靠。先把 id 置空是为了绕过
 * {@code selectConversation} 里「同一个会话直接返回」的短路。</p>
 */
async function reloadHistory() {
  const conversationId = activeConversationId.value
  if (conversationId == null) return
  activeConversationId.value = null
  await selectConversation(conversationId)
}

function stopGeneration() {
  controller?.abort()
}

async function removeConversation(item: AgentConversation) {
  if (!requireLogin()) return
  try {
    await deleteAgentConversation(item.id)
    conversations.value = conversations.value.filter((c) => c.id !== item.id)
    // 被删的正是记忆里的那条时一并清掉，否则下次回来会定位到一个不存在的会话，
    // 目录页的「继续上次对话」卡片也会变成点了就报错的死入口。
    const userId = auth.user?.id
    if (userId && agent.value) {
      if (readLastAgentConversationId(userId, agent.value.id) === item.id) {
        storeLastAgentConversationId(userId, agent.value.id, null)
      }
      if (readLastAgentChat(userId)?.conversationId === item.id) clearLastAgentChat(userId)
    }
    if (activeConversationId.value === item.id) startNewChat()
    message.success('会话已删除')
  } catch (error) {
    message.error(toUserMessage(error, 'delete'))
  }
}

/* ---------------------------- 生命周期 ---------------------------- */

/**
 * 吃掉入口页带过来的意图。
 *
 * <p>`?q=` 来自领域首页入口：开一个**新**对话并把这句话直接发出去（所以不能恢复上次会话）。
 * `?conversation=` 来自「历史记录」：打开指定的一条。</p>
 *
 * <p>处理完立刻把 query 清掉：这两件事都会触发写操作或状态切换，留在地址栏里会导致
 * 刷新一次就重发一遍。</p>
 */
async function consumeEntryQuery() {
  const task = typeof route.query.q === 'string' ? route.query.q.trim() : ''
  const conversationId = Number(route.query.conversation)
  const hasConversation = Number.isInteger(conversationId) && conversationId > 0

  if (!task && !hasConversation) return
  await router.replace({ query: { ...route.query, q: undefined, conversation: undefined } })

  if (task) {
    await submit(task)
    return
  }
  try {
    const targetConversation = await getAgentConversation(conversationId)
    if (targetConversation.agentId !== agent.value?.id) {
      message.info('这条对话不属于当前智能体')
      return
    }
    if (!conversations.value.some((item) => item.id === conversationId)) {
      conversations.value = [targetConversation, ...conversations.value]
    }
    await selectConversation(conversationId)
  } catch {
    message.info('这条对话已经不在了')
  }
}

watch(
  () => [route.params.agentId, isEducationWorkspace.value] as const,
  async () => {
    controller?.abort()
    resetConversationState()
    conversations.value = []
    await loadAgent()
    // 路由可能在异步加载期间再次切换；旧 watcher 不应加载或恢复旧智能体会话。
    const currentReference = String(route.params.agentId || '')
    if (currentReference !== String(agent.value?.sn || '') && currentReference !== String(agent.value?.id || '')) return
    // 带 q / conversation 时不恢复上次会话，否则首页任务会续在旧对话后面
    const fromEntry = Boolean(route.query.q) || Boolean(route.query.conversation)
    if (auth.isLoggedIn) await loadConversations({ resume: !fromEntry })
    await consumeEntryQuery()
  },
  { immediate: true },
)

watch(
  () => auth.bootstrapped,
  (bootstrapped) => {
    if (bootstrapped) return
    void auth.fetchProfile()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  controller?.abort()
})
</script>

<template>
  <div class="agent-chat-page">
    <!-- 顶栏：全站统一实现；AI 教育场景额外挂「历史」入口 -->
    <AppTopBar
      v-model:search="sessionKeyword"
      :show-history-entry="isEducationWorkspace"
      @history="openEducationHistory"
    />

    <main class="agent-chat-main">
      <EducationAgentRail
        v-if="isEducationWorkspace"
        :current-id="String(route.params.agentId || '')"
        @select="
          (item) => router.push({ name: 'AiEducationAgentChat', params: { agentId: item.id } })
        "
      />

      <aside v-if="!isEducationWorkspace" class="session-sidebar">
        <div class="session-sidebar-head">
          <span>所有会话</span>
          <div class="session-head-actions">
            <button type="button" @click="startNewChat">+ 新对话</button>
            <i class="ri-layout-left-line" aria-hidden="true"></i>
          </div>
        </div>

        <label class="session-search">
          <i class="ri-search-line"></i>
          <input v-model="sessionKeyword" type="search" placeholder="搜索会话" />
        </label>

        <div v-if="filteredConversations.length" class="session-list">
          <div
            v-for="item in filteredConversations"
            :key="item.id"
            class="session-item"
            :class="{ active: item.id === activeConversationId }"
            @click="selectConversation(item.id)"
          >
            <i class="ri-chat-3-line"></i>
            <span class="session-title">{{ item.title }}</span>
            <button
              class="session-del"
              type="button"
              title="删除会话"
              @click.stop="removeConversation(item)"
            >
              <i class="ri-delete-bin-line"></i>
            </button>
          </div>
        </div>

        <div v-else class="session-empty">
          <i class="ri-hourglass-line" aria-hidden="true"></i>
          <p>AI 提升工作效率，从第一个对话开始</p>
          <button type="button" @click="startNewChat">
            <i class="ri-add-line"></i>
            新建会话
          </button>
        </div>
      </aside>

      <!-- 表单形态：引用了电商工具的智能体，左侧多一块「开始创作」 -->
      <AgentToolPanel
        v-if="linkedTool && !toolLoading"
        :tool="linkedTool"
        :busy="composing"
        @submit="runCompose"
      />

      <AgentConfigPanel
        v-if="agentPanelConfig && !linkedTool"
        :key="agent?.sn"
        :config="agentPanelConfig"
        :draft-key="agent?.sn || ''"
        :busy="streaming"
        @submit="runEducationTask"
        @validity="updateEducationPanelValidity"
      />
      <EducationTaskPanel
        v-else-if="educationTaskKind && !linkedTool"
        :kind="educationTaskKind"
        @submit="runEducationTask"
      />

      <section class="agent-conversation">
        <div class="conversation-head">
          <button class="conversation-back" type="button" @click="goBack">
            <i class="ri-arrow-left-s-line"></i>
            返回
          </button>

          <div class="bot-profile">
            <span class="bot-avatar">
              <img v-if="agentIcon" :src="agentIcon" :alt="agentName" />
              <template v-else>{{ agentInitial }}</template>
            </span>
            <span class="bot-name">{{ agentName }}</span>
          </div>

          <!-- 模型切换：运营给这个智能体挂了多个模型才有意义，单个/未配置时不显示 -->
          <label v-if="canSwitchModel" class="model-switch" :class="{ disabled: streaming }">
            <i class="ri-cpu-line" aria-hidden="true"></i>
            <select
              v-model="selectedModelKey"
              :disabled="streaming"
              aria-label="切换模型"
              title="切换模型"
            >
              <option
                v-for="option in modelOptions"
                :key="option.modelKey"
                :value="option.modelKey"
              >
                {{ option.modelName }}
              </option>
            </select>
            <i class="ri-arrow-down-s-line" aria-hidden="true"></i>
          </label>
        </div>

        <div ref="bodyRef" class="conversation-body" @click="handleBodyClick">
          <div v-if="agentLoading" class="conversation-hint">
            <span class="app-loading-label">
              <span
                class="app-loading-spinner app-loading-spinner--small"
                aria-hidden="true"
              ></span>
              正在加载智能体…
            </span>
          </div>
          <div v-else-if="agentError" class="conversation-hint error">{{ agentError }}</div>

          <template v-else>
            <div v-if="!turns.length && !historyLoading" class="welcome-card">
              <h2>你好，我是{{ agentName }}</h2>
              <p>{{ agentIntro }}</p>
              <div v-if="educationInputLocked" class="education-form-guide">
                <strong>{{ educationGuideTitle }}</strong>
                <p>{{ educationGuideDescription }}</p>
                <span><b>1</b> 在左侧填写必要参数</span>
                <span><b>2</b> 点击“{{ educationSubmitLabel }}”</span>
                <span><b>3</b> 在这里查看结果并继续修改</span>
              </div>

              <!-- 建议问题：运营在后台配的 SUGGEST 条目，点一下直接发出去 -->
              <div v-if="suggestions.length && !educationInputLocked" class="suggestion-list">
                <button
                  v-for="item in suggestions"
                  :key="item"
                  type="button"
                  class="suggestion-pill"
                  :disabled="streaming"
                  @click="askQuestion(item)"
                >
                  {{ item }}
                  <i class="ri-arrow-right-line" aria-hidden="true"></i>
                </button>
              </div>

              <!-- 参考示例：工具 schema 里的 gallery，跟参考站「参考示例 3/4」等价 -->
              <div v-if="linkedTool?.schema?.gallery?.length" class="sample-block">
                <div class="sample-head">
                  <span>参考示例</span>
                  <span class="sample-count">{{ linkedTool.schema.gallery.length }} 个</span>
                </div>
                <div class="sample-strip">
                  <figure v-for="(item, index) in linkedTool.schema.gallery" :key="index">
                    <img v-if="item.url" :src="item.url" :alt="item.title || '参考示例'" />
                    <figcaption v-if="item.title">{{ item.title }}</figcaption>
                  </figure>
                </div>
              </div>
            </div>

            <div v-if="historyLoading" class="conversation-hint">
              <span class="app-loading-label">
                <span
                  class="app-loading-spinner app-loading-spinner--small"
                  aria-hidden="true"
                ></span>
                正在加载历史消息…
              </span>
            </div>

            <div v-for="turn in turns" :key="turn.key" class="turn" :class="turn.role">
              <div class="turn-avatar">
                <img v-if="turn.role === 'user'" :src="userAvatarUrl" alt="" />
                <img v-else-if="agentIcon" :src="agentIcon" :alt="agentName" />
                <template v-else>{{ agentInitial }}</template>
              </div>
              <div class="turn-bubble">
                <!-- 思维链：默认收起，只露一行标题；点标题才展开内部推理原文 -->
                <div v-if="turn.role === 'assistant' && turn.thinking" class="turn-thinking">
                  <button
                    class="thinking-toggle"
                    type="button"
                    :aria-expanded="isThinkingOpen(turn.key)"
                    :title="isThinkingOpen(turn.key) ? '收起思维链' : '展开思维链'"
                    @click="toggleThinking(turn.key)"
                  >
                    <i class="ri-lightbulb-flash-line"></i>
                    <span>思维链</span>
                    <span
                      v-if="turn.status === 'streaming'"
                      class="thinking-live app-loading-label"
                    >
                      <span
                        class="app-loading-spinner app-loading-spinner--small"
                        aria-hidden="true"
                      ></span>
                      思考中
                    </span>
                    <i
                      class="thinking-chevron"
                      :class="
                        isThinkingOpen(turn.key) ? 'ri-arrow-up-s-line' : 'ri-arrow-down-s-line'
                      "
                    ></i>
                  </button>
                  <div v-show="isThinkingOpen(turn.key)" class="thinking-body">
                    {{ turn.thinking }}
                  </div>
                </div>

                <!-- 工具调用：模型自己决定调用，这里如实呈现执行过程与产物 -->
                <div v-if="turn.role === 'assistant' && turn.toolSteps.length" class="tool-steps">
                  <div
                    v-for="step in turn.toolSteps"
                    :key="step.id"
                    class="tool-step"
                    :class="step.status"
                  >
                    <div class="tool-step-head">
                      <i
                        :class="
                          step.status === 'running'
                            ? 'ri-loader-3-line spin'
                            : step.status === 'done'
                              ? 'ri-checkbox-circle-fill'
                              : 'ri-error-warning-fill'
                        "
                      ></i>
                      <span class="tool-step-name">{{ toolLabel(step.name) }}</span>
                      <span class="tool-step-hint">
                        {{
                          step.status === 'running'
                            ? '执行中…'
                            : step.status === 'done'
                              ? '已完成'
                              : '失败'
                        }}
                      </span>
                    </div>

                    <p v-if="step.status === 'failed' && step.error" class="tool-step-error">
                      {{ step.error }}
                    </p>

                    <div v-if="step.images.length" class="tool-step-images">
                      <figure
                        v-for="(image, index) in step.images"
                        :key="image"
                        class="tool-step-image"
                      >
                        <img
                          v-if="media.displayUrl(image)"
                          :src="media.displayUrl(image)"
                          :alt="toolLabel(step.name)"
                        />
                        <div v-else class="tool-step-image-pending">
                          <span
                            class="app-loading-spinner app-loading-spinner--small"
                            aria-hidden="true"
                          ></span>
                        </div>
                        <button
                          type="button"
                          class="tool-step-download"
                          :disabled="!media.displayUrl(image)"
                          @click="downloadToolImage(step, image, index)"
                        >
                          下载
                        </button>
                      </figure>
                    </div>
                  </div>
                </div>

                <div v-if="turn.role === 'user' && turn.attachments.length" class="turn-images">
                  <template v-for="file in turn.attachments" :key="file.url">
                    <img
                      v-if="file.mimeType.startsWith('image/')"
                      :src="attachmentSrc(file.url)"
                      :alt="file.originalName"
                    />
                    <div v-else class="turn-audio">
                      <audio :src="attachmentSrc(file.url)" controls preload="metadata"></audio>
                      <span>{{ file.originalName }}</span>
                    </div>
                  </template>
                </div>
                <p v-if="turn.role === 'user' && turn.content" class="turn-text">
                  {{ turn.content }}
                </p>
                <MarkdownHtml
                  v-else
                  class="turn-text turn-markdown"
                  :src="turn.content"
                  :streaming="turn.status === 'streaming'"
                />
                <span v-if="turn.status === 'streaming'" class="caret"></span>
                <div v-if="turn.status === 'cancelled'" class="turn-note">已停止生成</div>
                <div v-else-if="turn.status === 'error'" class="turn-note error">生成失败</div>
                <div v-if="turn.status === 'done' && turn.id != null" class="turn-actions">
                  <template v-if="(turn.versionCount ?? 1) > 1">
                    <button
                      type="button"
                      class="turn-action"
                      title="上一个版本"
                      :disabled="!hasSibling(turn, -1) || streaming"
                      @click="switchVersion(turn, -1)"
                    >
                      &lsaquo;
                    </button>
                    <span class="turn-version">{{ turn.version }} / {{ turn.versionCount }}</span>
                    <button
                      type="button"
                      class="turn-action"
                      title="下一个版本"
                      :disabled="!hasSibling(turn, 1) || streaming"
                      @click="switchVersion(turn, 1)"
                    >
                      &rsaquo;
                    </button>
                  </template>
                  <button
                    v-if="turn.role === 'assistant'"
                    type="button"
                    class="turn-action"
                    :disabled="streaming"
                    @click="regenerateTurn(turn)"
                  >
                    重新生成
                  </button>
                  <button
                    v-else
                    type="button"
                    class="turn-action"
                    :disabled="streaming"
                    @click="startEdit(turn)"
                  >
                    编辑
                  </button>
                </div>
              </div>
            </div>

            <!-- 表单生成的产物：不落库，所以单独一块，不混进消息流 -->
            <div v-if="composeResult" class="compose-result">
              <div class="compose-result-head">
                <span>{{ composing ? '正在生成…' : '生成结果' }}</span>
                <span v-if="!composing" class="compose-result-hint">刷新页面后清空</span>
              </div>
              <p v-if="composeResult.content" class="compose-result-text">
                {{ composeResult.content }}
              </p>
              <div v-if="composeResult.images.length" class="compose-result-grid">
                <figure v-for="(url, index) in composeResult.images" :key="url">
                  <img
                    v-if="media.displayUrl(url)"
                    :src="media.displayUrl(url)"
                    :alt="`生成结果 ${index + 1}`"
                  />
                  <div v-else class="tool-step-image-pending">
                    <span
                      class="app-loading-spinner app-loading-spinner--small"
                      aria-hidden="true"
                    ></span>
                  </div>
                  <button
                    type="button"
                    class="tool-step-download"
                    :disabled="!media.displayUrl(url)"
                    @click="
                      downloadToolImage(
                        { id: '', name: 'compose_image', status: 'done', images: [], error: '' },
                        url,
                        index,
                      )
                    "
                  >
                    下载
                  </button>
                </figure>
              </div>
            </div>
          </template>
        </div>

        <div v-if="!educationInputLocked" class="conversation-footer">
          <div class="chat-pills">
            <button class="pill primary" type="button" @click="startNewChat">
              <i class="ri-chat-new-line"></i>
              新建对话
            </button>
            <button v-if="streaming" class="pill secondary" type="button" @click="stopGeneration">
              <i class="ri-stop-circle-line"></i>
              停止生成
            </button>
          </div>

          <div class="chat-input-box">
            <div v-if="pendingImages.length" class="pending-images">
              <figure v-for="item in pendingImages" :key="item.key" class="pending-image">
                <img
                  v-if="item.mimeType.startsWith('image/')"
                  :src="item.preview"
                  :alt="item.name"
                />
                <div v-else class="pending-audio">
                  <i class="ri-music-2-line"></i>{{ item.name }}
                </div>
                <span v-if="item.uploading" class="pending-image-mask">上传中</span>
                <button
                  class="pending-image-remove"
                  type="button"
                  title="移除"
                  @click="removePendingImage(item)"
                >
                  <i class="ri-close-line"></i>
                </button>
              </figure>
            </div>

            <textarea
              ref="textareaRef"
              v-model="draft"
              placeholder="请输入问题或需求，Enter 发送，Shift+Enter 换行。"
              @keydown="onComposerKeydown"
            ></textarea>

            <div class="input-box-bottom">
              <div class="input-tools">
                <button
                  class="tool-btn"
                  type="button"
                  :title="`添加图片（最多 ${MAX_IMAGES} 张）`"
                  @click="pickImages"
                >
                  <i class="ri-image-add-line"></i>
                </button>
                <button
                  v-if="SHOW_POINTS"
                  class="consume-badge"
                  type="button"
                  @click="message.info('积分消耗说明即将上线')"
                >
                  <span class="consume-icon">?</span>
                  <span>积分消耗规则</span>
                </button>
                <span
                  v-if="showDraftLimitHint"
                  class="draft-char-hint"
                  :class="{ over: draftOverLimit }"
                >
                  {{ draft.length }}/{{ CHAT_MAX_CONTENT_CHARS }}
                </span>
              </div>

              <button
                class="send-btn"
                type="button"
                :disabled="!canSend"
                :title="
                  streaming
                    ? '生成中'
                    : draftOverLimit
                      ? `单条消息最多 ${CHAT_MAX_CONTENT_CHARS} 字`
                      : canSend
                        ? '发送'
                        : '请输入内容或添加图片'
                "
                @click="sendMessage"
              >
                <i :class="streaming ? 'ri-loader-3-line spin' : 'ri-send-plane-fill'"></i>
              </button>
            </div>

            <input
              ref="fileInputRef"
              class="hidden-file-input"
              type="file"
              accept="image/*"
              multiple
              @change="onImagesPicked"
            />
          </div>
        </div>
      </section>
    </main>
  </div>
</template>

<style scoped>
.agent-chat-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #fff;
  color: #333;
  font-size: 14px;
}

.session-head-actions,
.bot-profile,
.chat-pills,
.input-box-bottom {
  display: flex;
  align-items: center;
}

.session-search {
  position: relative;
  display: flex;
  align-items: center;
}

.session-search i {
  position: absolute;
  left: 11px;
  color: #94a3b8;
  pointer-events: none;
}

.session-search input {
  width: 100%;
  outline: 0;
  background: #f8fafc;
  color: #334155;
}

.agent-chat-main {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.session-sidebar {
  display: flex;
  flex: 0 0 220px;
  flex-direction: column;
  min-width: 0;
  padding: 12px;
  border-right: 1px solid #f0f0f0;
  background: #fff;
}

.session-sidebar-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
  color: #1e293b;
  font-size: 14px;
  font-weight: 600;
}

.session-head-actions {
  gap: 6px;
  color: #94a3b8;
}

.session-head-actions button {
  padding: 3px 8px;
  border: 1px solid #2b77f5;
  border-radius: 12px;
  background: #fff;
  color: #2b77f5;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.session-search {
  width: 100%;
  margin-bottom: 12px;
}

.session-search input {
  height: 30px;
  padding: 0 8px 0 28px;
  border: 1px solid #f1f5f9;
  border-radius: 5px;
  font-size: 11px;
}

.session-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
}

.session-item {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 8px 8px;
  border-radius: 6px;
  color: #475569;
  font-size: 12px;
  cursor: pointer;
  transition: background 0.15s ease;
}

.session-item:hover {
  background: #f8fafc;
}

.session-item.active {
  background: #eef5fe;
  color: #2b77f5;
}

.session-item > i {
  flex: 0 0 auto;
  font-size: 14px;
}

.session-title {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.session-del {
  flex: 0 0 auto;
  display: none;
  border: 0;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}

.session-item:hover .session-del {
  display: inline-flex;
}

.session-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  padding-bottom: 24px;
  text-align: center;
}

.session-empty > i {
  margin-bottom: 12px;
  color: #cbd5e1;
  font-size: 32px;
}

.session-empty p {
  margin: 0 0 16px;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.5;
}

.session-empty button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 36px;
  border: 0;
  border-radius: 6px;
  background: #2b77f5;
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}

.agent-conversation {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
  position: relative;
  background: #fff;
}

.conversation-head {
  display: flex;
  flex: 0 0 44px;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
  border-bottom: 1px solid #f5f5f5;
}

.conversation-back {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #64748b;
  font-size: 12px;
  cursor: pointer;
}

.bot-profile {
  gap: 7px;
  min-width: 0;
}

/* 模型切换：右侧贴边，形态与输入框里的小控件保持一致 */
.model-switch {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  margin-left: auto;
  padding: 0 8px;
  border: 1px solid #e8edf5;
  border-radius: 13px;
  background: #f8fafc;
  color: #475569;
  font-size: 11px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.model-switch:hover {
  border-color: #c7d7f0;
  color: #2b77f5;
}

.model-switch.disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.model-switch select {
  max-width: 180px;
  padding-right: 2px;
  border: 0;
  outline: 0;
  background: transparent;
  color: inherit;
  font-size: 11px;
  font-family: inherit;
  cursor: inherit;
  appearance: none;
}

.model-switch i {
  flex: 0 0 auto;
  font-size: 13px;
  color: #94a3b8;
}

.bot-avatar {
  display: inline-flex;
  flex: 0 0 24px;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  overflow: hidden;
  border-radius: 5px;
  background: #e2e8f0;
  color: #475569;
  font-size: 12px;
}

.bot-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.bot-name {
  overflow: hidden;
  color: #1e293b;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.conversation-body {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  min-height: 0;
  overflow-y: auto;
  padding: 24px 20px;
}

.conversation-hint {
  margin: auto;
  color: #94a3b8;
  font-size: 12px;
}

.conversation-hint.error {
  color: #ef4444;
}

.welcome-card {
  margin: auto;
  text-align: center;
}

.welcome-card h2 {
  margin: 0 0 8px;
  color: #0f172a;
  font-size: 15px;
  font-weight: 600;
}

.welcome-card p {
  max-width: 620px;
  margin: 0 auto;
  color: #64748b;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.education-form-guide {
  display: grid;
  gap: 9px;
  width: min(100%, 320px);
  margin: 20px auto 0;
  padding: 15px 17px;
  border: 1px solid #e8edf5;
  border-radius: 8px;
  background: #fff;
  color: #64748b;
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
  box-shadow: 0 4px 16px rgb(15 23 42 / 4%);
}

.education-form-guide strong {
  color: #172b24;
  font-size: 14px;
  font-weight: 600;
}

.welcome-card .education-form-guide p {
  max-width: none;
  margin: 0 0 3px;
  color: #7a8983;
  text-align: left;
}

.education-form-guide span {
  display: flex;
  align-items: center;
  gap: 9px;
}

.education-form-guide b {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 19px;
  height: 19px;
  border-radius: 50%;
  background: #0f172a;
  color: #fff;
  font-size: 10px;
}

/* 建议问题：像开场白一样居中铺开，宽屏两列、窄屏单列 */
.suggestion-list {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 8px;
  max-width: 640px;
  margin: 18px auto 0;
}

.suggestion-pill {
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border: 1px solid #e8edf5;
  border-radius: 10px;
  background: #fff;
  color: #475569;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;
}

.suggestion-pill:hover:not(:disabled) {
  border-color: #c7d7f0;
  background: #f5f9ff;
  color: #2b77f5;
}

.suggestion-pill:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.suggestion-pill i {
  flex: 0 0 auto;
  color: #cbd5e1;
  font-size: 13px;
}

.suggestion-pill:hover:not(:disabled) i {
  color: #2b77f5;
}

/* 参考示例：工具 schema 里的 gallery，横排缩略图 */
.sample-block {
  max-width: 640px;
  margin: 20px auto 0;
  text-align: left;
}

.sample-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 8px;
  color: #334155;
  font-size: 12px;
  font-weight: 500;
}

.sample-count {
  color: #a3aebf;
  font-size: 11px;
  font-weight: 400;
}

.sample-strip {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.sample-strip figure {
  flex: 0 0 132px;
  margin: 0;
  overflow: hidden;
  border: 1px solid #eef2f7;
  border-radius: 8px;
  background: #f8fafc;
}

.sample-strip img {
  display: block;
  width: 100%;
  height: 150px;
  object-fit: cover;
}

.sample-strip figcaption {
  padding: 5px 7px;
  color: #64748b;
  font-size: 11px;
  line-height: 1.35;
}

/* 表单生成的产物：不落库，视觉上与消息区分开 */
.compose-result {
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
  padding: 12px;
  border: 1px solid #eef2f7;
  border-radius: 12px;
  background: #fbfdff;
}

.compose-result-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 8px;
  color: #334155;
  font-size: 12px;
  font-weight: 600;
}

.compose-result-hint {
  color: #a3aebf;
  font-size: 11px;
  font-weight: 400;
}

.compose-result-text {
  margin: 0 0 10px;
  color: #475569;
  font-size: 12px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.compose-result-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}

.compose-result-grid figure {
  position: relative;
  margin: 0;
  overflow: hidden;
  border: 1px solid #eef2f7;
  border-radius: 10px;
  background: #fff;
}

.compose-result-grid img {
  display: block;
  width: 100%;
}

.turn {
  display: flex;
  gap: 10px;
  width: 100%;
  max-width: 820px;
  margin: 0 auto;
}

.turn.user {
  flex-direction: row-reverse;
}

.turn-avatar {
  display: inline-flex;
  flex: 0 0 30px;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  overflow: hidden;
  border-radius: 8px;
  background: #e2e8f0;
  color: #475569;
  font-size: 12px;
}

.turn.user .turn-avatar {
  background: #e8f1ff;
  color: #fff;
}

.turn-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.turn-bubble {
  max-width: 72%;
  padding: 10px 14px;
  border-radius: 12px;
  background: #f8fafc;
  color: #334155;
}

.turn.user .turn-bubble {
  background: #eef5fe;
}

.turn-text {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.turn-markdown {
  white-space: normal;
}

/* ---------- 助手回答的 Markdown 排版 ---------- */
.turn-markdown :deep(:first-child) {
  margin-top: 0;
}

.turn-markdown :deep(:last-child) {
  margin-bottom: 0;
}

.turn-markdown :deep(p) {
  margin: 0 0 0.7em;
}

.turn-markdown :deep(h1),
.turn-markdown :deep(h2),
.turn-markdown :deep(h3),
.turn-markdown :deep(h4) {
  margin: 1em 0 0.5em;
  font-weight: 650;
  line-height: 1.35;
  color: #0f172a;
}

.turn-markdown :deep(h1) {
  font-size: 1.3em;
}

.turn-markdown :deep(h2) {
  font-size: 1.18em;
}

.turn-markdown :deep(h3) {
  font-size: 1.06em;
}

.turn-markdown :deep(ul),
.turn-markdown :deep(ol) {
  margin: 0.35em 0 0.8em;
  padding-left: 1.4em;
}

.turn-markdown :deep(li) {
  margin: 0.2em 0;
}

.turn-markdown :deep(li > p) {
  margin: 0.2em 0;
}

.turn-markdown :deep(strong) {
  font-weight: 650;
}

.turn-markdown :deep(a) {
  color: #2b77f5;
  text-decoration: none;
}

.turn-markdown :deep(a:hover) {
  text-decoration: underline;
}

.turn-markdown :deep(code) {
  padding: 0.12em 0.35em;
  border-radius: 4px;
  background: #f0efeb;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 0.9em;
}

.turn-markdown :deep(.md-code-block) {
  margin: 0.6em 0 0.9em;
  overflow: hidden;
  border: 1px solid #e8e6e3;
  border-radius: 10px;
  background: #f6f6f4;
}

.turn-markdown :deep(.md-code-bar) {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border-bottom: 1px solid #e8e6e3;
  background: #efeee9;
}

.turn-markdown :deep(.md-code-lang) {
  color: #8c8c8c;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  text-transform: lowercase;
}

.turn-markdown :deep(.md-code-copy) {
  padding: 4px 8px;
  border: 1px solid #d9d9d9;
  border-radius: 5px;
  background: transparent;
  color: #595959;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.turn-markdown :deep(.md-code-copy:hover) {
  border-color: #bfbfbf;
  background: #e8e6e3;
  color: #262626;
}

.turn-markdown :deep(.md-code-copy.copied) {
  border-color: #b7eb8f;
  color: #389e0d;
}

.turn-markdown :deep(.md-code-block pre) {
  margin: 0;
  padding: 12px 14px;
  overflow-x: auto;
  background: transparent;
  color: #262626;
  user-select: text;
  -webkit-user-select: text;
}

.turn-markdown :deep(.md-code-block pre code) {
  padding: 0;
  background: transparent;
  color: inherit;
  font-size: 0.88em;
  line-height: 1.55;
  white-space: pre;
  user-select: text;
  -webkit-user-select: text;
}

.turn-markdown :deep(.tok-kw) {
  color: #7c3aed;
}

.turn-markdown :deep(.tok-str) {
  color: #0f766e;
}

.turn-markdown :deep(.tok-cmt) {
  color: #8c8c8c;
  font-style: italic;
}

.turn-markdown :deep(.tok-num) {
  color: #b45309;
}

.turn-markdown :deep(blockquote) {
  margin: 0.6em 0;
  padding: 8px 12px;
  border-left: 3px solid #2b77f5;
  border-radius: 0 8px 8px 0;
  background: rgb(43 119 245 / 6%);
  color: #475569;
}

.turn-markdown :deep(blockquote p) {
  margin: 0.3em 0;
}

.turn-markdown :deep(hr) {
  margin: 1em 0;
  border: 0;
  border-top: 1px solid #e2e8f0;
}

.turn-markdown :deep(table) {
  display: block;
  width: 100%;
  margin: 0.6em 0 0.9em;
  overflow-x: auto;
  border-collapse: collapse;
  font-size: 0.92em;
}

.turn-markdown :deep(th),
.turn-markdown :deep(td) {
  padding: 6px 10px;
  border: 1px solid #e2e8f0;
  text-align: left;
}

.turn-markdown :deep(th) {
  background: rgb(15 23 42 / 4%);
  font-weight: 600;
}

.turn-markdown :deep(.katex) {
  font-size: 1.05em;
}

.turn-markdown :deep(.katex-display) {
  margin: 0.75em 0;
  overflow-x: auto;
  overflow-y: hidden;
  padding: 0.15em 0;
}

.turn-markdown :deep(.katex-display > .katex) {
  white-space: nowrap;
  text-align: center;
}

/* ---------- 思维链折叠块 ---------- */
.turn-thinking {
  margin-bottom: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  background: #fefce8;
  color: #a16207;
  font-size: 12px;
  line-height: 1.6;
}

.thinking-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.thinking-toggle > i:first-child {
  font-size: 13px;
}

.thinking-live {
  padding: 1px 6px;
  border-radius: 8px;
  background: rgb(161 98 7 / 12%);
  font-size: 10px;
  font-weight: 500;
}

.thinking-chevron {
  margin-left: auto;
  font-size: 14px;
}

.thinking-body {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed rgb(161 98 7 / 25%);
  white-space: pre-wrap;
  word-break: break-word;
}

/* ---------- 工具调用卡片 ---------- */
.tool-steps {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 10px;
}

.tool-step {
  padding: 8px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
  font-size: 12px;
  line-height: 1.6;
}

.tool-step.running {
  border-color: rgb(43 119 245 / 28%);
  background: rgb(43 119 245 / 5%);
}

.tool-step.failed {
  border-color: rgb(239 68 68 / 28%);
  background: rgb(239 68 68 / 5%);
}

.tool-step-head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #334155;
  font-weight: 600;
}

.tool-step.running .tool-step-head i {
  color: #2b77f5;
}

.tool-step.done .tool-step-head i {
  color: #16a34a;
}

.tool-step.failed .tool-step-head i {
  color: #dc2626;
}

.tool-step-hint {
  margin-left: auto;
  color: #94a3b8;
  font-size: 11px;
  font-weight: 500;
}

.tool-step-error {
  margin: 6px 0 0;
  color: #b91c1c;
  font-size: 11px;
  word-break: break-word;
}

.tool-step-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.tool-step-image {
  position: relative;
  width: 168px;
  margin: 0;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}

.tool-step-image img {
  display: block;
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
}

.tool-step-image-pending {
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 1 / 1;
  color: #94a3b8;
}

.tool-step-download {
  position: absolute;
  right: 6px;
  bottom: 6px;
  padding: 2px 8px;
  border: 0;
  border-radius: 6px;
  background: rgb(15 23 42 / 62%);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.tool-step-image:hover .tool-step-download {
  opacity: 1;
}

.tool-step-download:disabled {
  cursor: not-allowed;
  opacity: 0;
}

/* ---------- 消息操作条：版本切换 / 编辑 / 重新生成 ---------- */
.turn-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 6px;
}

.turn-action {
  padding: 2px 7px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-size: 12px;
  line-height: 1.5;
  cursor: pointer;
  transition: background-color 0.15s, color 0.15s;
}

.turn-action:hover:not(:disabled) {
  background: #f1f5f9;
  color: #334155;
}

.turn-action:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.turn-version {
  color: #94a3b8;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.turn-note {
  margin-top: 6px;
  color: #94a3b8;
  font-size: 11px;
}

.turn-note.error {
  color: #ef4444;
}

.caret {
  display: inline-block;
  width: 6px;
  height: 13px;
  margin-left: 2px;
  background: #2b77f5;
  vertical-align: -2px;
  animation: blink 1s steps(2, start) infinite;
}

@keyframes blink {
  to {
    visibility: hidden;
  }
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.conversation-footer {
  display: flex;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 12px;
  width: 100%;
  max-width: 820px;
  margin: 0 auto 20px;
  padding: 0 20px;
}

.chat-pills {
  justify-content: flex-start;
  gap: 10px;
  padding-left: 2px;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 14px;
  border: 1px solid transparent;
  border-radius: 16px;
  font-size: 12px;
  cursor: pointer;
}

.pill.primary {
  border-color: #2b77f5;
  background: #fff;
  color: #2b77f5;
}

.pill.secondary {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #475569;
}

.chat-input-box {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: 105px;
  padding: 12px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 1px 3px rgb(0 0 0 / 2%);
}

.chat-input-box textarea {
  width: 100%;
  height: 48px;
  padding: 0;
  resize: none;
  border: 0;
  outline: 0;
  color: #334155;
  font: inherit;
  font-size: 12.5px;
  line-height: 1.5;
}

.chat-input-box textarea::placeholder {
  color: #94a3b8;
}

.input-box-bottom {
  justify-content: space-between;
}

.input-tools {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.draft-char-hint {
  font-size: 12px;
  color: #94a3b8;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.draft-char-hint.over {
  color: #dc2626;
  font-weight: 600;
}

.tool-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font-size: 14px;
  cursor: pointer;
}

.tool-btn:hover {
  border-color: #2b77f5;
  color: #2b77f5;
}

.hidden-file-input {
  display: none;
}

/* 待发送图片：先本地预览，上传完再打开发送按钮 */
.pending-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.pending-image {
  position: relative;
  width: 56px;
  height: 56px;
  margin: 0;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  overflow: hidden;
}

.pending-image img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.pending-image-mask {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgb(15 23 42 / 55%);
  color: #fff;
  font-size: 11px;
}

.pending-image-remove {
  position: absolute;
  top: 2px;
  right: 2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(15 23 42 / 70%);
  color: #fff;
  font-size: 11px;
  cursor: pointer;
}

/* 用户气泡里随消息发出的图片 */
.turn-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}

.turn-images img {
  width: 132px;
  height: 132px;
  object-fit: cover;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
}

.turn-audio {
  display: grid;
  gap: 4px;
  width: min(320px, 100%);
  color: #64748b;
  font-size: 12px;
}
.turn-audio audio {
  width: 100%;
}
.pending-audio {
  display: grid;
  place-items: center;
  gap: 8px;
  width: 132px;
  height: 132px;
  padding: 10px;
  overflow-wrap: anywhere;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  color: #475569;
  text-align: center;
  font-size: 12px;
}
.pending-audio i {
  font-size: 28px;
}

.consume-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border: 1px solid #fed7aa;
  border-radius: 12px;
  background: #fff7ed;
  color: #c2410c;
  font-size: 11px;
  cursor: pointer;
}

.consume-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: #ea580c;
  color: #fff;
  font-size: 8px;
  font-weight: 700;
}

.send-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 6px;
  background: #2b77f5;
  color: #fff;
  font-size: 14px;
  cursor: pointer;
}

.send-btn:disabled {
  background: #cbd5e1;
  cursor: not-allowed;
}

@media (max-width: 960px) {
  .session-sidebar {
    flex-basis: 190px;
  }
}

@media (max-width: 720px) {
  .session-sidebar {
    display: none;
  }

  .conversation-footer {
    margin-bottom: 12px;
  }
}
</style>
