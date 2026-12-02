import { adminRequest } from '@/api/adminHttp'
import type { FeedbackCategory } from '@/api/feedback'

/** 与后端 `FeedbackService.STATUSES` 一致：只有「待处理 / 已处理」两态。 */
export type AdminFeedbackStatus = 'NEW' | 'HANDLED'

export interface AdminFeedback {
  id: number
  /** 游客提交时为 null */
  userId: number | null
  /** 后端读时解析；游客或账号已不存在时是空串 */
  username: string
  category: FeedbackCategory
  content: string
  contact: string
  pageUrl: string
  source: string
  agentConversationId: number | null
  transcriptSnapshot: string
  status: AdminFeedbackStatus
  createdAt: string
}

export interface AdminFeedbackList {
  list: AdminFeedback[]
  /** 当前筛选命中的总条数 */
  total: number
  /** 全库待处理数量，不随筛选变化 */
  pendingCount: number
}

export interface AdminFeedbackQuery {
  status?: AdminFeedbackStatus
  category?: FeedbackCategory
  keyword?: string
  page?: number
  pageSize?: number
}

export function fetchAdminFeedback(query: AdminFeedbackQuery = {}): Promise<AdminFeedbackList> {
  const search = new URLSearchParams()
  if (query.status) search.set('status', query.status)
  if (query.category) search.set('category', query.category)
  if (query.keyword?.trim()) search.set('keyword', query.keyword.trim())
  if (query.page) search.set('page', String(query.page))
  if (query.pageSize) search.set('pageSize', String(query.pageSize))
  const suffix = search.toString() ? `?${search.toString()}` : ''
  return adminRequest<AdminFeedbackList>(`/feedback${suffix}`)
}

export function updateAdminFeedbackStatus(
  id: number,
  status: AdminFeedbackStatus,
): Promise<AdminFeedback> {
  return adminRequest<AdminFeedback>(`/feedback/${id}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}

export function deleteAdminFeedback(id: number): Promise<void> {
  return adminRequest<void>(`/feedback/${id}`, { method: 'DELETE' })
}
