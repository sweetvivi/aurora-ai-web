/**
 * 生图结果 → AI 画布素材库（自动同步）
 * ====================================
 *
 * 图片生成 / AI 绘画 / 电商图 / 智能修图这些页面出图后，图片只落在各自的
 * 「我的作品」或附件表里，AI 画布（`/canvas` → 素材库）看不到，用户想拿它当
 * 画布参考图还得重新下载再上传一遍。这里在出图成功时把结果静默补进画布素材库。
 *
 * **只存引用，不复制字节**：同步时把生成结果的附件 ID 交给后端
 * （`POST /ai-canvas/assets/link`），素材库里只留一条指向 `uploaded_files` 的记录。
 * 以前的写法是先把图下载成 blob 再 multipart 上传，同一张图因此占两份空间
 * （附件配额 + 画布配额），而且在作品页删掉它，画布里的副本还留着。
 *
 * 约定：
 *
 * 1. **只同步本页新生成的结果**：页面加载历史作品 / 打开历史记录时不会触发，
 *    避免一进页面就把几十张老图灌进素材库；
 * 2. **幂等**：本地记一份已同步地址（快路径），后端也会对同一附件返回已有素材；
 * 3. **静默失败**：未登录、附件不属于当前账号、分类非法都不影响出图本身，只打一条
 *    console 警告；
 * 4. 只有平台附件地址（`/files/{id}/content`）能建引用 —— 外部直链没有可指向的行，
 *    跳过而不是退回复制一份字节。
 */

import { API_PREFIX, fetchWithAuth, getToken } from '@/api/backend'

/**
 * 画布素材接口前缀。
 * 与 `src/api/aiCanvas.ts` 的 `AI_CANVAS_PREFIX` 保持同一规则；那边整个模块会拖入
 * 画布数据与 IndexedDB 兜底，这里只需要常量，故单独推导，避免多打一个分包。
 */
const CANVAS_ASSET_PREFIX = import.meta.env.VITE_AI_CANVAS_API_BASE || `${API_PREFIX}/ai-canvas`

/** 已同步地址的本地记录键 */
export const SYNCED_ASSET_KEY = 'canvas:asset-sync:v1'

/** 本地最多记多少条已同步地址（源地址一般是长期有效的 /files/{id}/content） */
const SYNCED_LIMIT = 800

/** 并发建引用的数量：只是几次数据库写入，不需要像传字节时那样克制 */
const LINK_CONCURRENCY = 4

/** 同一次会话里正在处理的地址，避免连点 / 重复触发时并发建同一条引用 */
const inFlight = new Set<string>()

export interface CanvasAssetSyncMeta {
  /** 生成提示词，写入素材的 prompt 字段 */
  prompt?: string
  /** 模型名，写入素材的 model 字段 */
  model?: string
  /** 素材名称前缀，缺省「生图结果」；一般传页面名，如「图片生成」 */
  label?: string
  /** 画布素材分类，缺省 other（角色 / 场景 / 物品等分类留给用户自己整理） */
  category?: string
}

/** 平台附件地址里的附件 ID；不是附件地址时返回 null */
export function attachmentIdFromUrl(url: string | null | undefined): number | null {
  const raw = (url || '').trim().match(/\/files\/(\d+)\/content(?:[?#].*)?$/i)?.[1]
  if (!raw) return null
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * 这个地址能否建引用。
 *
 * 只认平台附件地址：本地临时地址（blob:/data:/idb:）没有远端副本，画布素材地址已经
 * 是素材，外部直链没有可指向的附件行 —— 这三类都跳过，而不是退回去复制一份字节。
 */
export function isLinkableAttachmentUrl(url: string | null | undefined): boolean {
  const value = (url || '').trim()
  if (!value) return false
  if (/^(blob|data|idb):/i.test(value)) return false
  if (value.includes('/ai-canvas/assets/')) return false
  return attachmentIdFromUrl(value) !== null
}

function readSyncedKeys(): string[] {
  try {
    const raw = localStorage.getItem(SYNCED_ASSET_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : []
  } catch {
    return []
  }
}

function rememberSyncedKey(key: string): void {
  try {
    const keys = readSyncedKeys().filter((item) => item !== key)
    keys.unshift(key)
    localStorage.setItem(SYNCED_ASSET_KEY, JSON.stringify(keys.slice(0, SYNCED_LIMIT)))
  } catch {
    /* 本地存储写满时忽略：本次仍会同步，只是下次可能重复问一次后端 */
  }
}

/** 该地址是否已经同步过（含本次会话内正在处理的） */
export function isAlreadySynced(key: string): boolean {
  return inFlight.has(key) || readSyncedKeys().includes(key)
}

function two(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * 素材名：提示词摘要 + 时间戳。
 *
 * 不带扩展名 —— 这里不再读字节，拿不到 MIME 就只能猜，猜错比不写更糟。后端会用
 * 附件自己的 MIME 补上扩展名。
 */
export function canvasAssetName(meta: CanvasAssetSyncMeta): string {
  const now = new Date()
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(
    now.getHours(),
  )}${two(now.getMinutes())}${two(now.getSeconds())}`
  const summary = (meta.prompt || '').replace(/\s+/g, ' ').trim().slice(0, 24)
  const prefix = summary || (meta.label || '生图结果').trim() || '生图结果'
  return `${prefix}-${stamp}`
}

/** 依次处理，避免一次出 4 张图时把请求打成一串 */
async function runWithLimit<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items]
  const runners = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    let next = queue.shift()
    while (next !== undefined) {
      await worker(next)
      next = queue.shift()
    }
  })
  await Promise.all(runners)
}

async function linkOne(url: string, meta: CanvasAssetSyncMeta): Promise<void> {
  const fileId = attachmentIdFromUrl(url)
  if (fileId === null) {
    throw new Error('不是平台附件地址，无法建引用（不会复制字节）')
  }

  const response = await fetchWithAuth(`${CANVAS_ASSET_PREFIX}/assets/link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fileId,
      category: meta.category || 'other',
      name: canvasAssetName(meta),
      prompt: meta.prompt ? meta.prompt.slice(0, 500) : undefined,
      model: meta.model ? meta.model.slice(0, 200) : undefined,
    }),
  })
  if (!response.ok) {
    let detail = ''
    try {
      const body: unknown = await response.json()
      const message = (body as { message?: unknown })?.message
      detail = typeof message === 'string' ? message : ''
    } catch {
      /* 响应体不是 JSON 时只报状态码 */
    }
    throw new Error(`素材入库失败（HTTP ${response.status}${detail ? `：${detail}` : ''}）`)
  }
}

/**
 * 把一批生成结果同步进 AI 画布素材库。
 *
 * 调用方直接 `void syncImagesToCanvasLibrary(urls, meta)` 即可，函数内部吞掉所有异常，
 * 不会影响出图流程与页面提示。
 *
 * @returns 实际提交建引用的图片数量（过滤掉已同步 / 不可同步之后），便于测试断言
 */
export async function syncImagesToCanvasLibrary(
  urls: Array<string | null | undefined>,
  meta: CanvasAssetSyncMeta = {},
): Promise<number> {
  if (!getToken()) return 0

  const unique = [...new Set(urls.map((url) => (url || '').trim()))]
  const pending = unique.filter((url) => isLinkableAttachmentUrl(url) && !isAlreadySynced(url))
  if (!pending.length) return 0

  pending.forEach((url) => inFlight.add(url))
  try {
    await runWithLimit(pending, LINK_CONCURRENCY, async (url) => {
      try {
        await linkOne(url, meta)
        rememberSyncedKey(url)
      } catch (error) {
        console.warn('[canvas-asset-sync] 生成结果未同步进画布素材库：', url, error)
      }
    })
  } finally {
    pending.forEach((url) => inFlight.delete(url))
  }
  return pending.length
}
