/**
 * 作品条目的稳定身份
 * ==================
 *
 * 作品列表（绘画 / 图片生成）同时有两个数据来源：刚出图时前端自己拼的「乐观条目」，
 * 以及之后从 `/files/works` 拉回来的服务端条目。同一张图会先后出现在两边，
 * 合并时必须有同一套身份口径，否则一张图会被渲染成两张卡片。
 *
 * 历史口径是 `${fileId ?? url}-${createdAt}`，问题在于 `createdAt` 两边不是同一个字符串：
 *
 * - 生图响应 `ImageGenerationResponse.created` 是 `Instant` → `2026-11-06T02:52:31.123Z`（UTC）
 * - 前端乐观条目有时用 `new Date().toISOString()` / `nowStr()`，同样是本地时区拼的
 * - 作品列表 `UploadedFileResponse.createdAt` 是 `LocalDateTime` → `2026-11-06T10:52:31.123`（无 Z）
 *
 * 同一时刻三个字符串互不相等，带时间做身份就等于没去重。所以这里把身份收敛成：
 * 有附件 ID 就用 ID（真正稳定的主键），没有才退回归一化后的地址，时间只用于展示。
 */

/**
 * 去掉查询串、锚点与末尾斜杠。
 *
 * 同一张图的地址可能带 `?t=1699…` 这类破缓存参数，直链还会带签名参数；
 * 这些都不改变它指向哪张图。
 */
export function normalizeWorkUrl(url: string): string {
  return (url || '')
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
}

export interface WorkItemIdentity {
  /** 平台附件 ID；上游直链产物为 null */
  fileId?: number | null
  url: string
  /** 只用于展示与兜底，不参与身份判定 */
  createdAt?: string
}

/**
 * 作品条目的身份 key。
 *
 * 优先级：附件 ID → 归一化地址 → 时间（两者都缺时的最后兜底，正常数据走不到）。
 */
export function workItemKey(item: WorkItemIdentity): string {
  const fileId = Number(item.fileId ?? 0)
  if (Number.isFinite(fileId) && fileId > 0) return `file:${fileId}`
  const url = normalizeWorkUrl(item.url)
  if (url) return `url:${url}`
  return `time:${item.createdAt ?? ''}`
}

/**
 * 从 `incoming` 里挑出 `existing` 还没有的条目，保持原有顺序。
 *
 * 同时给 `incoming` 内部去重：同一批返回里重复出现（分页边界、并发请求）也只留一条。
 */
export function dedupeWorkItems<T extends WorkItemIdentity>(
  existing: readonly T[],
  incoming: readonly T[],
): T[] {
  const seen = new Set(existing.map(workItemKey))
  const fresh: T[] = []
  for (const item of incoming) {
    const key = workItemKey(item)
    if (seen.has(key)) continue
    seen.add(key)
    fresh.push(item)
  }
  return fresh
}
