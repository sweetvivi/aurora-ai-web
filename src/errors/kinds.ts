/**
 * 错误分类：全站唯一的「事实」枚举。
 *
 * <p>分类依据是**用户下一步能做什么**，不是错误的技术类型。「网关超时」对用户没有意义，
 * 「等 30 秒再试」才有。所以这里没有 TIMEOUT / GATEWAY / PARSE 这类技术分类。</p>
 *
 * <p>本文件不产出任何中文。文案在 `catalog.ts`，两者刻意隔离：归因错了只影响分类，
 * 不会污染措辞；改措辞也不影响任何判定。</p>
 */

export const ErrorKind = {
  /** 登录态失效，需要重新登录。 */
  AUTH_EXPIRED: 'AUTH_EXPIRED',
  /** 403：身份有效但没权限，重登也没用。 */
  FORBIDDEN: 'FORBIDDEN',
  /** 428：需要确认账号密码。 */
  CONFIRM_PASSWORD: 'CONFIRM_PASSWORD',
  /** 402 / 额度不足：需要充值。 */
  RECHARGE: 'RECHARGE',
  /** 429：需要等待，带 retryAfter 秒数。 */
  RATE_LIMITED: 'RATE_LIMITED',
  /** 400 / 422 参数校验失败：需要改输入。 */
  INVALID_INPUT: 'INVALID_INPUT',
  /** 内容审核拦截：需要改提示词或换图。 */
  CONTENT_BLOCKED: 'CONTENT_BLOCKED',
  /** 上游失败：超时、5xx、没出产物、模型不可用。 */
  UPSTREAM_FAILED: 'UPSTREAM_FAILED',
  /**
   * 请求根本没到服务器：断网、DNS 失败、连接被重置、本地请求超时。
   *
   * <p>与 {@link UPSTREAM_FAILED} 分开，是因为用户该做的事完全不同：上游失败是「等一会儿
   * 再试」，断网是「先看下网络」。混成一句「保存失败」会让用户在一个断网的页面上
   * 反复点重试，永远失败却不知道原因。</p>
   */
  NETWORK: 'NETWORK',
  /** 无法归因。 */
  UNKNOWN: 'UNKNOWN',
} as const

export type ErrorKind = (typeof ErrorKind)[keyof typeof ErrorKind]

/** 用户下一步该做什么。与 kind 分开，因为同一 kind 在不同上下文动作可能不同。 */
export const ErrorAction = {
  RELOGIN: 'RELOGIN',
  CONFIRM_PASSWORD: 'CONFIRM_PASSWORD',
  CONTACT_ADMIN: 'CONTACT_ADMIN',
  RECHARGE: 'RECHARGE',
  WAIT: 'WAIT',
  FIX_INPUT: 'FIX_INPUT',
  EDIT_PROMPT: 'EDIT_PROMPT',
  RETRY: 'RETRY',
  SWITCH_MODEL: 'SWITCH_MODEL',
  NONE: 'NONE',
} as const

export type ErrorAction = (typeof ErrorAction)[keyof typeof ErrorAction]

/** kind → 默认行为。个别场景（401 登录页、428 确认密码）由调用方覆盖。 */
export function actionOfKind(kind: ErrorKind): ErrorAction {
  switch (kind) {
    case ErrorKind.AUTH_EXPIRED:
      return ErrorAction.RELOGIN
    case ErrorKind.FORBIDDEN:
      return ErrorAction.CONTACT_ADMIN
    case ErrorKind.CONFIRM_PASSWORD:
      return ErrorAction.CONFIRM_PASSWORD
    case ErrorKind.RECHARGE:
      return ErrorAction.RECHARGE
    case ErrorKind.RATE_LIMITED:
      return ErrorAction.WAIT
    case ErrorKind.INVALID_INPUT:
      return ErrorAction.FIX_INPUT
    case ErrorKind.CONTENT_BLOCKED:
      return ErrorAction.EDIT_PROMPT
    case ErrorKind.UPSTREAM_FAILED:
      return ErrorAction.RETRY
    case ErrorKind.NETWORK:
      return ErrorAction.RETRY
    default:
      return ErrorAction.NONE
  }
}
