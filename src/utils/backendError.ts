/**
 * 兼容层：旧调用点仍从这里导入，内部已全部委托给 `@/errors`。
 *
 * <p>新代码请直接用：
 * <pre>
 * import { describeError, toUserMessage } from '@/errors'
 * const message = toUserMessage(err, 'delete')
 * </pre>
 * 本文件里的 `toUserFacingError(raw, fallback)` 保留第二个参数是为了不改动 180+ 存量调用点，
 * 新写法不要再传文案。</p>
 */

import {
  ErrorKind,
  describeError,
  isContentModerationError,
  isInsufficientBalanceError,
  isModelUnavailableError,
  isReloginRequiredError,
  parseGatewayPayload,
  sceneFromFallback,
  toUserFacingChatError,
  CHAT_ERROR_GENERIC,
  CHAT_ERROR_MODEL_UNAVAILABLE,
  KIND_MESSAGE,
  MESSAGE_VARIANTS,
} from '@/errors'

/** 内容审核拦截的统一用户文案（图 / 视频 / 画布共用） */
export const CONTENT_MODERATION_MESSAGE = KIND_MESSAGE[ErrorKind.CONTENT_BLOCKED]
/** 502/503/504 等上游服务端错误的统一用户文案 */
export const SERVER_ERROR_MESSAGE = KIND_MESSAGE[ErrorKind.UPSTREAM_FAILED]
/** 模型不可用的统一用户文案 */
export const MODEL_UNAVAILABLE_MESSAGE = MESSAGE_VARIANTS.modelUnavailable
/** 余额 / 额度不足的统一用户文案 */
export const INSUFFICIENT_BALANCE_MESSAGE = KIND_MESSAGE[ErrorKind.RECHARGE]
/** 「登录态有效、但缺身份凭证」类错误的统一用户文案。 */
export const RELOGIN_REQUIRED_MESSAGE = '登录状态需要重新验证：请退出账号重新登录后再兑换'

export {
  CHAT_ERROR_GENERIC,
  CHAT_ERROR_MODEL_UNAVAILABLE,
  isContentModerationError,
  isInsufficientBalanceError,
  isModelUnavailableError,
  isReloginRequiredError,
  toUserFacingChatError,
}

/** 新出口从这里转出，便于存量文件先改调用、后改 import 路径。 */
export { describeError, toUserMessage } from '@/errors'

/**
 * 从后端包装的网关错误文本中提取人类可读的内层 message。
 *
 * @deprecated 内部已由 `parseGatewayPayload` 覆盖，请直接用 `@/errors`。
 */
export function extractGatewayInnerMessage(raw: string): string {
  if (!raw) return raw
  return parseGatewayPayload(raw).message ?? raw
}

/**
 * 全站统一的用户可读失败文案。
 *
 * <p>`fallback` 会按关键词推断场景（如「删除失败」→ delete），让 401/403 等分支能给出
 * 与页面语境一致的措辞；推断不出时原样作为 UNKNOWN 文案，与旧版行为一致。</p>
 */
export function toUserFacingError(raw: unknown, fallback = SERVER_ERROR_MESSAGE): string {
  return describeError(raw, {
    scene: sceneFromFallback(fallback),
    legacyFallback: fallback,
  }).message
}

/**
 * 关键词映射兜底（兼容旧调用方）。
 *
 * @deprecated 无调用方，仅为不破坏历史导入而保留。
 */
export function translateBackendError(detail: string): string {
  return describeError(detail, { legacyFallback: detail }).message
}

export { ErrorScene } from '@/errors'
