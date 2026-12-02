<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  cancelSupportLive,
  fetchSupportLiveMessages,
  fetchSupportLiveSession,
  fetchSupportWidgetConfig,
  postSupportLiveMessage,
  requestSupportLive,
  streamSupportChat,
  subscribeSupportLiveEvents,
  type SupportFaqItem,
  type SupportLiveMessage,
  type SupportLiveSession,
  type SupportLiveSseEventName,
  type SupportWidgetConfig,
} from '@/api/support'
import { getToken } from '@/api/auth'
import { toUserMessage } from '@/utils/backendError'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import MarkdownHtml from '@/components/MarkdownHtml.vue'

type ViewKey = 'chat' | 'faq'

interface ChatBubble {
  id: string
  role: 'assistant' | 'user' | 'system' | 'agent'
  content: string
  streaming?: boolean
  staffName?: string
  createdAt: number
  serverId?: number
}

const OPEN_HUMAN = new Set(['QUEUED', 'LIVE', 'OFFLINE_PENDING'])

const open = defineModel<boolean>('open', { default: false })
const unreadCount = defineModel<number>('unreadCount', { default: 0 })

const emit = defineEmits<{
  config: [SupportWidgetConfig | null]
}>()

const router = useRouter()
const view = ref<ViewKey>('chat')
const config = ref<SupportWidgetConfig | null>(null)
const loadError = ref('')
const messages = ref<ChatBubble[]>([])
const input = ref('')
const sending = ref(false)
const conversationId = ref<number | null>(null)
const chatScroll = ref<HTMLElement | null>(null)
const composerInput = ref<HTMLInputElement | null>(null)
const expandedFaqId = ref<number | null>(null)
const liveSession = ref<SupportLiveSession | null>(null)
const liveBusy = ref(false)
const liveError = ref('')
const liveSynced = ref(false)
let abort: AbortController | null = null
let livePollTimer: ReturnType<typeof setInterval> | null = null
let liveSseAbort: AbortController | null = null
let liveSseReconnectTimer: ReturnType<typeof setTimeout> | null = null
let liveSseConnected = false
const LIVE_POLL_FAST_MS = 3000
const LIVE_POLL_SLOW_MS = 15000
const LIVE_SSE_RECONNECT_MS = 2000

const brandColor = computed(() => config.value?.brandColor || '#1677ff')
const online = computed(() => Boolean(config.value?.online && config.value?.enabled))
const chatAvailable = computed(() => online.value && !humanInProgress.value)
const faqs = computed<SupportFaqItem[]>(() => config.value?.faqs ?? [])
const quickChips = computed(() => {
  const raw = config.value?.quickChipLimit
  const limit =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.max(0, Math.min(20, Math.floor(raw)))
      : 3
  return limit <= 0 ? [] : faqs.value.slice(0, limit)
})
const loggedIn = computed(() => Boolean(getToken()))
const humanEnabled = computed(() => Boolean(config.value?.humanEnabled))
const humanStatus = computed(
  () => liveSession.value?.humanStatus || config.value?.humanStatus || 'AI_ACTIVE',
)
const humanInProgress = computed(() => OPEN_HUMAN.has(String(humanStatus.value)))
const canCancelLive = computed(
  () => humanStatus.value === 'QUEUED' || humanStatus.value === 'OFFLINE_PENDING',
)
const liveStatusText = computed(() => {
  if (liveSession.value?.statusMessage) return liveSession.value.statusMessage
  if (config.value?.statusMessage) return config.value.statusMessage
  if (humanStatus.value === 'QUEUED') {
    const pos = liveSession.value?.queuePosition ?? config.value?.queuePosition
    return pos != null ? `正在排队，当前第 ${pos} 位` : '正在接入人工客服…'
  }
  if (humanStatus.value === 'LIVE') {
    const name = liveSession.value?.assigneeDisplayName
    return name ? `客服「${name}」正在为你服务` : '人工客服服务中'
  }
  if (humanStatus.value === 'OFFLINE_PENDING') {
    return config.value?.humanOfflineMessage || '已记录留言，上班后会接上这条对话'
  }
  return ''
})
const agentIconSrc = computed(() => {
  const url = config.value?.agentIconUrl?.trim()
  return url ? resolveMediaUrl(url) : ''
})
const agentInitial = computed(() => (config.value?.agentName || 'AI').slice(0, 1))
const offlineHint = computed(() => {
  if (!config.value) return ''
  if (!config.value.enabled) {
    return humanEnabled.value
      ? '客服助手已关闭，你仍可查看常见问题或转人工。'
      : '客服助手已关闭，你仍可查看常见问题。'
  }
  if (!config.value.online) {
    return humanEnabled.value
      ? '客服助手当前离线，请查看常见问题或转人工。'
      : '客服助手当前离线，请查看常见问题。'
  }
  return ''
})
const headerTitle = computed(() => {
  if (view.value === 'faq') return '常见问题'
  if (humanInProgress.value) {
    if (humanStatus.value === 'LIVE') return '人工客服'
    if (humanStatus.value === 'OFFLINE_PENDING') return '留言已记录'
    return '转人工'
  }
  return config.value?.agentName || config.value?.homeTitle || 'AI 助手'
})
const showBack = computed(() => view.value === 'faq')
const showFaqEntry = computed(() => view.value === 'chat' && faqs.value.length > 0)
const showAiComposer = computed(
  () => view.value === 'chat' && chatAvailable.value && !humanInProgress.value,
)
const showLiveComposer = computed(
  () => view.value === 'chat' && humanInProgress.value && loggedIn.value,
)
const showComposer = computed(() => showAiComposer.value || showLiveComposer.value)
const showChatFooter = computed(() => view.value === 'chat')

watch(open, (value) => {
  if (value) {
    unreadCount.value = 0
    if (view.value === 'faq' && !humanInProgress.value) {
      view.value = 'chat'
    }
    void refreshConfig()
    void focusComposerIfNeeded()
    syncLiveRealtime()
  } else {
    // 挂件收起仍保持人工会话 SSE，用于未读角标；仅停快轮询
    restartLivePolling()
  }
})

watch([view, showComposer, open], () => {
  void focusComposerIfNeeded()
})

watch(humanInProgress, () => {
  syncLiveRealtime()
})

watch(loggedIn, () => {
  syncLiveRealtime()
})

onMounted(() => {
  void refreshConfig()
})

onUnmounted(() => {
  stopLiveRealtime()
})

function applyHumanFromConfig(cfg: SupportWidgetConfig) {
  const status = cfg.humanStatus || 'AI_ACTIVE'
  if (!OPEN_HUMAN.has(String(status))) {
    liveSession.value = null
    return
  }
  liveSession.value = {
    sessionId: liveSession.value?.sessionId ?? 0,
    conversationId: conversationId.value ?? liveSession.value?.conversationId ?? 0,
    humanStatus: status,
    assigneeDisplayName: liveSession.value?.assigneeDisplayName ?? null,
    queuePosition: cfg.queuePosition ?? null,
    nextOpenAt: cfg.nextOpenAt ?? null,
    statusMessage: cfg.statusMessage ?? null,
  }
}

function pushSystemMessage(content: string) {
  const text = content.trim()
  if (!text) return
  const last = messages.value[messages.value.length - 1]
  if (last?.role === 'system' && last.content === text) return
  messages.value.push({
    id: `sys-${Date.now()}`,
    role: 'system',
    content: text,
    createdAt: Date.now(),
  })
}

async function refreshConfig() {
  loadError.value = ''
  try {
    config.value = await fetchSupportWidgetConfig()
    emit('config', config.value)
    if (!config.value.enabled) {
      open.value = false
      return
    }
    applyHumanFromConfig(config.value)
    if (humanInProgress.value) {
      view.value = 'chat'
      if (!liveSynced.value) void syncLiveMessages(true)
    } else {
      liveSynced.value = false
      if (view.value !== 'faq') view.value = 'chat'
    }
    if (messages.value.length === 0) seedPrologue()
    syncLiveRealtime()
  } catch (error) {
    loadError.value = toUserMessage(error, 'load')
    emit('config', null)
  }
}

function syncLiveRealtime() {
  if (humanInProgress.value && loggedIn.value) {
    startLiveSse()
    restartLivePolling()
  } else {
    stopLiveRealtime()
  }
}

function stopLiveRealtime() {
  stopLiveSse()
  stopLivePolling()
}

function restartLivePolling() {
  stopLivePolling()
  if (!(humanInProgress.value && loggedIn.value)) return
  const interval = liveSseConnected ? LIVE_POLL_SLOW_MS : LIVE_POLL_FAST_MS
  livePollTimer = setInterval(() => {
    void pollLive()
  }, interval)
}

function stopLivePolling() {
  if (!livePollTimer) return
  clearInterval(livePollTimer)
  livePollTimer = null
}

function startLiveSse() {
  if (!(humanInProgress.value && loggedIn.value)) return
  if (liveSseAbort) return
  const controller = new AbortController()
  liveSseAbort = controller
  void runLiveSse(controller)
}

function stopLiveSse() {
  if (liveSseReconnectTimer) {
    clearTimeout(liveSseReconnectTimer)
    liveSseReconnectTimer = null
  }
  liveSseConnected = false
  if (liveSseAbort) {
    liveSseAbort.abort()
    liveSseAbort = null
  }
}

async function runLiveSse(controller: AbortController) {
  try {
    await subscribeSupportLiveEvents({
      signal: controller.signal,
      onEvent: handleLiveSseEvent,
    })
  } catch {
    /* 断线后重连 */
  }
  if (controller.signal.aborted || liveSseAbort !== controller) return
  liveSseConnected = false
  liveSseAbort = null
  restartLivePolling()
  if (!(humanInProgress.value && loggedIn.value)) return
  liveSseReconnectTimer = setTimeout(() => {
    liveSseReconnectTimer = null
    startLiveSse()
  }, LIVE_SSE_RECONNECT_MS)
}

function handleLiveSseEvent(event: SupportLiveSseEventName, data: unknown) {
  if (!liveSseConnected) {
    liveSseConnected = true
    restartLivePolling()
  }
  if (event === 'heartbeat') return

  if (event === 'message.created') {
    const payload = data as { message?: SupportLiveMessage } | null
    const message = payload?.message
    if (message) {
      mergeLiveMessages([message], false, !open.value)
      void scrollToBottom()
    }
    return
  }

  if (
    event === 'session.updated' ||
    event === 'session.claimed' ||
    event === 'session.closed'
  ) {
    void pollLive()
  }
}

async function pollLive() {
  if (!humanInProgress.value || !loggedIn.value) return
  try {
    const session = await fetchSupportLiveSession()
    const prevStatus = liveSession.value?.humanStatus
    liveSession.value = session
    if (session.conversationId) conversationId.value = session.conversationId
    if (session.statusMessage && session.humanStatus !== prevStatus) {
      pushSystemMessage(session.statusMessage)
    }
    await syncLiveMessages(false)
    if (!OPEN_HUMAN.has(String(session.humanStatus))) {
      liveSession.value = null
      liveSynced.value = false
      stopLiveRealtime()
      await refreshConfig()
    }
  } catch (error) {
    const status = (error as { status?: number })?.status
    if (status === 404) {
      liveSession.value = null
      liveSynced.value = false
      stopLiveRealtime()
      // SSE 可能已通过 message.created 写入「本轮人工客服已结束…」；
      // 轮询兜底仅在尚未出现结束语时补一条，避免重复两条。
      const alreadyEnded = messages.value.some(
        (m) => m.role === 'system' && m.content.includes('本轮人工客服已结束'),
      )
      if (!alreadyEnded) {
        pushSystemMessage('本轮人工客服已结束')
      }
      await refreshConfig()
      return
    }
    /* 其它轮询失败保留本地状态 */
  }
}

async function syncLiveMessages(full: boolean) {
  if (!loggedIn.value || !humanInProgress.value) return
  try {
    const afterId = full
      ? null
      : messages.value.reduce<number | null>((max, msg) => {
          if (msg.serverId == null) return max
          return max == null || msg.serverId > max ? msg.serverId : max
        }, null)
    const rows = await fetchSupportLiveMessages({
      afterId: full ? null : afterId,
      limit: full ? 200 : 50,
    })
    mergeLiveMessages(rows, full, !full && !open.value)
    liveSynced.value = true
    await scrollToBottom()
  } catch {
    /* ignore */
  }
}

function mergeLiveMessages(
  rows: SupportLiveMessage[],
  replaceLocalHumanTail: boolean,
  countUnread = false,
) {
  if (replaceLocalHumanTail) {
    // 全量同步：保留开场白，其余以服务端为准
    const prologue = messages.value.find((m) => m.id === 'prologue')
    messages.value = prologue ? [prologue] : []
  }
  for (const row of rows) {
    if (messages.value.some((m) => m.serverId === row.id)) continue
    const role =
      row.role === 'agent' || row.role === 'system' || row.role === 'user' || row.role === 'assistant'
        ? row.role
        : 'system'
    // 跳过与本地乐观用户消息内容重复的短窗口重复
    if (
      role === 'user' &&
      messages.value.some(
        (m) =>
          m.role === 'user' &&
          m.serverId == null &&
          m.content === row.content &&
          Date.now() - m.createdAt < 15000,
      )
    ) {
      const local = messages.value.find(
        (m) =>
          m.role === 'user' &&
          m.serverId == null &&
          m.content === row.content,
      )
      if (local) {
        local.serverId = row.id
        continue
      }
    }
    messages.value.push({
      id: `srv-${row.id}`,
      role,
      content: row.content,
      staffName: row.staffDisplayName || undefined,
      createdAt: Date.parse(row.createdAt) || Date.now(),
      serverId: row.id,
    })
    if (countUnread && (role === 'agent' || role === 'system')) {
      unreadCount.value = Math.min(99, unreadCount.value + 1)
    }
  }
}

function seedPrologue() {
  const text =
    config.value?.chatPrologue?.trim() ||
    config.value?.welcomeDescription?.trim() ||
    '有问题随时问我。'
  messages.value = [
    {
      id: 'prologue',
      role: 'assistant',
      content: text,
      createdAt: Date.now(),
    },
  ]
}

function close() {
  open.value = false
}

function goBackToChat() {
  view.value = 'chat'
  expandedFaqId.value = null
  void focusComposerIfNeeded()
}

function openFaq() {
  view.value = 'faq'
  expandedFaqId.value = null
}

function requireLogin(): boolean {
  if (loggedIn.value) return true
  open.value = false
  void router.push({ path: '/login', query: { redirect: router.currentRoute.value.fullPath } })
  return false
}

function startNewConversation() {
  if (humanInProgress.value) return
  abort?.abort()
  abort = null
  sending.value = false
  conversationId.value = null
  input.value = ''
  liveError.value = ''
  messages.value = []
  seedPrologue()
  view.value = 'chat'
  void focusComposerIfNeeded()
}

function showAvatar(index: number): boolean {
  const msg = messages.value[index]
  if (!msg || (msg.role !== 'assistant' && msg.role !== 'agent')) return false
  if (index === 0) return true
  return messages.value[index - 1]?.role !== msg.role
}

function showTimestamp(index: number): boolean {
  const msg = messages.value[index]
  if (!msg) return false
  if (index === 0) return true
  const prev = messages.value[index - 1]
  if (!prev) return true
  return msg.createdAt - prev.createdAt >= 5 * 60 * 1000
}

function formatStamp(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  const mo = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${mo}-${day} ${hh}:${mm}`
}

async function focusComposerIfNeeded() {
  if (!open.value || !showComposer.value) return
  await nextTick()
  composerInput.value?.focus()
}

function ensureCanChat(): boolean {
  if (humanInProgress.value) return false
  if (!online.value) return false
  return requireLogin()
}

async function sendMessage(preset?: string) {
  const text = (preset ?? input.value).trim()
  if (!text || sending.value) return
  if (humanInProgress.value) {
    await sendLiveMessage(text, !preset)
    return
  }
  if (!ensureCanChat()) return

  view.value = 'chat'
  if (!preset) input.value = ''
  const now = Date.now()
  messages.value.push({ id: `u-${now}`, role: 'user', content: text, createdAt: now })
  const assistantId = `a-${now}`
  messages.value.push({
    id: assistantId,
    role: 'assistant',
    content: '',
    streaming: true,
    createdAt: now + 1,
  })
  await scrollToBottom()

  sending.value = true
  abort?.abort()
  abort = new AbortController()
  let aborted = false
  try {
    const history = messages.value
      .filter(
        (m) =>
          m.id !== assistantId &&
          m.id !== 'prologue' &&
          m.role !== 'system' &&
          m.role !== 'agent' &&
          m.content.trim(),
      )
      .map((m) => ({ role: m.role as 'assistant' | 'user', content: m.content }))
    const result = await streamSupportChat({
      messages: history,
      conversationId: conversationId.value,
      title: text.slice(0, 40),
      signal: abort.signal,
      onDelta: (chunk) => {
        const target = messages.value.find((m) => m.id === assistantId)
        if (target) target.content += chunk
        void scrollToBottom()
      },
    })
    if (result.conversationId != null) conversationId.value = result.conversationId
  } catch (error) {
    aborted =
      (error instanceof DOMException && error.name === 'AbortError') ||
      (error instanceof Error && error.name === 'AbortError')
    const target = messages.value.find((m) => m.id === assistantId)
    if (target) {
      if (aborted && !target.content) {
        messages.value = messages.value.filter((m) => m.id !== assistantId)
      } else if (!aborted) {
        target.content = target.content || toUserMessage(error)
      }
      target.streaming = false
    }
  } finally {
    const target = messages.value.find((m) => m.id === assistantId)
    if (target) target.streaming = false
    sending.value = false
    abort = null
    if (!open.value && !aborted && target?.content) {
      unreadCount.value = Math.min(99, unreadCount.value + 1)
    }
    await scrollToBottom()
  }
}

async function sendLiveMessage(text: string, clearInput: boolean) {
  if (!requireLogin() || sending.value) return
  view.value = 'chat'
  if (clearInput) input.value = ''
  const now = Date.now()
  const localId = `u-${now}`
  messages.value.push({ id: localId, role: 'user', content: text, createdAt: now })
  await scrollToBottom()
  sending.value = true
  liveError.value = ''
  try {
    const saved = await postSupportLiveMessage(text)
    const local = messages.value.find((m) => m.id === localId)
    if (local) local.serverId = saved.id
  } catch (error) {
    messages.value = messages.value.filter((m) => m.id !== localId)
    liveError.value = toUserMessage(error)
  } finally {
    sending.value = false
    await scrollToBottom()
  }
}

function askChip(item: SupportFaqItem) {
  void sendMessage(item.question)
}

async function scrollToBottom() {
  await nextTick()
  if (chatScroll.value) {
    chatScroll.value.scrollTop = chatScroll.value.scrollHeight
  }
}

function toggleFaq(item: SupportFaqItem) {
  expandedFaqId.value = expandedFaqId.value === item.id ? null : item.id
}

function askFaqFollowUp(item: SupportFaqItem) {
  view.value = 'chat'
  expandedFaqId.value = null
  void sendMessage(item.question)
}

async function requestHuman() {
  liveError.value = ''
  if (!humanEnabled.value) {
    liveError.value = '人工客服暂未开放'
    return
  }
  if (!requireLogin()) return
  liveBusy.value = true
  try {
    const session = await requestSupportLive({
      conversationId: conversationId.value,
      pageUrl: typeof window !== 'undefined' ? window.location.href : undefined,
      reason: 'USER_CLICK',
    })
    liveSession.value = session
    liveSynced.value = false
    if (session.conversationId) conversationId.value = session.conversationId
    if (session.statusMessage) pushSystemMessage(session.statusMessage)
    view.value = 'chat'
    await syncLiveMessages(true)
    await scrollToBottom()
    await refreshConfig()
  } catch (error) {
    liveError.value = toUserMessage(error)
  } finally {
    liveBusy.value = false
  }
}

async function cancelHuman() {
  liveError.value = ''
  if (!requireLogin()) return
  liveBusy.value = true
  try {
    const session = await cancelSupportLive()
    liveSession.value = null
    liveSynced.value = false
    stopLiveRealtime()
    if (session.statusMessage) pushSystemMessage(session.statusMessage)
    await refreshConfig()
  } catch (error) {
    liveError.value = toUserMessage(error)
  } finally {
    liveBusy.value = false
  }
}
</script>

<template>
  <Teleport to="body">
    <Transition name="support-panel">
      <div v-if="open" class="support-root" :style="{ '--support-brand': brandColor }">
        <aside class="support-panel" role="dialog" aria-label="AI 客服">
          <header class="support-header">
            <div class="support-header__brand">
              <button
                v-if="showBack"
                class="support-icon-btn"
                type="button"
                aria-label="返回对话"
                @click="goBackToChat"
              >
                <img class="support-icon-img" src="/support-icons/back.svg" alt="" aria-hidden="true">
              </button>
              <div v-if="view === 'chat'" class="support-header__avatar" aria-hidden="true">
                <img
                  v-if="agentIconSrc"
                  :src="agentIconSrc"
                  :alt="config?.agentName || 'AI'"
                >
                <span v-else>{{ agentInitial }}</span>
              </div>
              <div class="support-header__text">
                <div class="support-header__title">{{ headerTitle }}</div>
                <div v-if="view === 'chat'" class="support-header__status">
                  <span class="dot" :class="{ online }" />
                  {{ online ? '在线' : '离线' }}
                </div>
              </div>
            </div>
            <div class="support-header__actions">
              <button
                v-if="showFaqEntry"
                class="support-icon-btn"
                type="button"
                aria-label="常见问题"
                title="常见问题"
                @click="openFaq"
              >
                <img class="support-icon-img" src="/support-icons/faq.svg" alt="" aria-hidden="true">
              </button>
              <button
                v-if="view === 'chat' && !humanInProgress"
                class="support-icon-btn"
                type="button"
                aria-label="新对话"
                title="新对话"
                @click="startNewConversation"
              >
                <img class="support-icon-img" src="/support-icons/new.svg" alt="" aria-hidden="true">
              </button>
              <button class="support-icon-btn" type="button" aria-label="关闭" @click="close">
                <img class="support-icon-img" src="/support-icons/close.svg" alt="" aria-hidden="true">
              </button>
            </div>
          </header>

          <div v-if="loadError" class="support-error">{{ loadError }}</div>

          <template v-else>
            <main class="support-main">
              <!-- FAQ：二级页，点顶栏「常见问题」进入 -->
              <div v-if="view === 'faq'" class="support-scroll faq-page">
                <p v-if="offlineHint" class="offline-banner">{{ offlineHint }}</p>
                <section v-if="faqs.length" class="faq-section">
                  <div v-for="item in faqs" :key="item.id" class="faq-block">
                    <button
                      class="faq-item"
                      type="button"
                      :aria-expanded="expandedFaqId === item.id"
                      @click="toggleFaq(item)"
                    >
                      <span>{{ item.question }}</span>
                      <img
                        class="faq-chevron"
                        :class="{ open: expandedFaqId === item.id }"
                        src="/support-icons/chevron.svg"
                        alt=""
                        aria-hidden="true"
                      >
                    </button>
                    <div v-if="expandedFaqId === item.id" class="faq-answer">
                      <p>{{ item.answer }}</p>
                      <button
                        v-if="chatAvailable"
                        class="faq-ask"
                        type="button"
                        @click="askFaqFollowUp(item)"
                      >
                        用这句话继续问 AI
                      </button>
                    </div>
                  </div>
                </section>
                <div v-else class="muted">暂无常见问题</div>
              </div>

              <!-- Chat：消息流（默认打开） -->
              <div v-else ref="chatScroll" class="support-scroll chat-scroll">
                <template v-for="(msg, index) in messages" :key="msg.id">
                  <div v-if="showTimestamp(index)" class="time-sep">
                    {{ formatStamp(msg.createdAt) }}
                  </div>
                  <div
                    class="bubble-row"
                    :class="[
                      msg.role,
                      {
                        'no-avatar':
                          (msg.role === 'assistant' || msg.role === 'agent') &&
                          !showAvatar(index),
                      },
                    ]"
                  >
                    <div
                      v-if="(msg.role === 'assistant' || msg.role === 'agent') && showAvatar(index)"
                      class="avatar"
                      :class="{ agent: msg.role === 'agent' }"
                    >
                      <template v-if="msg.role === 'agent'">
                        {{ (msg.staffName || '客').slice(0, 1) }}
                      </template>
                      <template v-else>
                        <img
                          v-if="agentIconSrc"
                          :src="agentIconSrc"
                          :alt="config?.agentName || 'AI'"
                        >
                        <template v-else>{{ agentInitial }}</template>
                      </template>
                    </div>
                    <div
                      v-else-if="msg.role === 'assistant' || msg.role === 'agent'"
                      class="avatar-spacer"
                      aria-hidden="true"
                    />
                    <div
                      class="bubble"
                      :class="{
                        streaming: msg.streaming,
                        md: msg.role === 'assistant',
                        plain: msg.role === 'user' || msg.role === 'agent',
                        system: msg.role === 'system',
                        agent: msg.role === 'agent',
                      }"
                    >
                      <div v-if="msg.role === 'agent' && msg.staffName" class="agent-name">
                        {{ msg.staffName }}
                      </div>
                      <template v-if="msg.role === 'user' || msg.role === 'system' || msg.role === 'agent'">
                        {{ msg.content }}
                      </template>
                      <template v-else>
                        <div
                          v-if="msg.streaming && !msg.content"
                          class="typing-wave"
                          aria-live="polite"
                          aria-label="正在回复"
                        >
                          <span></span><span></span><span></span>
                        </div>
                        <template v-else>
                          <MarkdownHtml
                            class="bubble-md"
                            :src="msg.content"
                            :streaming="!!msg.streaming"
                          />
                          <span
                            v-if="msg.streaming"
                            class="stream-caret"
                            aria-hidden="true"
                          />
                        </template>
                      </template>
                    </div>
                  </div>
                </template>
              </div>
            </main>

            <!-- 底部固定：仅聊天页；FAQ 页不占输入区 -->
            <footer v-if="showChatFooter" class="support-footer">
              <div v-if="humanInProgress" class="live-status-bar">
                <div class="live-status-bar__text">
                  <strong>{{
                    humanStatus === 'LIVE'
                      ? '人工服务中'
                      : humanStatus === 'OFFLINE_PENDING'
                        ? '留言已记录'
                        : '排队中'
                  }}</strong>
                  <span>{{ liveStatusText }}</span>
                </div>
                <button
                  v-if="canCancelLive"
                  type="button"
                  class="live-status-bar__cancel"
                  :disabled="liveBusy"
                  @click="cancelHuman"
                >
                  {{ liveBusy ? '处理中…' : '取消' }}
                </button>
                <p v-if="liveError" class="support-error inline">{{ liveError }}</p>
              </div>
              <form
                v-if="showLiveComposer"
                class="support-composer"
                @submit.prevent="sendMessage()"
              >
                <input
                  ref="composerInput"
                  v-model="input"
                  type="text"
                  :placeholder="
                    humanStatus === 'OFFLINE_PENDING'
                      ? '留言给客服…'
                      : humanStatus === 'QUEUED'
                        ? '补充说明…'
                        : '输入消息…'
                  "
                  :disabled="sending"
                >
                <button
                  class="support-send"
                  type="submit"
                  :disabled="sending || !input.trim()"
                  aria-label="发送"
                >
                  <img class="support-send-img" src="/support-icons/send.svg" alt="" aria-hidden="true">
                </button>
              </form>
              <template v-else-if="!humanInProgress">
                <div v-if="!online && offlineHint" class="offline-banner compact footer-hint">
                  {{ offlineHint }}
                </div>
                <div
                  v-if="humanEnabled"
                  class="live-inline-actions"
                >
                  <button
                    type="button"
                    class="linkish"
                    :disabled="liveBusy"
                    @click="requestHuman"
                  >
                    {{ liveBusy ? '接入中…' : '转人工' }}
                  </button>
                </div>
                <p v-if="liveError" class="support-error inline">{{ liveError }}</p>
                <div v-if="showAiComposer && quickChips.length" class="support-chip-row">
                  <button
                    v-for="item in quickChips"
                    :key="item.id"
                    type="button"
                    class="support-chip"
                    :disabled="sending"
                    :title="item.question"
                    @click="askChip(item)"
                  >
                    {{ item.question }}
                  </button>
                </div>
                <form
                  v-if="showAiComposer"
                  class="support-composer"
                  @submit.prevent="sendMessage()"
                >
                  <input
                    ref="composerInput"
                    v-model="input"
                    type="text"
                    :placeholder="loggedIn ? '输入消息…' : '登录后开始对话…'"
                    :disabled="sending"
                  >
                  <button
                    class="support-send"
                    type="submit"
                    :disabled="sending || !input.trim()"
                    aria-label="发送"
                  >
                    <img class="support-send-img" src="/support-icons/send.svg" alt="" aria-hidden="true">
                  </button>
                </form>
              </template>
            </footer>
          </template>
        </aside>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.support-root {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 12000;
  transform-origin: 100% 100%;
}

.support-panel {
  width: min(380px, calc(100vw - 32px));
  height: min(620px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  background: #fff;
  border-radius: 18px;
  overflow: hidden;
  box-shadow:
    0 18px 50px rgba(15, 23, 42, 0.22),
    0 4px 12px rgba(15, 23, 42, 0.08);
  border: 1px solid rgba(15, 23, 42, 0.08);
}

.support-panel-enter-active {
  transition:
    opacity 0.28s ease,
    transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.support-panel-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.22s cubic-bezier(0.4, 0, 1, 1);
}

.support-panel-enter-from,
.support-panel-leave-to {
  opacity: 0;
  transform: translateY(18px) scale(0.92);
}

.support-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 14px 12px;
  background: var(--support-brand);
  color: #fff;
  flex: none;
}

.support-header__brand {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.support-header__actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex: none;
}

.support-header__avatar {
  width: 34px;
  height: 34px;
  border-radius: 50%;
  overflow: hidden;
  flex: none;
  display: grid;
  place-items: center;
  background: rgba(255, 255, 255, 0.22);
  color: #fff;
  font-size: 13px;
  font-weight: 700;
}

.support-header__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  background: #fff;
}

.support-header__text {
  min-width: 0;
}

.support-header__title {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.support-header__status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 3px;
  font-size: 12px;
  opacity: 0.95;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.55);
  flex: none;
}

.dot.online {
  background: #bbf7d0;
  box-shadow: 0 0 0 3px rgba(187, 247, 208, 0.35);
  animation: support-pulse 1.8s ease-in-out infinite;
}

.support-icon-btn {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 20px;
  cursor: pointer;
  line-height: 1;
  padding: 4px;
  border-radius: 8px;
  display: inline-grid;
  place-items: center;
}

.support-icon-img {
  width: 18px;
  height: 18px;
  display: block;
  object-fit: contain;
  pointer-events: none;
}

.support-icon-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

/* 主内容区：占满剩余高度，内部自己滚 */
.support-main {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #f8fafc;
  overflow: hidden;
}

.support-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-x: hidden;
  overflow-y: auto;
  padding: 16px;
  -webkit-overflow-scrolling: touch;
}

.faq-page .faq-section {
  margin-bottom: 0;
}

.faq-section {
  margin-bottom: 14px;
}

.offline-banner {
  margin: 0 0 14px;
  padding: 10px 12px;
  border-radius: 12px;
  background: #fff7ed;
  color: #9a3412;
  font-size: 13px;
  line-height: 1.5;
}

.offline-banner.compact {
  margin-bottom: 8px;
}

.live-status-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
}

.live-status-bar__text {
  flex: 1 1 180px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.live-status-bar__text strong {
  font-size: 13px;
  color: #0f172a;
}

.live-status-bar__text span {
  font-size: 12px;
  color: #64748b;
  line-height: 1.45;
}

.live-status-bar__cancel {
  flex: none;
  border: 1px solid #e2e8f0;
  background: #fff;
  color: #475569;
  border-radius: 10px;
  padding: 8px 12px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.live-status-bar__cancel:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.live-inline-actions {
  padding: 8px 12px 0;
}

.footer-hint {
  margin: 10px 12px 0;
}

/* 底部固定区：z-index 抬到主区之上，避免滚动内容/背景压住 chips 顶边 */
.support-footer {
  position: relative;
  z-index: 1;
  flex: none;
  background: #fff;
  border-top: 1px solid #e2e8f0;
}

/* 类名必须带 support- 前缀：对话页 new-chat.css 全局有 .chip / .composer，
   未加作用域时会把高度压成 16px、改写圆角，导致快捷问题文字叠层错乱 */
.support-chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 8px;
  padding: 10px 12px 2px;
}

.support-chip {
  max-width: 100%;
  height: auto;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
  color: #334155;
  border-radius: 999px;
  padding: 6px 12px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  line-height: 1.3;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.support-chip:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--support-brand) 40%, #e2e8f0);
  color: var(--support-brand);
  background: color-mix(in srgb, var(--support-brand) 8%, white);
}

.support-chip:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.support-composer {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 12px 12px;
  border: 0;
  border-radius: 0;
  background: transparent;
}

.support-composer input {
  width: 100%;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 10px 12px;
  font: inherit;
  font-size: 14px;
  outline: none;
  box-shadow: none;
  background: #fff;
  -webkit-appearance: none;
  appearance: none;
}

.support-composer input:focus {
  border-color: color-mix(in srgb, var(--support-brand) 55%, #e2e8f0);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--support-brand) 18%, transparent);
}

.support-send {
  width: 40px;
  height: 40px;
  border: 0;
  border-radius: 50%;
  background: var(--support-brand);
  color: #fff;
  cursor: pointer;
  flex: none;
  display: inline-grid;
  place-items: center;
  font-size: 16px;
}

.support-send-img {
  width: 16px;
  height: 16px;
  display: block;
  object-fit: contain;
  pointer-events: none;
  /* Ant Design send 默认朝右；聊天发送习惯斜向右上 */
  transform: rotate(-45deg);
  transform-origin: center;
}

.support-send:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.linkish {
  border: 0;
  background: transparent;
  color: var(--support-brand);
  font: inherit;
  font-weight: 600;
  font-size: 13px;
  padding: 4px 0 0;
  text-align: left;
  cursor: pointer;
}

.time-sep {
  text-align: center;
  font-size: 11px;
  color: #94a3b8;
  margin: 2px 0 10px;
}

.bubble-row {
  display: flex;
  gap: 8px;
  margin-bottom: 10px;
  /* 顶部对齐：长消息时头像吊在段落底部非常怪（微信/Intercom 均为顶对齐） */
  align-items: flex-start;
}

.bubble-row.user {
  justify-content: flex-end;
}

.bubble-row.system {
  justify-content: center;
}

.avatar,
.avatar-spacer {
  width: 28px;
  height: 28px;
  flex: none;
}

.avatar {
  border-radius: 50%;
  background: #0f172a;
  color: #fff;
  display: grid;
  place-items: center;
  font-size: 12px;
  font-weight: 700;
  overflow: hidden;
}

.avatar.agent {
  background: #0f766e;
}

.avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.bubble {
  max-width: 78%;
  padding: 9px 12px;
  border-radius: 14px;
  background: #fff;
  color: #0f172a;
  line-height: 1.55;
  font-size: 14px;
  word-break: break-word;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.05);
}

.bubble.plain {
  white-space: pre-wrap;
}

.bubble.system {
  background: #eef2f7;
  color: #475569;
  font-size: 13px;
  box-shadow: none;
  max-width: 90%;
}

.bubble.agent {
  background: #f0fdfa;
  border: 1px solid #ccfbf1;
}

.agent-name {
  font-size: 11px;
  color: #0f766e;
  font-weight: 600;
  margin-bottom: 4px;
}

.bubble-row.user .bubble {
  background: var(--support-brand);
  color: #fff;
}

.typing-wave {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-width: 36px;
  height: 20px;
}

.typing-wave span {
  display: block;
  width: 4px;
  height: 16px;
  border-radius: 999px;
  background: var(--support-brand);
  transform-origin: center;
  animation: support-typing-wave 1s ease-in-out infinite;
}

.typing-wave span:nth-child(2) {
  animation-delay: 0.15s;
}

.typing-wave span:nth-child(3) {
  animation-delay: 0.3s;
}

.stream-caret {
  display: inline-block;
  width: 6px;
  height: 6px;
  margin: 0 0 2px 4px;
  border-radius: 50%;
  background: #64748b;
  vertical-align: baseline;
  animation: support-caret 1.05s ease-in-out infinite;
}

.bubble-md :deep(> :first-child) {
  margin-top: 0;
}

.bubble-md :deep(> :last-child) {
  margin-bottom: 0;
}

.bubble-md :deep(p) {
  margin: 0 0 0.55em;
}

.bubble-md :deep(ul),
.bubble-md :deep(ol) {
  margin: 0.3em 0 0.55em;
  padding-left: 1.2em;
}

.bubble-md :deep(a) {
  color: var(--support-brand);
}

.bubble-md :deep(code) {
  padding: 0.1em 0.3em;
  border-radius: 4px;
  background: #f1f5f9;
  font-size: 0.92em;
}

.bubble-md :deep(pre) {
  margin: 0.45em 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #0f172a;
  color: #e2e8f0;
  overflow-x: auto;
  font-size: 12px;
}

.faq-block {
  margin-bottom: 6px;
}

.faq-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border: 0;
  border-radius: 12px;
  background: #fff;
  cursor: pointer;
  font: inherit;
  font-size: 13px;
  color: #0f172a;
  line-height: 1.4;
}

.faq-chevron {
  flex: none;
  width: 16px;
  height: 16px;
  display: block;
  object-fit: contain;
  opacity: 0.55;
  transition: transform 0.2s ease, opacity 0.2s ease;
  pointer-events: none;
}

.faq-chevron.open {
  transform: rotate(180deg);
  opacity: 1;
  filter: none;
}

.faq-item:hover {
  background: #f1f5f9;
}

.faq-answer {
  margin: 0 2px 2px;
  padding: 8px 12px 12px;
  border-radius: 0 0 12px 12px;
  background: #fff;
}

.faq-answer p {
  margin: 0;
  color: #334155;
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.faq-ask {
  margin-top: 8px;
  border: 0;
  background: transparent;
  color: var(--support-brand);
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  padding: 0;
  cursor: pointer;
}

.muted {
  color: #94a3b8;
  font-size: 13px;
  margin-bottom: 12px;
}

.ok {
  color: #15803d;
  margin: 0;
  font-size: 13px;
}

.support-error {
  padding: 12px 16px;
  color: #b91c1c;
  background: #fef2f2;
  flex: 1;
}

.support-error.inline {
  padding: 0;
  background: transparent;
  margin: 0;
  font-size: 13px;
  flex: none;
}

@keyframes support-typing-wave {
  0%,
  100% {
    transform: scaleY(0.45);
    opacity: 0.55;
  }
  50% {
    transform: scaleY(1);
    opacity: 1;
  }
}

@keyframes support-caret {
  0%,
  100% {
    opacity: 0.25;
  }
  50% {
    opacity: 1;
  }
}

@keyframes support-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 3px rgba(187, 247, 208, 0.28);
  }
  50% {
    box-shadow: 0 0 0 5px rgba(187, 247, 208, 0.1);
  }
}

@media (prefers-reduced-motion: reduce) {
  .typing-wave span,
  .stream-caret,
  .dot.online {
    animation: none;
  }
}

@media (max-width: 480px) {
  .support-root {
    inset: 0;
    right: 0;
    bottom: 0;
  }

  .support-panel {
    width: 100%;
    height: 100%;
    border-radius: 0;
    border: 0;
  }
}
</style>
