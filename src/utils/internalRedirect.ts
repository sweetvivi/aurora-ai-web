/**
 * 登录 / 注册后的回跳地址校验。
 *
 * query.redirect 来自 URL，不能信任。`//evil.com`、`/\evil.com`、绝对 URL
 * 在 history 模式下可能被当成外链跳走；反馈页的 `from` 已按同样思路过滤。
 */

const MAX_LEN = 512

/** 合法站内路径则原样返回（截断长度），否则 undefined。 */
export function readInternalRedirect(raw: unknown): string | undefined {
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return undefined

  const path = value.trim()
  if (!path) return undefined
  // 只要相对路径；拒绝协议相对 //host、反斜杠变体、带控制字符的脏数据
  if (!path.startsWith('/')) return undefined
  if (path.startsWith('//') || path.startsWith('/\\')) return undefined
  if (path.includes('\\')) return undefined
  if (/[\u0000-\u001F\u007F]/.test(path)) return undefined

  return path.length > MAX_LEN ? path.slice(0, MAX_LEN) : path
}

/** 非法或缺失时退回 fallback（调用方保证 fallback 本身是站内路径）。 */
export function resolveInternalRedirect(raw: unknown, fallback: string): string {
  return readInternalRedirect(raw) ?? fallback
}
