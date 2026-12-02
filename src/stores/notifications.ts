import { defineStore } from 'pinia'
import { ref } from 'vue'
import {
  fetchNotificationUnreadCount,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type UserNotification,
} from '@/api/notification'
import { toUserMessage } from '@/utils/backendError'

export const useNotificationStore = defineStore('notifications', () => {
  const items = ref<UserNotification[]>([])
  const unreadCount = ref(0)
  const loading = ref(false)
  const loadedUserId = ref<number | null>(null)
  const error = ref('')

  let activeRequest: Promise<void> | null = null
  let activeUserId: number | null = null
  let generation = 0

  async function load(userId: number | null, force = false) {
    if (!userId) {
      reset()
      return
    }
    if (!force && loadedUserId.value === userId) return
    if (activeRequest && activeUserId === userId) return activeRequest

    const requestGeneration = generation
    activeUserId = userId
    loading.value = true
    error.value = ''

    activeRequest = (async () => {
      try {
        const [list, count] = await Promise.all([
          fetchNotifications(100),
          fetchNotificationUnreadCount(),
        ])
        if (requestGeneration !== generation) return
        items.value = list
        unreadCount.value = Math.max(0, count.unreadCount)
        loadedUserId.value = userId
      } catch (cause) {
        if (requestGeneration !== generation) return
        error.value = toUserMessage(cause, 'load')
        throw cause
      } finally {
        if (requestGeneration === generation) loading.value = false
      }
    })()

    try {
      await activeRequest
    } finally {
      if (activeRequest) {
        activeRequest = null
        activeUserId = null
      }
    }
  }

  async function refreshUnreadCount() {
    try {
      const result = await fetchNotificationUnreadCount()
      unreadCount.value = Math.max(0, result.unreadCount)
    } catch {
      /* The bell must never block navigation or other page content. */
    }
  }

  async function markRead(id: number) {
    const item = items.value.find((entry) => entry.id === id)
    if (item?.read) return
    await markNotificationRead(id)
    if (item) item.read = true
    unreadCount.value = Math.max(0, unreadCount.value - 1)
  }

  async function markAllRead() {
    await markAllNotificationsRead()
    for (const item of items.value) item.read = true
    unreadCount.value = 0
  }

  function reset() {
    generation += 1
    items.value = []
    unreadCount.value = 0
    loading.value = false
    loadedUserId.value = null
    error.value = ''
    activeRequest = null
    activeUserId = null
  }

  return {
    items,
    unreadCount,
    loading,
    loadedUserId,
    error,
    load,
    refreshUnreadCount,
    markRead,
    markAllRead,
    reset,
  }
})
