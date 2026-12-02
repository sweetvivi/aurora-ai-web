import { fetchModelCatalog, fetchModelFamilies } from './modelCatalog'
import { requestJson } from './backend'

/**
 * 视频创作接口适配层
 * ==================
 *
 * 视频生成是异步的：提交只拿到任务号，结果靠轮询。后端契约见
 * `docs/video-generation-api.md`，对应实现是 `modules/video`。
 *
 * | 操作 | 接口 |
 * | --- | --- |
 * | 模型目录 | `GET /models?type=VIDEO`（版本组） |
 * | 提交任务 | `POST /videos/generations` → 202 `{taskId, status}` |
 * | 查询任务 | `GET /videos/generations/{taskId}` |
 * | 任务历史 | `GET /video-tasks?page=&size=` |
 * | 取消任务 | `POST /videos/generations/{taskId}/cancel` |
 * | 参考图上传 | `POST /files`（multipart，字段 `file`） |
 *
 * 结果 `videoUrl` 指向 `/api/v1/files/{id}/content`，与普通附件同一套鉴权。
 */

/** 任务状态，与后端 `VideoTaskResponse.externalStatus` 一一对应 */
export type VideoTaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

/** 视频生成模式：文生视频 / 图生视频 / 首尾帧 / 参考图 */
export type VideoMode = 'text2video' | 'image2video' | 'first-last-frame' | 'reference2video'

/** 模型能力声明；后端未声明时为 null，前端使用默认值 */
export interface VideoModelCapabilities {
  modes: VideoMode[]
  aspectRatios: string[]
  resolutions: string[]
  durations: number[]
  maxReferenceImages: number
  audio: boolean
}

/** 视频模型下拉项，来自公开模型目录里的 VIDEO 模型 */
export interface VideoModel {
  modelKey: string
  modelName: string
  company: string
  groupKey?: string | null
  description?: string | null
  iconUrl?: string | null
  capabilities?: VideoModelCapabilities | null
  /** 所属厂商 familyKey（families 接口） */
  familyKey?: string
  familyDescription?: string | null
}

/** 厂商 → 模型 两级目录 */
export interface VideoModelFamily {
  familyKey: string
  displayName: string
  iconUrl: string | null
  description: string | null
  configured: boolean
  models: VideoModel[]
}

/** 提交请求 */
export interface VideoGenerationPayload {
  prompt: string
  model?: string
  mode?: VideoMode
  aspectRatio?: string
  resolution?: string
  duration?: number
  /** 首帧附件 ID（image2video / first-last-frame） */
  referenceFileId?: number | null
  /** 尾帧附件 ID，仅 first-last-frame 模式使用 */
  lastFrameFileId?: number | null
  /** 参考图附件 ID 列表，仅 reference2video 模式使用 */
  referenceFileIds?: number[] | null
  conversationId?: number | null
}

/**
 * 后端返回的任务视图。
 *
 * 字段约定（与 `VideoTaskResponse` 对齐）：
 * - `status`：任务状态
 * - `errorMessage`：失败时的短中文（用户可见）；后端为主
 * - `error`：与 `errorMessage` 同值的过渡别名（废弃）
 * - `videoUrl` / `fileId`：仅成功任务有值
 *
 * 展示时读 `errorMessage ?? error`，再用 `toUserFacingError` 兜底历史英文行。
 */
export interface VideoTask {
  taskId: string
  status: VideoTaskStatus
  progress: number
  model?: string | null
  prompt?: string | null
  /** 生成模式；历史任务可能为空 */
  mode?: VideoMode | null
  aspectRatio?: string | null
  resolution?: string | null
  duration?: number | null
  /** 首帧附件 ID */
  referenceFileId?: number | null
  /** 首帧地址（需鉴权） */
  referenceUrl?: string | null
  /** 尾帧附件 ID */
  lastFrameFileId?: number | null
  /** 尾帧地址（需鉴权） */
  lastFrameUrl?: string | null
  /** 参考图附件 ID 列表（reference2video） */
  referenceFileIds?: number[] | null
  /** 参考图地址列表（reference2video） */
  referenceUrls?: string[] | null
  videoUrl?: string | null
  fileId?: number | null
  /** 失败原因（短中文），仅 failed */
  errorMessage?: string | null
  createdAt?: string | null
  completedAt?: string | null
}

interface PageResponse<T> {
  items?: T[]
  total?: number
  page?: number
  size?: number
}

interface UploadedFile {
  id?: number | string
  url?: string
  mimeType?: string
}

/** 拉取 VIDEO 类型的模型目录（扁平） */
export async function fetchVideoModels(options: { force?: boolean } = {}): Promise<VideoModel[]> {
  const catalog = await fetchModelCatalog('VIDEO', { force: options.force })
  return catalog.models
    .map((model) => ({
      modelKey: model.modelKey,
      modelName: model.modelName,
      company: model.company || '',
      groupKey: model.groupKey,
      description: model.description,
      iconUrl: model.iconUrl,
      capabilities: (model.capabilities as VideoModelCapabilities | null) ?? null,
    }))
    .filter((model) => model.modelKey !== '')
}

/** 拉取 VIDEO 厂商 → 模型 两级目录 */
export async function fetchVideoModelFamilies(
  options: { force?: boolean } = {},
): Promise<VideoModelFamily[]> {
  const catalog = await fetchModelFamilies('VIDEO', { force: options.force })
  return catalog.families
    .map((family) => ({
      familyKey: family.familyKey,
      displayName: family.displayName,
      iconUrl: family.iconUrl,
      description: family.description,
      configured: family.configured,
      models: family.models
        .map((model) => ({
          modelKey: model.modelKey,
          modelName: model.modelName,
          company: model.company || family.displayName,
          groupKey: model.groupKey,
          description: model.description,
          iconUrl: model.iconUrl,
          capabilities: (model.capabilities as VideoModelCapabilities | null) ?? null,
          familyKey: family.familyKey,
          familyDescription: family.description,
        }))
        .filter((model) => model.modelKey !== ''),
    }))
    .filter((family) => family.models.length > 0)
}

/** 提交一次生成，返回已受理的任务 */
export async function submitVideoGeneration(payload: VideoGenerationPayload): Promise<VideoTask> {
  return requestJson<VideoTask>('/videos/generations', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

/** 查询单个任务，前端按 5 秒间隔轮询 */
export async function fetchVideoTask(taskId: string): Promise<VideoTask> {
  return requestJson<VideoTask>(`/videos/generations/${encodeURIComponent(taskId)}`)
}

/** 任务历史，镜像「我的作品」 */
export async function fetchVideoTasks(page = 0, size = 20): Promise<VideoTask[]> {
  const result = await requestJson<PageResponse<VideoTask>>(
    `/video-tasks?page=${page}&size=${size}`,
  )
  return result.items ?? []
}

/** 取消在途任务；对已结束的任务重复调用不会报错 */
export async function cancelVideoTask(taskId: string): Promise<void> {
  await requestJson<void>(`/videos/generations/${encodeURIComponent(taskId)}/cancel`, {
    method: 'POST',
  })
}

/**
 * 删除一条已结束的作品：任务记录 + 生成视频附件一并删除。
 * 运行中的任务返回 409，需要先取消。
 */
export async function deleteVideoTask(taskId: string): Promise<void> {
  await requestJson<void>(`/video-tasks/${encodeURIComponent(taskId)}`, {
    method: 'DELETE',
  })
}

/** 上传视频用图片（首帧 / 尾帧 / 参考图），返回附件 ID 与可展示地址 */
export async function uploadVideoReference(file: File): Promise<{ fileId: number; url: string }> {
  const formData = new FormData()
  formData.append('file', file)
  const uploaded = await requestJson<UploadedFile>('/files', {
    method: 'POST',
    body: formData,
  })
  const fileId = Number(uploaded.id)
  if (!Number.isFinite(fileId) || fileId <= 0) {
    throw new Error('上传成功但未返回附件 ID')
  }
  return { fileId, url: uploaded.url || '' }
}
