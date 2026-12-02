<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Bell, CheckCheck, ChevronRight, Inbox, LoaderCircle } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notifications'
import type { UserNotification } from '@/api/notification'

const auth = useAuthStore()
const store = useNotificationStore()
const router = useRouter()
const route = useRoute()

const panelOpen = ref(false)
const markingAll = ref(false)
let openTimer: ReturnType<typeof setTimeout> | null = null
let closeTimer: ReturnType<typeof setTimeout> | null = null

const unreadText = computed(() => (store.unreadCount > 99 ? '99+' : String(store.unreadCount)))
const previewItems = computed(() => store.items.slice(0, 4))

function clearTimers() {
  if (openTimer) clearTimeout(openTimer)
  if (closeTimer) clearTimeout(closeTimer)
  openTimer = null
  closeTimer = null
}

function loadForCurrentUser(force = false) {
  const userId = auth.user?.id
  if (!auth.isLoggedIn || !userId) return
  void store.load(userId, force).catch(() => undefined)
}

function openPanelNow() {
  clearTimers()
  if (!auth.isLoggedIn) return
  panelOpen.value = true
  loadForCurrentUser()
}

function scheduleOpen() {
  clearTimers()
  if (!auth.isLoggedIn) return
  openTimer = setTimeout(openPanelNow, 120)
}

function scheduleClose(delay = 180) {
  if (openTimer) clearTimeout(openTimer)
  openTimer = null
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = setTimeout(() => {
    panelOpen.value = false
  }, delay)
}

function openCenter() {
  panelOpen.value = false
  void router.push('/notifications')
}

function openNotification(item: UserNotification) {
  panelOpen.value = false
  void router.push({ path: '/notifications', query: { id: String(item.id) } })
}

async function markAllRead() {
  if (markingAll.value || store.unreadCount === 0) return
  markingAll.value = true
  try {
    await store.markAllRead()
  } catch {
    /* The detail page provides the actionable retry state. */
  } finally {
    markingAll.value = false
  }
}

function formatPreviewTime(value: string | null) {
  if (!value) return ''
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return ''
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'numeric',
    day: 'numeric',
  }).format(timestamp)
}

watch(
  () => auth.user?.id,
  (userId) => {
    panelOpen.value = false
    if (userId && auth.isLoggedIn) loadForCurrentUser()
    else store.reset()
  },
  { immediate: true },
)

watch(
  () => route.fullPath,
  () => {
    panelOpen.value = false
    clearTimers()
  },
)

onBeforeUnmount(clearTimers)
</script>

<template>
  <div
    class="notification-control"
    @mouseenter="scheduleOpen"
    @mouseleave="scheduleClose()"
  >
    <button
      class="icon-btn notification-trigger"
      type="button"
      title="消息通知"
      aria-label="消息通知"
      aria-haspopup="dialog"
      :aria-expanded="panelOpen"
      @click="openCenter"
      @focus="openPanelNow"
      @blur="scheduleClose(140)"
      @keydown.esc="panelOpen = false"
    >
      <Bell :size="18" :stroke-width="1.9" />
      <span v-if="store.unreadCount > 0" class="notification-badge" aria-hidden="true">
        {{ unreadText }}
      </span>
      <span v-if="store.unreadCount > 0" class="sr-only">
        {{ store.unreadCount }} 条未读通知
      </span>
    </button>

    <transition name="notification-pop">
      <section
        v-if="panelOpen"
        class="notification-panel"
        role="dialog"
        aria-label="最近通知"
        @mouseenter="clearTimers"
        @mouseleave="scheduleClose()"
      >
        <header class="notification-panel__head">
          <div>
            <strong>消息通知</strong>
            <span v-if="store.unreadCount > 0">{{ store.unreadCount }} 条未读</span>
            <span v-else>全部已读</span>
          </div>
          <button
            v-if="store.unreadCount > 0"
            class="notification-panel__mark"
            type="button"
            :disabled="markingAll"
            title="全部标为已读"
            aria-label="全部标为已读"
            @click="markAllRead"
          >
            <LoaderCircle v-if="markingAll" class="is-spinning" :size="15" />
            <CheckCheck v-else :size="16" />
          </button>
        </header>

        <div v-if="store.loading && previewItems.length === 0" class="notification-state">
          <LoaderCircle class="is-spinning" :size="18" />
          <span>正在加载通知</span>
        </div>
        <div v-else-if="store.error && previewItems.length === 0" class="notification-state">
          <Bell :size="20" />
          <span>暂时无法加载通知</span>
          <button type="button" @click="loadForCurrentUser(true)">重试</button>
        </div>
        <div v-else-if="previewItems.length === 0" class="notification-state">
          <Inbox :size="22" />
          <span>暂无通知</span>
        </div>
        <div v-else class="notification-list">
          <button
            v-for="item in previewItems"
            :key="item.id"
            class="notification-row"
            :class="{ 'is-unread': !item.read, 'is-high': item.priority === 'HIGH' }"
            type="button"
            @click="openNotification(item)"
          >
            <span class="notification-row__dot" aria-hidden="true"></span>
            <span class="notification-row__body">
              <span class="notification-row__heading">
                <span class="notification-row__title">{{ item.title }}</span>
                <span v-if="item.priority === 'HIGH'" class="notification-row__priority">
                  重要
                </span>
              </span>
              <span class="notification-row__content">{{ item.content }}</span>
              <span class="notification-row__time">{{ formatPreviewTime(item.publishedAt) }}</span>
            </span>
            <ChevronRight class="notification-row__arrow" :size="15" />
          </button>
        </div>

        <button class="notification-panel__all" type="button" @click="openCenter">
          查看全部通知
          <ChevronRight :size="15" />
        </button>
      </section>
    </transition>
  </div>
</template>

<style scoped>
.notification-control {
  position: relative;
  display: inline-flex;
  flex: none;
}

.notification-trigger {
  border: 0;
}

.notification-badge {
  position: absolute;
  top: 1px;
  right: -3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 17px;
  height: 17px;
  padding: 0 4px;
  border: 2px solid var(--main-bg, #fff);
  border-radius: 999px;
  background: #ef4444;
  color: #fff;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0;
}

.notification-panel {
  position: absolute;
  top: calc(100% + 10px);
  right: 0;
  z-index: 120;
  width: min(380px, calc(100vw - 24px));
  overflow: hidden;
  border: 1px solid var(--panel-border, #e5e7eb);
  border-radius: 10px;
  background: var(--panel-bg, #fff);
  box-shadow: var(--panel-shadow, 0 18px 48px rgba(15, 23, 42, 0.16));
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
}

.notification-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 52px;
  padding: 10px 14px;
  border-bottom: 1px solid var(--line, #f0f2f5);
}

.notification-panel__head > div {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.notification-panel__head strong {
  color: var(--ink, #111827);
  font-size: 14px;
  font-weight: 650;
}

.notification-panel__head span {
  color: var(--ink-3, #94a3b8);
  font-size: 11px;
  white-space: nowrap;
}

.notification-panel__mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-3, #64748b);
}

.notification-panel__mark:hover {
  background: var(--hover, #f1f5f9);
  color: var(--blue, #2563eb);
}

.notification-panel__mark:disabled {
  opacity: 0.55;
}

.notification-list {
  max-height: min(376px, calc(100vh - 190px));
  overflow-y: auto;
}

.notification-row {
  display: grid;
  grid-template-columns: 7px minmax(0, 1fr) 16px;
  gap: 9px;
  align-items: start;
  width: 100%;
  padding: 12px 14px;
  border: 0;
  border-bottom: 1px solid var(--line, #f4f5f7);
  border-radius: 0;
  background: transparent;
  text-align: left;
  color: inherit;
}

.notification-row:hover {
  background: var(--hover, #f8fafc);
}

.notification-row__dot {
  width: 6px;
  height: 6px;
  margin-top: 6px;
  border-radius: 50%;
  background: transparent;
}

.notification-row.is-unread .notification-row__dot {
  background: var(--blue, #2563eb);
}

.notification-row.is-unread.is-high .notification-row__dot {
  background: #dc2626;
}

.notification-row__body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.notification-row__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}

.notification-row__title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: var(--ink-2, #334155);
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-row.is-unread .notification-row__title {
  color: var(--ink, #111827);
  font-weight: 650;
}

.notification-row__priority {
  flex: none;
  padding: 1px 5px;
  border: 1px solid var(--danger-soft-border, #fecaca);
  border-radius: 4px;
  background: var(--danger-soft-bg, #fff1f2);
  color: var(--danger-soft-fg, #b91c1c);
  font-size: 9.5px;
  font-weight: 700;
  line-height: 1.5;
}

.notification-row__content {
  display: -webkit-box;
  overflow: hidden;
  color: var(--ink-3, #7b8494);
  font-size: 11.5px;
  line-height: 1.5;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.notification-row__time {
  color: var(--ink-3, #a0a8b5);
  font-size: 10.5px;
  line-height: 1.4;
  opacity: 0.85;
}

.notification-row__arrow {
  margin-top: 8px;
  color: var(--ink-3, #cbd5e1);
}

.notification-state {
  display: flex;
  min-height: 132px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--ink-3, #94a3b8);
  font-size: 12px;
}

.notification-state button {
  padding: 4px 10px;
  border: 1px solid var(--line-2, #dbe3ee);
  border-radius: 5px;
  background: var(--surface, #fff);
  color: var(--blue, #2563eb);
  font-size: 11px;
}

.notification-panel__all {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  height: 42px;
  border: 0;
  border-top: 1px solid var(--line, #f0f2f5);
  border-radius: 0;
  background: transparent;
  color: var(--blue, #2563eb);
  font-size: 12px;
  font-weight: 500;
}

.notification-panel__all:hover {
  background: var(--hover, #f8fafc);
}

.is-spinning {
  animation: notification-spin 0.9s linear infinite;
}

.notification-pop-enter-active,
.notification-pop-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.14s ease;
}

.notification-pop-enter-from,
.notification-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@keyframes notification-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 480px) {
  .notification-panel {
    position: fixed;
    top: calc(var(--nav-h, 56px) + 8px);
    right: 10px;
    left: 10px;
    width: auto;
  }
}

@media (prefers-reduced-motion: reduce) {
  .notification-pop-enter-active,
  .notification-pop-leave-active,
  .is-spinning {
    animation: none;
    transition: none;
  }
}
</style>
