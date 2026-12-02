import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import {
  createImageTask,
  fetchStoredImages,
  removeStoredImage,
  uploadImageReference,
} from '@/api/imageGeneration'
import { generateCanvasImage } from '@/api/aiCanvas'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import { dedupeWorkItems, workItemKey } from '@/utils/workItemKey'
import { syncImagesToCanvasLibrary } from '@/utils/canvasAssetSync'
import { useAuthStore } from '@/stores/auth'
import { useAccountUsageSummary } from '@/composables/useAccountUsageSummary'
import type { GalleryImageItem } from '@/views/image-generation/types'

/**
 * 图片生成全局状态。
 *
 * 为什么需要它：图片生成是「栏目子路由」（/image-generation 挂在 ToolsShell 下），
 * 用户切到其它栏目（如超级智能体）时，ImageGenerationView 会被卸载，
 * 原先挂在组件实例上的 submitting / gallery / 异步结果回调全部丢失，导致
 * 「切走后生成中断、切回既无进度也无图」。
 *
 * 把「正在生成」状态与作品结果提升到全局 store 后：
 *   - 生成任务在组件卸载后仍能继续（store 是全局单例）；
 *   - 结果实时写入 gallery，切回即可见；
 *   - 左侧全局导航可读取 generating，展示「生成中」图标。
 *
 * 作品列表的真相在服务端（`/files?source=image_generation`，V77 起附件带来源）。
 * 附件表没有提示词字段，所以这里额外用 localStorage 缓存「附件 ID → 提示词/模型名」：
 *   - 换设备登录：图还在（来自服务端），提示词为空 —— 好过整个作品列表消失；
 *   - 同一浏览器换账号：缓存按 userId 分键，不会看到上一个账号的提示词；
 *   - 在别处（绘画页 / 管理端）删掉的图，这里刷新后不再出现。
 *
 * 注意：展示地址（受保护附件的 blob URL）仍由组件侧的 useProtectedMedia 管理，
 * 组件挂载 / gallery 变化时统一 loadMany，store 只负责「数据」。
 */
const LS_KEY_PROMPTS = 'ig:prompts:v2'
/** 旧版本把整份作品存在一个不分用户的键里，首次进入时把提示词迁出来 */
const LS_KEY_LEGACY = 'ig:gallery:v1'
/** 每页作品数。服务端一直支持分页，之前写死 60 导致第 61 张起在页面上消失 */
const GALLERY_PAGE_SIZE = 24

/**
 * 清晰度：1K / 2K / 4K → 1024 / 2048 / 4096。
 *
 * 三处必须一致，否则用户「加不加参考图」会得到两档画质：本页（1024/1536/2048）、
 * 画布后端 `AiCanvasGenerationService.imageSize`（1024×倍数）、智能修图（1024/2048/4096）。
 * 上游实测接受 4096×4096，所以按真 4K 给，不再对 4K 打折。
 */
const RESOLUTION_SIZE: Record<string, { width: number; height: number; size: string }> = {
  '1K': { width: 1024, height: 1024, size: '1024x1024' },
  '2K': { width: 2048, height: 2048, size: '2048x2048' },
  '4K': { width: 4096, height: 4096, size: '4096x4096' },
}
const DEFAULT_RESOLUTION = RESOLUTION_SIZE['1K']!

export interface GenerateRequest {
  prompt: string
  modelValue: string
  selectedModelLabel: string
  resolution: string
  count: number
  references: { file: File }[]
}

export interface GenerateResult {
  ok: boolean
  message?: string
  /** 后端 HTTP 状态，供页面识别模型失效后自动刷新模型目录 */
  status?: number
  count?: number
  failedCount?: number
  items?: GalleryImageItem[]
}

/** 本地缓存的提示词，按「附件 ID」索引 */
interface PromptRecord {
  prompt: string
  revisedPrompt?: string
  modelName?: string
}

function promptKey(fileId: number | null, url: string): string {
  return fileId ? `file:${fileId}` : `url:${url}`
}

function parseFileId(url: string): number | null {
  const match = url.match(/\/files\/(\d+)\/content/i)
  const id = Number(match?.[1] ?? 0)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

/**
 * 参考图上传缓存：同一张 File 反复生成只上传一次。
 *
 * 用 WeakMap 而不是普通 Map，页面丢弃参考图后条目会自动回收，不需要手动清理。
 * 失败时把条目删掉，否则一次网络抖动会让这张图永远"上传失败"。
 */
const referenceUploads = new WeakMap<File, Promise<{ fileId: number | null; url: string }>>()

function uploadReferenceOnce(file: File) {
  const cached = referenceUploads.get(file)
  if (cached) return cached
  const task = uploadImageReference(file).catch((error) => {
    referenceUploads.delete(file)
    throw error
  })
  referenceUploads.set(file, task)
  return task
}

export const useImageGenerationStore = defineStore('imageGeneration', () => {
  const auth = useAuthStore()
  const gallery = ref<GalleryImageItem[]>([])
  const generating = ref(false)
  const loading = ref(false)
  const loadingMore = ref(false)
  /** 已加载到第几页（从 0 开始），以及是否还有更早的作品 */
  const galleryPage = ref(0)
  const hasMore = ref(false)
  const lastPrompt = ref('')
  const hydrated = ref(false)
  /** 最近一次拉取历史作品失败的原因；页面据此提示，不静默吞掉 */
  const loadError = ref('')
  let stateEpoch = 0

  function resetForAccountChange() {
    stateEpoch += 1
    gallery.value = []
    generating.value = false
    loading.value = false
    loadingMore.value = false
    galleryPage.value = 0
    hasMore.value = false
    lastPrompt.value = ''
    loadError.value = ''
  }

  watch(
    () => [auth.isLoggedIn, auth.user?.id] as const,
    ([loggedIn, userId], previous) => {
      if (previous && loggedIn === previous[0] && userId === previous[1]) return
      resetForAccountChange()
    },
  )

  function cacheKey(): string {
    return `${LS_KEY_PROMPTS}:${auth.user?.id ?? 'anon'}`
  }

  function readPrompts(): Record<string, PromptRecord> {
    try {
      const raw = localStorage.getItem(cacheKey())
      if (!raw) return {}
      const parsed: unknown = JSON.parse(raw)
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, PromptRecord>) : {}
    } catch {
      return {}
    }
  }

  function writePrompts(prompts: Record<string, PromptRecord>) {
    try {
      localStorage.setItem(cacheKey(), JSON.stringify(prompts))
    } catch {
      /* 存储满 / 隐私模式：提示词丢了不影响图，静默忽略 */
    }
  }

  /** 把一次出图的提示词记进本地缓存（key 用附件 ID，删图时同步清掉） */
  function rememberPrompts(items: GalleryImageItem[]) {
    const prompts = readPrompts()
    for (const item of items) {
      if (!item.prompt) continue
      prompts[promptKey(item.fileId, item.url)] = {
        prompt: item.prompt,
        revisedPrompt: item.revisedPrompt,
        modelName: item.modelName,
      }
    }
    writePrompts(prompts)
  }

  function forgetPrompts(keys: string[]) {
    const prompts = readPrompts()
    for (const key of keys) delete prompts[key]
    writePrompts(prompts)
  }

  /**
   * 旧版本的作品列表（`ig:gallery:v1`）：不分用户、没有附件 ID。
   * 只把能对上附件的提示词迁进新缓存 —— 直链产物（fileId 为空）是上游临时地址，迁过去也打不开。
   */
  function migrateLegacyCache() {
    const prompts = readPrompts()
    try {
      const raw = localStorage.getItem(LS_KEY_LEGACY)
      if (!raw) return
      const legacy: unknown = JSON.parse(raw)
      localStorage.removeItem(LS_KEY_LEGACY)
      if (!Array.isArray(legacy)) return
      for (const item of legacy as Partial<GalleryImageItem>[]) {
        const url = typeof item?.url === 'string' ? item.url : ''
        const fileId = item?.fileId ?? parseFileId(url)
        if (!fileId || !item?.prompt) continue
        prompts[`file:${fileId}`] = {
          prompt: item.prompt,
          revisedPrompt: item.revisedPrompt,
          modelName: item.modelName,
        }
      }
      writePrompts(prompts)
    } catch {
      /* 数据损坏时忽略，旧键留着下次再试 */
    }
  }

  /**
   * 卡片身份：只认「哪张文件」，**不要拼 createdAt**。
   *
   * 本地刚生成的卡用 `nowStr()`（`2026-11-06 08:40:12`），服务端列表经 `toIsoTimestamp`
   * 归一成 ISO（`2026-11-06T08:40:12.000Z`）——同一张图会算出两个 key。
   * 恰好在生成期间有别处的 `refresh()` 在飞（进页面、切栏目回来、登录态恢复），
   * 它先落一张服务端卡、随后 `prependImages` 再补一张本地卡，画廊里就是两张一模一样的图；
   * 多选与删除都按 key 走，删掉其中一张后另一张还会变成死链。
   *
   * 口径见 `@/utils/workItemKey`：有附件 ID 用 ID，直链产物退化成归一化 URL。
   */
  function cardKey(item: GalleryImageItem): string {
    return workItemKey(item)
  }

  function sortByCreatedAtDesc(items: GalleryImageItem[]): GalleryImageItem[] {
    return [...items].sort((a, b) => {
      const left = Date.parse(a.createdAt) || 0
      const right = Date.parse(b.createdAt) || 0
      return right - left
    })
  }

  /**
   * 从服务端取回历史作品，并用本地缓存补上提示词。
   *
   * 失败时保留当前列表（多数是断网或登录过期），把原因放到 loadError 让页面提示，
   * 不要清空 —— 用户会以为作品被删了。
   */
  async function refresh(): Promise<void> {
    const requestEpoch = stateEpoch
    if (!hydrated.value) {
      hydrated.value = true
      if (auth.isLoggedIn) {
        migrateLegacyCache()
      } else {
        try {
          localStorage.removeItem(LS_KEY_LEGACY)
        } catch {
          /* Storage can be disabled; no anonymous legacy cache is usable. */
        }
      }
    }
    // 未登录（游客态）时没有作品可拉：发请求只会换回 401，页面还会弹一句「登录已失效」
    if (!auth.isLoggedIn) {
      gallery.value = []
      return
    }
    loading.value = true
    loadError.value = ''
    try {
      const nextGallery = await loadPage(0)
      if (requestEpoch !== stateEpoch) return
      gallery.value = nextGallery
      galleryPage.value = 0
    } catch (error) {
      loadError.value = toUserMessage(error, 'load')
    } finally {
      loading.value = false
    }
  }

  /** 拉一页历史作品并补上本地缓存的提示词，同时更新「还有更多」 */
  async function loadPage(page: number): Promise<GalleryImageItem[]> {
    const stored = await fetchStoredImages(page, GALLERY_PAGE_SIZE)
    const prompts = readPrompts()
    const items = stored.items.map((file) => {
      const cached = prompts[promptKey(file.fileId, file.url)]
      return {
        fileId: file.fileId,
        url: file.url,
        owned: true,
        mimeType: file.mimeType,
        assetType: file.assetType,
        revisedPrompt: cached?.revisedPrompt || '',
        prompt: file.prompt || cached?.prompt || '',
        conversationId: 0,
        createdAt: file.createdAt,
        // 服务端记录的模型优先（V91 起有），取不到才退回本机缓存
        modelName: file.model || cached?.modelName || '',
      } satisfies GalleryImageItem
    })
    hasMore.value = (page + 1) * GALLERY_PAGE_SIZE < stored.total
    return sortByCreatedAtDesc(items)
  }

  /**
   * 加载更早的作品。
   *
   * 新生成的图会插到列表最前，翻页时同一张可能再次出现，所以按卡片 key 去重；失败不打断现有列表。
   */
  async function loadMore(): Promise<void> {
    if (loadingMore.value || loading.value || !hasMore.value) return
    loadingMore.value = true
    const requestEpoch = stateEpoch
    loadError.value = ''
    try {
      const nextPage = galleryPage.value + 1
      const page = await loadPage(nextPage)
      if (requestEpoch !== stateEpoch) return
      gallery.value = [...gallery.value, ...dedupeWorkItems(gallery.value, page)]
      galleryPage.value = nextPage
    } catch (error) {
      loadError.value = toUserMessage(error, 'load')
    } finally {
      loadingMore.value = false
    }
  }

  function prependImages(items: GalleryImageItem[]) {
    const fresh = dedupeWorkItems(gallery.value, items)
    // 不再截断到 60 张：列表的真相在服务端，本地裁剪会让新图挤掉还没翻到的旧图
    gallery.value = [...fresh, ...gallery.value]
    rememberPrompts(fresh)
  }

  /**
   * 新生成的图片顺手同步进 AI 画布素材库。
   *
   * 只在这里（出图成功）调用：刷新历史作品时不触发，避免一进页面就把老作品全灌进素材库。
   * 同步失败不打断出图，页面上也不会弹提示。
   */
  function syncToCanvasLibrary(items: GalleryImageItem[], prompt: string, model: string) {
    const urls = items.map((item) => item.url).filter(Boolean)
    if (!urls.length) return
    void syncImagesToCanvasLibrary(urls, { prompt, model, label: '图片生成' })
  }

  /**
   * 删除作品：先删服务端附件，再改本地列表。直链产物（fileId 为空）只能从列表里去掉。
   *
   * 返回真正删掉的张数与失败数，页面据此给准确提示 —— 以前只清本地记录，文件一直留着。
   */
  async function removeItems(
    items: GalleryImageItem[],
  ): Promise<{ deleted: number; failed: number }> {
    const settled = await Promise.allSettled(
      items.map(async (item) => {
        if (item.fileId !== null) {
          await removeStoredImage(item.fileId)
        }
        return item
      }),
    )
    const removed: GalleryImageItem[] = []
    let failed = 0
    settled.forEach((result, index) => {
      if (result.status === 'fulfilled') removed.push(items[index]!)
      else failed += 1
    })
    if (removed.length) {
      const keys = new Set(removed.map((item) => cardKey(item)))
      gallery.value = gallery.value.filter((item) => !keys.has(cardKey(item)))
      forgetPrompts(removed.map((item) => promptKey(item.fileId, item.url)))
    }
    return { deleted: removed.length, failed }
  }

  function removeByKey(key: string) {
    gallery.value = gallery.value.filter((item) => cardKey(item) !== key)
  }

  function describe(text: string, fallback: string): string {
    if (!text) return fallback
    return toUserFacingError(text, fallback)
  }

  async function generate(req: GenerateRequest): Promise<GenerateResult> {
    if (generating.value) return { ok: false, message: '正在生成中，请稍候' }
    const dim = RESOLUTION_SIZE[req.resolution] ?? DEFAULT_RESOLUTION
    const ownerId = auth.user?.id
    const requestEpoch = stateEpoch
    if (!auth.isLoggedIn || ownerId == null) return { ok: false, message: '请先登录后再生成' }
    generating.value = true
    lastPrompt.value = req.prompt
    try {
      let created: GalleryImageItem[] = []

      // 参考图（图生图）分支
      if (req.references.length) {
        /**
         * 参考图先上传一次，再让每个请求只带地址。
         *
         * 原来是每个请求都 `images: blobs`，等于「生成 4 张」时把同一批参考图传 4 遍
         * （一次 1~3MB）。画布后端支持平台附件 URL（`AiCanvasImageResolver.load` 会按
         * 归属校验后读字节），所以一次上传就能被多个请求共用；配合 `uploadReferenceOnce`
         * 的缓存，同一张参考图反复生成也不会重复上传。
         */
        let referenceUrls: string[] = []
        try {
          const uploaded = await Promise.all(
            req.references.map((reference) => uploadReferenceOnce(reference.file)),
          )
          referenceUrls = uploaded.map((item) => item.url).filter(Boolean)
        } catch (error) {
          const text = error instanceof Error ? error.message : ''
          return { ok: false, message: describe(text, '参考图上传失败，请重试') }
        }
        if (referenceUrls.length !== req.references.length) {
          return { ok: false, message: '参考图上传失败，请重试' }
        }

        const requests = Array.from({ length: req.count }, () =>
          generateCanvasImage({
            prompt: req.prompt,
            imageModel: req.modelValue || undefined,
            aspectRatio: '1:1',
            resolution: req.resolution,
            referenceUrls,
            // 画布接口被本页复用做图生图，不声明来源会被记成 canvas 产物。
            source: 'image_generation',
          }),
        )
        const results = await Promise.allSettled(requests)
        const urls: string[] = []
        let firstError: unknown = null
        for (const result of results) {
          if (result.status === 'fulfilled') urls.push(result.value.url)
          else if (!firstError) firstError = result.reason
        }
        if (!urls.length) {
          const text = firstError instanceof Error ? firstError.message : ''
          return { ok: false, message: describe(text, '参考图生成失败') }
        }
        const createdAt = new Date().toISOString()
        created = urls.map((url) => ({
          fileId: parseFileId(url),
          url,
          owned: parseFileId(url) !== null,
          mimeType: 'image/png',
          // 图生图产物在后端同样是 generated；写 edit_result 会让「能否重新生成」在刷新前后不一致
          assetType: 'generated',
          revisedPrompt: req.prompt,
          prompt: req.prompt,
          conversationId: 0,
          createdAt,
          modelName: req.selectedModelLabel,
        }))
        if (requestEpoch !== stateEpoch || auth.user?.id !== ownerId) return { ok: false, message: '登录状态已切换，本次结果未写入当前账号' }
        prependImages(created)
        syncToCanvasLibrary(created, req.prompt, req.selectedModelLabel)
        return { ok: true, count: created.length, failedCount: results.length - created.length, items: created }
      }

      // 普通文生图分支
      const task = await createImageTask({
        prompt: req.prompt,
        model: req.modelValue,
        size: dim.size,
        width: dim.width,
        height: dim.height,
        count: req.count,
      })
      if (task.status === 'failed' || !task.images.length) {
        return {
          ok: false,
          status: task.errorStatus,
          message: task.errorMessage || describe('', '生图失败，请检查模型配置与额度后重试'),
        }
      }
      created = task.images.map((image) => ({
        fileId: image.fileId,
        url: image.url,
        owned: image.owned,
        mimeType: image.mimeType,
        assetType: image.assetType ?? 'generated',
        revisedPrompt: task.revisedPrompt || '',
        prompt: req.prompt,
        conversationId: 0,
        createdAt: task.createdAt,
        modelName: req.selectedModelLabel,
      }))
      if (requestEpoch !== stateEpoch || auth.user?.id !== ownerId) {
        return { ok: false, message: '登录状态已切换，本次结果未写入当前账号' }
      }
      prependImages(created)
      syncToCanvasLibrary(created, req.prompt, req.selectedModelLabel)
      return { ok: true, count: created.length, items: created }
    } catch (error) {
      const text = error instanceof Error ? error.message : ''
      return { ok: false, message: describe(text, '生成失败') }
    } finally {
      if (requestEpoch === stateEpoch) {
        generating.value = false
        /**
         * Refresh the active account's balance after billing settles. Ignore stale tasks
         * after an account switch so they cannot trigger UI updates for the new session.
         */
        void useAccountUsageSummary().load(ownerId, true)
      }
    }
  }

  return {
    gallery,
    generating,
    loading,
    loadingMore,
    hasMore,
    lastPrompt,
    loadError,
    refresh,
    loadMore,
    prependImages,
    removeItems,
    removeByKey,
    generate,
  }
})
