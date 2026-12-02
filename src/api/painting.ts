import { fetchModelCatalog } from './modelCatalog'
import { GENERATION_REQUEST_TIMEOUT_MS, httpStatusOf, requestJson, toTimeText } from './backend'
import { CONVERSATION_TYPE_PAINTING, PAINTING_TITLE_PREFIX } from '@/utils/conversationKind'

/**
 * 绘画（Draw Studio）接口适配层
 * ============================
 *
 * 后端没有独立的「绘画任务」表，一张作品在服务端的真实形态是：
 *
 *   conversation（标题 `AI绘画：{prompt}`）  ←→  file（image/*，挂在会话下）
 *
 * 因此：
 * - 生成 = 建会话 → 追加用户消息 → `POST /images/generations`（带 conversationId + source=painting）
 * - 作品列表 = `GET /conversations` + `GET /files?source=painting`，在本地按 conversationId
 *   补提示词（不再对每个会话单独请求一次 files）
 * - 删除单张 = `DELETE /files/{id}`；删除整组 = `DELETE /conversations/{id}`
 *
 * 归属靠附件的 `source` 字段（V77）。在此之前只能靠 `assetType` 猜，而「图片生成」「智能修图」
 * 写的也是 generated / edit_result，于是绘画广场会把别的页面的图当成自己的作品列出来。
 *
 * 缺失接口见 `docs/drawStudioApi.md`。
 */

/** 附件在服务端的用途，与 MIME 类型相互独立 */
export type FileAssetType = 'reference' | 'generated' | 'edit_result' | 'chat_attachment'

/** 可以作为生成作品展示的资源类型 */
function isGalleryAssetType(assetType: FileAssetType | string | null | undefined): boolean {
  return assetType === 'generated' || assetType === 'edit_result'
}

/** 单张绘画图片（GeneratedImage / UploadedFile 的公共子集） */
export interface PaintingImage {
  /** 平台附件 ID；上游只给临时直链时为 null（此时无法删除） */
  fileId: number | null
  url: string
  /** 图片是否由本平台存储（true 时 url 指向 /api/v1/files/{id}/content） */
  owned: boolean
  mimeType: string
  /** 资源用途；展示 generated / edit_result，参考图与普通附件不进入作品列表 */
  assetType?: FileAssetType | string | null
  /** 上游实际使用的提示词，可能为空 */
  revisedPrompt: string
}

export interface Painting {
  /** 作品归属的会话 ID */
  id: number
  prompt: string
  model: string
  width: number
  height: number
  count: number
  failedCount: number
  /**
   * 上游每次调用实际返回的模型名（去重）。
   *
   * <p>同一批图如果返回了不止一个模型，说明网关在多个渠道之间轮询，而不同渠道对
   * `size` 的支持、提示词遵循度并不一致 —— 用户看到的「这批发 21:9，下一张变 16:9」
   * 或「内容与提示词无关」往往就是这里来的。仅作诊断，不影响请求。</p>
   */
  servedModels: string[]
  urls: string[]
  /** 与 urls 同序的完整图片信息 */
  images: PaintingImage[]
  createdAt: string
  updatedAt?: string
}

/** 绘画页模型下拉项，来自公开模型目录里的 IMAGE 模型 */
export interface PaintingModel {
  modelKey: string
  modelName: string
  company: string
  description: string
  free: boolean
  consumePoints: number
}

/** 图片列表（图片广场 / 生成结果区）用的一行数据 */
export interface PaintingGalleryItem extends PaintingImage {
  /** 生成该图片的提示词；会话已删时退化为原始文件名 */
  prompt: string
  conversationId: number
  createdAt: string
}

interface PageResponse<T> {
  items?: T[]
  total?: number
  page?: number
  size?: number
}

interface ConversationSummary {
  id?: number | string
  title?: string
  conversationType?: string
  modelId?: number | string | null
  messageCount?: number
  createdAt?: string
  updatedAt?: string
}

interface UploadedFile {
  id?: number | string
  originalName?: string
  mimeType?: string
  extension?: string
  assetType?: FileAssetType | string | null
  status?: string
  url?: string
  conversationId?: number | string | null
  messageId?: number | string | null
  createdAt?: string
  /** 出图用的提示词；V88 之前的历史数据为空 */
  prompt?: string | null
  /** 产出该图的页面，只作追溯用，不再决定可见性 */
  source?: string | null
}

interface GeneratedImage {
  fileId?: number | null
  url?: string | null
  owned?: boolean
  assetType?: FileAssetType | string | null
  mimeType?: string | null
  revisedPrompt?: string | null
}

interface ImageGenerationResponse {
  created?: string
  model?: string
  count?: number
  images?: GeneratedImage[]
}

/** 会话 id 兼容 number / string（后端偶尔返回数字字符串） */
function conversationId(value: number | string | null | undefined): number {
  return Number(value ?? 0)
}

/** 会话标题 → 提示词（去掉本站约定的前缀） */
function promptOf(conversation: ConversationSummary): string {
  const title = conversation.title || ''
  return title.startsWith(PAINTING_TITLE_PREFIX) ? title.slice(PAINTING_TITLE_PREFIX.length) : title
}

/** 把后端的 GeneratedImage / UploadedFile 统一成页面用的 PaintingImage */
function toPaintingImage(source: GeneratedImage | UploadedFile): PaintingImage | null {
  const url = source.url || ''
  if (!url) return null
  const rawId = Number((source as GeneratedImage).fileId ?? (source as UploadedFile).id ?? 0)
  const fileId = rawId > 0 ? rawId : null
  return {
    fileId,
    url,
    // 生成接口显式返回 owned；附件列表里的图片一定是本平台存储的
    owned: (source as GeneratedImage).owned ?? fileId !== null,
    mimeType: source.mimeType || 'image/png',
    assetType: source.assetType ?? null,
    revisedPrompt: (source as GeneratedImage).revisedPrompt || '',
  }
}

/** 公开图像版本组目录：`GET /api/v1/models?type=IMAGE` */
export async function fetchPaintingModels(
  options: { force?: boolean } = {},
): Promise<PaintingModel[]> {
  const catalog = await fetchModelCatalog('IMAGE', { force: options.force })
  return catalog.models
    .map((model) => ({
      modelKey: model.modelKey,
      modelName: model.modelName,
      company: model.company || '',
      description: model.description || '',
      free: model.free,
      consumePoints: model.consumePoints,
    }))
    .filter((model) => Boolean(model.modelKey))
}

/**
 * 绘画会话（作品容器），按最近更新倒序。
 *
 * <p>V94 起后端按 `conversation_type` 区分：绘画建会话时声明 `PAINTING`，
 * 聊天只查 `CHAT`，两边历史彻底分开。早于 V94 的存量会话由迁移按标题前缀回填。</p>
 */
async function listPaintingConversations(page = 0, size = 100): Promise<ConversationSummary[]> {
  const res = await requestJson<PageResponse<ConversationSummary>>(
    `/conversations?page=${page}&size=${size}&type=${CONVERSATION_TYPE_PAINTING}`,
  )
  return (res.items ?? []).sort((a, b) => toTimeText(b.updatedAt).localeCompare(toTimeText(a.updatedAt)))
}

/**
 * 共用作品列表，按生成时间倒序。
 *
 * 从 V88 起四个页面读同一份数据（`/files/works`）：别处产出的图在这里也能看到，
 * 在绘画页删除就是真删，别的页面同时消失。`source` 只用来标注来源。
 */
async function listImageFiles(
  page = 0,
  size = 24,
): Promise<{ items: UploadedFile[]; total: number }> {
  const res = await requestJson<PageResponse<UploadedFile>>(
    `/files/works?page=${page}&size=${size}`,
  )
  return {
    items: (res.items ?? []).filter((file) => (file.mimeType || '').startsWith('image/')),
    total: res.total ?? 0,
  }
}

/** 一页绘画作品 */
export interface PaintingGalleryPage {
  items: PaintingGalleryItem[]
  /** 还有更早的作品可加载 */
  hasMore: boolean
}

/**
 * 作品广场数据：两个请求搞定，本地归组。返回结果按图片上传时间倒序（最新在前）。
 *
 * 分页只翻「附件」这一侧。会话仅用于补提示词，所以固定取最近 100 个 —— 让它跟着页码翻的话，
 * 第 2 页的图会全部对不上会话，卡片说明退化成文件名。
 */
export async function fetchPaintingGallery(page = 0, size = 24): Promise<PaintingGalleryPage> {
  const [conversations, files] = await Promise.all([
    listPaintingConversations(0, 100),
    listImageFiles(page, size),
  ])

  const promptById = new Map<number, string>()
  conversations.forEach((item) => promptById.set(conversationId(item.id), promptOf(item)))

  const gallery: PaintingGalleryItem[] = []
  for (const file of files.items) {
    // 后端 `/files/works` 只返回生成的图（generated / edit_result），这里仍守住一条：
    // 万一以后接口放宽，参考图不该出现在作品列表里。
    if (file.assetType && !isGalleryAssetType(file.assetType)) continue
    const cid = conversationId(file.conversationId)
    const image = toPaintingImage(file)
    if (!image) continue
    const isEditResult = file.assetType === 'edit_result'
    gallery.push({
      ...image,
      // 提示词优先用附件自带的那份（V88 起落库，跨页面也能拿到），会话标题只在不属于
      // 绘画会话时兜底。兜底文案要中性：工具库（抠图/修复/风格转换）也走 edit_result。
      prompt: file.prompt
        || promptById.get(cid)
        || (isEditResult ? '图片处理结果' : file.originalName || ''),
      conversationId: cid,
      createdAt: toTimeText(file.createdAt),
    })
  }
  return { items: gallery, hasMore: (page + 1) * size < files.total }
}

/** 作品列表（按会话聚合的形态，供需要分组的场景使用） */
export async function fetchPaintings(): Promise<Painting[]> {
  const { items: gallery } = await fetchPaintingGallery()
  const grouped = new Map<number, PaintingGalleryItem[]>()
  gallery.forEach((item) => {
    const list = grouped.get(item.conversationId) ?? []
    list.push(item)
    grouped.set(item.conversationId, list)
  })
  return [...grouped.entries()].map(([id, images]) => ({
    id,
    prompt: images[0]?.prompt || '',
    model: '',
    width: 1024,
    height: 1024,
    count: images.length,
    failedCount: 0,
    servedModels: [],
    urls: images.map((image) => image.url),
    images,
    createdAt: images[0]?.createdAt || '',
  }))
}

/**
 * 创建绘画任务：建会话 → 记一条用户消息 → 调生图接口。
 * 生成出来的图片会以附件形式挂在该会话下，因此 `images[].url` 就是
 * `/api/v1/files/{id}/content`，可直接用于展示与下载。
 */
export async function createPainting(
  payload: {
    prompt: string
    /** 图像版本组 key（公开目录里的 modelKey） */
    model?: string
    width?: number
    height?: number
    count?: number
    quality?: string
    /** 尺寸字符串，支持 `auto` 与 `1024x1024`；优先级高于 width/height */
    size?: string
  },
  options?: {
    /**
     * 会话一建好就回调，不等出图。
     *
     * <p>下面这次生图是同步长请求：它挂到出图才返回，刷新页面会把浏览器这端断开，
     * 服务端却会继续跑完并落库。调用方只有提前拿到会话 id，刷新后才知道该盯哪个会话
     * 的新图（见 `paintingJob.readInflight`），否则结果只能等用户自己去历史里翻。
     */
    onConversation?: (conversationId: number) => void
    /** Stop submitting additional billed requests if the active account has changed. */
    isCurrentOwner?: () => boolean
  },
): Promise<Painting> {
  const prompt = payload.prompt.trim()
  if (!prompt) {
    throw new Error('请先输入画面描述')
  }

  const title = `${PAINTING_TITLE_PREFIX}${prompt.slice(0, 180)}`
  const conversation = await requestJson<ConversationSummary>('/conversations', {
    method: 'POST',
    // 声明类型：聊天只查 CHAT，这条作品容器不会混进对话记录（V94 起后端支持）
    body: JSON.stringify({ title, conversationType: CONVERSATION_TYPE_PAINTING }),
  })
  const id = conversationId(conversation.id)
  options?.onConversation?.(id)

  await requestJson<unknown>(`/conversations/${id}/messages`, {
    method: 'POST',
    body: JSON.stringify({ content: prompt }),
  })

  const width = payload.width ?? 1024
  const height = payload.height ?? 1024
  const count = Math.min(4, Math.max(1, payload.count ?? 1))
  // Some OpenAI-compatible image gateways ignore n > 1. Match the reference-image
  // path: request one image per call, but attach every result to this same painting.
  const attempts: PromiseSettledResult<ImageGenerationResponse>[] = []
  for (let index = 0; index < count; index += 1) {
    if (options?.isCurrentOwner && !options.isCurrentOwner()) break
    try {
      attempts.push({
        status: 'fulfilled',
        value: await requestJson<ImageGenerationResponse>('/images/generations', {
          method: 'POST',
          // 同步等出图：默认 30s 会在正常的慢模型上被本地掐断。
          timeoutMs: GENERATION_REQUEST_TIMEOUT_MS,
          body: JSON.stringify({
            prompt,
            model: payload.model || undefined,
            size: payload.size || `${width}x${height}`,
            quality: payload.quality || 'auto',
            count: 1,
            conversationId: id,
            source: 'painting',
          }),
        }),
      })
    } catch (reason) {
      attempts.push({ status: 'rejected', reason })
      // A transport failure or timeout can leave a billed upstream job running;
      // do not start more images when its outcome is unknown.
      const status = httpStatusOf(reason)
      if (status === null || [401, 402, 429].includes(status)) break
    }
  }

  const successful = attempts.flatMap((attempt) =>
    attempt.status === 'fulfilled' ? [attempt.value] : [],
  )
  // 逐次收集模型名：网关在多渠道间轮询时，同一批图可能由不同模型产出，
  // 尺寸支持和提示词遵循度都会不一致（见 Painting.servedModels 注释）。
  const servedModels = [
    ...new Set(
      successful
        .map((item) => (item.model || '').trim())
        .filter((name) => name.length > 0),
    ),
  ]
  const images = successful.flatMap((result) => result.images ?? []).slice(0, count)
    .map((image) => toPaintingImage(image))
    .filter((image): image is PaintingImage => image !== null)

  if (!images.length) {
    const failure = attempts.find((attempt) => attempt.status === 'rejected')
    if (failure?.status === 'rejected') throw failure.reason
    throw new Error('生成结果暂不可用，请稍后重试')
  }
  const result = successful.find((item) => item.images?.some((image) => image.url))!

  return {
    id,
    prompt,
    model: result.model || payload.model || '',
    width,
    height,
    count: images.length,
    failedCount: count - images.length,
    servedModels,
    urls: images.map((image) => image.url),
    images,
    createdAt: toTimeText(result.created),
  }
}

/** 删除一张已生成的图片：`DELETE /api/v1/files/{id}` */
export async function removePaintingImage(fileId: number): Promise<void> {
  await requestJson<null>(`/files/${fileId}`, { method: 'DELETE' })
}

/** 删除整件作品（连同会话与挂载的附件）：`DELETE /api/v1/conversations/{id}` */
export async function removePainting(id: number): Promise<void> {
  await requestJson<null>(`/conversations/${id}`, { method: 'DELETE' })
}

/** 上传参考图，返回带 fileId 的图片信息（生成时可挂到会话里） */
export async function uploadPaintingAsset(
  file: File,
  conversationIdValue?: number,
): Promise<PaintingImage> {
  const formData = new FormData()
  formData.append('file', file)
  const query = conversationIdValue ? `?conversationId=${conversationIdValue}` : ''
  const uploaded = await requestJson<UploadedFile>(`/files${query}`, {
    method: 'POST',
    body: formData,
  })
  const image = toPaintingImage(uploaded)
  if (!image) {
    throw new Error('上传成功但未返回图片地址')
  }
  return image
}

/** 上传参考图，仅需要地址时用这个 */
export async function uploadPaintingImage(
  file: File,
  conversationIdValue?: number,
): Promise<string> {
  const image = await uploadPaintingAsset(file, conversationIdValue)
  return image.url
}
