<script setup lang="ts">
/**
 * New API 模型目录。
 *
 * New API 是模型和路由的唯一写入源。console 只负责：
 * 1. 手动触发目录同步；
 * 2. 控制模型在前台的显示或隐藏；
 * 3. 修改展示名称、厂商、图标、说明、排序号，以及本地能力标记（含视频能力）。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import {
  ADMIN_MODEL_BATCH_LIMIT,
  ADMIN_MODEL_PURGE_LIMIT,
  batchUpdateAdminModels,
  deleteOfflineAdminModel,
  fetchAdminModels,
  isModelOffline,
  purgeOfflineAdminModels,
  syncAdminModels,
  updateAdminModelDisplay,
  updateAdminModelVisibility,
  MODEL_TYPE_OPTIONS,
  MODEL_TYPE_TEXT,
  type AdminModel,
  type AdminModelBatchUpdateItem,
  type AdminModelDisplayRequest,
  type AdminModelPurgeResult,
  type AdminModelStatus,
  type AdminModelType,
} from '@/api/modelAdmin'
import {
  buildVideoDurationRange,
  buildVideoDurationValues,
  getVideoDurationBounds,
  getVideoDurationMode,
  getVideoDurationValues,
  MIN_VIDEO_DURATION,
  MAX_VIDEO_DURATION,
  type VideoDurationMode,
} from '@/utils/videoDurationRange'

const VIDEO_MODE_OPTIONS = [
  { value: 'text2video', label: '文生视频' },
  { value: 'image2video', label: '图生视频' },
  { value: 'first-last-frame', label: '首尾帧' },
  { value: 'reference2video', label: '参考图' },
] as const

const VIDEO_RATIO_OPTIONS = ['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9'] as const
const VIDEO_RESOLUTION_OPTIONS = ['480p', '720p', '1080p', '2160p'] as const
/** 档位模式下下拉里先给几个常见值，其余可以手输 */
const VIDEO_DURATION_PRESETS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30] as const
import {
  fetchProviders,
  getProviderAccess,
  probeProviderAdmin,
  type LlmProvider,
} from '@/api/providerAdmin'
import {
  COMMERCE_ASSET_ACCEPT,
  uploadCommerceAsset,
} from '@/api/commerceAdmin'
import {
  MODEL_BRAND_STATUS_ACTIVE,
  fetchModelBrands,
  type ModelBrand,
} from '@/api/modelBrandAdmin'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import {
  fetchSiteDefaultModel,
  updateSiteDefaultModel,
  type SiteDefaultModelSetting,
} from '@/api/siteSettingsAdmin'

const query = reactive({
  keyword: '',
  type: 'all',
  status: 'all',
  availability: 'all' as 'all' | 'ONLINE' | 'OFFLINE',
  providerId: undefined as number | undefined,
})

const list = ref<AdminModel[]>([])
const providers = ref<LlmProvider[]>([])
const brands = ref<ModelBrand[]>([])
const loading = ref(false)
const iconUploading = ref(false)
const iconInput = ref<HTMLInputElement | null>(null)
const syncing = ref(false)
const access = ref(getProviderAccess())
const syncSummary = ref('')
const visibilitySaving = ref(new Set<number>())

/* ------------------------------ 多选与批量编辑 ------------------------------ */

const tableRef = ref<{ clearSelection: () => void } | null>(null)
const selectedRows = ref<AdminModel[]>([])
const batchDialogVisible = ref(false)
const batchSubmitting = ref(false)

/** 批量编辑时每个字段都可以「保持原样」，避免误把别的行字段清空 */
type TriState = 'keep' | 'on' | 'off'

const batchForm = reactive({
  visibility: 'keep' as TriState,
  thinking: 'keep' as TriState,
  thinkingParameter: '',
  thinkingOnValue: '',
  thinkingOffValue: '',
  supportsWebSearch: 'keep' as TriState,
  company: '',
  companyTouched: false,
  sortOrderStart: 0,
  sortOrderEnabled: false,
})

const selectedCount = computed(() => selectedRows.value.length)
const selectedIds = computed(() => selectedRows.value.map((row) => row.id))

function onSelectionChange(rows: AdminModel[]) {
  selectedRows.value = rows
}

function clearSelection() {
  tableRef.value?.clearSelection()
  selectedRows.value = []
}

function resetBatchForm() {
  Object.assign(batchForm, {
    visibility: 'keep',
    thinking: 'keep',
    thinkingParameter: '',
    thinkingOnValue: '',
    thinkingOffValue: '',
    supportsWebSearch: 'keep',
    company: '',
    companyTouched: false,
    sortOrderStart: 0,
    sortOrderEnabled: false,
  })
}

function openBatchEdit() {
  if (!selectedCount.value) {
    ElMessage.warning('请先勾选要批量编辑的模型')
    return
  }
  resetBatchForm()
  batchDialogVisible.value = true
}

/** 把三态选择转换成「不下发 / true / false」；keep 时返回 undefined 让 JSON 直接丢弃该字段 */
function triStateValue(state: TriState): boolean | undefined {
  if (state === 'keep') return undefined
  return state === 'on'
}

function buildBatchDisplayPayload(): AdminModelDisplayRequest | null {
  const thinking = triStateValue(batchForm.thinking)
  const thinkingParameter = batchForm.thinkingParameter.trim()
  const thinkingOnValue = batchForm.thinkingOnValue.trim()
  const thinkingOffValue = batchForm.thinkingOffValue.trim()

  if (thinking === true && !thinkingParameter) {
    ElMessage.warning('批量开启深度思考时请填写思考参数名，例如 enable_thinking')
    return null
  }
  if (thinkingParameter && !THINKING_PARAMETER_PATTERN.test(thinkingParameter)) {
    ElMessage.warning('思考参数名只能是字母/数字/下划线，例如 enable_thinking')
    return null
  }

  const company = batchForm.companyTouched ? batchForm.company.trim() : undefined
  if (company !== undefined && company.length > 128) {
    ElMessage.warning('厂商不能超过 128 个字符')
    return null
  }

  if (batchForm.sortOrderEnabled && batchForm.sortOrderStart < 0) {
    ElMessage.warning('起始排序号不能小于 0')
    return null
  }

  const payload: AdminModelDisplayRequest = {}
  if (company !== undefined) payload.company = company || ''
  if (thinking !== undefined) payload.thinking = thinking
  if (thinkingParameter) payload.thinkingParameter = thinkingParameter
  if (thinkingOnValue) payload.thinkingOnValue = thinkingOnValue
  if (thinkingOffValue) payload.thinkingOffValue = thinkingOffValue
  const supportsWebSearch = triStateValue(batchForm.supportsWebSearch)
  if (supportsWebSearch !== undefined) payload.supportsWebSearch = supportsWebSearch
  return payload
}

async function submitBatchEdit() {
  if (batchSubmitting.value) return
  const rows = [...selectedRows.value]
  if (!rows.length) return

  const display = buildBatchDisplayPayload()
  if (!display) return

  const nextStatus: AdminModelStatus | null =
    batchForm.visibility === 'keep' ? null : batchForm.visibility === 'on' ? 'ACTIVE' : 'DISABLED'

  if (!nextStatus && !Object.keys(display).length) {
    ElMessage.warning('没有选择任何要修改的字段')
    return
  }

  try {
    await ElMessageBox.confirm(
      [
        `将对 ${rows.length} 个模型执行批量编辑`,
        nextStatus ? `前台状态改为「${nextStatus === 'ACTIVE' ? '显示' : '隐藏'}」` : '',
        display.company !== undefined ? `厂商改为「${display.company || '留空'}」` : '',
        display.thinking !== undefined ? `深度思考「${display.thinking ? '开' : '关'}」` : '',
        display.supportsWebSearch !== undefined
          ? `联网搜索「${display.supportsWebSearch ? '开' : '关'}」`
          : '',
        batchForm.sortOrderEnabled ? `排序号从 ${batchForm.sortOrderStart} 依次递增` : '',
        rows.length > ADMIN_MODEL_BATCH_LIMIT
          ? `超过单次上限，将拆成 ${Math.ceil(rows.length / ADMIN_MODEL_BATCH_LIMIT)} 批依次提交`
          : '',
        '未选择的字段保持不变。',
      ]
        .filter(Boolean)
        .join('，'),
      '确认批量编辑',
      {
        confirmButtonText: '执行',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }

  batchSubmitting.value = true
  try {
    // 一次列表可能超过后端 100 条上限（表格没分页），所以按上限切片顺序提交。
    // 每片自身是全有或全无：某片失败时前面的片已经落库，必须如实告诉用户改到哪了。
    const chunks = chunkRows(rows, ADMIN_MODEL_BATCH_LIMIT)
    let done = 0
    const updatedRows: AdminModel[] = []

    for (const [chunkIndex, chunk] of chunks.entries()) {
      const baseIndex = done
      const items: AdminModelBatchUpdateItem[] = chunk.map((row, index) => ({
        modelId: row.id,
        ...nextStatus ? { status: nextStatus } : {},
        ...display,
        ...batchForm.sortOrderEnabled
          ? { sortOrder: batchForm.sortOrderStart + baseIndex + index }
          : {},
      }))

      try {
        const result = await batchUpdateAdminModels(items)
        updatedRows.push(...result.models)
        done += chunk.length
      } catch (error) {
        const applied = done
        batchSubmitting.value = false
        batchDialogVisible.value = false
        mergeUpdatedRows(updatedRows)
        clearSelection()
        ElMessage.error(
          chunks.length > 1
            ? `第 ${chunkIndex + 1}/${chunks.length} 批失败，已成功 ${applied} 个：${toUserMessage(error, 'save')}`
            : toUserMessage(error, 'save'),
        )
        await Promise.all([fetchList(), loadDefaultModel()])
        return
      }
    }

    mergeUpdatedRows(updatedRows)
    batchSubmitting.value = false
    batchDialogVisible.value = false
    ElMessage.success(`已批量更新 ${done} 个模型`)
    clearSelection()
    await Promise.all([fetchList(), loadDefaultModel()])
  } catch (error) {
    batchSubmitting.value = false
    ElMessage.error(toUserMessage(error, 'save'))
  }
}

/** 按上限切片，保持原勾选顺序，这样排序号递增才符合直觉 */
function chunkRows<T>(rows: T[], size: number): T[][] {
  const chunks: T[][] = []
  for (let start = 0; start < rows.length; start += size) {
    chunks.push(rows.slice(start, start + size))
  }
  return chunks
}

/**
 * 把后端返回的新行合并进当前列表。
 *
 * 用 id 定位而不是用下标，因为列表可能在这期间被筛选/刷新过；
 * 找不到的行直接跳过 —— 说明它已不在当前视图里，没必要塞回去。
 */
function mergeUpdatedRows(updated: AdminModel[]) {
  const byId = new Map(updated.map((row) => [row.id, row]))
  for (const row of list.value) {
    const fresh = byId.get(row.id)
    if (fresh) Object.assign(row, fresh)
  }
}

const activeProviders = computed(() =>
  providers.value.filter((item) => (item.status || '').toUpperCase() === 'ACTIVE'),
)

async function fetchList() {
  loading.value = true
  try {
    list.value = await fetchAdminModels({
      keyword: query.keyword,
      type: query.type === 'all' ? undefined : query.type,
      status: query.status === 'all' ? undefined : query.status,
      availability: query.availability === 'all' ? undefined : query.availability,
      providerId: query.providerId,
    })
    access.value = getProviderAccess()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

async function loadProviders() {
  try {
    providers.value = await fetchProviders()
    access.value = getProviderAccess()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  }
}

async function loadBrands() {
  try {
    brands.value = await fetchModelBrands({ status: MODEL_BRAND_STATUS_ACTIVE })
  } catch {
    brands.value = []
  }
}

const brandOptions = computed(() =>
  brands.value.map((brand) => ({
    value: brand.displayName,
    label: `${brand.displayName}（${brand.brandKey}）`,
  })),
)

function pickModelIcon() {
  iconInput.value?.click()
}

async function onModelIconPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  iconUploading.value = true
  try {
    const asset = await uploadCommerceAsset(file)
    form.iconUrl = asset.url
    ElMessage.success('图标已上传')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    iconUploading.value = false
  }
}

function iconPreview(url: string) {
  return url ? resolveMediaUrl(url) : ''
}

async function refresh() {
  access.value = await probeProviderAdmin()
  await Promise.all([loadProviders(), loadBrands()])
  await fetchList()
}

function reset() {
  Object.assign(query, {
    keyword: '',
    type: 'all',
    status: 'all',
    availability: 'all',
    providerId: undefined,
  })
  fetchList()
}

function syncSummaryText(result: Awaited<ReturnType<typeof syncAdminModels>>) {
  const time = formatDate(result.syncedAt)
  return [
    `同步完成（${time}）`,
    `渠道 ${result.providersTotal} 个，新增 ${result.providersCreated}，更新 ${result.providersUpdated}，不可用 ${result.providersUnavailable}`,
    `模型 ${result.modelsTotal} 个，新增 ${result.modelsCreated}，更新 ${result.modelsUpdated}，不可用 ${result.modelsUnavailable}`,
  ].join('；')
}

async function syncCatalog() {
  if (syncing.value) return
  syncing.value = true
  try {
    const result = await syncAdminModels()
    syncSummary.value = syncSummaryText(result)
    ElMessage.success('已从 New API 同步模型目录')
    await loadProviders()
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '同步 New API 模型目录失败'))
  } finally {
    syncing.value = false
  }
}

function isVisibilitySaving(id: number) {
  return visibilitySaving.value.has(id)
}

async function toggleVisibility(row: AdminModel, value: string | number | boolean) {
  const next: AdminModelStatus = value ? 'ACTIVE' : 'DISABLED'
  const pending = new Set(visibilitySaving.value)
  pending.add(row.id)
  visibilitySaving.value = pending

  try {
    const updated = await updateAdminModelVisibility(row.id, next)
    Object.assign(row, updated)
    ElMessage.success(next === 'ACTIVE' ? '模型已在前台显示' : '模型已从前台隐藏')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    const remaining = new Set(visibilitySaving.value)
    remaining.delete(row.id)
    visibilitySaving.value = remaining
  }
}

function typeText(type: AdminModelType) {
  return MODEL_TYPE_TEXT[type] || type
}
function typeTagType(type: AdminModelType) {
  if (type === 'CHAT') return 'primary'
  if (type === 'IMAGE') return 'warning'
  if (type === 'VIDEO') return 'danger'
  return 'success'
}

/** 列表展示同步写入的默认最多参考图；未配置时返回 null（显示「未配置」） */
function videoMaxReferenceLabel(row: AdminModel): number | null {
  if (row.modelType !== 'VIDEO') return null
  const value = row.capabilities?.maxReferenceImages
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return value
}

function providerText(row: AdminModel) {
  if (row.providerName) return row.providerName
  if (row.providerKey) return row.providerKey
  if (row.providerId) return `#${row.providerId}`
  return '-'
}

function formatDate(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

/* ------------------------------ 删除已下线模型 ------------------------------ */

/**
 * 只有「上游已下线」的模型能删。
 *
 * 还在上游提供的模型删掉，下一次「同步 New API」会把它重新建回来；这中间前台的模型入口
 * 会凭空消失一段时间。所以界面上直接禁用，后端也会用 409 兜住。
 */
const deletingIds = ref(new Set<number>())
const purging = ref(false)

const selectedOfflineRows = computed(() => selectedRows.value.filter(isModelOffline))
const selectedOnlineRows = computed(() => selectedRows.value.filter((row) => !isModelOffline(row)))

function isDeleting(id: number) {
  return deletingIds.value.has(id)
}

function markDeleting(id: number, busy: boolean) {
  const next = new Set(deletingIds.value)
  if (busy) next.add(id)
  else next.delete(id)
  deletingIds.value = next
}

/** 删除后立即从当前列表里摘掉，避免为了一个刚删的行重拉整份目录 */
function removeRows(ids: Iterable<number>) {
  const gone = new Set(ids)
  if (!gone.size) return
  list.value = list.value.filter((row) => !gone.has(row.id))
  selectedRows.value = selectedRows.value.filter((row) => !gone.has(row.id))
}

/** 把跳过原因里的 modelId 换回模型名，并按原因聚合，免得弹 50 条一样的提示 */
function summarizePurgeSkipped(skipped: AdminModelPurgeResult['skipped']): string {
  if (!skipped.length) return ''
  const nameOf = new Map(list.value.map((row) => [row.id, row.modelName || row.modelKey]))
  const byReason = new Map<string, string[]>()
  for (const item of skipped) {
    const name = nameOf.get(item.modelId) ?? `#${item.modelId}`
    const names = byReason.get(item.reason) ?? []
    names.push(name)
    byReason.set(item.reason, names)
  }
  return [...byReason.entries()]
    .map(([reason, names]) => `${names.join('、')}：${reason}`)
    .join('；')
}

async function removeModel(row: AdminModel) {
  if (!isModelOffline(row)) {
    ElMessage.warning('该模型上游仍在提供，只有已下线的模型可以删除')
    return
  }

  try {
    await ElMessageBox.confirm(
      [
        `确定删除「${row.modelName || row.modelKey}」（${row.modelKey}）？`,
        '会同时清掉它的标签、版本组成员关系，以及历史会话上的模型引用（会话本身保留）。',
        '删除不可恢复；如果上游只是临时下线，下次同步会重新建一条新记录。',
      ].join(''),
      '删除已下线模型',
      {
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }

  markDeleting(row.id, true)
  try {
    await deleteOfflineAdminModel(row.id)
    removeRows([row.id])
    ElMessage.success('模型已删除')
    // 站点默认模型卡片的下拉源是同一份目录，删完要重新拉，否则它还能选到已删的 key
    await loadDefaultModel()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
    // 409 = 上游又变成可用了 / 404 = 已被别人删掉，两种都该刷新列表对齐状态
    await fetchList()
  } finally {
    markDeleting(row.id, false)
  }
}

/**
 * 批量清理。
 *
 * 部分成功语义：勾选里混了仍在用的模型时，它们进 `skipped` 而不是让整批失败 ——
 * 删除是清理动作，一个刚被上游恢复的模型不该拖住另外几十个。
 */
async function purgeSelectedOffline() {
  if (purging.value) return
  const targets = [...selectedOfflineRows.value]
  if (!targets.length) {
    ElMessage.warning('选中的模型里没有已下线的，无法删除')
    return
  }

  const online = selectedOnlineRows.value
  try {
    await ElMessageBox.confirm(
      [
        `将删除 ${targets.length} 个已下线模型`,
        targets.length > ADMIN_MODEL_PURGE_LIMIT
          ? `超过单次上限，将拆成 ${Math.ceil(targets.length / ADMIN_MODEL_PURGE_LIMIT)} 批依次提交`
          : '',
        online.length
          ? `另有 ${online.length} 个上游仍可用的模型会被跳过：`
            + `${online.map((row) => row.modelName || row.modelKey).join('、')}`
          : '',
        '删除会连带清掉标签、版本组成员和历史会话上的模型引用，不可恢复。',
      ]
        .filter(Boolean)
        .join('；'),
      '批量清理已下线模型',
      {
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }

  purging.value = true
  try {
    // 分批提交：某批失败时前面的批已经落库，必须如实告诉用户删到哪了。
    let deleted = 0
    const skipped: AdminModelPurgeResult['skipped'] = []
    const removedIds: number[] = []
    const chunks = chunkRows(targets, ADMIN_MODEL_PURGE_LIMIT)

    for (const [chunkIndex, chunk] of chunks.entries()) {
      try {
        const result = await purgeOfflineAdminModels(chunk.map((row) => row.id))
        const skippedIds = new Set(result.skipped.map((item) => item.modelId))
        deleted += result.deleted
        skipped.push(...result.skipped)
        removedIds.push(...chunk.filter((row) => !skippedIds.has(row.id)).map((row) => row.id))
      } catch (error) {
        removeRows(removedIds)
        await fetchList()
        await loadDefaultModel()
        ElMessage.error(
          chunks.length > 1
            ? `第 ${chunkIndex + 1}/${chunks.length} 批失败，已删除 ${deleted} 个：${toUserMessage(error, 'delete')}`
            : toUserMessage(error, 'delete'),
        )
        return
      }
    }

    removeRows(removedIds)
    clearSelection()
    await fetchList()
    await loadDefaultModel()

    if (skipped.length) {
      ElMessage.warning(
        `已删除 ${deleted} 个；跳过 ${skipped.length} 个：${summarizePurgeSkipped(skipped)}`,
      )
    } else {
      ElMessage.success(`已删除 ${deleted} 个已下线模型`)
    }
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
  } finally {
    purging.value = false
  }
}

/* ------------------------------ 展示字段编辑 ------------------------------ */

const dialogVisible = ref(false)
const editing = ref<AdminModel | null>(null)
const submitting = ref(false)
const THINKING_PARAMETER_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

const form = reactive({
  modelName: '',
  company: '',
  iconUrl: '',
  description: '',
  sortOrder: 0,
  thinking: false,
  thinkingParameter: '',
  thinkingOnValue: '',
  thinkingOffValue: '',
  supportsWebSearch: false,
  modelType: 'CHAT' as AdminModelType,
  videoModes: [] as string[],
  videoAspectRatios: [] as string[],
  videoResolutions: [] as string[],
  videoMinDuration: 5 as number | undefined,
  videoMaxDuration: 10 as number | undefined,
  videoDurationMode: 'range' as VideoDurationMode,
  videoDurationOptions: [] as number[],
  videoMaxReferenceImages: 1,
  videoAudio: false,
})

const isEditingVideo = computed(() => form.modelType === 'VIDEO')

/** 切到档位模式时，用区间内的常见档位预填，避免用户面对一个空列表 */
function onDurationModeChange(mode: string | number | boolean | undefined) {
  if (mode !== 'set' || form.videoDurationOptions.length) return
  const { min, max } = getVideoDurationBounds(
    [form.videoMinDuration, form.videoMaxDuration].filter(
      (value): value is number => typeof value === 'number',
    ),
  )
  const suggestions = new Set<number>([min, max])
  for (const preset of VIDEO_DURATION_PRESETS) {
    if (preset >= min && preset <= max) suggestions.add(preset)
  }
  form.videoDurationOptions = [...suggestions].sort((a, b) => a - b)
}

function openEdit(row: AdminModel) {
  editing.value = row
  const caps = row.capabilities
  Object.assign(form, {
    modelName: row.modelName || '',
    company: row.company || '',
    iconUrl: row.iconUrl || '',
    description: row.description || '',
    sortOrder: row.sortOrder ?? 0,
    thinking: row.thinking === true,
    thinkingParameter: row.thinkingParameter || '',
    thinkingOnValue: row.thinkingOnValue || '',
    thinkingOffValue: row.thinkingOffValue || '',
    supportsWebSearch: row.supportsWebSearch === true,
    modelType: row.modelType || 'CHAT',
    videoModes: caps?.modes?.length ? [...caps.modes] : ['text2video'],
    videoAspectRatios: caps?.aspectRatios?.length ? [...caps.aspectRatios] : ['16:9', '9:16', '1:1'],
    videoResolutions: caps?.resolutions?.length ? [...caps.resolutions] : ['720p'],
    videoMinDuration: getVideoDurationBounds(caps?.durations).min,
    videoMaxDuration: getVideoDurationBounds(caps?.durations).max,
    videoDurationMode: getVideoDurationMode(caps?.durationMode),
    videoDurationOptions: getVideoDurationValues(caps?.durations, caps?.durationMode),
    videoMaxReferenceImages: caps?.maxReferenceImages ?? 1,
    videoAudio: caps?.audio === true,
  })
  dialogVisible.value = true
}

function buildDisplayPayload(): AdminModelDisplayRequest | null {
  const modelName = form.modelName.trim()
  const company = form.company.trim()
  const iconUrl = form.iconUrl.trim()
  const description = form.description.trim()
  const thinkingParameter = form.thinkingParameter.trim()
  const thinkingOnValue = form.thinkingOnValue.trim()
  const thinkingOffValue = form.thinkingOffValue.trim()

  if (!modelName) {
    ElMessage.warning('请填写展示名称')
    return null
  }
  if (modelName.length > 128 || company.length > 128) {
    ElMessage.warning('展示名称和厂商不能超过 128 个字符')
    return null
  }
  if (iconUrl.length > 1024 || description.length > 1024) {
    ElMessage.warning('图标地址和模型说明不能超过 1024 个字符')
    return null
  }
  if (form.sortOrder < 0) {
    ElMessage.warning('排序号不能小于 0')
    return null
  }
  if (thinkingParameter && !THINKING_PARAMETER_PATTERN.test(thinkingParameter)) {
    ElMessage.warning('思考参数名只能是字母/数字/下划线，例如 enable_thinking')
    return null
  }
  if (form.thinking && !thinkingParameter) {
    ElMessage.warning('开启思考时请填写上游参数名，例如 enable_thinking')
    return null
  }

  const payload: AdminModelDisplayRequest = {
    modelName,
    company: company || null,
    iconUrl: iconUrl || null,
    description: description || null,
    sortOrder: Number(form.sortOrder) || 0,
    thinking: form.thinking,
    thinkingParameter,
    thinkingOnValue,
    thinkingOffValue,
    supportsWebSearch: form.supportsWebSearch,
    modelType: form.modelType,
  }

  if (isEditingVideo.value) {
    if (!form.videoModes.length) {
      ElMessage.warning('请至少选择一种视频生成模式')
      return null
    }
    if (!form.videoAspectRatios.length) {
      ElMessage.warning('请至少选择一种画幅比例')
      return null
    }
    if (!form.videoResolutions.length) {
      ElMessage.warning('请至少选择一种分辨率')
      return null
    }
    // 两种时长读法写到同一个字段里，靠 durationMode 区分：区间只存两个端点，
    // 档位逐个列出。后端按 mode 决定校验方式，也决定前台下拉怎么渲染。
    const durationResult =
      form.videoDurationMode === 'set'
        ? buildVideoDurationValues(form.videoDurationOptions)
        : buildVideoDurationRange(form.videoMinDuration, form.videoMaxDuration)
    if (!durationResult.ok) {
      ElMessage.warning(durationResult.error)
      return null
    }
    payload.videoCapabilities = {
      modes: [...form.videoModes],
      aspectRatios: [...form.videoAspectRatios],
      resolutions: [...form.videoResolutions],
      durations: durationResult.durations,
      durationMode: form.videoDurationMode,
      maxReferenceImages: Number(form.videoMaxReferenceImages) || 0,
      audio: form.videoAudio,
    }
  }

  return payload
}

async function submitDisplay() {
  if (!editing.value || submitting.value) return
  const payload = buildDisplayPayload()
  if (!payload) return

  submitting.value = true
  try {
    const updated = await updateAdminModelDisplay(editing.value.id, payload)
    Object.assign(editing.value, updated)
    dialogVisible.value = false
    ElMessage.success('模型展示信息已保存')
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    submitting.value = false
  }
}

/* ---------------- 站点默认对话模型 ---------------- */

/**
 * 没指定模型的请求（绝大多数智能体、聊天、电商）都落到这个值上。
 *
 * 它以前只能改数据库，界面上看不见；而目录同步会把 key 换成带日期后缀的新名字，
 * 存下来的旧值就会静默失效，请求靠回退模型顶着。所以这里同时展示「配置值」和
 * 「实际生效值」，不一致时给出明确警告。
 */
const defaultSetting = ref<SiteDefaultModelSetting | null>(null)
const defaultModelKey = ref('')
const defaultModelSaving = ref(false)
const defaultModelLoading = ref(false)

/** 下拉数据源：全部对话模型（含停用的，标灰便于看出自己配的那个为什么失效） */
const chatModels = ref<AdminModel[]>([])

async function loadDefaultModel() {
  defaultModelLoading.value = true
  try {
    const [setting, models] = await Promise.all([
      fetchSiteDefaultModel(),
      fetchAdminModels({ type: 'CHAT' }),
    ])
    defaultSetting.value = setting
    defaultModelKey.value = setting.configured ?? ''
    chatModels.value = models
  } catch (error) {
    // 读不到不该挡住整页目录，静默降级：卡片显示加载失败，不影响下面的列表
    defaultSetting.value = null
    ElMessage.warning(toUserMessage(error, 'load'))
  } finally {
    defaultModelLoading.value = false
  }
}

async function saveDefaultModel() {
  if (defaultModelSaving.value) return
  defaultModelSaving.value = true
  try {
    const updated = await updateSiteDefaultModel(defaultModelKey.value)
    defaultSetting.value = updated
    defaultModelKey.value = updated.configured ?? ''
    ElMessage.success(
      updated.configured
        ? `站点默认模型已设为 ${updated.effective}`
        : '已清除配置，跟随部署默认模型',
    )
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    defaultModelSaving.value = false
  }
}

onMounted(async () => {
  await refresh()
  await loadDefaultModel()
})
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>模型管理</h1>
        <p>
          渠道、模型和上游路由由 New API
          自动同步。这里只控制前台显隐、展示信息，以及本地思考能力标记；不再手工新增供应商或模型。
          上游已下线的模型可以在这里清理（删除只对有「上游已下线」标记的行开放）。
        </p>
      </div>
    </header>

    <el-alert
      v-if="access.access === 'offline'"
      class="admin-alert"
      type="warning"
      :closable="false"
      show-icon
      title="后端管理接口不可用，当前显示本机演示目录"
    >
      <template #default>{{ access.message }}</template>
    </el-alert>

    <el-alert
      v-if="syncSummary"
      class="admin-alert"
      type="success"
      show-icon
      title="New API 目录同步结果"
      @close="syncSummary = ''"
    >
      <template #default>{{ syncSummary }}</template>
    </el-alert>

    <el-card shadow="never" class="admin-card">
      <template #header>
        <div class="default-model__head">
          <span>站点默认对话模型</span>
          <span class="default-model__hint">未指定模型的请求（聊天、智能体、电商）都使用它</span>
        </div>
      </template>

      <div class="default-model__row">
        <el-select
          v-model="defaultModelKey"
          filterable
          clearable
          :loading="defaultModelLoading"
          placeholder="未配置，跟随部署默认"
          class="default-model__select"
        >
          <el-option
            v-for="model in chatModels"
            :key="model.id"
            :label="`${model.modelName || model.modelKey} · ${model.modelKey}`"
            :value="model.modelKey"
            :disabled="model.status !== 'ACTIVE'"
          />
        </el-select>
        <el-button type="primary" :loading="defaultModelSaving" @click="saveDefaultModel">
          保存
        </el-button>
        <el-button :disabled="defaultModelLoading" @click="loadDefaultModel">刷新</el-button>
      </div>

      <p v-if="defaultSetting" class="default-model__hint">
        实际生效：<strong>{{ defaultSetting.effective }}</strong>
        <span v-if="!defaultSetting.configured">（未配置，使用部署默认值）</span>
      </p>

      <el-alert
        v-if="defaultSetting?.fallbackUsed"
        class="admin-alert"
        type="warning"
        :closable="false"
        show-icon
        title="配置的模型已失效，当前在使用回退模型"
      >
        <template #default>
          配置的 <code>{{ defaultSetting.configured }}</code>
          已不在模型目录里（或已停用），现在实际使用
          <code>{{ defaultSetting.effective }}</code
          >。请重新选一个可用模型，否则这条配置等于没生效。
        </template>
      </el-alert>
    </el-card>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索模型 key、名称、厂商或供应商"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="fetchList"
          @clear="reset"
        />
        <el-select v-model="query.type" class="admin-toolbar__type" @change="fetchList">
          <el-option label="全部类型" value="all" />
          <el-option
            v-for="item in MODEL_TYPE_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select
          v-model="query.providerId"
          placeholder="全部供应商"
          clearable
          class="admin-toolbar__provider"
          @change="fetchList"
        >
          <el-option
            v-for="provider in activeProviders"
            :key="provider.id"
            :label="provider.name"
            :value="provider.id"
          />
        </el-select>
        <el-select v-model="query.status" class="admin-toolbar__status" @change="fetchList">
          <el-option label="全部显示状态" value="all" />
          <el-option label="前台显示" value="ACTIVE" />
          <el-option label="前台隐藏" value="DISABLED" />
        </el-select>
        <el-select v-model="query.availability" class="admin-toolbar__status" @change="fetchList">
          <el-option label="全部上游状态" value="all" />
          <el-option label="上游可用" value="ONLINE" />
          <el-option label="上游已下线" value="OFFLINE" />
        </el-select>
        <el-button type="primary" plain @click="fetchList">查询</el-button>
        <el-button @click="reset">重置</el-button>
        <span class="admin-toolbar__spacer" />
        <el-button @click="refresh">刷新</el-button>
        <el-button
          type="primary"
          :loading="syncing"
          :disabled="access.access === 'offline'"
          @click="syncCatalog"
        >
          <el-icon><Refresh /></el-icon>
          同步 New API
        </el-button>
      </div>

      <div v-if="selectedCount" class="selection-bar">
        <span class="selection-bar__text"
          >已选择 <strong>{{ selectedCount }}</strong> 个模型</span
        >
        <el-button size="small" type="primary" plain @click="openBatchEdit">批量编辑</el-button>
        <el-button
          size="small"
          type="danger"
          plain
          :loading="purging"
          :disabled="!selectedOfflineRows.length"
          @click="purgeSelectedOffline"
        >
          删除已下线{{ selectedOfflineRows.length ? ` (${selectedOfflineRows.length})` : '' }}
        </el-button>
        <span v-if="selectedOnlineRows.length" class="selection-bar__hint">
          其中 {{ selectedOnlineRows.length }} 个上游仍可用，不会被删除
        </span>
        <el-button size="small" @click="clearSelection">取消选择</el-button>
      </div>

      <el-table
        ref="tableRef"
        v-loading="loading"
        :data="list"
        stripe
        row-key="id"
        @selection-change="onSelectionChange"
      >
        <el-table-column type="selection" width="44" fixed="left" />
        <el-table-column label="显示" width="84" fixed="left">
          <template #default="{ row }">
            <el-switch
              :model-value="row.status === 'ACTIVE'"
              :loading="isVisibilitySaving(row.id)"
              inline-prompt
              active-text="显"
              inactive-text="隐"
              @change="toggleVisibility(row, $event)"
            />
          </template>
        </el-table-column>
        <el-table-column label="模型" min-width="210" fixed="left">
          <template #default="{ row }">
            <div class="model-name">{{ row.modelName }}</div>
            <code class="model-key">{{ row.modelKey }}</code>
          </template>
        </el-table-column>
        <el-table-column label="类型" width="82">
          <template #default="{ row }">
            <el-tag :type="typeTagType(row.modelType)" size="small">
              {{ typeText(row.modelType) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="最多参考图" width="110">
          <template #default="{ row }">
            <template v-if="row.modelType === 'VIDEO'">
              <span v-if="videoMaxReferenceLabel(row) != null">{{ videoMaxReferenceLabel(row) }}</span>
              <span v-else class="muted">未配置</span>
            </template>
            <span v-else class="muted">-</span>
          </template>
        </el-table-column>
        <el-table-column label="厂商" min-width="105">
          <template #default="{ row }">{{ row.company || '-' }}</template>
        </el-table-column>
        <el-table-column label="供应商 / 分组" min-width="175">
          <template #default="{ row }">
            <div class="cell-stack">
              <span>{{ providerText(row) }}</span>
              <code>{{ row.groupKey || '-' }}</code>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="上游状态" width="92">
          <template #default="{ row }">
            <el-tag :type="row.upstreamAvailable ? 'success' : 'info'" size="small">
              {{ row.upstreamAvailable ? '可用' : '已下线' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="思考" width="120">
          <template #default="{ row }">
            <el-tag
              v-if="row.thinking && row.thinkingParameter"
              type="success"
              size="small"
              effect="plain"
            >
              {{ row.thinkingParameter }}
            </el-tag>
            <el-tag v-else-if="row.thinking" type="warning" size="small" effect="plain">
              缺参数
            </el-tag>
            <span v-else class="muted">关</span>
          </template>
        </el-table-column>
        <el-table-column label="联网" width="72">
          <template #default="{ row }">
            <el-tag v-if="row.supportsWebSearch" type="success" size="small" effect="plain"
              >开</el-tag
            >
            <span v-else class="muted">关</span>
          </template>
        </el-table-column>
        <el-table-column label="路由" min-width="180" show-overflow-tooltip>
          <template #default="{ row }">{{ row.route || row.modelKey }}</template>
        </el-table-column>
        <el-table-column label="来源 / 外部 ID" min-width="170" show-overflow-tooltip>
          <template #default="{ row }">
            <div class="cell-stack">
              <span>{{ row.source || 'NEW_API' }}</span>
              <code>{{ row.externalId || '-' }}</code>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="标签" min-width="130">
          <template #default="{ row }">
            <div v-if="row.tags?.length" class="tag-list">
              <el-tag v-for="tag in row.tags" :key="tag" size="small" effect="plain">{{
                tag
              }}</el-tag>
            </div>
            <span v-else class="muted">-</span>
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="排序" width="70" />
        <el-table-column label="最近同步" min-width="150">
          <template #default="{ row }">{{ formatDate(row.updatedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" width="168" fixed="right">
          <template #default="{ row }">
            <div class="row-actions">
              <el-button link type="primary" @click="openEdit(row)">编辑展示</el-button>
              <el-button
                v-if="isModelOffline(row)"
                link
                type="danger"
                :loading="isDeleting(row.id)"
                @click="removeModel(row)"
              >
                删除
              </el-button>
            </div>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty
            description="暂无同步模型。请先在 New API 添加渠道和模型，再点击「同步 New API」。"
          />
        </template>
      </el-table>
    </el-card>

    <el-dialog
      v-model="batchDialogVisible"
      title="批量编辑模型"
      width="min(640px, calc(100vw - 24px))"
      destroy-on-close
    >
      <el-alert type="info" :closable="false" show-icon class="batch-alert">
        <template #default>
          已选中 {{ selectedCount }} 个模型。每项设为「保持原样」时不会下发，只有显式选择「开 /
          关」才会写入。
        </template>
      </el-alert>

      <el-form label-position="top" @submit.prevent="submitBatchEdit">
        <el-form-item label="前台显示">
          <el-radio-group v-model="batchForm.visibility">
            <el-radio-button value="keep">保持原样</el-radio-button>
            <el-radio-button value="on">显示</el-radio-button>
            <el-radio-button value="off">隐藏</el-radio-button>
          </el-radio-group>
        </el-form-item>

        <el-form-item label="深度思考">
          <el-radio-group v-model="batchForm.thinking">
            <el-radio-button value="keep">保持原样</el-radio-button>
            <el-radio-button value="on">开启</el-radio-button>
            <el-radio-button value="off">关闭</el-radio-button>
          </el-radio-group>
          <p class="form-hint">仅对实测能返回 reasoning 的模型开启；误开会变成前台空开关。</p>
        </el-form-item>

        <el-form-item label="思考参数名">
          <el-input
            v-model="batchForm.thinkingParameter"
            maxlength="64"
            placeholder="留空表示不修改；批量开启时必填，如 thinking / enable_thinking / reasoning_effort"
          />
        </el-form-item>

        <el-form-item label="思考开启值">
          <el-input
            v-model="batchForm.thinkingOnValue"
            maxlength="64"
            placeholder='留空表示不修改；如 true / medium / {"type":"enabled"}'
          />
        </el-form-item>

        <el-form-item label="思考关闭值">
          <el-input
            v-model="batchForm.thinkingOffValue"
            maxlength="64"
            placeholder='留空表示不修改；如 false / none / {"type":"disabled"}'
          />
        </el-form-item>

        <el-form-item label="支持联网搜索">
          <el-radio-group v-model="batchForm.supportsWebSearch">
            <el-radio-button value="keep">保持原样</el-radio-button>
            <el-radio-button value="on">开启</el-radio-button>
            <el-radio-button value="off">关闭</el-radio-button>
          </el-radio-group>
        </el-form-item>

        <el-form-item label="厂商">
          <el-input
            v-model="batchForm.company"
            maxlength="128"
            placeholder="留空表示不修改"
            @input="batchForm.companyTouched = true"
          />
          <p class="form-hint">只有输入过内容才会下发；清空后保存会把厂商置空，请谨慎操作。</p>
        </el-form-item>

        <el-form-item label="排序号">
          <div class="batch-sort">
            <el-switch
              v-model="batchForm.sortOrderEnabled"
              inline-prompt
              active-text="改"
              inactive-text="不"
            />
            <el-input-number
              v-model="batchForm.sortOrderStart"
              :min="0"
              :max="100000"
              :step="1"
              :disabled="!batchForm.sortOrderEnabled"
              step-strictly
            />
            <span class="form-hint">按当前勾选顺序依次递增（第 1 个即起始值）。</span>
          </div>
        </el-form-item>
      </el-form>

      <template #footer>
        <el-button @click="batchDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="batchSubmitting" @click="submitBatchEdit">
          应用到 {{ selectedCount }} 个模型
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="dialogVisible"
      :title="isEditingVideo ? '编辑模型展示与视频能力' : '编辑模型展示信息'"
      width="min(720px, calc(100vw - 24px))"
      destroy-on-close
    >
      <template v-if="editing">
        <el-descriptions :column="2" border size="small" class="source-summary">
          <el-descriptions-item label="模型 key">{{ editing.modelKey }}</el-descriptions-item>
          <el-descriptions-item label="上游路由">{{
            editing.route || editing.modelKey
          }}</el-descriptions-item>
          <el-descriptions-item label="供应商">{{ providerText(editing) }}</el-descriptions-item>
          <el-descriptions-item label="分组">{{ editing.groupKey || '-' }}</el-descriptions-item>
        </el-descriptions>

        <el-form label-position="top" @submit.prevent="submitDisplay">
          <el-form-item label="展示名称" required>
            <el-input
              v-model="form.modelName"
              maxlength="128"
              show-word-limit
              placeholder="前台显示的模型名称"
            />
          </el-form-item>

          <div class="form-grid">
            <el-form-item label="模型类型" required>
              <el-select v-model="form.modelType" style="width: 100%">
                <el-option
                  v-for="item in MODEL_TYPE_OPTIONS"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                />
              </el-select>
              <p class="form-hint">
                同步默认保留此处修改；仅 application.yml 的 model-type-overrides 会再次覆盖。
              </p>
            </el-form-item>
            <el-form-item label="排序号">
              <el-input-number
                v-model="form.sortOrder"
                :min="0"
                :max="100000"
                style="width: 100%"
              />
            </el-form-item>
          </div>

          <div class="form-grid">
            <el-form-item label="厂商">
              <el-select
                v-model="form.company"
                filterable
                allow-create
                default-first-option
                clearable
                placeholder="选择已配置厂商，或手填"
                style="width: 100%"
              >
                <el-option
                  v-for="item in brandOptions"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                />
              </el-select>
              <p class="form-hint">
                优先选「模型厂商」里的展示名；手填时请与厂商 displayName 一致以便匹配图标。
              </p>
            </el-form-item>
          </div>

          <el-form-item label="模型图标">
            <div class="icon-editor">
              <div class="icon-editor__row">
                <el-input v-model="form.iconUrl" maxlength="1024" placeholder="https://... 或 /media/commerce/…" />
                <el-button :loading="iconUploading" @click="pickModelIcon">上传</el-button>
                <el-button v-if="form.iconUrl" @click="form.iconUrl = ''">清除</el-button>
              </div>
              <div v-if="form.iconUrl" class="icon-editor__preview">
                <img :src="iconPreview(form.iconUrl)" alt="模型图标预览" />
              </div>
            </div>
            <input
              ref="iconInput"
              type="file"
              class="sr-only"
              :accept="COMMERCE_ASSET_ACCEPT"
              @change="onModelIconPicked"
            />
          </el-form-item>

          <el-form-item label="模型说明">
            <el-input
              v-model="form.description"
              type="textarea"
              :rows="3"
              maxlength="1024"
              show-word-limit
              placeholder="用于前台模型卡片说明"
            />
          </el-form-item>

          <el-form-item label="支持深度思考">
            <el-switch v-model="form.thinking" inline-prompt active-text="开" inactive-text="关" />
            <p class="form-hint">仅对实测能返回 reasoning 的模型开启；误开会变成前台空开关。</p>
          </el-form-item>

          <el-form-item label="思考参数名">
            <el-input
              v-model="form.thinkingParameter"
              maxlength="64"
              :disabled="!form.thinking"
              placeholder="如 thinking / enable_thinking / reasoning_effort"
            />
            <p class="form-hint">
              写入上游请求的字段名。Aurora / DeepSeek / GPT 推荐填 reasoning_effort（关思考用
              none）。百炼可填 enable_thinking；DeepSeek 官方对象形式可填 thinking。
            </p>
          </el-form-item>

          <el-form-item label="思考开启值">
            <el-input
              v-model="form.thinkingOnValue"
              maxlength="64"
              :disabled="!form.thinking"
              placeholder='留空按模型族默认，如 high / medium / true / {"type":"enabled"}'
            />
            <p class="form-hint">
              用户打开深度思考时写入上游的值。DeepSeek 推荐 high；GPT 推荐 medium。
            </p>
          </el-form-item>

          <el-form-item label="思考关闭值">
            <el-input
              v-model="form.thinkingOffValue"
              maxlength="64"
              :disabled="!form.thinking"
              placeholder='留空按模型族默认，如 none / false / {"type":"disabled"}'
            />
            <p class="form-hint">
              关闭时会显式写入该值，让上游真正停止思考。推荐 none（reasoning_effort）。
            </p>
          </el-form-item>

          <el-form-item label="支持联网搜索">
            <el-switch
              v-model="form.supportsWebSearch"
              inline-prompt
              active-text="开"
              inactive-text="关"
            />
            <p class="form-hint">
              仅对上游支持原生 tools:[{type:"web_search"}] 的模型开启（如Aurora GPT 系）。DeepSeek
              等请保持关闭。
            </p>
          </el-form-item>

          <template v-if="isEditingVideo">
            <el-divider content-position="left">视频能力（前台据此渲染）</el-divider>

            <el-form-item label="生成模式" required>
              <el-checkbox-group v-model="form.videoModes">
                <el-checkbox
                  v-for="item in VIDEO_MODE_OPTIONS"
                  :key="item.value"
                  :label="item.value"
                >
                  {{ item.label }}
                </el-checkbox>
              </el-checkbox-group>
              <p class="form-hint">
                未勾选的模式不会出现在视频创作页签中。「参考图」是多图主体/风格参考；「图生视频」仍是单张首帧。
              </p>
            </el-form-item>

            <el-form-item label="画幅比例" required>
              <el-checkbox-group v-model="form.videoAspectRatios" class="capability-wrap">
                <el-checkbox v-for="item in VIDEO_RATIO_OPTIONS" :key="item" :label="item">
                  {{ item }}
                </el-checkbox>
              </el-checkbox-group>
            </el-form-item>

            <el-form-item label="分辨率" required>
              <el-checkbox-group v-model="form.videoResolutions">
                <el-checkbox
                  v-for="item in VIDEO_RESOLUTION_OPTIONS"
                  :key="item"
                  :label="item"
                >
                  {{ item }}
                </el-checkbox>
              </el-checkbox-group>
            </el-form-item>

            <el-form-item label="时长规则" required>
              <el-radio-group v-model="form.videoDurationMode" @change="onDurationModeChange">
                <el-radio value="range">连续区间（区间内每秒都能选）</el-radio>
                <el-radio value="set">离散档位（只认列出的几档）</el-radio>
              </el-radio-group>
              <p class="form-hint">
                上游两种都有：`seedance 2.0 mini-OvO` 是 4–15 秒任意整数；`seedance 2.0 fast-GT`
                只做 10 或 15 秒。选错会让前台把非法秒数发上去被拒。
              </p>
            </el-form-item>

            <div v-if="form.videoDurationMode === 'range'" class="form-grid">
              <el-form-item label="最短时长（秒）" required>
                <el-input-number
                  v-model="form.videoMinDuration"
                  :min="MIN_VIDEO_DURATION"
                  :max="MAX_VIDEO_DURATION"
                  :step="1"
                />
              </el-form-item>
              <el-form-item label="最长时长（秒）" required>
                <el-input-number
                  v-model="form.videoMaxDuration"
                  :min="MIN_VIDEO_DURATION"
                  :max="MAX_VIDEO_DURATION"
                  :step="1"
                />
              </el-form-item>
            </div>
            <p v-if="form.videoDurationMode === 'range'" class="form-hint">
              画布在此范围内每秒可选；上下限相同时为固定时长。
            </p>

            <el-form-item v-else label="可选时长（秒）" required>
              <el-select
                v-model="form.videoDurationOptions"
                multiple
                filterable
                allow-create
                default-first-option
                placeholder="输入秒数后回车，可填多档，如 10、15"
                style="width: 100%"
              >
                <el-option
                  v-for="second in VIDEO_DURATION_PRESETS"
                  :key="second"
                  :label="`${second} 秒`"
                  :value="second"
                />
              </el-select>
              <p class="form-hint">
                只有列出的秒数合法，前台下拉就只显示这几档。当前：
                {{ form.videoDurationOptions.length ? form.videoDurationOptions.join(' / ') + ' 秒' : '未填' }}
              </p>
            </el-form-item>

            <div class="form-grid">
              <el-form-item label="最多参考图">
                <el-input-number
                  v-model="form.videoMaxReferenceImages"
                  :min="0"
                  :max="14"
                  style="width: 100%"
                />
                <p class="form-hint">
                  New API 同步会按模型写入默认值（Grok 1.5=14，Grok=7，其它视频=4），可在此改。勾了「参考图」时请填 ≥2，否则前台传完 1 张就没有继续添加入口。
                </p>
              </el-form-item>
              <el-form-item label="声明输出音频">
                <el-switch
                  v-model="form.videoAudio"
                  inline-prompt
                  active-text="有"
                  inactive-text="无"
                />
              </el-form-item>
            </div>
          </template>
        </el-form>
      </template>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitDisplay">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.default-model__head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  font-size: 14px;
  font-weight: 600;
  color: #1f2937;
}

.default-model__hint {
  font-size: 12px;
  font-weight: 400;
  color: #94a3b8;
}

.default-model__row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}

.default-model__select {
  width: 360px;
  max-width: 100%;
}

.default-model__row + .default-model__hint {
  margin-bottom: 8px;
}

.admin-page {
  padding: 22px;
}

.admin-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.admin-page__head h1 {
  font-size: 18px;
  font-weight: 700;
  color: #1f2937;
}

.admin-page__head p {
  max-width: 860px;
  margin-top: 4px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #94a3b8;
}

.admin-alert {
  margin-bottom: 14px;
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__search {
  width: 260px;
}

.admin-toolbar__type {
  width: 120px;
}

.admin-toolbar__provider {
  width: 160px;
}

.admin-toolbar__status {
  width: 140px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.selection-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
  padding: 8px 12px;
  border: 1px solid #dbeafe;
  border-radius: 8px;
  background: #f0f7ff;
}

.selection-bar__text {
  color: #475569;
  font-size: 12.5px;
}

.selection-bar__text strong {
  color: #1d4ed8;
  font-size: 13px;
}

.selection-bar__hint {
  color: #b45309;
  font-size: 12px;
}

.row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  white-space: nowrap;
}

.row-actions .el-button + .el-button {
  margin-left: 0;
}

.batch-alert {
  margin-bottom: 16px;
}

.batch-sort {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.batch-sort .form-hint {
  margin: 0;
}

.model-name {
  overflow: hidden;
  font-weight: 600;
  color: #334155;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model-key,
.cell-stack code {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  color: #64748b;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-stack {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
  line-height: 1.45;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.muted {
  color: #94a3b8;
}

.source-summary {
  margin-bottom: 18px;
}

.form-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 180px;
  gap: 0 14px;
}

.form-hint {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #94a3b8;
}

.icon-editor__row {
  display: flex;
  gap: 8px;
}

.icon-editor__preview {
  margin-top: 10px;
  width: 48px;
  height: 48px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #e2e8f0;
}

.icon-editor__preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}

.capability-wrap {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}

@media (max-width: 760px) {
  .admin-page {
    padding: 14px;
  }

  .admin-toolbar__search,
  .admin-toolbar__type,
  .admin-toolbar__provider,
  .admin-toolbar__status {
    width: 100%;
  }

  .admin-toolbar__spacer {
    display: none;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
