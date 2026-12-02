<script setup lang="ts">
import './image-generation.css'
// 深色主题：栏目页公共层（token / 原子类）+ 本页 image-generation.css 的覆盖
import '@/assets/css/page-dark.css'
import './image-generation-dark.css'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
import { useMessage } from '@/composables/useMessage'
import { useLoginGate } from '@/composables/useLoginGate'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { useAuthStore } from '@/stores/auth'
import { toUserFacingError } from '@/utils/backendError'
import { workItemKey } from '@/utils/workItemKey'
import { fetchFileUsages } from '@/api/imageWorks'
import { summarizeFileUsages, usageNoticeNode } from '@/utils/fileUsageNotice'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { useShellTheme } from '@/composables/useShellTheme'
import { downloadMediaFile, fetchMediaBlob } from '@/utils/protectedMedia'
import {
  fetchImageModels,
  uploadImageReference,
  type ImageModelOption,
} from '@/api/imageGeneration'
import PageTitleBar from './components/PageTitleBar.vue'
import GalleryFilterBar, { type TimeFilter } from './components/GalleryFilterBar.vue'
import GenerationGallery from './components/GenerationGallery.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'
import EmptyGalleryHero from './components/EmptyGalleryHero.vue'
import PromptDock from './components/PromptDock.vue'
import { buildEffectPrompt, findEffect, type ImageEffect } from './effects'
import type { GalleryImageItem, GenerationCardItem, ImageReference } from './types'
import { useImageGenerationStore } from '@/stores/imageGeneration'
import { storeToRefs } from 'pinia'

defineOptions({ name: 'ImageGenerationView' })

const message = useMessage()
const auth = useAuthStore()
const media = useProtectedMedia()
const { requireLogin } = useLoginGate()

/**
 * 深色主题（极夜）
 * ================
 * 开关在顶栏右上角（AppTopBar 内建，全站共用一个 localStorage 状态）。
 * 深色时根节点多挂 `page-dark`（公共 token / 原子类）与 `smart-image-page--dark`（本页覆盖），
 * 具体配色见 ./image-generation-dark.css。
 */
const { isDark } = useShellTheme()

const MAX_REFERENCES = 4
/**
 * 参考图单张上限。后端 canvas 侧对参考图没有大小限制，超限只会变成上游一句含糊的 400，
 * 所以在选图时就拦下来；数值与智能修图（`MAX_IMAGE_BYTES`）保持一致。
 */
const MAX_REFERENCE_BYTES = 10 * 1024 * 1024

const headerQuery = ref('')
const timeFilter = ref<TimeFilter>('all')
const models = ref<ImageModelOption[]>([])
const selectedModelValue = ref('')
const selectedCount = ref(1)
const dockHeight = ref(260)
const prompt = ref('')
const references = ref<ImageReference[]>([])
const continuousReference = ref(false)
const autoReferenceId = ref<string | null>(null)
const uploading = ref(false)
const batchMode = ref(false)
const selectedKeys = ref<string[]>([])
const selectedEffectValues = ref<string[]>([])
const selectingRecentWork = ref(false)
let pageActive = true

/**
 * 本次生成铺在网格里的占位卡数量。
 *
 * 只由 handleGenerate 在发起时写入、结束时清零；生成期间切到别的栏目再切回来，
 * 因为 `imgStore.generating` 仍为 true，占位卡会按这个数量继续显示。
 * 失败时同样清零 —— 占位卡必须和 generating 同生共死，否则一次失败会留下几张永远转圈的卡。
 */
const pendingCount = ref(0)

// 画廊与「正在生成」状态提升到全局 store：切换栏目（如超级智能体）时组件卸载，
// 但生成任务仍在 store 中运行，切回即可看到进度与结果。
const imgStore = useImageGenerationStore()
const { gallery: storeGallery } = storeToRefs(imgStore)
type WorkbenchView = 'create' | 'gallery'
const workbenchView = ref<WorkbenchView>('create')
/** 清晰度：1K / 2K / 4K，对应出图尺寸 */
const resolution = ref('1K')

const selectedEffects = computed(() =>
  selectedEffectValues.value
    .map((value) => findEffect(value))
    .filter((effect): effect is ImageEffect => Boolean(effect)),
)

const selectedModelLabel = computed(
  () => models.value.find((item) => item.value === selectedModelValue.value)?.label || '',
)

function dateValue(value: string): number {
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

function matchesFilter(item: GalleryImageItem): boolean {
  if (timeFilter.value === 'all') return true
  const value = dateValue(item.createdAt)
  if (!value) return false
  const now = Date.now()
  if (timeFilter.value === 'today') {
    const start = new Date()
    start.setHours(0, 0, 0, 0)
    return value >= start.getTime()
  }
  const days = timeFilter.value === '7d' ? 7 : 30
  return value >= now - days * 24 * 60 * 60 * 1000
}

const visibleGallery = computed(() => {
  const keyword = headerQuery.value.trim().toLowerCase()
  return storeGallery.value.filter((item) => {
    if (!matchesFilter(item)) return false
    if (!keyword) return true
    const model = item.modelName || selectedModelLabel.value
    return `${item.prompt} ${model}`.toLowerCase().includes(keyword)
  })
})

function cardKey(item: GalleryImageItem): string {
  // 与 store 同一口径：认附件 ID，不认时间（乐观条目和服务端条目的时间字符串不一样）
  return workItemKey(item)
}

function formatMonth(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) {
    const now = new Date()
    return `${now.getFullYear()}年${now.getMonth() + 1}月`
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月`
}

function formatTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '10-15 14:38'
  const pad = (number: number) => String(number).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`
}

function formatAge(value: string): string {
  const timestamp = dateValue(value)
  if (!timestamp) return '4小时'
  const diff = Math.max(0, Date.now() - timestamp)
  const hours = Math.floor(diff / (60 * 60 * 1000))
  if (hours < 1) return `${Math.max(1, Math.floor(diff / (60 * 1000)))}分钟`
  if (hours < 24) return `${hours}小时`
  return `${Math.floor(hours / 24)}天`
}

const cardItems = computed<GenerationCardItem[]>(() =>
  visibleGallery.value.map((item) => ({
    ...item,
    key: cardKey(item),
    displayUrl: media.displayUrl(item.url),
    ageText: formatAge(item.createdAt),
    timeText: formatTime(item.createdAt),
    modelLabel: item.modelName || '',
    /*
     * 积分体系还没上线（`SHOW_POINTS === false`），所以这里不写死「免费」——
     * 生图是真的在扣额度，挂一个「免费」徽标属于骗人。
     * 等积分上线后按模型真实单价填，模板已有 v-if 兜底（空串就不渲染）。
     */
    pointsText: '',
    canRegenerate: item.assetType !== 'edit_result',
  })),
)

const previewKey = ref('')
const previewItems = computed(() => cardItems.value.filter((item) => Boolean(item.displayUrl)))
const previewIndex = computed(() => previewItems.value.findIndex((item) => item.key === previewKey.value))
const previewItem = computed(() => previewItems.value[previewIndex.value])
function movePreview(delta: number) {
  const next = previewItems.value[previewIndex.value + delta]
  if (next) previewKey.value = next.key
}
watch(previewItems, () => {
  if (previewKey.value && previewIndex.value < 0) previewKey.value = ''
})
watch(() => [auth.isLoggedIn, auth.user?.id] as const, () => { previewKey.value = '' }, { flush: 'sync' })

const recentWorks = computed(() =>
  storeGallery.value
    .filter((item) => item.fileId !== null && item.owned && item.mimeType.startsWith('image/'))
    .slice(0, 6)
    .map((item) => ({
      ...item,
      key: cardKey(item),
      displayUrl: media.displayUrl(item.url),
      ageText: formatAge(item.createdAt),
      timeText: formatTime(item.createdAt),
      modelLabel: item.modelName || '',
      pointsText: '',
      canRegenerate: item.assetType !== 'edit_result',
    })),
)

const timelineTitle = computed(() => {
  const first = visibleGallery.value[0]
  return first ? formatMonth(first.createdAt) : formatMonth('')
})

async function loadModels(options: { clearSelection?: boolean } = {}) {
  try {
    const result = await fetchImageModels({ force: true })
    if (!result.length) {
      models.value = []
      selectedModelValue.value = ''
      return
    }
    const current = selectedModelValue.value
    models.value = result
    if (options.clearSelection) {
      selectedModelValue.value = ''
      return
    }
    selectedModelValue.value = result.some((item) => item.value === current)
      ? current
      : (result[0]?.value ?? '')
    if (current && selectedModelValue.value !== current) {
      message.info('原图片模型已不可用，请重新选择')
    }
  } catch (error) {
    models.value = []
    selectedModelValue.value = ''
    message.error(describeError(error, '模型目录加载失败，请稍后重试'))
  }
}

/**
 * 作品画廊：agent-server 不提供生成结果的持久化存储，作品仅保留在本次会话的前端内存中，
 * 刷新页面即清空。因此这里不再拉取后端列表，直接以空数组呈现空状态引导。
 */
/**
 * 画廊数据由全局 store（imageGeneration）持有：本地持久化与「正在生成」状态都在 store 内，
 * 组件卸载（切到其它栏目）不影响生图，切回即可看到进度与结果。
 */

watch(
  () => storeGallery.value.length,
  (length) => {
    if (length === 0 && workbenchView.value === 'gallery') switchView('create')
  },
)

// gallery 引用变化（新增 / 删除作品）时，重新取回受保护附件的展示地址（幂等）
watch(
  () => storeGallery.value,
  (items) => {
    void media.loadMany(items.map((item) => item.url))
  },
)

function describeError(error: unknown, fallback: string): string {
  return toUserFacingError(error, fallback)
}

// 参考图（图生图）分支的生成逻辑已迁移到 imageGeneration store 的 generate()，
// 组件只负责组装请求参数，保证切换栏目时任务仍在全局运行。

function scrollToGallery() {
  const page = document.querySelector<HTMLElement>('.smart-image-page')
  page?.scrollTo({ top: 0, behavior: 'smooth' })
}

function switchView(view: WorkbenchView) {
  if (workbenchView.value === view) return
  workbenchView.value = view
  if (view === 'create') {
    batchMode.value = false
    selectedKeys.value = []
  }
  void nextTick(scrollToGallery)
}

async function handleGenerate() {
  if (!requireLogin()) return
  if (imgStore.generating) return
  if (!models.value.length) {
    message.warning('暂无可用模型，请联系管理员检查模型版本组配置')
    return
  }
  if (!selectedModelValue.value) {
    message.warning('请先选择图片模型')
    return
  }
  if (uploading.value) {
    message.info('参考图正在上传，请稍候再生成')
    return
  }
  const referenceEffect = selectedEffects.value.find((effect) => effect.requiresReference)
  if (referenceEffect && references.value.length === 0) {
    message.warning(`使用「${referenceEffect.title}」效果请先上传参考图`)
    return
  }
  if (selectedEffects.value.some((effect) => effect.requiresPrompt) && !prompt.value.trim()) {
    message.warning('请先输入想要生成的画面描述')
    return
  }
  // 用户的具体描述保持原文，效果规则仅作不冲突的补充。
  const text = buildEffectPrompt(prompt.value, selectedEffects.value)
  if (!text) {
    message.warning('请先输入画面描述')
    return
  }

  // 滚回顶部，让用户看到「AI 正在创作中」进度横幅。生成状态由全局 store 维护，
  // 即使此时切到其它栏目，任务也不会中断，切回后进度与结果依然可见。
  // 占位卡按「本次要生成几张」铺，出图时原地换掉，列表不会突然整体往下跳。
  // 生成一开始就切到画廊：否则从「开始创作」发起时，占位卡在另一个视图里，
  // 用户只能看到顶部一条横幅，不知道这次要出的几张排在哪。
  pendingCount.value = selectedCount.value
  workbenchView.value = 'gallery'
  nextTick(() => scrollToGallery())
  try {
    const result = await imgStore.generate({
      prompt: text,
      modelValue: selectedModelValue.value,
      selectedModelLabel: selectedModelLabel.value,
      resolution: resolution.value,
      count: selectedCount.value,
      references: references.value.map((reference) => ({ file: reference.file })),
    })
    if (!result.ok) {
      if (result.message) message.error(result.message)
      return
    }
    if (result.failedCount) {
      message.warning(`已生成 ${result.count} 张，另有 ${result.failedCount} 张失败，可稍后重试`)
    } else {
      message.success(`已生成 ${result.count} 张图片`)
    }
    if (continuousReference.value && result.items?.length) {
      const last = result.items[result.items.length - 1]
      if (last) await useGeneratedAsReference(last)
    }
    workbenchView.value = 'gallery'
    prompt.value = ''
    await nextTick()
    scrollToGallery()
  } catch (error) {
    message.error(describeError(error, '生成失败'))
  } finally {
    pendingCount.value = 0
  }
}

async function copyPrompt(item: GenerationCardItem) {
  if (!item.prompt) {
    message.warning('该作品没有可复制的提示词')
    return
  }
  try {
    await navigator.clipboard.writeText(item.prompt)
    message.success('提示词已复制')
  } catch {
    message.error('复制失败')
  }
}

function imageExtension(mimeType: string): string {
  const normalized = (mimeType || '').toLowerCase()
  if (normalized.includes('jpeg') || normalized.includes('jpg')) return 'jpg'
  if (normalized.includes('webp')) return 'webp'
  if (normalized.includes('gif')) return 'gif'
  if (normalized.includes('bmp')) return 'bmp'
  return 'png'
}

async function downloadImage(item: GenerationCardItem) {
  if (!requireLogin()) return
  try {
    // 扩展名跟真实 MIME 走：上游可能返回 jpg/webp，写死 .png 会让部分系统预览失败
    const extension = imageExtension(item.mimeType)
    await downloadMediaFile(item.url, `generated-${item.fileId ?? Date.now()}.${extension}`)
  } catch {
    message.error('图片下载失败，请确认登录状态后重试')
  }
}

async function regenerateImage(item: GenerationCardItem) {
  if (!requireLogin()) return
  if (!item.canRegenerate) {
    message.info('智能修图结果不支持直接重新生成')
    return
  }
  if (!item.prompt) {
    message.info('这张作品没有记录提示词，无法直接重新生成')
    return
  }
  prompt.value = item.prompt
  await nextTick()
  await handleGenerate()
}

/**
 * 加载更早的作品。
 *
 * 以前只拉第一页 60 张，第 61 张起在页面上「凭空消失」；服务端本来就支持分页。
 * 新生成的图会插到列表最前，翻页时可能重复，store 里已按卡片 key 去重。
 */
async function loadMoreWorks() {
  await imgStore.loadMore()
  if (imgStore.loadError) {
    message.error(imgStore.loadError)
    return
  }
  void media.loadMany(storeGallery.value.map((item) => item.url))
}

async function removeImage(item: GenerationCardItem) {
  if (!requireLogin()) return
  const fileId = item.fileId
  const direct = fileId === null
  // 引用查询只是提示，接口挂了不能连带把删除也拦住
  const usages = fileId === null ? [] : await fetchFileUsages([fileId]).catch(() => [])
  const summary = summarizeFileUsages(usages)
  try {
    await ElMessageBox.confirm(
      direct
        ? '这张图是上游直链返回的，没有存在本站，只能从列表里移除。确定移除吗？'
        : (usageNoticeNode(summary, '这张图') ?? '确定删除这张图片吗？删除后无法恢复。'),
      direct ? '移除图片' : summary.total ? '这张图还在别处使用' : '删除图片',
      {
        type: 'warning',
        confirmButtonText: direct ? '移除' : summary.total ? '仍然删除' : '删除',
        cancelButtonText: '取消',
      },
    )
  } catch {
    return
  }
  if (direct) {
    imgStore.removeByKey(item.key)
    selectedKeys.value = selectedKeys.value.filter((key) => key !== item.key)
    message.success('已从列表移除')
    return
  }
  const { deleted, failed } = await imgStore.removeItems([item])
  selectedKeys.value = selectedKeys.value.filter((key) => key !== item.key)
  if (deleted) message.success('已删除')
  if (failed) message.error('删除失败，请确认登录状态后重试')
}

function toggleSelection(item: GenerationCardItem) {
  if (!batchMode.value) return
  selectedKeys.value = selectedKeys.value.includes(item.key)
    ? selectedKeys.value.filter((key) => key !== item.key)
    : [...selectedKeys.value, item.key]
}

function toggleBatch() {
  batchMode.value = !batchMode.value
  if (!batchMode.value) selectedKeys.value = []
}

async function runBatchAction() {
  if (!batchMode.value) {
    batchMode.value = true
    return
  }
  if (!requireLogin()) return
  const selected = cardItems.value.filter((item) => selectedKeys.value.includes(item.key))
  if (!selected.length) {
    message.warning('请先选择图片')
    return
  }
  const ids = selected
    .map((item) => item.fileId)
    .filter((fileId): fileId is number => fileId !== null)
  const usages = ids.length ? await fetchFileUsages(ids).catch(() => []) : []
  const summary = summarizeFileUsages(usages)
  try {
    await ElMessageBox.confirm(
      usageNoticeNode(summary, '已选的图') ??
        `确定删除已选的 ${selected.length} 张图片吗？删除后无法恢复。`,
      summary.total ? '已选的图还在别处使用' : '批量删除',
      {
        type: 'warning',
        confirmButtonText: summary.total ? '仍然删除' : '删除',
        cancelButtonText: '取消',
      },
    )
  } catch {
    return
  }
  const { deleted, failed } = await imgStore.removeItems(selected)
  selectedKeys.value = []
  if (deleted) message.success(`已删除 ${deleted} 张图片`)
  if (failed) message.error(`有 ${failed} 张删除失败，请确认登录状态后重试`)
}

async function selectRecentWork(item: GenerationCardItem) {
  if (!requireLogin()) return
  if (uploading.value || selectingRecentWork.value) return
  if (references.value.length >= MAX_REFERENCES) {
    message.warning(`参考图最多添加 ${MAX_REFERENCES} 张，请先移除一张后再添加`)
    return
  }
  if (!item.fileId || !item.owned) {
    message.warning('这张图片尚未保存为本站作品，暂时无法从记录中添加；请下载后通过上传图片选择')
    return
  }

  selectingRecentWork.value = true
  try {
    const blob = await fetchMediaBlob(item.url)
    if (blob.size > MAX_REFERENCE_BYTES) {
      message.warning(`这张图片为 ${(blob.size / (1024 * 1024)).toFixed(1)}MB，超过 10MB 参考图上限；请先压缩后上传`)
      return
    }
    const extension = imageExtension(item.mimeType)
    const file = new File([blob], `generated-${item.fileId}.${extension}`, {
      type: item.mimeType || blob.type || 'image/png',
    })
    await uploadFiles([file])
  } catch (error) {
    message.error(describeError(error, '读取最近作品失败，请检查登录状态或网络后重试'))
  } finally {
    selectingRecentWork.value = false
  }
}

async function useGeneratedAsReference(item: GalleryImageItem) {
  const owner = auth.user?.id
  const previousId = autoReferenceId.value
  if (!item.fileId || !item.owned || owner == null) {
    message.warning('最新作品无法自动作为参考图，请手动添加')
    return
  }
  if (references.value.length >= MAX_REFERENCES && !references.value.some((r) => r.id === previousId)) {
    message.info('参考图已满，连续生成不会覆盖手动上传的图片')
    return
  }
  uploading.value = true
  try {
    const blob = await fetchMediaBlob(item.url)
    if (blob.size > MAX_REFERENCE_BYTES) throw new Error('图片超过 10MB 参考图上限')
    if (!pageActive || !continuousReference.value || auth.user?.id !== owner) return
    const file = new File([blob], 'generated-' + item.fileId + '.' + imageExtension(item.mimeType), { type: item.mimeType || blob.type || 'image/png' })
    const uploaded = await uploadImageReference(file)
    if (!pageActive || !continuousReference.value || auth.user?.id !== owner) return
    if (previousId) removeReference(previousId)
    if (references.value.length >= MAX_REFERENCES) return
    const id = 'auto_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7)
    references.value.push({ id, fileId: uploaded.fileId, url: uploaded.url, previewUrl: URL.createObjectURL(file), fileName: file.name, file })
    autoReferenceId.value = id
  } catch (error) {
    message.warning(describeError(error, '最新图片无法自动添加为参考图'))
  } finally {
    uploading.value = false
  }
}

async function uploadFiles(files: File[]) {
  if (!requireLogin()) return
  if (uploading.value) return
  const imageFiles = files.filter((file) => file.type.startsWith('image/'))
  if (!imageFiles.length) {
    message.warning('请选择图片文件')
    return
  }
  const oversized = imageFiles.filter((file) => file.size > MAX_REFERENCE_BYTES)
  if (oversized.length) {
    message.warning(`参考图不能超过 10MB：${oversized.map((file) => file.name).join('、')}`)
  }
  const usable = imageFiles.filter((file) => file.size <= MAX_REFERENCE_BYTES)
  if (!usable.length) return

  const remaining = Math.max(0, MAX_REFERENCES - references.value.length)
  if (!remaining) {
    message.warning(`最多添加 ${MAX_REFERENCES} 张参考图`)
    return
  }
  const images = usable.slice(0, remaining)
  if (images.length < usable.length) {
    message.warning(`参考图最多 ${MAX_REFERENCES} 张，已保留本次选择的前 ${images.length} 张`)
  }

  uploading.value = true
  let addedCount = 0
  let uploadError: unknown = null
  try {
    for (const file of images) {
      try {
        const uploaded = await uploadImageReference(file)
        references.value.push({
          id: `ref_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          fileId: uploaded.fileId,
          url: uploaded.url,
          previewUrl: URL.createObjectURL(file),
          fileName: file.name,
          file,
        })
        addedCount += 1
      } catch (error) {
        uploadError = error
      }
    }
    if (addedCount) {
      message.success(`已添加 ${addedCount} 张参考图`)
    }
    if (uploadError) {
      message.error(describeError(uploadError, '部分参考图上传失败'))
    }
  } finally {
    uploading.value = false
  }
}

function removeReference(id: string) {
  const index = references.value.findIndex((reference) => reference.id === id)
  if (index < 0) return
  const [removed] = references.value.splice(index, 1)
  if (removed) URL.revokeObjectURL(removed.previewUrl)
  if (autoReferenceId.value === id) autoReferenceId.value = null
}

function useSamplePrompt() {
  prompt.value = selectedEffects.value.length
    ? selectedEffects.value.map((effect) => effect.example).join('\n')
    : '一只可爱的小猫坐在樱花树下，春日阳光透过花瓣洒下，高清摄影风格，柔和光线'
}

/** 灵感效果可叠加；再次点击已选效果即可移除 */
function handleUseEffect(effect: ImageEffect) {
  if (selectedEffectValues.value.includes(effect.value)) {
    removeEffect(effect.value)
    return
  }
  selectedEffectValues.value = [...selectedEffectValues.value, effect.value]
  message.success(`已添加「${effect.title}」效果，可继续叠加其他效果`)
}

function removeEffect(value: string) {
  const effect = findEffect(value)
  selectedEffectValues.value = selectedEffectValues.value.filter((item) => item !== value)
  if (effect) message.success(`已移除「${effect.title}」效果`)
}

onMounted(async () => {
  await auth.ensurePublicSession()
  await loadModels()
  // 历史作品以服务端为准（source=image_generation），提示词由 store 从本地缓存补上
  await imgStore.refresh()
  if (imgStore.loadError && auth.isLoggedIn) message.error(imgStore.loadError)
  void media.loadMany(storeGallery.value.map((item) => item.url))
  // 已有历史作品时直接进入作品视图，便于切回后立即看到结果
  if (storeGallery.value.length) switchView('gallery')
})

// 登录态变化（例如从登录页跳回来）后重新拉一次作品：挂载时游客态是空列表
watch(
  () => [auth.isLoggedIn, auth.user?.id] as const,
  ([logged, userId], previous) => {
    if (previous && (previous[0] !== logged || previous[1] !== userId)) {
      continuousReference.value = false
      autoReferenceId.value = null
      for (const reference of references.value) URL.revokeObjectURL(reference.previewUrl)
      references.value = []
    }
    if (!logged) {
      continuousReference.value = false
      autoReferenceId.value = null
      for (const reference of references.value) URL.revokeObjectURL(reference.previewUrl)
      references.value = []
      prompt.value = ''
      selectedEffectValues.value = []
      pendingCount.value = 0
      selectedKeys.value = []
      return
    }
    void imgStore.refresh().then(() => {
      if (auth.user?.id !== userId) return
      void media.loadMany(storeGallery.value.map((item) => item.url))
      if (storeGallery.value.length && workbenchView.value === 'create') {
        workbenchView.value = 'gallery'
      }
    })
  },
)

onBeforeUnmount(() => {
  pageActive = false
  for (const reference of references.value) {
    URL.revokeObjectURL(reference.previewUrl)
  }
})
</script>

<template>
  <div
    class="smart-image-page"
    :class="{ 'page-dark': isDark, 'smart-image-page--dark': isDark }"
    :style="{ '--image-dock-height': `${dockHeight}px` }"
  >
    <!-- 顶栏：全站统一实现（搜索 + 通知 / 帮助 / 设置 / 账号） -->
    <AppTopBar v-model:search="headerQuery" />

    <main class="main-container">
      <PageTitleBar
        :view="workbenchView"
        :gallery-count="imgStore.gallery.length"
        @update:view="switchView"
      />
      <div v-if="imgStore.generating" class="gen-progress-banner" role="status" aria-live="polite">
        <div class="gen-progress-banner__icon" aria-hidden="true">
          <svg
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M12 19l7-7 3 3-7 7-3-3z" />
            <path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z" />
            <path d="M2 2l7.586 7.586" />
            <circle cx="11" cy="11" r="2" />
          </svg>
        </div>
        <div class="gen-progress-banner__body">
          <div class="gen-progress-banner__title">
            AI 正在创作中
            <span class="gen-progress-banner__dots" aria-hidden="true"><i></i><i></i><i></i></span>
          </div>
          <div class="gen-progress-banner__subtitle">正在生成图片，通常需要 10~30 秒…</div>
        </div>
        <div class="gen-progress-banner__bar"><i></i></div>
      </div>
      <template v-if="workbenchView === 'gallery' && (imgStore.gallery.length || pendingCount)">
        <GalleryFilterBar
          v-model:filter="timeFilter"
          :batch-mode="batchMode"
          :selected-count="selectedKeys.length"
          @toggle-batch="toggleBatch"
          @batch-action="runBatchAction"
        />
        <GenerationGallery
          :items="cardItems"
          :selected-keys="selectedKeys"
          :batch-mode="batchMode"
          :loading="imgStore.generating"
          :timeline-title="timelineTitle"
          :pending-count="pendingCount"
          @toggle="toggleSelection"
          @copy="copyPrompt"
          @download="downloadImage"
          @regenerate="regenerateImage"
          @remove="removeImage"
          @preview="previewKey = $event.key"
        />
        <div v-if="imgStore.hasMore" class="gallery-more">
          <button
            type="button"
            class="gallery-more__button"
            :disabled="imgStore.loadingMore"
            @click="loadMoreWorks"
          >
            <i v-if="imgStore.loadingMore" class="ri-loader-4-line animate-spin"></i>
            {{ imgStore.loadingMore ? '加载中…' : '加载更多作品' }}
          </button>
        </div>
      </template>
      <EmptyGalleryHero
        v-else-if="workbenchView === 'create'"
        :selected-effect-values="selectedEffectValues"
        @use-effect="handleUseEffect"
      />
    </main>

    <ImageLightbox v-if="previewItem" :url="previewItem.displayUrl" :alt="previewItem.prompt" :index="previewIndex" :total="previewItems.length" :has-more="imgStore.hasMore" @previous="movePreview(-1)" @next="movePreview(1)" @close="previewKey = ''" />

    <PromptDock
      v-model:prompt="prompt"
      :models="models"
      :selected-model-value="selectedModelValue"
      :selected-count="selectedCount"
      :generating="imgStore.generating"
      :uploading="uploading"
      :references="references"
      :continuous-reference="continuousReference"
      :recent-works="recentWorks"
      :selecting-recent-work="selectingRecentWork"
      :selected-effects="selectedEffects"
      :resolution="resolution"
      @resize="dockHeight = $event"
      @generate="handleGenerate"
      @upload-files="uploadFiles"
      @select-recent-work="selectRecentWork"
      @remove-reference="removeReference"
      @select-model="selectedModelValue = $event"
      @select-count="selectedCount = $event"
      @samples="useSamplePrompt"
      @update-resolution="resolution = $event"
      @toggle-continuous-reference="continuousReference = !continuousReference"
      @remove-effect="removeEffect"
    />
  </div>
</template>
