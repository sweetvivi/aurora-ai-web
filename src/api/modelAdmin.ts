/**
 * 管理端 · New API 模型目录接口层
 * ============================
 *
 * New API 是渠道和模型的唯一写入源。本层只负责读取同步后的本地目录，
 * 以及修改模型在前台的显隐和展示字段。
 */

import {
  AdminApiError,
  adminRequest,
  getAdminAccess,
  isAccessFailure,
  markAdminOffline,
} from '@/api/adminHttp'
import { clearModelCatalogCache } from '@/api/modelCatalog'

export type AdminModelType = 'CHAT' | 'IMAGE' | 'VIDEO' | 'AUDIO'
export type AdminModelStatus = 'ACTIVE' | 'DISABLED'

export const MODEL_TYPE_OPTIONS: { value: AdminModelType; label: string; hint: string }[] = [
  { value: 'CHAT', label: '对话', hint: '对话接口 POST /api/v1/chat/*' },
  { value: 'IMAGE', label: '图片', hint: '生图接口 POST /api/v1/images/generations' },
  { value: 'VIDEO', label: '视频', hint: '视频生成接口' },
  { value: 'AUDIO', label: '音频', hint: '音频生成接口' },
]

export const MODEL_TYPE_TEXT: Record<AdminModelType, string> = {
  CHAT: '对话',
  IMAGE: '图片',
  VIDEO: '视频',
  AUDIO: '音频',
}

/** 视频页渲染用的能力声明；未配置时为 null */
export interface AdminModelCapabilities {
  modes?: string[]
  aspectRatios?: string[]
  resolutions?: string[]
  durations?: number[]
  /** range = durations 是闭区间上下限；set = 就是全部合法档位；缺省按 range */
  durationMode?: 'range' | 'set' | string | null
  maxReferenceImages?: number
  audio?: boolean
  thinkingParameter?: string | null
  thinkingOnValue?: string | null
  thinkingOffValue?: string | null
}

export interface AdminVideoCapabilitiesRequest {
  modes: string[]
  aspectRatios: string[]
  resolutions: string[]
  durations: number[]
  durationMode: 'range' | 'set'
  maxReferenceImages: number
  audio: boolean
}

export interface AdminModel {
  id: number
  source: string
  externalId?: string | null
  modelKey: string
  modelName: string
  modelType: AdminModelType
  company?: string | null
  route?: string | null
  status: AdminModelStatus
  upstreamAvailable: boolean
  siteId?: number | null
  groupId?: number | null
  groupKey?: string | null
  providerId?: number | null
  providerKey?: string | null
  providerName?: string | null
  iconUrl?: string | null
  description?: string | null
  tags: string[]
  free: boolean
  thinking: boolean
  /** Upstream request field used to enable reasoning, e.g. enable_thinking */
  thinkingParameter?: string | null
  /** Value written when thinking is on; blank/null defaults to boolean true */
  thinkingOnValue?: string | null
  /** Value written when thinking is off; blank/null defaults to boolean false */
  thinkingOffValue?: string | null
  consumePoints: number | string
  contextWindow?: number | null
  maxOutputTokens?: number | null
  supportsVision: boolean
  supportsTools: boolean
  /** Upstream native web_search; drives the chat 联网开关 */
  supportsWebSearch: boolean
  inputPointsPer1k?: number | string | null
  outputPointsPer1k?: number | string | null
  sortOrder: number
  updatedAt?: string | null
  /** 能力声明；视频页的模式/画幅/分辨率/时长由此驱动 */
  capabilities?: AdminModelCapabilities | null
}

export interface AdminModelDisplayRequest {
  modelName?: string | null
  company?: string | null
  iconUrl?: string | null
  description?: string | null
  sortOrder?: number | null
  thinking?: boolean | null
  /** Empty string clears the configured parameter. */
  thinkingParameter?: string | null
  /** Empty string restores the default boolean true. */
  thinkingOnValue?: string | null
  /** Empty string restores the default boolean false. */
  thinkingOffValue?: string | null
  supportsWebSearch?: boolean | null
  /** 同步默认保留运营已改值；仅配置 override 会在刷新时再次覆盖 */
  modelType?: AdminModelType | null
  /** 仅 VIDEO 模型可写；省略表示不改现有视频能力 */
  videoCapabilities?: AdminVideoCapabilitiesRequest | null
}

/**
 * 批量修改里的单条。相比单条 display 请求多一个 `status`，
 * 让显隐和展示字段能在同一次调用里一起改。
 *
 * 约定与后端一致：字段为 `null` / 缺省表示「不修改」，`company`、`iconUrl`、
 * `description` 传空字符串表示清空，`thinkingParameter` 传空字符串表示移除配置，
 * `thinkingOnValue` / `thinkingOffValue` 传空字符串表示恢复默认布尔值。
 */
export interface AdminModelBatchUpdateItem extends AdminModelDisplayRequest {
  modelId: number
  status?: AdminModelStatus | null
}

export interface AdminModelBatchUpdateResult {
  /** 去重后请求修改的条数 */
  requested: number
  /** 实际写入的条数；后端全有或全无，正常等于 requested */
  updated: number
  /** 更新后的完整行，可直接合并进列表 */
  models: AdminModel[]
}

/** 后端单次批量上限；超过会被 400 拒绝，所以调用方需要自己分片 */
export const ADMIN_MODEL_BATCH_LIMIT = 100

export interface CatalogSyncResult {
  source: string
  syncedAt: string
  providersTotal: number
  providersCreated: number
  providersUpdated: number
  providersUnavailable: number
  modelsTotal: number
  modelsCreated: number
  modelsUpdated: number
  modelsUnavailable: number
}

export interface AdminSite {
  id: number
  siteKey: string
  displayName: string
  domain?: string | null
  status: string
  createdAt?: string | null
}

export interface FetchAdminModelParams {
  keyword?: string
  type?: string
  status?: string
  providerId?: number
  /** 上游可用性筛选：OFFLINE 只看已下线（可清理）的模型 */
  availability?: AdminModelAvailability
}

/**
 * 上游可用性。
 *
 * `upstreamAvailable=false` 表示 New API 最近一次同步时上游已经不提供这个模型（`model-fallback`
 * 页也把这种行显示成「上游下线」）。这类行不会出现在前台目录里，只在后台留档，
 * 是「删除已下线模型」唯一允许清理的对象。
 */
export type AdminModelAvailability = 'ONLINE' | 'OFFLINE'

/** 已下线 = 上游已不再提供，前台早就看不到它 */
export function isModelOffline(model: Pick<AdminModel, 'upstreamAvailable'>): boolean {
  return model.upstreamAvailable === false
}

/** 批量清理被刻意跳过的模型及原因（模型仍可用 / 已不存在），可直接展示给操作者 */
export interface AdminModelPurgeSkipped {
  modelId: number
  reason: string
}

/**
 * 批量清理已下线模型的统一返回。
 *
 * 与批量编辑的**全有或全无**不同，这里是**部分成功**语义：仍然可用的模型进 `skipped`，
 * 其余照常删除。所以调用方要同时读 `deleted` 和 `skipped`，不能只看有没有报错。
 */
export interface AdminModelPurgeResult {
  /** 提交的条数（去重前） */
  requested: number
  /** 真正删除的行数 */
  deleted: number
  /** 未删除的模型及原因；已不存在也计入这里，保证重复提交是幂等的 */
  skipped: AdminModelPurgeSkipped[]
}

/** 后端单次批量清理上限 */
export const ADMIN_MODEL_PURGE_LIMIT = 100

const OFFLINE_STORAGE_KEY = 'boundary_admin_model_catalog_offline'

interface OfflineState {
  items: AdminModel[]
}

const OFFLINE_SITES: AdminSite[] = [
  { id: 1, siteKey: 'default', displayName: 'Default Site', domain: null, status: 'ACTIVE', createdAt: '2026-10-14T15:59:07' },
]

function offlineSeed(): OfflineState {
  const base: Omit<AdminModel, 'id' | 'modelKey' | 'modelName' | 'modelType' | 'route' | 'sortOrder'> = {
    source: 'NEW_API',
    externalId: null,
    company: 'New API',
    status: 'ACTIVE',
    upstreamAvailable: true,
    siteId: null,
    groupId: 1,
    groupKey: 'default',
    providerId: 1,
    providerKey: 'newapi-channel-1',
    providerName: '示例中转',
    iconUrl: null,
    description: null,
    tags: [],
    free: false,
    thinking: false,
    consumePoints: 0,
    contextWindow: null,
    maxOutputTokens: null,
    supportsVision: false,
    supportsTools: false,
    supportsWebSearch: false,
    inputPointsPer1k: null,
    outputPointsPer1k: null,
    updatedAt: '2026-10-15T16:24:00',
  }
  const items: AdminModel[] = [
    { ...base, id: 1, externalId: 'deepseek-v4.1-flash', modelKey: 'deepseek-v4.1-flash', modelName: 'DeepSeek V4.1 Flash', modelType: 'CHAT', route: 'deepseek-v4.1-flash', sortOrder: 1 },
    { ...base, id: 2, externalId: 'deepseek-v4-pro-0813', modelKey: 'deepseek-v4-pro-0813', modelName: 'DeepSeek V4 Pro', modelType: 'CHAT', route: 'deepseek-v4-pro-0813', sortOrder: 2 },
    { ...base, id: 3, externalId: 'gpt-image-2', modelKey: 'gpt-image-2', modelName: 'GPT Image 2', modelType: 'IMAGE', route: 'gpt-image-2', sortOrder: 10, providerId: 2, providerKey: 'newapi-channel-2', providerName: '示例中转 · 图像' },
  ]
  return { items }
}

function readOffline(): OfflineState {
  try {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as OfflineState
      if (parsed && Array.isArray(parsed.items)) return parsed
    }
  } catch {
    // Ignore invalid local data and fall back to the built-in seed.
  }
  const seed = offlineSeed()
  writeOffline(seed)
  return seed
}

function writeOffline(state: OfflineState) {
  try {
    localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    // localStorage may be unavailable in private browsing.
  }
}

export function resetOfflineModels() {
  writeOffline(offlineSeed())
}

function filterModels(list: AdminModel[], params: FetchAdminModelParams): AdminModel[] {
  const keyword = String(params.keyword || '').trim().toLowerCase()
  return list
    .filter((item) => !params.type || item.modelType === params.type)
    .filter((item) => !params.status || item.status === params.status)
    .filter((item) => !params.providerId || item.providerId === params.providerId)
    .filter((item) => {
      if (!params.availability) return true
      return params.availability === 'OFFLINE' ? isModelOffline(item) : !isModelOffline(item)
    })
    .filter(
      (item) =>
        !keyword ||
        item.modelKey.toLowerCase().includes(keyword) ||
        item.modelName.toLowerCase().includes(keyword) ||
        (item.company || '').toLowerCase().includes(keyword) ||
        (item.providerName || '').toLowerCase().includes(keyword),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
}

export async function fetchAdminSites(): Promise<AdminSite[]> {
  if (getAdminAccess().access === 'offline') return OFFLINE_SITES.map((item) => ({ ...item }))
  try {
    return await adminRequest<AdminSite[]>('/sites')
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return OFFLINE_SITES.map((item) => ({ ...item }))
    }
    throw error
  }
}

export async function fetchAdminModels(params: FetchAdminModelParams = {}): Promise<AdminModel[]> {
  if (getAdminAccess().access === 'offline') {
    return filterModels(readOffline().items.map((item) => ({ ...item })), params)
  }

  const search = new URLSearchParams()
  if (params.type) search.set('type', params.type)
  if (params.status) search.set('status', params.status)
  if (params.providerId) search.set('providerId', String(params.providerId))
  // 「已下线」是上游状态，本地列表原本筛不出来；带上参数让后端直接过滤，
  // 否则 3000+ 行的目录全量回传再在前端筛，切到这个视图会明显卡顿。
  if (params.availability) search.set('availability', params.availability)
  const suffix = search.toString() ? `?${search.toString()}` : ''

  try {
    const list = await adminRequest<AdminModel[]>(`/models${suffix}`)
    return filterModels(list, params)
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return filterModels(readOffline().items.map((item) => ({ ...item })), params)
    }
    throw error
  }
}

export async function syncAdminModels(): Promise<CatalogSyncResult> {
  if (getAdminAccess().access === 'offline') {
    return {
      source: 'DEMO',
      syncedAt: new Date().toISOString(),
      providersTotal: 2,
      providersCreated: 0,
      providersUpdated: 2,
      providersUnavailable: 0,
      modelsTotal: offlineSeed().items.length,
      modelsCreated: 0,
      modelsUpdated: offlineSeed().items.length,
      modelsUnavailable: 0,
    }
  }
  return adminRequest<CatalogSyncResult>('/models/sync', { method: 'POST' })
}

export async function updateAdminModelVisibility(id: number, status: AdminModelStatus): Promise<AdminModel> {
  if (getAdminAccess().access === 'offline') return offlineUpdateVisibility(id, status)
  try {
    return await adminRequest<AdminModel>(`/models/${id}/visibility`, {
      method: 'PUT',
      body: JSON.stringify({ status }),
    })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlineUpdateVisibility(id, status)
    }
    throw error
  }
}

export async function updateAdminModelDisplay(id: number, payload: AdminModelDisplayRequest): Promise<AdminModel> {
  if (getAdminAccess().access === 'offline') return offlineUpdateDisplay(id, payload)
  try {
    return await adminRequest<AdminModel>(`/models/${id}/display`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlineUpdateDisplay(id, payload)
    }
    throw error
  }
}

/**
 * 一次事务内修改多个模型的显隐与展示字段。
 *
 * 后端语义是**全有或全无**：任一 `modelId` 不存在、`items` 为空、超过 100 条或
 * `modelId` 重复都会整批回滚并报错，不会出现「改了一半」。所以调用方不需要
 * 逐条 try/catch —— 失败就是全失败，成功就拿到全部新行。
 *
 * 显隐和展示字段合并到一次调用，是因为后端把 `status` 也放进了同一个 item，
 * 拆成两次请求会平白多一轮往返，也让「改了一半」有了可乘之机。
 */
export async function batchUpdateAdminModels(
  items: AdminModelBatchUpdateItem[],
): Promise<AdminModelBatchUpdateResult> {
  if (!items.length) throw new AdminApiError('请先选择要修改的模型', 400)
  if (items.length > ADMIN_MODEL_BATCH_LIMIT) {
    throw new AdminApiError(`单次最多修改 ${ADMIN_MODEL_BATCH_LIMIT} 个模型`, 400)
  }
  if (getAdminAccess().access === 'offline') return offlineBatchUpdate(items)
  try {
    return await adminRequest<AdminModelBatchUpdateResult>('/models/batch', {
      method: 'PUT',
      body: JSON.stringify({ items }),
    })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlineBatchUpdate(items)
    }
    throw error
  }
}

function requireOfflineModel(id: number): { state: OfflineState; index: number; current: AdminModel } {
  const state = readOffline()
  const index = state.items.findIndex((item) => item.id === id)
  const current = state.items[index]
  if (index === -1 || !current) throw new AdminApiError('模型不存在', 404)
  return { state, index, current }
}
function offlineUpdateVisibility(id: number, status: AdminModelStatus): AdminModel {
  const { state, index, current } = requireOfflineModel(id)
  const updated = { ...current, status, updatedAt: new Date().toISOString() }
  state.items[index] = updated
  writeOffline(state)
  return { ...updated }
}

function offlineUpdateDisplay(id: number, payload: AdminModelDisplayRequest): AdminModel {
  const { state, index, current } = requireOfflineModel(id)
  const updated = mergeDisplayFields(current, payload)
  state.items[index] = updated
  writeOffline(state)
  return { ...updated }
}

/**
 * 单条与批量共用的字段合并。
 *
 * 这里刻意保持「只认显式传入的字段」的语义：`undefined` 跳过，
 * 空字符串对 `company` / `iconUrl` / `description` 是清空，对 `thinkingParameter` 是移除配置，
 * 对 `thinkingOnValue` / `thinkingOffValue` 是恢复默认布尔值。
 */
function mergeDisplayFields(
  current: AdminModel,
  payload: AdminModelDisplayRequest,
): AdminModel {
  const thinkingParameter =
    payload.thinkingParameter === undefined
      ? current.thinkingParameter
      : (payload.thinkingParameter ?? '').trim() || null
  const thinkingOnValue =
    payload.thinkingOnValue === undefined
      ? current.thinkingOnValue
      : (payload.thinkingOnValue ?? '').trim() || null
  const thinkingOffValue =
    payload.thinkingOffValue === undefined
      ? current.thinkingOffValue
      : (payload.thinkingOffValue ?? '').trim() || null
  const capabilities = payload.videoCapabilities
    ? {
        ...(current.capabilities ?? {}),
        modes: [...payload.videoCapabilities.modes],
        aspectRatios: [...payload.videoCapabilities.aspectRatios],
        resolutions: [...payload.videoCapabilities.resolutions],
        durations: [...payload.videoCapabilities.durations],
        durationMode: payload.videoCapabilities.durationMode,
        maxReferenceImages: payload.videoCapabilities.maxReferenceImages,
        audio: payload.videoCapabilities.audio,
        thinkingParameter,
        thinkingOnValue,
        thinkingOffValue,
      }
    : current.capabilities
      ? {
          ...current.capabilities,
          thinkingParameter,
          thinkingOnValue,
          thinkingOffValue,
        }
      : current.capabilities
  return {
    ...current,
    modelName: payload.modelName?.trim() || current.modelName,
    company: payload.company === undefined ? current.company : payload.company?.trim() || null,
    iconUrl: payload.iconUrl === undefined ? current.iconUrl : payload.iconUrl?.trim() || null,
    description:
      payload.description === undefined ? current.description : payload.description?.trim() || null,
    sortOrder: payload.sortOrder ?? current.sortOrder,
    thinking: payload.thinking ?? current.thinking,
    thinkingParameter,
    thinkingOnValue,
    thinkingOffValue,
    supportsWebSearch: payload.supportsWebSearch ?? current.supportsWebSearch,
    modelType: payload.modelType ?? current.modelType,
    capabilities,
    updatedAt: new Date().toISOString(),
  }
}

function offlineBatchUpdate(items: AdminModelBatchUpdateItem[]): AdminModelBatchUpdateResult {
  const state = readOffline()
  const byId = new Map(state.items.map((item, index) => [item.id, index]))
  // 先整体校验再写入，和后端「任一 id 不存在则全部回滚」保持一致，
  // 否则离线态会出现「改了一半才发现有脏 id」的差异。
  for (const item of items) {
    if (!byId.has(item.modelId)) throw new AdminApiError('模型不存在', 404)
  }

  const updated: AdminModel[] = []
  for (const item of items) {
    const index = byId.get(item.modelId)!
    const current = state.items[index]!
    const merged = mergeDisplayFields(current, item)
    const next: AdminModel = {
      ...merged,
      status: item.status ?? current.status,
    }
    state.items[index] = next
    updated.push({ ...next })
  }
  writeOffline(state)
  return { requested: items.length, updated: updated.length, models: updated }
}

/* ------------------------------ 清理已下线模型 ------------------------------ */

/**
 * 物理删除一个**已下线**模型。
 *
 * 只允许删 `upstreamAvailable === false` 的行：还在上游提供的模型删掉，下次同步会重新建回来，
 * 而中间这段时间前台的模型入口就凭空消失了 —— 这种「删了又回来」最难排查，所以后端会 409，
 * 前端也提前拦一道。
 */
export async function deleteOfflineAdminModel(id: number): Promise<void> {
  if (getAdminAccess().access === 'offline') {
    const result = offlinePurgeModels([id])
    // 单条删除没有 skipped 的展示位，把原因翻成 409 抛给页面，
    // 与后端「仍可用则拒绝」的状态码保持一致。
    const skipped = result.skipped[0]
    if (skipped) throw new AdminApiError(skipped.reason, skipped.reason.includes('不存在') ? 404 : 409)
    return
  }
  try {
    await adminRequest<void>(`/models/${id}`, { method: 'DELETE' })
    clearModelCatalogCache()
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      const result = offlinePurgeModels([id])
      const skipped = result.skipped[0]
      if (skipped) {
        throw new AdminApiError(skipped.reason, skipped.reason.includes('不存在') ? 404 : 409)
      }
      return
    }
    throw error
  }
}

/**
 * 一次事务内清理多个已下线模型。
 *
 * **部分成功**语义：上游仍然可用的模型进 `skipped`（附原因），其余照常删除；已经不存在
 * 的 id 也进 `skipped` 而不是 404，所以重复提交是幂等的。
 *
 * 与批量编辑不同，这里不能要求全有或全无：删除是清理动作，一批里混进一个刚被别人恢复的
 * 模型不该让另外 99 个也删不掉。
 */
export async function purgeOfflineAdminModels(modelIds: number[]): Promise<AdminModelPurgeResult> {
  const unique = Array.from(new Set(modelIds.filter((id) => Number.isFinite(id))))
  if (!unique.length) throw new AdminApiError('请先选择要删除的模型', 400)
  if (unique.length > ADMIN_MODEL_PURGE_LIMIT) {
    throw new AdminApiError(`单次最多删除 ${ADMIN_MODEL_PURGE_LIMIT} 个模型`, 400)
  }
  if (getAdminAccess().access === 'offline') return offlinePurgeModels(unique)
  try {
    const result = await adminRequest<AdminModelPurgeResult>('/models/batch-delete', {
      method: 'POST',
      body: JSON.stringify({ modelIds: unique }),
    })
    clearModelCatalogCache()
    return result
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlinePurgeModels(unique)
    }
    throw error
  }
}

/**
 * 离线演示态的删除实现。
 *
 * 和真实后端一样只删已下线的行，其余进 `skipped`；不自作主张放宽条件，
 * 否则离线态能删、连上后端又被 409 挡住，两种环境的反馈会不一致。
 */
function offlinePurgeModels(modelIds: number[]): AdminModelPurgeResult {
  const state = readOffline()
  const byId = new Map(state.items.map((item) => [item.id, item]))
  const skipped: AdminModelPurgeSkipped[] = []
  const removed = new Set<number>()

  for (const id of modelIds) {
    const model = byId.get(id)
    if (!model) {
      skipped.push({ modelId: id, reason: '模型已不存在' })
      continue
    }
    if (!isModelOffline(model)) {
      skipped.push({ modelId: id, reason: '上游仍可用，只有已下线的模型可以删除' })
      continue
    }
    removed.add(id)
  }

  if (removed.size) {
    state.items = state.items.filter((item) => !removed.has(item.id))
    writeOffline(state)
  }
  return { requested: modelIds.length, deleted: removed.size, skipped }
}

