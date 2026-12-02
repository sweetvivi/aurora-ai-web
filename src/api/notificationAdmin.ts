import { adminRequest } from '@/api/adminHttp'
import type { NotificationPriority } from '@/api/notification'

export type AdminNotificationStatus = 'DRAFT' | 'PUBLISHED'

export interface AdminNotification {
  id: number
  title: string
  content: string
  priority: NotificationPriority
  status: AdminNotificationStatus
  siteId: number | null
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface AdminNotificationRequest {
  title: string
  content: string
  priority: NotificationPriority
  status: AdminNotificationStatus
  siteId: number | null
}

export interface AdminNotificationQuery {
  status?: AdminNotificationStatus
  siteId?: number
  keyword?: string
}

export function fetchAdminNotifications(
  query: AdminNotificationQuery = {},
): Promise<AdminNotification[]> {
  const search = new URLSearchParams()
  if (query.status) search.set('status', query.status)
  if (query.siteId !== undefined) search.set('siteId', String(query.siteId))
  if (query.keyword?.trim()) search.set('keyword', query.keyword.trim())
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return adminRequest<AdminNotification[]>(`/notifications${suffix}`)
}

export function createAdminNotification(
  payload: AdminNotificationRequest,
): Promise<AdminNotification> {
  return adminRequest<AdminNotification>('/notifications', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function updateAdminNotification(
  id: number,
  payload: AdminNotificationRequest,
): Promise<AdminNotification> {
  return adminRequest<AdminNotification>(`/notifications/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export function updateAdminNotificationStatus(
  id: number,
  status: AdminNotificationStatus,
): Promise<AdminNotification> {
  return adminRequest<AdminNotification>(`/notifications/${id}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}

export function deleteAdminNotification(id: number): Promise<void> {
  return adminRequest<void>(`/notifications/${id}`, { method: 'DELETE' })
}
