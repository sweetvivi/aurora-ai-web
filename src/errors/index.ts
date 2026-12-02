/**
 * 错误文案统一出口。
 *
 * <p>四层：`normalizeError`（剥壳取事实）→ `ErrorKind`（分类）→ `catalog`（措辞）→ 本文件（组合）。
 * 调用方只调 `describeError` 或 `toUserMessage`，不再自己拼文案。</p>
 *
 * <pre>
 * describeError(err, { scene: 'delete' })
 *   → { kind: 'UNKNOWN', message: '删除失败', action: 'NONE', status: 500, ... }
 * </pre>
 */

import {
  ErrorKind,
  ErrorAction,
  actionOfKind,
  type ErrorKind as ErrorKindType,
  type ErrorAction as ErrorActionType,
} from './kinds'
import {
  ErrorScene,
  KIND_MESSAGE,
  MESSAGE_VARIANTS,
  SCENE_FALLBACK,
  rateLimitedMessage,
  type ErrorScene as ErrorSceneType,
} from './catalog'
import {
  errorSearchText,
  hasCjk,
  looksLikeNoise,
  normalizeError,
  parseGatewayPayload,
  type NormalizedError,
} from './normalize'
import { isModelUnavailableCode, ruleForCode, type CodeRule } from './codes'

export { ErrorKind, ErrorAction, ErrorScene }
export type { ErrorKindType, ErrorActionType, ErrorSceneType }
export { KIND_MESSAGE, SCENE_FALLBACK }
export { MESSAGE_VARIANTS, rateLimitedMessage } from './catalog'
export { CODE_RULES, ruleForCode, isModelUnavailableCode, type CodeRule } from './codes'
export {
  hasCjk,
  looksLikeNoise,
  normalizeError,
  parseGatewayPayload,
  errorSearchText,
  type NormalizedError,
}

/* ------------------------------------------------------------------ */
/* 特征表                                                              */
/*                                                                     */
/* 说明：这里只剩三类正则，且都有明确边界——                             */
/* 1. 余额 / 审核 / 重登：status 无法表达、后端也没有业务码时的兼容路径； */
/* 2. 模型不可用 / 超时 / 无产物：上游英文脏数据；                       */
/* 3. 登录字段提示：历史英文 DTO。                                       */
/* 泛词（blocked / rejected / sensitive 裸词）已剔除，避免误判成审核。    */
/* ------------------------------------------------------------------ */

/** 余额 / 额度不足。 */
const BALANCE_PATTERN = new RegExp(
  [
    '余额\\s*(?:不足|不够|已?\\s*(?:用尽|耗尽)|为\\s*0)',
    '额度\\s*(?:不足|不够|已?\\s*(?:用尽|耗尽))',
    '配额\\s*(?:不足|已?\\s*(?:用尽|耗尽))',
    'insufficient[\\s_-]*(?:user[\\s_-]*)?(?:quota|balance|credit|funds)',
    'insufficient (?:account )?balance',
    '(?:account |user )?quota[\\s_-]*(?:exceeded|exhausted)',
    'exceeded your current quota',
    'not enough (?:balance|quota|credit|funds)',
    'no (?:remaining|available) quota',
    'payment required',
    'credit balance (?:is )?too low',
    'out of credits',
    'billing (?:hard )?limit',
  ].join('|'),
  'i',
)

/**
 * 内容审核。
 *
 * <p>**不要**加入 `upstream_text_reply`：它只表示「上游该给产物却回了一段文字」，
 * 模型没被路由到、不支持该请求都会带它，和违规没有必然关系。</p>
 *
 * <p>`blocked` / `rejected` / `sensitive` 这类裸词也不要加：`account blocked`、
 * `request rejected: invalid token` 会被误判成审核，把用户引向改提示词的死路。</p>
 */
const MODERATION_PATTERN = new RegExp(
  [
    'nud',
    'sexual',
    'er[oó]ti[ck]',
    'nudez',
    'pornograph',
    'guardrail',
    'content[\\s_-]*polic',
    'content[\\s_-]*moderat',
    'safety[\\s_-]*(?:filter|system|check)',
    'flagged',
    'sensitive[\\s_-]*content',
    'violat\\w*\\s+(?:our\\s+|the\\s+)?(?:content|safety|usage|community)\\s+polic',
    // 与后端 UpstreamFailureText 对齐：视频中转站用 prohibited material / risk_control
    'prohibited[\\s_-]*(?:content|material)',
    'risk[\\s_-]*control',
    '内容审核',
    '内容未通过审核',
    '未通过审核',
    '敏感内容',
    '违规内容',
    '裸露',
    '色情',
    '情色',
    '低俗',
  ].join('|'),
  'i',
)

/** 必须重新登录 / 确认密码。 */
const RELOGIN_PATTERN =
  /password of this account is not (?:available|held|synchronis\w*)|rejected the stored password|confirm the account password|sign in again|需要确认账号密码|登录状态未同步|请退出账号重新登录/i

/** 模型不可用。 */
const MODEL_UNAVAILABLE_PATTERN =
  /no api[_ -]?key|api[_ -]?key|apikey|invalid_api_key|incorrect api key|Model key must not be blank|model[_ ]?not[_ ]?found|not a valid model|model_not_available|does not exist|Model gateway returned HTTP (401|403)|authentication_error|invalid.?auth|has not been priced|model_price_error|not been priced|无可用(通道|渠道)|没有启用该模型|供应商.*没有启用|未开通该模型|模型不可用|该模型尚未在网关开通定价/i

/** 超时。 */
const TIMEOUT_PATTERN = /timed? ?out|生成超时|请求超时/i

/**
 * 请求没到服务器：断网、DNS 失败、连接被重置、本地请求超时。
 *
 * <p>这条必须存在。`fetch` 在断网时抛的是 `TypeError('Failed to fetch')`——没有 status、
 * 没有 code，全靠文本特征识别；漏掉它就会落到场景兜底，用户看到「保存失败」，
 * 在断网状态下反复重试，永远失败却不知道原因。</p>
 *
 * <p>放在 {@link TIMEOUT_PATTERN} **之前**判断：请求没发出去和上游算超时，
 * 用户要做的事不同（检查网络 vs 等一会儿）。{@code 生成超时} 不在此列，
 * 那是上游真实耗时，仍然走超时文案。</p>
 */
const NETWORK_PATTERN =
  /failed to fetch|networkerror|network error|load failed|network request failed|econnreset|econnrefused|enotfound|err_network|err_internet_disconnected|网络连接失败|网络异常|请检查网络|请求超时/i

/** 产物丢失。 */
const NO_RESULT_PATTERN =
  /no (?:result |video )?url|without a result url|carried no video url|结果获取失败|download returned HTTP (?:401|403|404|410)|文件已不存在|video could not be (?:read|stored)|could not be stored/i

/** 内网地址 / 上游不可达。 */
const PRIVATE_ADDRESS_PATTERN = /non-public address|127\.0\.0\.1|localhost|内网地址/i

/** 429 文本特征（status 缺失时）。 */
const RATE_LIMIT_PATTERN = /rate.?limit|too many requests|请求过于频繁/i

/** 上游 422 / upstream_error。 */
const UPSTREAM_422_PATTERN = /upstream_error|xAI upstream returned|HTTP\s*422/i

/* ------------------------------------------------------------------ */

export interface DescribedError {
  /** 分类结果。 */
  kind: ErrorKindType
  /** 用户可读文案。 */
  message: string
  /** 建议行为（跳登录、弹充值、等待…）。 */
  action: ErrorActionType
  /** HTTP 状态。 */
  status: number | null
  /** 限流重试秒数。 */
  retryAfterSeconds: number | null
  /** 后端业务码（若有）。 */
  code: string | null
}

export interface DescribeOptions {
  /** 调用场景。只影响 UNKNOWN 时的措辞。 */
  scene?: ErrorSceneType
  /**
   * 历史调用点传的兜底文案。
   *
   * <p>过渡期兼容用：给了它，UNKNOWN 时直接返回这句，行为与旧版一致。
   * 新代码应改用 `scene`。</p>
   */
  legacyFallback?: string
}

function matched(n: NormalizedError, pattern: RegExp): boolean {
  return pattern.test(n.inner) || pattern.test(n.text)
}

/**
 * 取「可以给用户看的中文业务句」：含中文、且不是技术壳。
 *
 * <p>后端的中文 message 值得原样展示（「该稿件还没有生成全文」），但
 * 「请求失败（HTTP 500）」同样含中文，展示出去只是把内部协议细节摊给用户。</p>
 */
function businessCjk(n: NormalizedError): string {
  if (hasCjk(n.inner) && !looksLikeNoise(n.inner)) return n.inner.trim()
  if (hasCjk(n.text) && !looksLikeNoise(n.text)) return n.text.trim()
  return ''
}

/** 从兜底文案猜场景，供旧调用点平滑迁移。 */
export function sceneFromFallback(fallback: string | undefined): ErrorSceneType | undefined {
  if (!fallback) return undefined
  if (/删除/.test(fallback)) return ErrorScene.delete
  if (/保存|更新|暂停|启动|标记|确认/.test(fallback)) return ErrorScene.save
  if (/上传/.test(fallback)) return ErrorScene.upload
  if (/下载/.test(fallback)) return ErrorScene.download
  if (/导出/.test(fallback)) return ErrorScene.export
  if (/注册/.test(fallback)) return ErrorScene.register
  if (/登录|注册|验证码|密码/.test(fallback)) return ErrorScene.auth
  if (/支付|充值|兑换/.test(fallback)) return ErrorScene.payment
  if (/生成|生图|出图|绘制|绘图|绘画|视频|抠图|消除|处理|渲染/.test(fallback)) {
    return ErrorScene.generate
  }
  if (/加载|获取|读取|拉取|查询|请求/.test(fallback)) return ErrorScene.load
  return undefined
}

function unknownMessage(options: DescribeOptions): string {
  if (options.legacyFallback) return options.legacyFallback
  // 场景可能是后端/JS 调用点传进来的字符串，取不到就退回通用句，不能返回 undefined。
  if (options.scene) {
    return SCENE_FALLBACK[options.scene] ?? KIND_MESSAGE[ErrorKind.UNKNOWN]
  }
  return KIND_MESSAGE[ErrorKind.UNKNOWN]
}

function finish(
  kind: ErrorKindType,
  message: string,
  n: NormalizedError,
  action: ErrorActionType = actionOfKind(kind),
): DescribedError {
  return {
    kind,
    message,
    action,
    status: n.status,
    retryAfterSeconds: n.retryAfter,
    code: n.code,
  }
}

/**
 * 按业务码产文案。
 *
 * <p>取值优先级：限流秒数（retryAfter）> 后端给的中文业务句 > 码表专属文案 > kind 默认文案。
 * 中文优先是因为后端那句是特意写给用户看的（「该稿件还没有生成全文」），
 * 换成场景文案反而丢信息。</p>
 *
 * <p>{@code UNKNOWN} 类的码（NOT_FOUND / CONFLICT / UNKNOWN）没有专属说法，
 * 交给 {@code scene} 补语境——「删除失败」比「操作失败」有用。</p>
 */
function messageForCode(rule: CodeRule, n: NormalizedError, options: DescribeOptions): string {
  if (rule.kind === ErrorKind.RATE_LIMITED) {
    return rateLimitedMessage(n.retryAfter)
  }
  const cjk = businessCjk(n)
  if (cjk) return cjk
  if (rule.kind === ErrorKind.UNKNOWN) return unknownMessage(options)
  return rule.message ?? KIND_MESSAGE[rule.kind]
}

/**
 * 描述一个错误。
 *
 * <p>顺序：业务码 → 强信号（余额/审核/重登）→ 状态码 → 弱信号（超时/模型/产物）
 * → 中文透传 → 场景兜底。</p>
 *
 * <p><b>业务码排第一</b>，因为它是后端对原因的权威判断；码命中时文本正则一律不跑，
 * 误判就没有发生的余地。强信号放在状态码之前，是因为上游常把 402 包成 400/403/502，
 * 只看状态会漏。</p>
 */
export function describeError(raw: unknown, options: DescribeOptions = {}): DescribedError {
  const n = normalizeError(raw)

  // 0. 业务码：后端已经归好类，直接采信
  const rule = ruleForCode(n.code)
  if (rule) {
    // 登录页：旧后端把「账号密码错」也标成 AUTH_EXPIRED；scene=auth 时仍当凭证错误，
    // 不能说「登录已失效」——人还没登进去。
    if (rule.kind === ErrorKind.AUTH_EXPIRED && options.scene === ErrorScene.auth) {
      return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.badCredentials, n)
    }
    return finish(rule.kind, messageForCode(rule, n, options), n)
  }

  if (!n.text.trim()) {
    return finish(ErrorKind.UNKNOWN, unknownMessage(options), n)
  }

  // 1. 余额不足：可操作，优先级最高
  if (n.status === 402 || matched(n, BALANCE_PATTERN)) {
    return finish(ErrorKind.RECHARGE, KIND_MESSAGE[ErrorKind.RECHARGE], n)
  }

  // 2. 内容审核
  if (matched(n, MODERATION_PATTERN)) {
    return finish(ErrorKind.CONTENT_BLOCKED, KIND_MESSAGE[ErrorKind.CONTENT_BLOCKED], n)
  }

  // 3. 需要重新登录 / 确认密码
  if (n.status === 428 || matched(n, RELOGIN_PATTERN)) {
    const needsConfirm =
      n.status === 428 || /confirm the account password|需要确认账号密码/i.test(n.text)
    return finish(
      ErrorKind.CONFIRM_PASSWORD,
      needsConfirm ? MESSAGE_VARIANTS.confirmPassword : MESSAGE_VARIANTS.passwordNotSynced,
      n,
    )
  }

  // 4. 登录页字段提示（只兜历史英文 DTO；后端中文校验句要原样透传）
  if (/incorrect username or password|invalid credentials|用户名或密码(?:错误|不正确)/i.test(n.text)) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.badCredentials, n)
  }
  if (/password must be between|password must not be blank/i.test(n.text)) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.passwordLength, n)
  }
  if (/username must (?:not be blank|be between|at most)/i.test(n.text)) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.usernameInvalid, n)
  }
  if (/email is already bound/i.test(n.text)) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.emailTaken, n)
  }
  if (/phone is already bound/i.test(n.text)) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.phoneTaken, n)
  }
  if (/current password is incorrect/i.test(n.text)) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.currentPasswordIncorrect, n)
  }

  // 5. 状态码
  if (n.status === 401) {
    // 登录页：401 是「账号密码错」，不是会话失效。先于中文透传判断，
    // 否则「请求失败（HTTP 401）」这类中文壳会被原样展示出去。
    if (options.scene === ErrorScene.auth) {
      return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.badCredentials, n)
    }
    const cjk = businessCjk(n)
    if (cjk) return finish(ErrorKind.AUTH_EXPIRED, cjk, n)
    return finish(ErrorKind.AUTH_EXPIRED, KIND_MESSAGE[ErrorKind.AUTH_EXPIRED], n)
  }
  if (n.status === 403) {
    const cjk = businessCjk(n)
    return finish(
      ErrorKind.FORBIDDEN,
      cjk || MESSAGE_VARIANTS.rejected,
      n,
      ErrorAction.CONTACT_ADMIN,
    )
  }
  if (n.status === 413) {
    // 「上传失败」等于没说：用户分不清是网络、格式还是文件坏了，只能反复重传。
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.fileTooLarge, n)
  }
  if (n.status === 415) {
    return finish(ErrorKind.INVALID_INPUT, MESSAGE_VARIANTS.unsupportedFormat, n)
  }
  if (n.status === 429) {
    return finish(ErrorKind.RATE_LIMITED, rateLimitedMessage(n.retryAfter), n)
  }
  if (n.status === 422) {
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.modelUnavailable, n)
  }
  if (n.status === 502 || n.status === 503 || n.status === 504) {
    const cjk = businessCjk(n)
    if (cjk) {
      return finish(ErrorKind.UPSTREAM_FAILED, cjk, n)
    }
    // 与 SERVICE_UNAVAILABLE / BUSY 码表一致：无中文时给「系统繁忙」，别说成笼统的「发生错误」
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.busy, n)
  }

  // 6. 弱信号（上游英文脏数据 / 无状态码）
  if (matched(n, NETWORK_PATTERN)) {
    return finish(ErrorKind.NETWORK, KIND_MESSAGE[ErrorKind.NETWORK], n)
  }
  if (matched(n, TIMEOUT_PATTERN)) {
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.timeout, n)
  }
  if (matched(n, MODEL_UNAVAILABLE_PATTERN)) {
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.modelUnavailable, n)
  }
  if (matched(n, RATE_LIMIT_PATTERN)) {
    return finish(ErrorKind.RATE_LIMITED, rateLimitedMessage(n.retryAfter), n)
  }
  if (matched(n, NO_RESULT_PATTERN)) {
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.noResult, n)
  }
  if (matched(n, PRIVATE_ADDRESS_PATTERN)) {
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.busy, n)
  }
  if (matched(n, UPSTREAM_422_PATTERN)) {
    return finish(ErrorKind.UPSTREAM_FAILED, MESSAGE_VARIANTS.modelUnavailable, n)
  }

  // 7. 后端已给中文：原样透出
  //    技术壳除外——「请求失败（HTTP 500）」也含中文，但它把内部协议细节摊给了用户。
  if (hasCjk(n.inner) && !looksLikeNoise(n.inner)) {
    return finish(ErrorKind.UNKNOWN, n.inner.trim(), n)
  }
  if (hasCjk(n.text) && !looksLikeNoise(n.text)) {
    return finish(ErrorKind.UNKNOWN, n.text.trim(), n)
  }

  // 8. 兜底
  return finish(ErrorKind.UNKNOWN, unknownMessage(options), n)
}

/** 只要一句文案时的简写。 */
export function toUserMessage(raw: unknown, scene?: ErrorSceneType): string {
  return describeError(raw, { scene }).message
}

/* ------------------------------------------------------------------ */
/* 行为判定                                                            */
/* ------------------------------------------------------------------ */

/** 是否余额 / 额度不足。 */
export function isInsufficientBalanceError(raw: unknown): boolean {
  return describeError(raw).kind === ErrorKind.RECHARGE
}

/** 是否必须重新登录 / 确认密码。 */
export function isReloginRequiredError(raw: unknown): boolean {
  const n = normalizeError(raw)
  if (n.status === 428) return true
  // 码比文本可信：后端已明说「网关密码未同步」/「需确认密码」，就不该再去正则里碰运气。
  if (ruleForCode(n.code)?.kind === ErrorKind.CONFIRM_PASSWORD) return true
  return matched(n, RELOGIN_PATTERN)
}

/**
 * 是否内容审核拦截。
 *
 * <p>先认码：{@code CONTENT_BLOCKED} 是后端的权威判断，命中即返回。
 * 码缺失时才退回文本特征——那条路径只服务旧后端和前端直连上游的情况。</p>
 */
export function isContentModerationError(raw: unknown): boolean {
  if (raw == null) return false
  const n = normalizeError(raw)
  if (ruleForCode(n.code)?.kind === ErrorKind.CONTENT_BLOCKED) return true
  return MODERATION_PATTERN.test(n.inner) || MODERATION_PATTERN.test(n.text)
}

/** 是否模型不可用。同样先认码，再回落文本特征。 */
export function isModelUnavailableError(raw: unknown): boolean {
  if (raw == null) return false
  const n = normalizeError(raw)
  if (isModelUnavailableCode(n.code)) return true
  if (!n.text.trim()) return false
  return MODEL_UNAVAILABLE_PATTERN.test(n.inner) || MODEL_UNAVAILABLE_PATTERN.test(n.text)
}

/* ------------------------------------------------------------------ */
/* 对话页                                                              */
/* ------------------------------------------------------------------ */

export const CHAT_ERROR_MODEL_UNAVAILABLE = MESSAGE_VARIANTS.chatModelUnavailable
export const CHAT_ERROR_GENERIC = MESSAGE_VARIANTS.chatGeneric

/** 模型对话失败文案：与全站 catalog 长句对齐；历史短句回放时改写为长句。 */
export function toUserFacingChatError(detail: unknown): string {
  const text = typeof detail === 'string' ? detail : detail instanceof Error ? detail.message : ''
  const msg = text.trim()
  if (!msg) return CHAT_ERROR_GENERIC
  // 历史落库短句 → 现行长句
  if (msg === '该模型不可用' || msg === CHAT_ERROR_MODEL_UNAVAILABLE) {
    return CHAT_ERROR_MODEL_UNAVAILABLE
  }
  if (msg === '调用失败' || msg === '模型调用失败' || msg === CHAT_ERROR_GENERIC) {
    return CHAT_ERROR_GENERIC
  }
  if (/content must be at most 32000|must be at most 32000 characters|正文过长|文本过长/i.test(msg)) {
    return '单条消息最多 32000 个字符，请精简后再发送'
  }
  if (/messages must contain at most 100/i.test(msg)) {
    return '上下文消息过多，请新开对话后再试'
  }
  // 历史落库的 entry 校验壳（后端 title 卡 255 的那批失败）：说明不了任何事，直接换成人话
  if (/title must be at most|请求参数有误/i.test(msg)) {
    return '这次消息没有被接受，请把内容精简一些后再发送'
  }

  const described = describeError(detail, { scene: ErrorScene.generate })
  if (described.kind === ErrorKind.UPSTREAM_FAILED) {
    if (described.message === MESSAGE_VARIANTS.modelUnavailable) {
      return CHAT_ERROR_MODEL_UNAVAILABLE
    }
    if (described.message === KIND_MESSAGE[ErrorKind.UPSTREAM_FAILED]) {
      return CHAT_ERROR_GENERIC
    }
  }
  return described.message
}
