import { requestJson } from '@/api/backend'

/**
 * 「作品」的公共取数层。
 *
 * 从 V88 起四个页面读的是同一份数据（`GET /files/works`）：图片生成、AI 绘画、智能修图、
 * AI 画布里产出的图在别处也能看到，`source` 只用来标注「谁产出的」，不再划分可见范围。
 *
 * 删除语义按页面区分，别混用：
 * - 图片生成 / AI 绘画：{@link removeImageWork} 真删附件与字节，四个页面同时消失；
 * - 智能修图：{@link hideImageWork} 只把这张图从本页移除，其它页面照常显示；
 * - AI 画布素材库：删除素材行走画布自己的接口，同样不删附件。
 */

/** 一件图片产物（对应后端 `ImageWorkResponse`） */
export interface ImageWorkItem {
  fileId: number
  url: string
  mimeType: string
  assetType: string | null
  /** 产出该图的页面：image_generation / painting / smart_edit / canvas / agent */
  source: string | null
  /** 出图用的提示词；V88 之前的历史数据为空 */
  prompt: string | null
  /**
   * 出图用的模型（上游 key）；V91 之前的历史数据为空。
   * 卡片曾经读本机 localStorage 的缓存，换设备 / 清缓存就只剩「未知模型」。
   */
  model: string | null
  createdAt: string
  originalName: string
}

/** 一页产物 */
export interface ImageWorkPage {
  items: ImageWorkItem[]
  /** 该来源下的产物总数，用于判断是否还有更早的 */
  total: number
}

interface JavaImageWork {
  id?: number | string | null
  url?: string | null
  mimeType?: string | null
  assetType?: string | null
  source?: string | null
  prompt?: string | null
  model?: string | null
  createdAt?: string | null
  originalName?: string | null
}

interface JavaPage<T> {
  items?: T[]
  total?: number
}

/**
 * 后端 `LocalDateTime` 会带 6 位小数秒（`2026-11-02T14:02:15.130153`）。
 * Chrome 能宽容解析，Safari/Firefox 不行，解析失败会让卡片时间显示成兜底文案，
 * 所以统一裁到毫秒。没带小数秒的一律补 `.000`。
 */
function toIsoTimestamp(value: string): string {
  const raw = (value || '').trim()
  const match = raw.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?$/)
  if (!match) return raw
  return `${match[1]}.${(match[2] || '000').padEnd(3, '0').slice(0, 3)}`
}

/**
 * 共用作品列表，最新的在前。
 *
 * @param scope 传了就排除该页面已「移除」的作品（目前只有 `smart_edit`）
 */
export async function fetchImageWorks(
  page = 0,
  size = 24,
  scope?: string,
): Promise<ImageWorkPage> {
  const safeSize = Math.max(1, Math.min(100, size))
  const safePage = Math.max(0, page)
  const scopeQuery = scope ? `&scope=${encodeURIComponent(scope)}` : ''
  const result = await requestJson<JavaPage<JavaImageWork>>(
    `/files/works?page=${safePage}&size=${safeSize}${scopeQuery}`,
  )
  const items = (result.items ?? [])
    .map((file) => {
      const fileId = Number(file.id ?? 0)
      const url = file.url || ''
      // 只收平台附件：没有 ID 的行属于上游临时直链，删不掉也分不了页
      if (!url || !Number.isSafeInteger(fileId) || fileId <= 0) return null
      return {
        fileId,
        url,
        mimeType: file.mimeType || 'image/png',
        assetType: file.assetType ?? null,
        source: file.source ?? null,
        prompt: file.prompt?.trim() || null,
        model: file.model?.trim() || null,
        createdAt: toIsoTimestamp(file.createdAt || '') || new Date(0).toISOString(),
        originalName: file.originalName || '',
      } satisfies ImageWorkItem
    })
    .filter((item): item is ImageWorkItem => item !== null)
  return { items, total: result.total ?? items.length }
}

/**
 * 删除一件作品：真删附件与字节，四个页面同时消失。
 *
 * **调用前先问 {@link fetchFileUsages}**：同一个附件可能还被电商历史、AI 对话、画布素材引用着，
 * 删完那些地方就是破图和 404。这不是防御性编程，是目前真实存在的数据关系。
 *
 * 只在图片生成、AI 绘画用。智能修图请用 {@link hideImageWork}。
 */
export async function removeImageWork(fileId: number): Promise<void> {
  await requestJson<null>(`/files/${fileId}`, { method: 'DELETE' })
}

/** 一处引用：某个页面用了几次、分别是什么 */
export interface FileUsageGroup {
  /** 机器可读的模块标识：canvas / commerce / agent */
  module: string
  /** 页面名，直接展示 */
  label: string
  count: number
  /** 最多三条上下文样本（作品名 / 工具名 / 对话标题） */
  samples: string[]
}

/** 一张附件的引用情况 */
export interface FileUsage {
  fileId: number
  /** 各分组之和；0 表示只在作品列表里出现，删了不影响别处 */
  total: number
  groups: FileUsageGroup[]
}

/**
 * 批量查询附件被哪些页面引用。
 *
 * 服务端最多处理 50 个 id，超出部分忽略；只返回当前账号自己的附件。
 * 这是**删除前的提示**，不是权限校验 —— 查询失败时应当放行删除并回退到普通确认框，
 * 否则一次接口抖动就会让用户删不掉自己的图。
 */
export async function fetchFileUsages(fileIds: number[]): Promise<FileUsage[]> {
  if (!fileIds.length) return []
  return requestJson<FileUsage[]>('/files/usages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: fileIds }),
  })
}

/**
 * 从某个页面移除一件作品，图片本身保留。
 *
 * 用于把作品当作素材展示的页面（智能修图）：用户只想让它别出现在这里，而不是删掉原图。
 */
export async function hideImageWork(fileId: number, scope: string): Promise<void> {
  await requestJson<null>(`/files/${fileId}/hide?scope=${encodeURIComponent(scope)}`, {
    method: 'POST',
  })
}
