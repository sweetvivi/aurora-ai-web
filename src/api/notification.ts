import { requestJson } from '@/api/backend'

export type NotificationPriority = 'NORMAL' | 'HIGH'

export interface UserNotification {
  id: number
  title: string
  content: string
  priority: NotificationPriority
  publishedAt: string | null
  read: boolean
}

export interface NotificationUnreadCount {
  unreadCount: number
}

export interface NotificationReadAllResult {
  markedRead: number
}

export function fetchNotifications(limit = 50): Promise<UserNotification[]> {
  return requestJson<UserNotification[]>(`/notifications?limit=${limit}`, {
    redirectOnUnauthorized: false,
  })
}

export function fetchNotificationUnreadCount(): Promise<NotificationUnreadCount> {
  return requestJson<NotificationUnreadCount>('/notifications/unread-count', {
    redirectOnUnauthorized: false,
  })
}

export function markNotificationRead(id: number): Promise<void> {
  return requestJson<void>(`/notifications/${id}/read`, { method: 'POST' })
}

export function markAllNotificationsRead(): Promise<NotificationReadAllResult> {
  return requestJson<NotificationReadAllResult>('/notifications/read-all', { method: 'POST' })
}
