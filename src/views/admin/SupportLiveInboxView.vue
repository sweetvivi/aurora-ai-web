<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  claimSupportLiveSession,
  closeSupportLiveSession,
  fetchSupportLiveInbox,
  fetchSupportLiveSession,
  fetchSupportOnlineStaff,
  fetchSupportStaffPresence,
  getSupportStaffDisplayName,
  getSupportStaffKey,
  heartbeatSupportStaff,
  noteSupportLiveSession,
  replySupportLiveSession,
  setSupportStaffDisplayName,
  subscribeSupportStaffLiveEvents,
  transferSupportLiveSession,
  updateSupportStaffPresence,
  type SupportLiveAdminMessage,
  type SupportLiveInboxItem,
  type SupportLiveInboxTab,
  type SupportLiveSessionDetail,
  type SupportStaffLiveSseEventName,
  type SupportStaffPresence,
  type SupportStaffPresenceState,
} from '@/api/supportAdmin'
import { toUserMessage } from '@/utils/backendError'

const POLL_FAST_MS = 3000
const POLL_SLOW_MS = 12000
const HEARTBEAT_MS = 45000
const SSE_RECONNECT_MS = 2000

const staffKey = getSupportStaffKey()
const displayName = ref(getSupportStaffDisplayName() || '客服')
const presence = ref<SupportStaffPresenceState | null>(null)
const presenceBusy = ref(false)

const loading = ref(false)
const list = ref<SupportLiveInboxItem[]>([])
const total = ref(0)
const queuedCount = ref(0)
const query = reactive({
  tab: 'queued' as SupportLiveInboxTab,
  page: 1,
  pageSize: 30,
})

const selectedId = ref<number | null>(null)
const detailLoading = ref(false)
const detail = ref<SupportLiveSessionDetail | null>(null)
const replyText = ref('')
const noteText = ref('')
const noteMode = ref(false)
const acting = ref(false)
const transferVisible = ref(false)
const onlineStaff = ref<SupportStaffPresenceState[]>([])
const transferTarget = ref('')
const threadEl = ref<HTMLElement | null>(null)
const replyInput = ref<HTMLTextAreaElement | null>(null)
/** 切 tab 后恢复选中（结束会话自动进「已结束」时用） */
const pendingSelectId = ref<number | null>(null)

let pollTimer: ReturnType<typeof setInterval> | null = null
let heartbeatTimer: ReturnType<typeof setInterval> | null = null
let sseAbort: AbortController | null = null
let sseReconnectTimer: ReturnType<typeof setTimeout> | null = null
let sseConnected = false
let audioCtx: AudioContext | null = null

const signedIn = computed(() => {
  const value = presence.value?.presence
  return value === 'ONLINE' || value === 'BUSY'
})

const presenceLabel = computed(() => {
  if (presence.value?.presence === 'ONLINE') return '在线'
  if (presence.value?.presence === 'BUSY') return '忙碌'
  return '已签出'
})

const statusTabs = computed(() => [
  { value: 'queued' as SupportLiveInboxTab, label: '待接入', count: queuedCount.value },
  { value: 'mine' as SupportLiveInboxTab, label: '我的' },
  { value: 'all_live' as SupportLiveInboxTab, label: '进行中' },
  { value: 'closed' as SupportLiveInboxTab, label: '已结束' },
])

const canReply = computed(
  () =>
    detail.value?.humanStatus === 'LIVE' &&
    detail.value.assigneeStaffKey === staffKey,
)

const canNote = computed(
  () =>
    signedIn.value &&
    (detail.value?.humanStatus === 'LIVE' || detail.value?.humanStatus === 'QUEUED'),
)

const canTransfer = computed(
  () =>
    detail.value?.humanStatus === 'LIVE' &&
    detail.value.assigneeStaffKey === staffKey &&
    signedIn.value,
)

const canClaimSelected = computed(
  () => detail.value?.humanStatus === 'QUEUED' || selectedRow.value?.humanStatus === 'QUEUED',
)

const transferCandidates = computed(() =>
  onlineStaff.value.filter((item) => item.staffKey !== staffKey),
)

const selectedRow = computed(
  () => list.value.find((item) => item.sessionId === selectedId.value) ?? null,
)

const userTitle = computed(() => {
  if (!detail.value) return ''
  return detail.value.user.nickname || detail.value.user.username || `用户 ${detail.value.user.userId}`
})

const pageUrlHost = computed(() => {
  const raw = detail.value?.pageUrl?.trim()
  if (!raw) return ''
  try {
    return new URL(raw).hostname + new URL(raw).pathname
  } catch {
    return raw
  }
})

const assigneeLabel = computed(() => {
  if (!detail.value) return ''
  if (detail.value.assigneeDisplayName) return detail.value.assigneeDisplayName
  if (detail.value.closedAt || detail.value.humanStatus === 'CLOSED') return '已结束'
  if (detail.value.humanStatus === 'QUEUED' || detail.value.humanStatus === 'OFFLINE_PENDING') {
    return '未接入'
  }
  return '—'
})

onMounted(async () => {
  await refreshPresence()
  await fetchList()
  startRealtime()
})

onUnmounted(() => {
  stopRealtime()
})

watch(
  () => query.tab,
  async () => {
    query.page = 1
    const restoreId = pendingSelectId.value
    pendingSelectId.value = null
    selectedId.value = null
    detail.value = null
    await fetchList({ silent: restoreId != null })
    if (restoreId != null) {
      await selectSession(restoreId)
    }
  },
)

watch(
  () => detail.value?.messages.length,
  async () => {
    await scrollThreadToBottom()
  },
)

function startRealtime() {
  startSse()
  restartPolling()
  if (!heartbeatTimer) {
    heartbeatTimer = setInterval(() => {
      if (signedIn.value) void sendHeartbeat()
    }, HEARTBEAT_MS)
  }
}

function stopRealtime() {
  stopSse()
  stopPolling()
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer)
    heartbeatTimer = null
  }
}

function restartPolling() {
  stopPolling()
  const interval = sseConnected ? POLL_SLOW_MS : POLL_FAST_MS
  pollTimer = setInterval(() => {
    void fetchList({ silent: true })
    if (selectedId.value != null) {
      void refreshDetail(selectedId.value, true)
    }
  }, interval)
}

function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

function startSse() {
  if (sseAbort) return
  const controller = new AbortController()
  sseAbort = controller
  void runStaffSse(controller)
}

function stopSse() {
  if (sseReconnectTimer) {
    clearTimeout(sseReconnectTimer)
    sseReconnectTimer = null
  }
  sseConnected = false
  if (sseAbort) {
    sseAbort.abort()
    sseAbort = null
  }
}

async function runStaffSse(controller: AbortController) {
  try {
    await subscribeSupportStaffLiveEvents({
      staffKey,
      signal: controller.signal,
      onEvent: handleStaffSseEvent,
    })
  } catch {
    /* reconnect below */
  }
  if (controller.signal.aborted || sseAbort !== controller) return
  sseConnected = false
  sseAbort = null
  restartPolling()
  sseReconnectTimer = setTimeout(() => {
    sseReconnectTimer = null
    startSse()
  }, SSE_RECONNECT_MS)
}

function handleStaffSseEvent(event: SupportStaffLiveSseEventName, data: unknown) {
  if (!sseConnected) {
    sseConnected = true
    restartPolling()
  }
  if (event === 'heartbeat') return

  if (event === 'inbox.queued') {
    playNotifySound()
    void fetchList({ silent: true })
    return
  }

  if (event === 'message.created') {
    const payload = data as {
      sessionId?: number
      message?: SupportLiveAdminMessage
    } | null
    if (payload?.sessionId != null && payload.sessionId === selectedId.value && payload.message) {
      appendMessage(payload.message)
      void scrollThreadToBottom()
    }
    void fetchList({ silent: true })
    return
  }

  if (
    event === 'session.updated' ||
    event === 'session.claimed' ||
    event === 'session.closed'
  ) {
    const payload = data as { sessionId?: number } | null
    void fetchList({ silent: true })
    if (payload?.sessionId != null && payload.sessionId === selectedId.value) {
      void refreshDetail(payload.sessionId, true)
    }
  }
}

function playNotifySound() {
  try {
    const AudioContextCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioContextCtor) return
    if (!audioCtx) audioCtx = new AudioContextCtor()
    const ctx = audioCtx
    const now = ctx.currentTime
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(880, now)
    osc.frequency.setValueAtTime(660, now + 0.12)
    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28)
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start(now)
    osc.stop(now + 0.3)
  } catch {
    /* ignore autoplay / unsupported */
  }
}

async function refreshPresence() {
  try {
    presence.value = await fetchSupportStaffPresence(staffKey)
    if (presence.value.displayName) {
      displayName.value = presence.value.displayName
    }
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  }
}

async function setPresence(next: SupportStaffPresence) {
  presenceBusy.value = true
  try {
    setSupportStaffDisplayName(displayName.value)
    presence.value = await updateSupportStaffPresence({
      staffKey,
      presence: next,
      displayName: displayName.value.trim() || undefined,
    })
    ElMessage.success(
      next === 'ONLINE' ? '已签入' : next === 'BUSY' ? '已设为忙碌' : '已签出',
    )
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    presenceBusy.value = false
  }
}

async function sendHeartbeat() {
  try {
    presence.value = await heartbeatSupportStaff(staffKey)
  } catch {
    /* ignore */
  }
}

async function fetchList(opts: { silent?: boolean } = {}) {
  if (!opts.silent) loading.value = true
  try {
    const result = await fetchSupportLiveInbox({
      tab: query.tab,
      staffKey,
      page: query.page,
      pageSize: query.pageSize,
    })
    list.value = result.list
    total.value = result.total
    queuedCount.value = result.queuedCount

    if (selectedId.value != null) {
      const stillThere = result.list.some((item) => item.sessionId === selectedId.value)
      if (!stillThere && query.tab !== 'mine') {
        // keep detail open even if it moved tabs; only clear if missing entirely on closed/queued scans
      }
    } else if (!opts.silent) {
      const first = result.list[0]
      if (first) await selectSession(first.sessionId)
    }
  } catch (error) {
    if (!opts.silent) ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

async function selectSession(sessionId: number) {
  selectedId.value = sessionId
  replyText.value = ''
  await refreshDetail(sessionId)
  await nextTick()
  replyInput.value?.focus()
}

async function refreshDetail(sessionId: number, silent = false) {
  if (!silent) detailLoading.value = true
  const prevLen = detail.value?.sessionId === sessionId ? detail.value.messages.length : 0
  try {
    const next = await fetchSupportLiveSession(sessionId)
    detail.value = next
    if (next.messages.length !== prevLen) {
      await scrollThreadToBottom()
    }
  } catch (error) {
    if (!silent) ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    detailLoading.value = false
  }
}

async function scrollThreadToBottom() {
  await nextTick()
  if (threadEl.value) {
    threadEl.value.scrollTop = threadEl.value.scrollHeight
  }
}

async function claim(row?: SupportLiveInboxItem | null) {
  const target = row ?? selectedRow.value
  if (!target) return
  if (!signedIn.value || presence.value?.presence !== 'ONLINE') {
    ElMessage.warning('请先签入（在线）后再抢单')
    return
  }
  acting.value = true
  try {
    setSupportStaffDisplayName(displayName.value)
    detail.value = await claimSupportLiveSession(target.sessionId, {
      staffKey,
      displayName: displayName.value.trim() || undefined,
    })
    selectedId.value = target.sessionId
    query.tab = 'mine'
    ElMessage.success('已接入')
    await fetchList({ silent: true })
    await scrollThreadToBottom()
    await nextTick()
    replyInput.value?.focus()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    acting.value = false
  }
}

async function sendReply() {
  if (!detail.value || !canReply.value) return
  const content = replyText.value.trim()
  if (!content || acting.value) return
  acting.value = true
  try {
    const message = await replySupportLiveSession(detail.value.sessionId, {
      content,
      staffKey,
    })
    replyText.value = ''
    appendMessage(message)
    await fetchList({ silent: true })
    await scrollThreadToBottom()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    acting.value = false
  }
}

async function sendNote() {
  if (!detail.value || !canNote.value) return
  const content = noteText.value.trim()
  if (!content || acting.value) return
  acting.value = true
  try {
    const message = await noteSupportLiveSession(detail.value.sessionId, {
      content,
      staffKey,
    })
    noteText.value = ''
    noteMode.value = false
    appendMessage(message)
    await scrollThreadToBottom()
    ElMessage.success('内部备注已保存')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    acting.value = false
  }
}

function onReplyKeydown(event: KeyboardEvent) {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (noteMode.value) void sendNote()
    else void sendReply()
  }
}

async function openTransferDialog() {
  if (!canTransfer.value) return
  transferTarget.value = ''
  try {
    onlineStaff.value = await fetchSupportOnlineStaff()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
    return
  }
  transferVisible.value = true
}

async function transferToQueue() {
  if (!detail.value || !canTransfer.value) return
  try {
    await ElMessageBox.confirm('将该会话退回排队，供其他坐席抢单？', '退回排队', {
      type: 'warning',
    })
  } catch {
    return
  }
  acting.value = true
  try {
    detail.value = await transferSupportLiveSession(detail.value.sessionId, {
      staffKey,
      toStaffKey: null,
    })
    transferVisible.value = false
    ElMessage.success('已退回排队')
    query.tab = 'queued'
    await fetchList({ silent: true })
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    acting.value = false
  }
}

async function confirmTransfer() {
  if (!detail.value || !canTransfer.value) return
  const targetKey = transferTarget.value.trim()
  if (!targetKey) {
    ElMessage.warning('请选择目标坐席')
    return
  }
  const target = onlineStaff.value.find((item) => item.staffKey === targetKey)
  acting.value = true
  try {
    detail.value = await transferSupportLiveSession(detail.value.sessionId, {
      staffKey,
      toStaffKey: targetKey,
      toDisplayName: target?.displayName || undefined,
    })
    transferVisible.value = false
    ElMessage.success(`已转接给 ${detail.value.assigneeDisplayName || '同事'}`)
    await fetchList({ silent: true })
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    acting.value = false
  }
}

function appendMessage(message: SupportLiveAdminMessage) {
  if (!detail.value) return
  if (detail.value.messages.some((item) => item.id === message.id)) return
  detail.value = {
    ...detail.value,
    messages: [...detail.value.messages, message],
  }
}

async function closeSession(reopenToAi: boolean) {
  if (!detail.value) return
  try {
    await ElMessageBox.confirm(
      reopenToAi ? '结束会话并允许用户继续与 AI 对话？' : '结束会话并保持关闭？',
      '结束人工会话',
      { type: 'warning' },
    )
  } catch {
    return
  }
  acting.value = true
  try {
    const sessionId = detail.value.sessionId
    detail.value = await closeSupportLiveSession(sessionId, {
      staffKey,
      reopenToAi,
    })
    ElMessage.success('会话已结束')
    if (query.tab === 'mine' || query.tab === 'all_live') {
      pendingSelectId.value = sessionId
      query.tab = 'closed'
    } else {
      await fetchList({ silent: true })
    }
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    acting.value = false
  }
}

function statusLabel(status: string) {
  switch (status) {
    case 'QUEUED':
      return '排队中'
    case 'LIVE':
      return '接待中'
    case 'OFFLINE_PENDING':
      return '离线留言'
    case 'CLOSED':
      return '已结束'
    case 'AI_ACTIVE':
      return '已回 AI'
    default:
      return status
  }
}

function statusTone(status: string) {
  switch (status) {
    case 'QUEUED':
      return 'queued'
    case 'LIVE':
      return 'live'
    case 'OFFLINE_PENDING':
      return 'offline'
    case 'CLOSED':
    case 'AI_ACTIVE':
      return 'closed'
    default:
      return ''
  }
}

function reasonLabel(reason: string | null | undefined) {
  if (!reason) return '未填写'
  if (reason === 'USER_CLICK') return '用户点击转人工'
  if (reason === 'AI_SUGGEST') return 'AI 建议转人工'
  return reason
}

function messageRoleLabel(msg: SupportLiveAdminMessage) {
  if (msg.visibility === 'INTERNAL') return '内部备注'
  if (msg.role === 'user') return '用户'
  if (msg.role === 'assistant') return 'AI'
  if (msg.role === 'agent') return msg.staffDisplayName || '坐席'
  if (msg.role === 'system') return '系统'
  return msg.role
}

function isInternalNote(msg: SupportLiveAdminMessage) {
  return msg.visibility === 'INTERNAL' || msg.role === 'internal' || msg.role === 'note'
}

function formatTime(value: string | null | undefined) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  if (sameDay) return `${hh}:${mm}`
  const mo = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${mo}-${day} ${hh}:${mm}`
}

function listTime(row: SupportLiveInboxItem) {
  return formatTime(row.lastUserMessageAt || row.queuedAt || row.claimedAt || row.updatedAt)
}

function showMessageTime(index: number) {
  const messages = detail.value?.messages
  if (!messages?.length) return false
  const msg = messages[index]
  if (!msg) return false
  if (index === 0) return true
  const prev = messages[index - 1]
  if (!prev) return true
  const a = Date.parse(msg.createdAt)
  const b = Date.parse(prev.createdAt)
  if (Number.isNaN(a) || Number.isNaN(b)) return true
  return a - b >= 5 * 60 * 1000
}

function rowTitle(row: SupportLiveInboxItem) {
  return row.nickname || row.username || `用户 ${row.userId}`
}
</script>

<template>
  <div class="desk">
    <header class="desk-top">
      <div class="desk-top__title">
        <h1>人工客服</h1>
        <p>签入后接待排队用户，左侧选会话，右侧直接回复。</p>
      </div>
      <div class="desk-top__presence">
        <el-input
          v-model="displayName"
          size="small"
          placeholder="坐席展示名"
          class="name-input"
          :disabled="presenceBusy"
        />
        <span class="presence-pill" :data-state="presence?.presence || 'OFFLINE'">
          <i class="dot" />
          {{ presenceLabel }}
          <em>{{ presence?.currentLiveCount ?? 0 }}/{{ presence?.maxConcurrent ?? 3 }}</em>
        </span>
        <el-button
          type="primary"
          size="small"
          :loading="presenceBusy"
          :disabled="presence?.presence === 'ONLINE'"
          @click="setPresence('ONLINE')"
        >
          签入
        </el-button>
        <el-button
          size="small"
          :loading="presenceBusy"
          :disabled="!signedIn || presence?.presence === 'BUSY'"
          @click="setPresence('BUSY')"
        >
          忙碌
        </el-button>
        <el-button
          size="small"
          :loading="presenceBusy"
          :disabled="!signedIn"
          @click="setPresence('OFFLINE')"
        >
          签出
        </el-button>
      </div>
    </header>

    <div class="desk-body">
      <aside class="inbox">
        <div class="inbox-tabs">
          <button
            v-for="tab in statusTabs"
            :key="tab.value"
            type="button"
            class="inbox-tab"
            :class="{ active: query.tab === tab.value }"
            @click="query.tab = tab.value"
          >
            {{ tab.label }}
            <span v-if="tab.count != null" class="count">{{ tab.count }}</span>
          </button>
        </div>

        <div v-loading="loading" class="inbox-list">
          <button
            v-for="row in list"
            :key="row.sessionId"
            type="button"
            class="inbox-item"
            :class="{ active: selectedId === row.sessionId }"
            @click="selectSession(row.sessionId)"
          >
            <div class="inbox-item__head">
              <strong>{{ rowTitle(row) }}</strong>
              <span class="time">{{ listTime(row) }}</span>
            </div>
            <div class="inbox-item__meta">
              <span class="status" :data-tone="statusTone(row.humanStatus)">
                {{ statusLabel(row.humanStatus) }}
              </span>
              <span class="hint">
                {{ row.assigneeDisplayName || reasonLabel(row.handoffReason) }}
              </span>
            </div>
            <div v-if="row.humanStatus === 'QUEUED'" class="inbox-item__action">
              <el-button
                size="small"
                type="success"
                :loading="acting"
                @click.stop="claim(row)"
              >
                抢单
              </el-button>
            </div>
          </button>

          <div v-if="!loading && !list.length" class="empty-list">
            当前没有会话
          </div>
        </div>

        <div v-if="total > query.pageSize" class="inbox-pager">
          <el-pagination
            v-model:current-page="query.page"
            :page-size="query.pageSize"
            layout="prev, pager, next"
            small
            :total="total"
            @current-change="fetchList()"
          />
        </div>
      </aside>

      <section class="chat">
        <template v-if="detail">
          <div class="chat-head">
            <div class="chat-head__user">
              <div class="avatar">{{ userTitle.slice(0, 1) }}</div>
              <div>
                <div class="name">{{ userTitle }}</div>
                <div class="sub">
                  uid {{ detail.user.userId }}
                  <template v-if="detail.user.registeredAt">
                    · 注册 {{ formatTime(detail.user.registeredAt) }}
                  </template>
                </div>
              </div>
            </div>
            <div class="chat-head__actions">
              <span class="status" :data-tone="statusTone(detail.humanStatus)">
                {{ statusLabel(detail.humanStatus) }}
              </span>
              <el-button
                v-if="canClaimSelected"
                type="success"
                size="small"
                :loading="acting"
                @click="claim()"
              >
                抢单接入
              </el-button>
              <template v-if="canTransfer">
                <el-button size="small" :loading="acting" @click="openTransferDialog">
                  转接
                </el-button>
                <el-button size="small" :loading="acting" @click="transferToQueue">
                  退回排队
                </el-button>
              </template>
              <template v-if="canReply">
                <el-button size="small" :loading="acting" @click="closeSession(true)">
                  结束并回 AI
                </el-button>
                <el-button size="small" :loading="acting" @click="closeSession(false)">
                  结束关闭
                </el-button>
              </template>
            </div>
          </div>

          <div class="handoff">
            <div class="handoff-item">
              <span class="label">转人工原因</span>
              <strong>{{ reasonLabel(detail.handoffReason) }}</strong>
            </div>
            <div class="handoff-item">
              <span class="label">来源页面</span>
              <a
                v-if="detail.pageUrl"
                class="page-link"
                :href="detail.pageUrl"
                target="_blank"
                rel="noopener noreferrer"
                :title="detail.pageUrl"
              >
                {{ pageUrlHost || detail.pageUrl }}
              </a>
              <strong v-else>—</strong>
            </div>
            <div class="handoff-item">
              <span class="label">接待坐席</span>
              <strong>{{ assigneeLabel }}</strong>
            </div>
          </div>

          <div ref="threadEl" v-loading="detailLoading" class="thread">
            <template v-for="(msg, index) in detail.messages" :key="msg.id">
              <div v-if="showMessageTime(index)" class="time-sep">
                {{ formatTime(msg.createdAt) }}
              </div>
              <div
                v-if="msg.role === 'system'"
                class="sys-line"
              >
                {{ msg.content }}
              </div>
              <div
                v-else
                class="bubble-row"
                :class="[msg.role, { note: isInternalNote(msg) }]"
              >
                <div class="bubble">
                  <div class="bubble-meta">
                    <span>{{ messageRoleLabel(msg) }}</span>
                    <span>{{ formatTime(msg.createdAt) }}</span>
                  </div>
                  <div class="bubble-body">{{ msg.content }}</div>
                </div>
              </div>
            </template>
            <div v-if="!detail.messages.length && !detailLoading" class="empty-thread">
              暂无消息
            </div>
          </div>

          <div class="composer">
            <template v-if="canReply || (canNote && noteMode)">
              <div v-if="canReply && canNote" class="composer-mode">
                <button
                  type="button"
                  :class="{ active: !noteMode }"
                  :disabled="acting"
                  @click="noteMode = false"
                >
                  回复用户
                </button>
                <button
                  type="button"
                  :class="{ active: noteMode }"
                  :disabled="acting"
                  @click="noteMode = true"
                >
                  内部备注
                </button>
              </div>
              <textarea
                v-if="noteMode"
                v-model="noteText"
                rows="3"
                placeholder="仅坐席可见的内部备注，Enter 保存，Shift+Enter 换行"
                :disabled="acting"
                @keydown="onReplyKeydown"
              />
              <textarea
                v-else
                ref="replyInput"
                v-model="replyText"
                rows="3"
                placeholder="输入回复，Enter 发送，Shift+Enter 换行"
                :disabled="acting || !canReply"
                @keydown="onReplyKeydown"
              />
              <div class="composer-bar">
                <span class="hint">{{ noteMode ? '用户看不到这条备注' : '正在接待该用户' }}</span>
                <el-button
                  v-if="noteMode"
                  type="warning"
                  :loading="acting"
                  :disabled="!noteText.trim()"
                  @click="sendNote"
                >
                  保存备注
                </el-button>
                <el-button
                  v-else
                  type="primary"
                  :loading="acting"
                  :disabled="!replyText.trim() || !canReply"
                  @click="sendReply"
                >
                  发送
                </el-button>
              </div>
            </template>
            <template v-else-if="canNote">
              <textarea
                v-model="noteText"
                rows="2"
                placeholder="可先写内部备注（用户不可见）"
                :disabled="acting"
              />
              <div class="composer-bar">
                <span class="hint">抢单前也可留备注</span>
                <el-button
                  type="warning"
                  :loading="acting"
                  :disabled="!noteText.trim()"
                  @click="sendNote"
                >
                  保存备注
                </el-button>
              </div>
            </template>
            <div v-else-if="detail.humanStatus === 'QUEUED'" class="composer-locked">
              抢单后即可在此回复用户
            </div>
            <div v-else class="composer-locked">
              当前会话不可回复（{{ statusLabel(detail.humanStatus) }}）
            </div>
          </div>
        </template>

        <div v-else class="chat-empty">
          <div class="chat-empty__card">
            <h2>选择左侧会话开始接待</h2>
            <p>待接入列表出现新会话后，点「抢单」即可进入实时对话。</p>
          </div>
        </div>
      </section>
    </div>

    <el-dialog
      v-model="transferVisible"
      title="转接给同事"
      width="420px"
      destroy-on-close
    >
      <p class="transfer-hint">选择已签入的坐席；也可改为「退回排队」让他人抢单。</p>
      <el-select
        v-model="transferTarget"
        filterable
        clearable
        placeholder="选择目标坐席"
        style="width: 100%"
      >
        <el-option
          v-for="item in transferCandidates"
          :key="item.staffKey"
          :label="`${item.displayName || item.staffKey}（${item.presence === 'BUSY' ? '忙碌' : '在线'} ${item.currentLiveCount}/${item.maxConcurrent}）`"
          :value="item.staffKey"
          :disabled="item.currentLiveCount >= item.maxConcurrent"
        />
      </el-select>
      <template #footer>
        <el-button @click="transferVisible = false">取消</el-button>
        <el-button :loading="acting" @click="transferToQueue">退回排队</el-button>
        <el-button type="primary" :loading="acting" @click="confirmTransfer">确认转接</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.desk {
  --desk-border: #e6ebf2;
  --desk-muted: #64748b;
  --desk-text: #0f172a;
  --desk-bg: #f3f5f8;
  display: flex;
  flex-direction: column;
  height: 100vh;
  min-height: 560px;
  background: var(--desk-bg);
}

.desk-top {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: center;
  flex-wrap: wrap;
  padding: 14px 18px;
  background: #fff;
  border-bottom: 1px solid var(--desk-border);
}

.desk-top__title h1 {
  margin: 0;
  font-size: 18px;
  color: var(--desk-text);
}

.desk-top__title p {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--desk-muted);
}

.desk-top__presence {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.name-input {
  width: 120px;
}

.presence-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  background: #f1f5f9;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
}

.presence-pill .dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #94a3b8;
}

.presence-pill[data-state='ONLINE'] {
  background: #ecfdf5;
  color: #047857;
}

.presence-pill[data-state='ONLINE'] .dot {
  background: #10b981;
}

.presence-pill[data-state='BUSY'] {
  background: #fff7ed;
  color: #c2410c;
}

.presence-pill[data-state='BUSY'] .dot {
  background: #f97316;
}

.presence-pill em {
  font-style: normal;
  opacity: 0.75;
  font-weight: 500;
}

.desk-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
}

.inbox {
  display: flex;
  flex-direction: column;
  min-height: 0;
  background: #fff;
  border-right: 1px solid var(--desk-border);
}

.inbox-tabs {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  border-bottom: 1px solid var(--desk-border);
}

.inbox-tab {
  height: 42px;
  border: 0;
  background: transparent;
  color: var(--desk-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-bottom: 2px solid transparent;
}

.inbox-tab.active {
  color: var(--desk-text);
  border-bottom-color: #1677ff;
  background: #f8fafc;
}

.inbox-tab .count {
  min-width: 16px;
  height: 16px;
  padding: 0 4px;
  border-radius: 999px;
  background: #fee2e2;
  color: #b91c1c;
  font-size: 11px;
  line-height: 16px;
}

.inbox-list {
  flex: 1;
  min-height: 0;
  overflow: auto;
}

.inbox-item {
  width: 100%;
  text-align: left;
  border: 0;
  border-bottom: 1px solid #f1f5f9;
  background: #fff;
  padding: 12px 14px;
  cursor: pointer;
  display: grid;
  gap: 6px;
}

.inbox-item:hover {
  background: #f8fafc;
}

.inbox-item.active {
  background: #eff6ff;
  box-shadow: inset 3px 0 0 #1677ff;
}

.inbox-item__head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  align-items: baseline;
}

.inbox-item__head strong {
  font-size: 13px;
  color: var(--desk-text);
}

.inbox-item__head .time {
  font-size: 11px;
  color: #94a3b8;
  flex: none;
}

.inbox-item__meta {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}

.inbox-item__meta .hint {
  font-size: 12px;
  color: var(--desk-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.inbox-item__action {
  display: flex;
  justify-content: flex-end;
}

.status {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: #f1f5f9;
  color: #475569;
  flex: none;
}

.status[data-tone='queued'] {
  background: #fff7ed;
  color: #c2410c;
}

.status[data-tone='live'] {
  background: #ecfdf5;
  color: #047857;
}

.status[data-tone='offline'] {
  background: #eef2ff;
  color: #4338ca;
}

.status[data-tone='closed'] {
  background: #f1f5f9;
  color: #64748b;
}

.empty-list,
.empty-thread {
  padding: 28px 16px;
  text-align: center;
  color: #94a3b8;
  font-size: 13px;
}

.inbox-pager {
  padding: 8px;
  border-top: 1px solid var(--desk-border);
  display: flex;
  justify-content: center;
  background: #fff;
}

.chat {
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: #f7f9fc;
}

.chat-head {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  align-items: center;
  flex-wrap: wrap;
  padding: 12px 16px;
  background: #fff;
  border-bottom: 1px solid var(--desk-border);
}

.chat-head__user {
  display: flex;
  gap: 10px;
  align-items: center;
  min-width: 0;
}

.avatar {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: #0f172a;
  color: #fff;
  display: grid;
  place-items: center;
  font-weight: 700;
  font-size: 14px;
  flex: none;
}

.chat-head__user .name {
  font-size: 15px;
  font-weight: 700;
  color: var(--desk-text);
}

.chat-head__user .sub {
  font-size: 12px;
  color: var(--desk-muted);
}

.chat-head__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}

.handoff {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  background: var(--desk-border);
  border-bottom: 1px solid var(--desk-border);
}

.handoff-item {
  background: #fff;
  padding: 10px 14px;
  min-width: 0;
}

.handoff-item .label {
  display: block;
  font-size: 11px;
  color: #94a3b8;
  margin-bottom: 2px;
}

.handoff-item strong,
.page-link {
  display: block;
  font-size: 13px;
  color: var(--desk-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.page-link {
  color: #1677ff;
  text-decoration: none;
  font-weight: 600;
}

.page-link:hover {
  text-decoration: underline;
}

.thread {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 16px 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.time-sep {
  align-self: center;
  font-size: 11px;
  color: #94a3b8;
  padding: 2px 0;
}

.sys-line {
  align-self: center;
  max-width: 80%;
  text-align: center;
  font-size: 12px;
  color: #64748b;
  background: #eef2f7;
  border-radius: 999px;
  padding: 4px 12px;
  line-height: 1.4;
}

.bubble-row {
  display: flex;
  max-width: min(72%, 560px);
}

/* 坐席视角：用户/AI 在左，自己在右 */
.bubble-row.user,
.bubble-row.assistant {
  align-self: flex-start;
}

.bubble-row.agent {
  align-self: flex-end;
}

.bubble {
  min-width: 0;
}

.bubble-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11px;
  color: #94a3b8;
  margin-bottom: 3px;
  padding: 0 2px;
}

.bubble-body {
  padding: 10px 12px;
  border-radius: 14px;
  background: #fff;
  border: 1px solid #e8eef5;
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.55;
  font-size: 13.5px;
  color: var(--desk-text);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}

.bubble-row.user .bubble-body {
  background: #fff;
  border-color: #e8eef5;
  color: var(--desk-text);
}

.bubble-row.assistant .bubble-body {
  background: #f8fafc;
}

.bubble-row.agent .bubble-body {
  background: #1677ff;
  border-color: #1677ff;
  color: #fff;
}

.bubble-row.agent .bubble-meta {
  color: #94a3b8;
}

.bubble-row.note {
  align-self: stretch;
  max-width: 100%;
}

.bubble-row.note .bubble-body {
  background: #fffbeb;
  border-color: #fcd34d;
  border-style: dashed;
  color: #92400e;
}

.composer {
  background: #fff;
  border-top: 1px solid var(--desk-border);
  padding: 12px 14px 14px;
}

.composer-mode {
  display: inline-flex;
  gap: 4px;
  margin-bottom: 8px;
  padding: 3px;
  border-radius: 10px;
  background: #f1f5f9;
}

.composer-mode button {
  border: 0;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  padding: 5px 10px;
  border-radius: 8px;
  cursor: pointer;
}

.composer-mode button.active {
  background: #fff;
  color: #0f172a;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.transfer-hint {
  margin: 0 0 12px;
  font-size: 13px;
  color: var(--desk-muted);
  line-height: 1.5;
}

.composer textarea {
  width: 100%;
  resize: none;
  border: 1px solid #dbe3ee;
  border-radius: 12px;
  padding: 10px 12px;
  font: inherit;
  font-size: 14px;
  line-height: 1.5;
  color: var(--desk-text);
  outline: none;
  background: #fbfcfe;
}

.composer textarea:focus {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.12);
  background: #fff;
}

.composer-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-top: 10px;
}

.composer-bar .hint,
.composer-locked {
  font-size: 12px;
  color: var(--desk-muted);
}

.composer-locked {
  padding: 14px 4px;
  text-align: center;
}

.chat-empty {
  flex: 1;
  display: grid;
  place-items: center;
  padding: 24px;
}

.chat-empty__card {
  text-align: center;
  max-width: 360px;
}

.chat-empty__card h2 {
  margin: 0 0 8px;
  font-size: 18px;
  color: var(--desk-text);
}

.chat-empty__card p {
  margin: 0;
  color: var(--desk-muted);
  font-size: 13px;
  line-height: 1.6;
}

@media (max-width: 960px) {
  .desk-body {
    grid-template-columns: 1fr;
    grid-template-rows: 42vh minmax(0, 1fr);
  }

  .handoff {
    grid-template-columns: 1fr;
  }

  .inbox {
    border-right: 0;
    border-bottom: 1px solid var(--desk-border);
  }
}
</style>
