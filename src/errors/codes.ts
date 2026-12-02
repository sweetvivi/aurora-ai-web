/**
 * 业务码 → 分类。
 *
 * <p>后端 {@code ApiError.code} 现在填的是 {@code ErrorCode} 里的语义码，
 * 前端拿到码就能直接归类，不必再拿关键词去猜。这一步是「文本匹配」过渡方案的终点：
 * 码命中时整段正则都不跑。</p>
 *
 * <p>查不到时返回 {@code undefined}，回到文本特征表——那是给两种场景兜底的：
 * 旧后端（{@code code} 还是 {@code "400"} 这种状态码字符串）、以及前端直连上游的错误。</p>
 */

import { ErrorKind } from './kinds'
import { MESSAGE_VARIANTS } from './catalog'

export interface CodeRule {
  /** 归到哪一类。 */
  kind: ErrorKind
  /** kind 之外的专属文案；不给就用 {@code KIND_MESSAGE[kind]}。 */
  message?: string
}

/**
 * 码表。键必须与后端 {@code com.hub.backend.common.ErrorCode} 完全一致。
 *
 * <p>刻意让多个码落到同一个 kind：{@code MODEL_UNAVAILABLE} / {@code TIMEOUT} /
 * {@code RESULT_MISSING} 都是「重试或换模型」这一类动作，只是说法不同——
 * 差异写在这里的 {@code message}，不要让调用点各自拼。</p>
 */
export const CODE_RULES: Record<string, CodeRule> = {
  /* 用户可处理 */
  CONTENT_BLOCKED: { kind: ErrorKind.CONTENT_BLOCKED },
  INSUFFICIENT_QUOTA: { kind: ErrorKind.RECHARGE },
  INVALID_INPUT: { kind: ErrorKind.INVALID_INPUT },
  CONFIRM_PASSWORD: { kind: ErrorKind.CONFIRM_PASSWORD },

  /* 登录 / 权限 */
  AUTH_EXPIRED: { kind: ErrorKind.AUTH_EXPIRED },
  FORBIDDEN: { kind: ErrorKind.FORBIDDEN },
  LOGIN_SYNC_REQUIRED: {
    kind: ErrorKind.CONFIRM_PASSWORD,
    message: MESSAGE_VARIANTS.passwordNotSynced,
  },

  /* 上游 */
  MODEL_UNAVAILABLE: { kind: ErrorKind.UPSTREAM_FAILED, message: MESSAGE_VARIANTS.modelUnavailable },
  TIMEOUT: { kind: ErrorKind.UPSTREAM_FAILED, message: MESSAGE_VARIANTS.timeout },
  RATE_LIMITED: { kind: ErrorKind.RATE_LIMITED },
  RESULT_MISSING: { kind: ErrorKind.UPSTREAM_FAILED, message: MESSAGE_VARIANTS.noResult },
  UPSTREAM_FAILED: { kind: ErrorKind.UPSTREAM_FAILED },
  SERVICE_UNAVAILABLE: { kind: ErrorKind.UPSTREAM_FAILED, message: MESSAGE_VARIANTS.busy },
  BUSY: { kind: ErrorKind.UPSTREAM_FAILED, message: MESSAGE_VARIANTS.busy },

  /* 通用 */
  NOT_FOUND: { kind: ErrorKind.UNKNOWN },
  CONFLICT: { kind: ErrorKind.UNKNOWN },
  PAYLOAD_TOO_LARGE: { kind: ErrorKind.INVALID_INPUT },
  UNKNOWN: { kind: ErrorKind.UNKNOWN },
}

/**
 * 按码取规则。
 *
 * <p>大小写不敏感、容忍空白。数字码（旧后端的 {@code "400"}）查不到，返回
 * {@code undefined}，调用方回落到文本匹配。</p>
 */
export function ruleForCode(code: string | null | undefined): CodeRule | undefined {
  if (!code) return undefined
  const key = code.trim().toUpperCase()
  return Object.prototype.hasOwnProperty.call(CODE_RULES, key) ? CODE_RULES[key] : undefined
}

/**
 * 语义上等于「模型不可用」的码。
 *
 * <p>行为判定（{@code isModelUnavailableError}）需要知道「是不是这一类」，
 * 但 {@code ErrorKind} 里 {@code MODEL_UNAVAILABLE} / {@code TIMEOUT} /
 * {@code RESULT_MISSING} 都归到 {@code UPSTREAM_FAILED}，光看 kind 分不开。
 * 所以在码这一层维护集合，别让码名字符串散落到调用点。</p>
 */
const MODEL_UNAVAILABLE_CODES = new Set(['MODEL_UNAVAILABLE'])

/** 该码是否属于「模型不可用」。 */
export function isModelUnavailableCode(code: string | null | undefined): boolean {
  if (!code) return false
  return MODEL_UNAVAILABLE_CODES.has(code.trim().toUpperCase())
}
