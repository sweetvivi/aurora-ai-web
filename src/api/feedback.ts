import { requestJson } from '@/api/backend'

/**
 * 反馈类型白名单。
 *
 * 与后端 `FeedbackService.CATEGORIES` 一一对应（大写）：后端会拒绝白名单以外的值，
 * 这样这一列才能被后续的后台页面直接筛选，而不是攒一堆拼写各异的字符串。
 */
export type FeedbackCategory = 'FEATURE' | 'BUG' | 'BILLING' | 'OTHER'

export interface FeedbackPayload {
  category: FeedbackCategory
  /** 10 ~ 2000 字，两端都会校验 */
  content: string
  /** 选填：邮箱 / QQ / 微信 */
  contact?: string
  /** 选填：提交时所在的页面，便于复现问题 */
  pageUrl?: string
}

export interface FeedbackReceipt {
  id: number
  createdAt: string
}

/**
 * 提交反馈。
 *
 * 反馈页允许游客使用，登录与否都能提交：带了令牌后端会顺带记下账号，没带就是游客留言。
 * `redirectOnUnauthorized: false` 是为了不让「令牌刚好过期」把正在写反馈的人直接弹去登录页
 * —— 页面自己会把错误显示在表单下方。
 */
export function submitFeedback(payload: FeedbackPayload): Promise<FeedbackReceipt> {
  return requestJson<FeedbackReceipt>('/feedback', {
    method: 'POST',
    body: JSON.stringify(payload),
    redirectOnUnauthorized: false,
  })
}
