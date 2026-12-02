import type { VideoModel, VideoMode, VideoTask, VideoTaskStatus } from '@/api/video'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'

export type { VideoMode }

/** 生成模式的中文名 */
export const VIDEO_MODE_LABELS: Record<VideoMode, string> = {
  text2video: '文生视频',
  image2video: '图生视频',
  'first-last-frame': '首尾帧',
  reference2video: '参考图',
}

/**
 * 模型没有声明能力时的默认取值。
 *
 * modes 带上 image2video：目录没有声明能力时按「什么都能试」处理，否则模式页签
 * （`modes.length > 1` 才渲染）和参考图上传整块都不会出现，用户就没有图生视频入口。
 */
export const DEFAULT_CAPABILITIES = {
  modes: ['text2video', 'image2video'] as VideoMode[],
  aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
  /** 与常见视频模型档位一致；4K 走 API 合法值 2160p */
  resolutions: ['480p', '720p', '1080p'],
  durations: [5, 6, 8, 10, 15],
  maxReferenceImages: 1,
  audio: false,
}

/** Keep the current value only when the model supports it; otherwise choose its first option. */
export function resolveSupportedOption<T>(
  current: T,
  supported: T[] | null | undefined,
  fallback: T[],
): T {
  const options = supported?.length ? supported : fallback
  return options.includes(current) ? current : options[0]!
}

/** 画廊里的一张卡片：任务 + 派生展示字段 */
export interface VideoCardItem {
  key: string
  taskId: string
  status: VideoTaskStatus
  progress: number
  prompt: string
  /** 任务绑定的模型 key，重试 / 展示名解析用 */
  modelKey: string
  modelLabel: string
  mode: VideoMode | null
  aspectRatio: string
  resolution: string
  duration: number | null
  referenceFileId: number | null
  referenceUrl: string
  lastFrameFileId: number | null
  lastFrameUrl: string
  /** 参考图多图（reference2video） */
  referenceFileIds: number[]
  referenceUrls: string[]
  videoUrl: string
  fileId: number | null
  /**
   * 用户可读的失败说明（已从接口 `error` 翻译）。
   * 原始技术细节仍在接口响应里，F12 查看即可。
   */
  error: string
  ageText: string
  createdAt: string
  /** 能否重试：只有失败/取消的任务可以 */
  canRetry: boolean
  /** 已结束的任务都可以从列表删除（运行中需先取消） */
  canDelete: boolean
}

export type VideoModelOption = VideoModel

export const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const
export const RESOLUTIONS = ['480p', '720p', '1080p', '2160p'] as const
export const DURATIONS = [5, 6, 8, 10, 15] as const

export type AspectRatio = (typeof ASPECT_RATIOS)[number]
export type Resolution = (typeof RESOLUTIONS)[number]

/** 下拉展示文案；提交仍用 720p / 1080p / 2160p */
export function resolutionLabel(value: string): string {
  switch (value) {
    case '720p':
      return '720p HD'
    case '1080p':
      return '1080p Full HD'
    case '2160p':
    case '4K':
      return '4K Ultra HD'
    case '480p':
      return '480p SD'
    default:
      return value
  }
}

/** 时长展示；10 秒及以上提示更耗算力 */
export function durationLabel(seconds: number): string {
  if (seconds >= 10) return `${seconds} 秒 · 耗算力更高`
  return `${seconds} 秒`
}

/** 避免把 HTML 样例里的 4K 原样提交（后端要求 \\d{3,4}p） */
export function normalizeResolution(value: string): string {
  if (value === '4K' || value === '4k') return '2160p'
  return value
}

/** 状态文案 */
export function statusLabel(status: VideoTaskStatus): string {
  switch (status) {
    case 'queued':
      return '排队中'
    case 'running':
      return '生成中'
    case 'succeeded':
      return '已完成'
    case 'failed':
      return '生成失败'
    case 'cancelled':
      return '已取消'
    default:
      return status
  }
}

/** 相对时间，用于卡片角标 */
export function ageTextOf(createdAt: string): string {
  const value = Date.parse(createdAt || '')
  if (!Number.isFinite(value)) return '刚刚'
  const minutes = Math.max(0, Math.round((Date.now() - value) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes}分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}小时前`
  return `${Math.round(hours / 24)}天前`
}

function asVideoMode(value: string | null | undefined): VideoMode | null {
  if (
    value === 'text2video' ||
    value === 'image2video' ||
    value === 'first-last-frame' ||
    value === 'reference2video'
  ) {
    return value
  }
  return null
}

/** 附件 ID 拼成可鉴权访问的内容地址；接口没回 url 时兜底 */
function fileContentUrl(fileId: number | null | undefined, fallback = ''): string {
  if (fallback) return fallback
  if (fileId == null || !Number.isFinite(fileId) || fileId <= 0) return ''
  return `/api/v1/files/${fileId}/content`
}

/**
 * 解析卡片模型展示名。
 *
 * 优先用调用方给的友好名（提交瞬间已知），否则用目录名，再退回 modelKey。
 * 轮询更新时把已有卡片的 modelLabel 传入 preferred，避免被当前选中模型盖掉。
 */
export function resolveCardModelLabel(options: {
  modelKey?: string | null
  catalogName?: string | null
  preferred?: string | null
}): string {
  const preferred = options.preferred?.trim()
  if (preferred) return preferred
  const catalog = options.catalogName?.trim()
  if (catalog) return catalog
  return options.modelKey?.trim() || ''
}

/** 后端任务转卡片 */
export function toCardItem(task: VideoTask, modelLabel?: string): VideoCardItem {
  const createdAt = task.createdAt || ''
  const failed = task.status === 'failed'
  const cancelled = task.status === 'cancelled'
  const referenceFileId = task.referenceFileId ?? null
  const lastFrameFileId = task.lastFrameFileId ?? null
  const referenceFileIds = (task.referenceFileIds ?? []).filter(
    (id): id is number => typeof id === 'number' && id > 0,
  )
  const referenceUrls = referenceFileIds.map((id, index) =>
    fileContentUrl(id, task.referenceUrls?.[index] || ''),
  )
  const modelKey = task.model?.trim() || ''
  return {
    key: task.taskId,
    taskId: task.taskId,
    status: task.status,
    progress: task.progress,
    prompt: task.prompt || '',
    modelKey,
    modelLabel: resolveCardModelLabel({ modelKey, preferred: modelLabel }),
    mode: asVideoMode(task.mode),
    aspectRatio: task.aspectRatio || '',
    resolution: task.resolution || '',
    duration: typeof task.duration === 'number' ? task.duration : null,
    referenceFileId,
    referenceUrl: fileContentUrl(referenceFileId, task.referenceUrl || ''),
    lastFrameFileId,
    lastFrameUrl: fileContentUrl(lastFrameFileId, task.lastFrameUrl || ''),
    referenceFileIds,
    referenceUrls,
    videoUrl: task.videoUrl || '',
    fileId: task.fileId ?? null,
    error: failed
      ? toUserMessage(task.errorMessage, 'generate')
      : cancelled && task.errorMessage
        ? toUserFacingError(task.errorMessage, '任务已取消')
        : '',
    ageText: ageTextOf(createdAt),
    createdAt,
    canRetry: failed || cancelled,
    canDelete: isTerminal(task.status),
  }
}

export const TERMINAL_STATUSES: VideoTaskStatus[] = ['succeeded', 'failed', 'cancelled']

export function isTerminal(status: VideoTaskStatus): boolean {
  return TERMINAL_STATUSES.includes(status)
}

/**
 * 作品库筛选维度。
 *
 * 刻意与状态标签同义，避免出现「已完成」和「成功」两套叫法：
 * busy 覆盖 queued + running，failed 覆盖 failed + cancelled（取消的记录同样要能清理）。
 */
export type GalleryFilter = 'all' | 'succeeded' | 'busy' | 'failed'

export interface GalleryCounts {
  all: number
  succeeded: number
  busy: number
  failed: number
}

/** 作品库筛选项 */
export const GALLERY_FILTERS: Array<{ key: GalleryFilter; label: string }> = [
  { key: 'all', label: '全部作品' },
  { key: 'succeeded', label: '已完成' },
  { key: 'busy', label: '生成中' },
  { key: 'failed', label: '生成失败/回收站' },
]
