/**
 * 文案表：全站唯一写中文的地方。
 *
 * <p>规则：一个 kind 一句文案。只有 UNKNOWN（未知原因失败）才用 scene 补语境，
 * 因为「余额不足」在任何页面都是同一句话，给它分场景只会制造多份说法。</p>
 */

import { ErrorKind } from './kinds'

/** 调用场景。只影响 UNKNOWN 的措辞，不参与归因。 */
export const ErrorScene = {
  load: 'load',
  save: 'save',
  delete: 'delete',
  upload: 'upload',
  download: 'download',
  generate: 'generate',
  export: 'export',
  auth: 'auth',
  /** 注册独立于 auth：auth 的兜底是「登录失败」，用在注册页会答非所问。 */
  register: 'register',
  payment: 'payment',
} as const

export type ErrorScene = (typeof ErrorScene)[keyof typeof ErrorScene]

/** 每个 kind 的默认文案。 */
export const KIND_MESSAGE: Record<ErrorKind, string> = {
  [ErrorKind.AUTH_EXPIRED]: '登录已失效，请重新登录',
  [ErrorKind.FORBIDDEN]: '没有权限执行该操作，请联系管理员',
  [ErrorKind.CONFIRM_PASSWORD]: '当前会话需要确认账号密码后才能继续',
  [ErrorKind.RECHARGE]: '余额不足，请充值后再试',
  [ErrorKind.RATE_LIMITED]: '请求过于频繁，请稍后再试',
  [ErrorKind.INVALID_INPUT]: '提交的内容不符合要求，请检查后重试',
  [ErrorKind.CONTENT_BLOCKED]: '内容未通过审核，请修改提示词或更换参考图后重试',
  // 与后端 UpstreamFailureText.GENERIC_TEXT 对齐（不加感叹号）
  [ErrorKind.UPSTREAM_FAILED]: '发生错误，请稍后重试',
  // 断网 / 连接被重置：必须点明「网络」，否则用户会在断网状态下反复重试。
  [ErrorKind.NETWORK]: '网络连接失败，请检查网络后重试',
  [ErrorKind.UNKNOWN]: '操作失败，请稍后重试',
}

/** 未知原因失败时，按场景补一句更具体的语境。 */
export const SCENE_FALLBACK: Record<ErrorScene, string> = {
  load: '加载失败',
  save: '保存失败',
  delete: '删除失败',
  upload: '上传失败',
  download: '下载失败',
  generate: '生成失败',
  export: '导出失败',
  auth: '登录失败',
  register: '注册失败',
  payment: '支付失败',
}

/**
 * 归入某 kind 后仍需区分的少量变体。
 *
 * <p>刻意留在文案表里，而不是让调用方自己拼——否则又会出现「同一类错误十几种说法」。</p>
 */
export const MESSAGE_VARIANTS = {
  /** 428 的两种成因：确认密码 vs 口令不同步。 */
  confirmPassword: '当前会话需要确认账号密码后才能继续',
  passwordNotSynced: '登录状态未同步，请重新登录后再试',
  /** 登录页字段级提示（只针对历史英文 DTO）。 */
  badCredentials: '用户名或密码错误',
  /** 与后端 PasswordPolicy（8–128 个 Unicode 码点）对齐。 */
  passwordLength: '密码长度需为 8–128 个字符',
  usernameInvalid: '用户名不符合要求',
  emailTaken: '该邮箱已被其他账号绑定',
  phoneTaken: '该手机号已被其他账号绑定',
  currentPasswordIncorrect: '当前密码不正确',
  /** 上游超时。 */
  timeout: '生成超时，请稍后重试',
  /** 产物丢失：下载 404、响应里没有 URL。 */
  noResult: '结果获取失败，请重试',
  /** 内网地址 / 上游不可达。 */
  busy: '系统繁忙，请稍后重试',
  /** 403 且报文无中文业务原因。 */
  rejected: '请求被拒绝，请稍后重试',
  /** 模型不可用。 */
  modelUnavailable: '该模型暂不可用，请换模型或稍后重试',
  /**
   * 413 / 415 且后端没给业务码时的兜底。
   *
   * <p>不写「上传失败」是因为那句等于没说：用户会怀疑是网络、是格式、还是文件本身坏了，
   * 只能反复重传。直接点明体积/格式，他才改得了。</p>
   */
  fileTooLarge: '文件过大，请压缩后重试',
  unsupportedFormat: '文件格式不支持，请换一个文件',
  /**
   * 对话气泡与全站长句对齐（不再用「调用失败」这类过短句）。
   * 历史落库的短句仍由 toUserFacingChatError / 页面回放路径识别并改写。
   */
  chatModelUnavailable: '该模型暂不可用，请换模型或稍后重试',
  chatGeneric: '发生错误，请稍后重试',
} as const

/** 限流文案：有 retryAfter 时把秒数拼进去，否则用通用句。 */
export function rateLimitedMessage(retryAfterSeconds: number | null): string {
  return retryAfterSeconds && retryAfterSeconds > 0
    ? `请求过于频繁，请 ${retryAfterSeconds} 秒后再试`
    : KIND_MESSAGE[ErrorKind.RATE_LIMITED]
}
