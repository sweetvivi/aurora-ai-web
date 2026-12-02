import { requestJson } from '@/api/backend'

export interface UserRedemptionOptions {
  commonAmounts: number[]
}

export interface UserRedemptionResult {
  quota: number
  amountCny: number
  maskedCode: string
  redeemedAt: string
}

export function fetchUserRedemptionOptions(): Promise<UserRedemptionOptions> {
  return requestJson<UserRedemptionOptions>('/redemptions/options')
}

/**
 * 兑换兑换码。
 *
 * 后端以「用户本人身份」登录 New API 完成兑换，而这份登录用密码只保存在服务端内存里。
 * 服务重启（或内存条目过期）后它会丢失，此时接口返回 **428**，表示「补一个密码就能继续」，
 * 不应被当成登录失效或稍后重试。带上 `password` 重试同一请求即可，验证通过后密码会写回内存，
 * 之后同一会话内不再需要重复输入。
 */
export function redeemUserCode(code: string, password?: string): Promise<UserRedemptionResult> {
  const payload: { code: string; password?: string } = { code: code.trim() }
  if (password) payload.password = password
  return requestJson<UserRedemptionResult>('/redemptions/redeem', {
    method: 'POST',
    body: JSON.stringify(payload),
    // 兑换页自己就地展开密码面板，不需要全局弹窗再拦一次。
    promptForSessionPassword: false,
  })
}
