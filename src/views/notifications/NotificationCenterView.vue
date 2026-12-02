<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  Bell,
  CheckCheck,
  ChevronDown,
  Inbox,
  LoaderCircle,
  RefreshCw,
} from 'lucide-vue-next'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notifications'
import { useLoginGate } from '@/composables/useLoginGate'
import { toUserFacingError } from '@/utils/backendError'
import type { UserNotification } from '@/api/notification'

type NotificationFilter = 'all' | 'unread'

const auth = useAuthStore()
const store = useNotificationStore()
const { requireLogin } = useLoginGate()
const route = useRoute()

const filter = ref<NotificationFilter>('all')
const expandedIds = ref(new Set<number>())
const preservedUnreadIds = ref(new Set<number>())
const markingAll = ref(false)
const actionError = ref('')

const visibleItems = computed(() =>
  store.items.filter(
    (item) => filter.value === 'all' || !item.read || preservedUnreadIds.value.has(item.id),
  ),
)

const unreadSummary = computed(() =>
  store.unreadCount > 0 ? `${store.unreadCount} 条未读消息` : '所有消息均已知读',
)

function formatTime(value: string | null) {
  if (!value) return ''
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return value.replace('T', ' ').slice(0, 16)
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(timestamp)
    .replaceAll('/', '-')
}

function isExpanded(id: number) {
  return expandedIds.value.has(id)
}

async function markItemRead(item: UserNotification) {
  if (item.read) return
  preservedUnreadIds.value.add(item.id)
  try {
    await store.markRead(item.id)
  } catch (cause) {
    actionError.value = toUserFacingError(cause, '标记已读失败，请稍后重试')
  }
}

async function toggleNotification(item: UserNotification) {
  if (!requireLogin()) return
  actionError.value = ''
  if (isExpanded(item.id)) {
    expandedIds.value.delete(item.id)
    return
  }
  expandedIds.value.add(item.id)
  await markItemRead(item)
}

async function markAllRead() {
  if (!requireLogin()) return
  if (markingAll.value || store.unreadCount === 0) return
  markingAll.value = true
  actionError.value = ''
  try {
    await store.markAllRead()
  } catch (cause) {
    actionError.value = toUserFacingError(cause, '全部标为已读失败，请稍后重试')
  } finally {
    markingAll.value = false
  }
}

async function loadNotifications(force = false) {
  const userId = auth.user?.id
  if (!userId || !auth.isLoggedIn) return
  actionError.value = ''
  try {
    await store.load(userId, force)
    await revealRouteNotification()
  } catch {
    /* store.error renders the retry state */
  }
}

function refreshNotifications() {
  if (!requireLogin()) return
  void loadNotifications(true)
}

async function revealRouteNotification() {
  const id = Number(route.query.id)
  if (!Number.isFinite(id) || id <= 0) return
  const item = store.items.find((entry) => entry.id === id)
  if (!item) return

  preservedUnreadIds.value.add(item.id)
  expandedIds.value.add(item.id)
  await markItemRead(item)
  await nextTick()
  document
    .querySelector<HTMLElement>(`[data-notification-id="${item.id}"]`)
    ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

watch(
  () => auth.user?.id,
  (userId) => {
    expandedIds.value.clear()
    preservedUnreadIds.value.clear()
    if (userId) void loadNotifications(true)
    else store.reset()
  },
  { immediate: true },
)

watch(
  () => route.query.id,
  () => {
    if (auth.isLoggedIn) void revealRouteNotification()
  },
)

onMounted(() => {
  if (store.loadedUserId !== auth.user?.id) void loadNotifications()
})
</script>

<template>
  <div class="notification-page">
    <AppTopBar />

    <main class="notification-page__body">
      <div class="notification-wrap">
        <header class="notification-hero">
          <div class="notification-hero__icon" aria-hidden="true">
            <Bell :size="22" :stroke-width="1.9" />
          </div>
          <div class="notification-hero__copy">
            <h1>消息通知</h1>
            <p>{{ unreadSummary }}</p>
          </div>
          <el-button
            class="notification-read-all"
            :loading="markingAll"
            :disabled="store.unreadCount === 0"
            @click="markAllRead"
          >
            <CheckCheck v-if="!markingAll" :size="15" />
            全部已读
          </el-button>
        </header>

        <div class="notification-toolbar">
          <div class="notification-tabs" role="tablist" aria-label="通知筛选">
            <button
              type="button"
              role="tab"
              :aria-selected="filter === 'all'"
              :class="{ active: filter === 'all' }"
              @click="filter = 'all'"
            >
              全部
              <span>{{ store.items.length }}</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="filter === 'unread'"
              :class="{ active: filter === 'unread' }"
              @click="filter = 'unread'"
            >
              未读
              <span>{{ store.unreadCount }}</span>
            </button>
          </div>
          <button
            class="notification-refresh"
            type="button"
            title="刷新通知"
            aria-label="刷新通知"
            :disabled="store.loading"
            @click="refreshNotifications"
          >
            <RefreshCw :class="{ 'is-spinning': store.loading }" :size="16" />
          </button>
        </div>

        <div v-if="actionError" class="notification-inline-error" role="alert">
          {{ actionError }}
        </div>

        <section v-if="store.loading && store.items.length === 0" class="notification-feedback">
          <LoaderCircle class="is-spinning" :size="22" />
          <strong>正在加载通知</strong>
          <span>请稍候</span>
        </section>

        <section v-else-if="store.error && store.items.length === 0" class="notification-feedback">
          <Bell :size="24" />
          <strong>通知加载失败</strong>
          <span>{{ store.error }}</span>
          <el-button @click="refreshNotifications">重新加载</el-button>
        </section>

        <section v-else-if="visibleItems.length === 0" class="notification-feedback">
          <Inbox :size="26" />
          <strong>{{ filter === 'unread' ? '没有未读通知' : '暂无通知' }}</strong>
          <span>{{ filter === 'unread' ? '新消息会在这里提醒你' : '管理员发布消息后会显示在这里' }}</span>
        </section>

        <section v-else class="notification-list">
          <article
            v-for="item in visibleItems"
            :key="item.id"
            class="notification-item"
            :class="{
              'is-unread': !item.read,
              'is-high': item.priority === 'HIGH',
              'is-expanded': isExpanded(item.id),
            }"
            :data-notification-id="item.id"
          >
            <button
              class="notification-item__summary"
              type="button"
              :aria-expanded="isExpanded(item.id)"
              @click="toggleNotification(item)"
            >
              <span class="notification-item__status" aria-hidden="true"></span>
              <span class="notification-item__main">
                <span class="notification-item__heading">
                  <span class="notification-item__title">{{ item.title }}</span>
                  <span v-if="item.priority === 'HIGH'" class="notification-item__priority">
                    重要
                  </span>
                </span>
                <span class="notification-item__preview">{{ item.content }}</span>
              </span>
              <time class="notification-item__time" :datetime="item.publishedAt || undefined">
                {{ formatTime(item.publishedAt) }}
              </time>
              <ChevronDown
                class="notification-item__chevron"
                :class="{ 'is-open': isExpanded(item.id) }"
                :size="17"
              />
            </button>
            <div v-if="isExpanded(item.id)" class="notification-item__detail">
              <p>{{ item.content }}</p>
              <span>发布于 {{ formatTime(item.publishedAt) }}</span>
            </div>
          </article>
        </section>

        <p class="notification-foot">最多展示最近 100 条已发布通知，已读状态与当前账号绑定。</p>
      </div>
    </main>
  </div>
</template>

<style scoped>
.notification-page {
  display: flex;
  min-height: 100%;
  flex-direction: column;
  background: #f6f7f9;
  color: #1f2937;
}

.notification-page__body {
  flex: 1;
  padding: 30px 24px 44px;
}

.notification-wrap {
  width: min(900px, 100%);
  margin: 0 auto;
}

.notification-hero {
  display: flex;
  align-items: center;
  gap: 13px;
  margin-bottom: 20px;
}

.notification-hero__icon {
  display: inline-flex;
  width: 42px;
  height: 42px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid #dbe6f5;
  border-radius: 8px;
  background: #edf4ff;
  color: #2563eb;
}

.notification-hero__copy {
  min-width: 0;
}

.notification-hero__copy h1 {
  color: #111827;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.3;
}

.notification-hero__copy p {
  margin-top: 3px;
  color: #8a94a3;
  font-size: 12.5px;
  line-height: 1.5;
}

.notification-read-all {
  margin-left: auto;
  flex: none;
}

.notification-read-all :deep(span) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.notification-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 48px;
  padding: 6px 8px;
  border: 1px solid #e7eaf0;
  border-radius: 8px 8px 0 0;
  background: #fff;
}

.notification-tabs {
  display: inline-flex;
  gap: 3px;
}

.notification-tabs button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font-size: 12.5px;
}

.notification-tabs button:hover {
  background: #f7f9fc;
  color: #334155;
}

.notification-tabs button.active {
  background: #edf4ff;
  color: #1d4ed8;
  font-weight: 600;
}

.notification-tabs span {
  min-width: 17px;
  padding: 1px 4px;
  border-radius: 999px;
  background: rgba(100, 116, 139, 0.1);
  font-size: 10px;
  line-height: 1.5;
  text-align: center;
}

.notification-tabs button.active span {
  background: rgba(37, 99, 235, 0.12);
}

.notification-refresh {
  display: inline-flex;
  width: 32px;
  height: 32px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
}

.notification-refresh:hover {
  background: #f5f7fa;
  color: #2563eb;
}

.notification-refresh:disabled {
  opacity: 0.55;
}

.notification-inline-error {
  padding: 9px 13px;
  border: 1px solid #fecaca;
  border-top: 0;
  background: #fff7f7;
  color: #b91c1c;
  font-size: 12px;
  line-height: 1.5;
}

.notification-list {
  overflow: hidden;
  border: 1px solid #e7eaf0;
  border-top: 0;
  border-radius: 0 0 8px 8px;
  background: #fff;
}

.notification-item + .notification-item {
  border-top: 1px solid #eef1f5;
}

.notification-item__summary {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto 18px;
  gap: 12px;
  align-items: center;
  width: 100%;
  min-height: 82px;
  padding: 15px 18px;
  border: 0;
  border-radius: 0;
  background: #fff;
  color: inherit;
  text-align: left;
}

.notification-item__summary:hover {
  background: #fbfcfe;
}

.notification-item.is-unread .notification-item__summary {
  background: #fbfdff;
}

.notification-item__status {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #d7dde6;
}

.notification-item.is-unread .notification-item__status {
  background: #2563eb;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.1);
}

.notification-item.is-unread.is-high .notification-item__status {
  background: #dc2626;
  box-shadow: 0 0 0 3px rgba(220, 38, 38, 0.1);
}

.notification-item__main {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 5px;
}

.notification-item__heading {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 7px;
}

.notification-item__title {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  color: #334155;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-item.is-unread .notification-item__title {
  color: #111827;
  font-weight: 650;
}

.notification-item__priority {
  flex: none;
  padding: 1px 6px;
  border: 1px solid #fecaca;
  border-radius: 4px;
  background: #fff1f2;
  color: #b91c1c;
  font-size: 10px;
  font-weight: 700;
  line-height: 1.55;
}

.notification-item__preview {
  overflow: hidden;
  color: #8993a2;
  font-size: 12px;
  line-height: 1.55;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-item__time {
  color: #9aa3af;
  font-size: 11px;
  line-height: 1.4;
  white-space: nowrap;
}

.notification-item__chevron {
  color: #aab3c0;
  transition: transform 0.16s ease;
}

.notification-item__chevron.is-open {
  transform: rotate(180deg);
}

.notification-item__detail {
  padding: 0 48px 20px 38px;
  background: #fbfcfe;
}

.notification-item__detail p {
  padding-top: 2px;
  color: #475569;
  font-size: 13px;
  line-height: 1.8;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.notification-item__detail > span {
  display: block;
  margin-top: 13px;
  color: #9aa3af;
  font-size: 11px;
}

.notification-feedback {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 9px;
  border: 1px solid #e7eaf0;
  border-top: 0;
  border-radius: 0 0 8px 8px;
  background: #fff;
  color: #94a3b8;
}

.notification-feedback strong {
  color: #475569;
  font-size: 14px;
  font-weight: 600;
}

.notification-feedback span {
  max-width: 460px;
  padding: 0 20px;
  font-size: 12px;
  line-height: 1.6;
  text-align: center;
}

.notification-feedback .el-button {
  margin-top: 4px;
}

.notification-foot {
  margin-top: 13px;
  color: #9aa3af;
  font-size: 11px;
  line-height: 1.6;
  text-align: center;
}

.is-spinning {
  animation: notification-spin 0.9s linear infinite;
}

@keyframes notification-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .notification-page__body {
    padding: 20px 12px 32px;
  }

  .notification-hero {
    align-items: flex-start;
    gap: 10px;
  }

  .notification-hero__icon {
    width: 38px;
    height: 38px;
  }

  .notification-hero__copy h1 {
    font-size: 19px;
  }

  .notification-read-all {
    height: 32px;
    padding: 0 9px;
    font-size: 12px;
  }

  .notification-item__summary {
    grid-template-columns: 7px minmax(0, 1fr) 16px;
    gap: 9px;
    min-height: 76px;
    padding: 13px 12px;
  }

  .notification-item__time {
    display: none;
  }

  .notification-item__detail {
    padding: 0 32px 18px 28px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .notification-item__chevron,
  .is-spinning {
    animation: none;
    transition: none;
  }
}
</style>
