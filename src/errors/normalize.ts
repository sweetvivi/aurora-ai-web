/**
 * 第一层：归一化。
 *
 * <p>这里只做**语法层面**的变换——剥掉 JSON 外壳、拼平嵌套对象、取出 status / code /
 * retryAfter。不允许出现「看到 violat 就认为是审核」这类语义猜测：那是第二层的事，
 * 而且第二层只认 code 和状态码，文本仅用于识别高置信度脏数据。</p>
 *
 * <p>纯语法变换不会出错，所以这一层可以放心地「尽力而为」。</p>
 */

export interface NormalizedError {
  /** 原始文本（Error.message 或字符串化结果）。 */
  text: string
  /** 剥壳后的内层 message；没有 JSON 外壳时等于 text。 */
  inner: string
  /** 结构化对象里的 code（后端业务码）。 */
  code: string | null
  /** HTTP 状态码；从对象属性或 "returned HTTP 502" 里取。 */
  status: number | null
  /** 限流重试秒数。 */
  retryAfter: number | null
}

const HAS_CJK = /[\u4e00-\u9fa5]/

/** 是否含中文。 */
export function hasCjk(text: string): boolean {
  return HAS_CJK.test(text)
}

/**
 * 把任意错误值拍平成可搜索的文本。
 *
 * <p><b>故意不收集 {@code code}。</b>码是结构化的归类结果，不是给人看的话。拼进文本有两个坏处：</p>
 * <ul>
 *   <li>含中文的 message 会带着码一起被当成「中文业务句」返回给用户，
 *       界面上就会出现「模型没有返回结果 CONTENT_BLOCKED」；</li>
 *   <li>码会被关键词正则二次消费，等于让码再去猜一遍码自己已经说清的事。
 *       而裸词 {@code blocked} 早已从审核特征表剔除，反而判不出来。</li>
 * </ul>
 * <p>码由 {@link normalizeError} 单独从 {@code record.code} 与 JSON 外壳两路取，不经文本。</p>
 */
export function errorSearchText(raw: unknown): string {
  if (raw instanceof Error) return raw.message
  if (typeof raw === 'string') return raw
  if (!raw || typeof raw !== 'object') return raw == null ? '' : String(raw)
  const payload = raw as Record<string, unknown>
  const parts: string[] = []
  for (const key of ['message', 'msg', 'error', 'detail', 'details']) {
    const value = payload[key]
    if (typeof value === 'string' && value.trim()) parts.push(value)
    else if (value && typeof value === 'object') parts.push(errorSearchText(value))
  }
  return parts.join(' ')
}

interface GatewayPayload {
  message: string | null
  code: string | null
}

/**
 * 解析被拼进错误文本的网关 JSON。
 *
 * <p>后端把上游原始响应整段塞进 message，形如
 * `Image editing gateway returned HTTP 400: {"error":{"message":"…","code":"…"}}`。
 * 只取内层的 message / code，其余字段丢弃。</p>
 */
export function parseGatewayPayload(text: string): GatewayPayload {
  if (!text) return { message: null, code: null }
  const start = text.indexOf('{')
  if (start < 0) return { message: null, code: null }
  try {
    const parsed = JSON.parse(text.slice(start)) as {
      error?: { message?: unknown; code?: unknown }
      message?: unknown
      msg?: unknown
      code?: unknown
    }
    const inner = parsed.error?.message ?? parsed.message ?? parsed.msg
    const message =
      typeof inner === 'string' && inner.trim()
        ? inner.trim().replace(/\*\*/g, '')
        : null
    const rawCode = parsed.error?.code ?? parsed.code
    const code = typeof rawCode === 'string' && rawCode.trim() ? rawCode.trim() : null
    return { message, code }
  } catch {
    return { message: null, code: null }
  }
}

/** 从错误文本中提取 HTTP 状态码（形如 "returned HTTP 502"），仅认 4xx/5xx。 */
export function httpStatusFromText(text: string): number | null {
  const m = text.match(/HTTP\s+(\d{3})/i)
  if (!m) return null
  const status = Number(m[1])
  return status >= 400 && status <= 599 ? status : null
}

function numberOrNull(value: unknown): number | null {
  const parsed =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isInteger(parsed) ? parsed : null
}

/** 归一化任意错误值。 */
export function normalizeError(raw: unknown): NormalizedError {
  const text = errorSearchText(raw)
  const payload = parseGatewayPayload(text)
  const inner = payload.message ?? text

  const record = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null
  const objectStatus = record ? numberOrNull(record.status) : null
  const status =
    objectStatus !== null && objectStatus >= 400 && objectStatus <= 599
      ? objectStatus
      : (httpStatusFromText(text) ?? httpStatusFromText(inner))

  const objectCode = record && typeof record.code === 'string' ? record.code.trim() : ''
  const code = objectCode || payload.code

  const retryAfter = record ? numberOrNull(record.retryAfterSeconds) : null

  return {
    text,
    inner,
    code: code || null,
    status,
    retryAfter: retryAfter !== null && retryAfter > 0 ? retryAfter : null,
  }
}

/**
 * 后端兜底句：中文，但没告诉用户任何有用的东西。
 *
 * <p>「请求参数有误」正是这一类——它是后端把字段校验错误统一归一后的壳子，
 * 原样丢进对话气泡只会让人怀疑自己哪里说错了。它们由前端按场景重新措辞：
 * 同类别人话（「消息过长，请拆分后再发送」）比协议细节更有用。</p>
 */
const GENERIC_SHELL_PATTERN =
  /^(?:请求参数有误|请求体无法解析|参数错误|参数不合法|数据与现有记录冲突[，,]?\s*请检查后重试|请求失败|操作失败|系统错误|未知错误)[。！!]?$/

/**
 * 是否是「不该给用户看」的技术噪音：堆栈、文件路径、英文类名、HTTP 状态码外壳、后端兜底句。
 *
 * <p>只判形态，不判语义。中文业务句即使很长也放行——那是后端特意写给用户看的。</p>
 *
 * <p>{@code HTTP 502} 这类也要拦：后端在中文壳里拼状态码（「请求失败（HTTP 500）」）时，
 * 整句含中文，会被「中文原样透出」直接展示给用户，等于把内部协议细节摊到界面上。</p>
 */
export function looksLikeNoise(text: string): boolean {
  if (!text) return true
  const trimmed = text.trim()
  if (GENERIC_SHELL_PATTERN.test(trimmed)) return true
  return /[\\/]|\.py\b|\.log\b|Exception\b|at\s+\w+\.|Stack trace|HTTP\s*\d{3}|status\s*code/i.test(
    text,
  )
}
