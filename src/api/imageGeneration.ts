/**
 * 「图片生成」接口层
 *
 * 数据源与链路：
 *   - 模型列表：公开版本组目录 GET /models?type=IMAGE
 *   - 生图：POST /images/generations
 *   - 上传：POST /files
 *
 * 历史作品：以服务端附件为准（`GET /files?source=image_generation`）。附件表不保存提示词，
 * 所以提示词仍留在 localStorage 里按「用户 + 附件 ID」缓存，两者合并展示 —— 换设备能看到图
 * （只是没有当时的提示词），同一浏览器换账号也不会串到别人的提示词。
 */
import {
  generateImage as requestGenerateImage,
  uploadChatAttachment,
} from '@/api/chat'
import { httpStatusOf } from '@/api/backend'
import { fetchImageWorks, removeImageWork } from '@/api/imageWorks'
import { fetchModelCatalog } from '@/api/modelCatalog'
import { toUserMessage } from '@/utils/backendError'

/* ------------------------------ 类型 ------------------------------ */

/** 供 UI 选择器使用的图片模型项 */
export interface ImageModelOption {
  value: string
  label: string
  desc: string
}

/** 单张生成结果 */
export interface ImageResultImage {
  index: number
  url: string
  /** 平台附件 ID；上游只给临时直链时为 null */
  fileId: number | null
  owned: boolean
  mimeType: string
  assetType: string | null
}

/** 一页服务端作品 */
export interface StoredImagePage {
  items: StoredImageItem[]
  /** 该账号下的作品总数，用于判断还有没有更早的 */
  total: number
}

/** 服务端作品列表里的一项（`/files/works`，四个页面共用同一份数据） */
export interface StoredImageItem {
  fileId: number
  url: string
  mimeType: string
  assetType: string | null
  /** 出图用的提示词；V88 之前的历史数据为空 */
  prompt: string | null
  /** 出图用的模型（上游 key）；V91 之前的历史数据为空 */
  model: string | null
  createdAt: string
  originalName: string
}

export type ImageTaskStatus = 'pending' | 'generating' | 'success' | 'failed'

/** 一次生成记录（前端内存态，用于结果展示） */
export interface ImageTask {
  id: string
  prompt: string
  negativePrompt: string
  model: string
  size: string
  width: number
  height: number
  count: number
  status: ImageTaskStatus
  images: ImageResultImage[]
  revisedPrompt?: string
  errorMessage?: string
  /** HTTP 状态，供页面识别模型类型不匹配或版本组失效 */
  errorStatus?: number
  createdAt: string
  updatedAt: string
}

export interface CreateImageTaskPayload {
  prompt: string
  negativePrompt?: string
  /** 公开目录返回的图像版本组 modelKey */
  model: string
  size: string
  width?: number
  height?: number
  count?: number
}

/* ------------------------------ 模型列表 ------------------------------ */

/** 取公开目录中已经加入版本组的 IMAGE 模型，同组成员只显示一次。 */
export async function fetchImageModels(
  options: { force?: boolean } = {},
): Promise<ImageModelOption[]> {
  const catalog = await fetchModelCatalog('IMAGE', { force: options.force })
  return catalog.models.map((model) => ({
    value: model.modelKey,
    label: model.modelName,
    desc: [model.company, model.description].filter(Boolean).join(' · '),
  }))
}

/* ------------------------------ 生图 ------------------------------ */

function nowStr() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes(),
  )}:${pad(d.getSeconds())}`
}

/** 生成图片（真实调用后端），失败时返回带错误信息的记录而不抛出 */
export async function createImageTask(data: CreateImageTaskPayload): Promise<ImageTask> {
  const stamp = nowStr()
  const base: ImageTask = {
    id: `ig_${Date.now()}`,
    prompt: data.prompt,
    negativePrompt: data.negativePrompt || '',
    model: data.model ?? '',
    size: data.size,
    width: data.width ?? 1024,
    height: data.height ?? 1024,
    count: data.count ?? 1,
    status: 'generating',
    images: [],
    createdAt: stamp,
    updatedAt: stamp,
  }

  try {
    const result = await requestGenerateImage({
      model: data.model,
      prompt: data.prompt,
      n: data.count ?? 1,
      size: data.size,
    })
    const images: ImageResultImage[] = (result.items || []).map((item, index) => ({
      index,
      url: item.url,
      fileId: item.fileId,
      owned: item.owned,
      mimeType: item.mimeType,
      assetType: item.assetType,
    }))
    return {
      ...base,
      images,
      revisedPrompt: result.revisedPrompt,
      status: images.length ? 'success' : 'failed',
      errorMessage: images.length ? undefined : '生图未返回图片，请检查厂商配置与额度后重试',
      updatedAt: nowStr(),
    }
  } catch (err) {
    return {
      ...base,
      status: 'failed',
      errorMessage: toUserMessage(err, 'generate'),
      errorStatus: httpStatusOf(err) ?? undefined,
      updatedAt: nowStr(),
    }
  }
}

/* ------------------------------ 作品列表 ------------------------------ */

/**
 * 历史作品，来自服务端（`/files/works`）。
 *
 * 用服务端列表而不是纯 localStorage：换设备/清缓存后作品还在，且能反映在别处被删掉的图。
 * 从 V88 起提示词也随附件存了一份，所以别的页面产出的图在这里同样有说明文字；
 * 本地缓存只用来补「修订后提示词」这种服务端没存的字段。
 *
 * 取数与删除都落在 `api/imageWorks.ts`，四个页面共用同一套实现。
 */
export async function fetchStoredImages(page = 0, size = 24): Promise<StoredImagePage> {
  const result = await fetchImageWorks(page, size)
  return { items: result.items, total: result.total }
}

/** 删除一张作品：先删服务端附件，本地列表随后再移除 */
export async function removeStoredImage(fileId: number): Promise<void> {
  await removeImageWork(fileId)
}

/** 上传参考图并保留附件 ID，供画布图生图与预览使用 */
export async function uploadImageReference(file: File): Promise<{
  fileId: number | null
  url: string
}> {
  const uploaded = await uploadChatAttachment(file)
  return {
    fileId: uploaded.id > 0 ? uploaded.id : null,
    url: uploaded.url,
  }
}

/** 上传参考图，只返回可访问 URL（修图页等只需要地址的调用方） */
export async function uploadImage(file: File): Promise<string> {
  const uploaded = await uploadImageReference(file)
  return uploaded.url
}
