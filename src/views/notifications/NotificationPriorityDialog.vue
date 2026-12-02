<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { AlertTriangle, ArrowRight, Check } from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useNotificationStore } from '@/stores/notifications'
import { toUserFacingError } from '@/utils/backendError'

const POLL_INTERVAL_MS = 60_000

const auth = useAuthStore()
const store = useNotificationStore()
const router = useRouter()

const acknowledging = ref(false)
const actionError = ref('')
const isPageVisible = ref(document.visibilityState === 'visible')
let pollTimer: number | null = null

const current = computed(
  () => store.items.find((item) => item.priority === 'HIGH' && !item.read) ?? null,
)
const highPriorityUnreadCount = computed(
  () => store.items.filter((item) => item.priority === 'HIGH' && !item.read).length,
)
const isDialogOpen = computed(() => current.value !== null && isPageVisible.value)

function loadNotifications(force = false) {
  const userId = auth.user?.id
  if (!auth.isLoggedIn || !userId) return
  void store.load(userId, force).catch(() => undefined)
}

function syncPageVisibility() {
  isPageVisible.value = document.visibilityState === 'visible'
  if (isPageVisible.value && !acknowledging.value) {
    loadNotifications(true)
  }
}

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

async function acknowledge(openCenter: boolean) {
  const item = current.value
  if (!item || acknowledging.value) return

  acknowledging.value = true
  actionError.value = ''
  try {
    await store.markRead(item.id)
    if (openCenter) {
      await router.push({ path: '/notifications', query: { id: String(item.id) } })
    }
  } catch (cause) {
    actionError.value = toUserFacingError(cause, '确认通知失败，请检查网络后重试')
  } finally {
    acknowledging.value = false
  }
}

watch(
  () => auth.user?.id,
  (userId) => {
    actionError.value = ''
    if (userId && auth.isLoggedIn) loadNotifications(true)
    else store.reset()
  },
  { immediate: true },
)

watch(current, () => {
  actionError.value = ''
})

onMounted(() => {
  pollTimer = window.setInterval(() => {
    if (document.visibilityState === 'visible' && !acknowledging.value) {
      loadNotifications(true)
    }
  }, POLL_INTERVAL_MS)
  document.addEventListener('visibilitychange', syncPageVisibility)
  window.addEventListener('focus', syncPageVisibility)
})

onBeforeUnmount(() => {
  if (pollTimer !== null) window.clearInterval(pollTimer)
  document.removeEventListener('visibilitychange', syncPageVisibility)
  window.removeEventListener('focus', syncPageVisibility)
})
</script>

<template>
  <Teleport to="body">
    <div
      v-if="isDialogOpen && current"
      class="priority-notification"
      role="dialog"
      aria-modal="true"
      aria-labelledby="priority-notification-title"
    >
      <section class="priority-dialog__panel">
        <header class="priority-dialog__header">
          <span class="priority-dialog__icon" aria-hidden="true">
            <AlertTriangle :size="22" :stroke-width="2" />
          </span>
          <div>
            <span class="priority-dialog__eyebrow">高优先级通知</span>
            <h2 id="priority-notification-title">请及时查看</h2>
          </div>
        </header>

        <div class="priority-dialog__body">
          <h3 :id="`notification-title-${current.id}`">{{ current.title }}</h3>
          <p class="priority-dialog__content">{{ current.content }}</p>
          <div class="priority-dialog__meta">
            <time :datetime="current.publishedAt || undefined">
              {{ formatTime(current.publishedAt) }}
            </time>
            <span v-if="highPriorityUnreadCount > 1">
              确认后继续显示下一条（共 {{ highPriorityUnreadCount }} 条）
            </span>
          </div>
          <p v-if="actionError" class="priority-dialog__error" role="alert">
            {{ actionError }}
          </p>
        </div>

        <footer class="priority-dialog__footer">
          <div class="priority-dialog__actions">
            <el-button :disabled="acknowledging" @click="acknowledge(true)">
              查看通知中心
              <ArrowRight v-if="!acknowledging" :size="15" />
            </el-button>
            <el-button type="danger" :loading="acknowledging" @click="acknowledge(false)">
              <Check v-if="!acknowledging" :size="15" />
              我知道了
            </el-button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.priority-notification {
  position: fixed;
  z-index: 3000;
  inset: 0;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 12vh 14px 20px;
  background: rgb(15 23 42 / 46%);
}

.priority-dialog__panel {
  width: min(560px, calc(100vw - 28px));
  overflow: hidden;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 24px 64px rgb(15 23 42 / 24%);
}

.priority-dialog__header {
  padding: 20px 22px 15px;
  border-bottom: 1px solid #f1f5f9;
  display: flex;
  align-items: center;
  gap: 12px;
  text-align: left;
}

.priority-dialog__icon {
  display: inline-flex;
  width: 42px;
  height: 42px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid #fed7aa;
  border-radius: 8px;
  background: #fff7ed;
  color: #dc2626;
}

.priority-dialog__eyebrow {
  display: block;
  margin-bottom: 2px;
  color: #c2410c;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0;
}

.priority-dialog__header h2 {
  margin: 0;
  color: #111827;
  font-size: 18px;
  font-weight: 700;
  line-height: 1.35;
}

.priority-dialog__body {
  padding: 20px 22px 18px;
}

.priority-dialog__body h3 {
  margin: 0 0 10px;
  color: #1f2937;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.priority-dialog__content {
  max-height: min(42vh, 360px);
  overflow-y: auto;
  color: #475569;
  font-size: 13px;
  line-height: 1.8;
  overflow-wrap: anywhere;
  white-space: pre-wrap;
}

.priority-dialog__meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 6px 14px;
  margin-top: 16px;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.5;
}

.priority-dialog__error {
  margin-top: 12px;
  padding: 8px 10px;
  border: 1px solid #fecaca;
  border-radius: 6px;
  background: #fff7f7;
  color: #b91c1c;
  font-size: 12px;
  line-height: 1.55;
}

.priority-dialog__actions {
  display: flex;
  justify-content: flex-end;
  gap: 9px;
}

.priority-dialog__footer {
  padding: 14px 22px 18px;
  border-top: 1px solid #f1f5f9;
}

.priority-dialog__actions :deep(.el-button span) {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.priority-dialog__actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

@media (max-width: 520px) {
  .priority-notification {
    padding-top: 8vh;
  }

  .priority-dialog__header {
    padding: 17px 16px 13px;
  }

  .priority-dialog__body {
    padding: 17px 16px 14px;
  }

  .priority-dialog__footer {
    padding: 12px 16px 16px;
  }

  .priority-dialog__content {
    max-height: 38vh;
  }

  .priority-dialog__actions {
    flex-direction: column-reverse;
  }

  .priority-dialog__actions :deep(.el-button) {
    width: 100%;
    margin-left: 0;
  }
}
</style>
