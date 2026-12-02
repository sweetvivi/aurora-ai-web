import { adminRequest } from '@/api/adminHttp'
import type { AdminSite } from '@/api/modelAdmin'
import { clearModelCatalogCache } from '@/api/modelCatalog'

export type ModelFallbackStatus = 'ACTIVE' | 'DISABLED'
export type ModelFallbackOrderingMode = 'PRICE_ASC' | 'CUSTOM'
export type ModelFallbackModelType = 'CHAT' | 'IMAGE' | 'VIDEO' | 'AUDIO'

/**
 * New API 侧的实际计价方式与单价（后台「有效价格」以它为准）。
 *
 * 旧实现读的是 `llm_models.consume_points` —— 早期积分体系的占位字段，后台没有编辑入口、
 * 同步任务也不写它，于是图片模型整列都是 0。现在由后端从 New API 公开定价目录换算：
 * - `TOKEN` / `EXPRESSION`：`input`、`output` 是 USD / 百万 tokens；
 * - `PER_REQUEST`：`perRequest` 是 USD / 次；
 * - `UNPRICED`：网关里没有配置价格。
 */
export interface ModelPriceView {
  mode: 'TOKEN' | 'EXPRESSION' | 'PER_REQUEST' | 'UNPRICED'
  inputUsdPerMillion?: number | string | null
  outputUsdPerMillion?: number | string | null
  usdPerRequest?: number | string | null
  /** 仅用于组内「价格从低到高」排序；无法比价时为空 */
  sortPrice?: number | string | null
}

export interface ModelFallbackMember {
  id: number
  modelId: number
  modelKey: string
  modelName: string
  modelType: ModelFallbackModelType
  company?: string | null
  route?: string | null
  siteId?: number | null
  status: ModelFallbackStatus
  upstreamAvailable: boolean
  effectivePrice?: number | string | null
  pricing?: ModelPriceView | null
  priority: number
  enabled: boolean
  eligible: boolean
  ineligibleReason?: string | null
  createdAt?: string | null
  updatedAt?: string | null
}

export interface ModelFallbackGroup {
  id: number
  siteId?: number | null
  global: boolean
  groupKey: string
  displayName: string
  modelType: ModelFallbackModelType
  status: ModelFallbackStatus
  sortOrder: number
  orderCustomized: boolean
  orderingMode: ModelFallbackOrderingMode
  /**
   * 组级时长覆盖，null 表示「按成员自动取交集」。
   *
   * 一个版本组的成员可以互相顶替，但能力不一定一致：seedance-2.0 里多数成员收 4–15 秒，
   * 而 fast-GT 只做 10/15。取交集会让整组只能选 10/15；运营在这里直接写死对外时长，
   * 才能在保留那些成员的同时把 4–15 开放给前台。
   */
  durationMode?: 'range' | 'set' | null
  durations?: number[] | null
  memberCount: number
  eligibleMemberCount: number
  members: ModelFallbackMember[]
  createdAt?: string | null
  updatedAt?: string | null
}

/** 批量为成员时被刻意跳过的成员及原因，可直接展示给操作者 */
export interface ModelFallbackSkippedMember {
  modelId: number
  reason: string
}

/**
 * 两个成员批量接口的统一返回。
 *
 * 与模型批量不同，这里是**部分成功**语义：满足不了条件的成员进 `skipped`，
 * 其余照常生效。所以调用方要同时读 `skipped` 和 `group`，不能只看有没有报错。
 */
export interface ModelFallbackBatchMemberResult {
  /** 操作后的整组快照，可直接替换详情，不必再拉一次 */
  group: ModelFallbackGroup
  /** 提交的条数（去重前） */
  requested: number
  /** 状态真正发生变化的条数 */
  applied: number
  /** 本来就是目标状态、算成功的条数 */
  unchanged: number
  skipped: ModelFallbackSkippedMember[]
}

/** 后端单次批量上限 */
export const MODEL_FALLBACK_BATCH_LIMIT = 100

export interface ModelFallbackCandidate {
  modelId: number
  modelKey: string
  modelName: string
  modelType: ModelFallbackModelType
  company?: string | null
  route?: string | null
  siteId?: number | null
  global: boolean
  effectivePrice?: number | string | null
  pricing?: ModelPriceView | null
  /**
   * 上游（New API）为这个模型开启的分组，按上游声明顺序。
   *
   * 分组决定价格倍率，挑模型时要靠它判断同名模型是不是落在贵分组；
   * 空数组表示上游定价目录里没有这个模型，或没声明分组。
   */
  upstreamGroups?: string[] | null
  thinking: boolean
  supportsVision: boolean
  supportsTools: boolean
}

export interface ModelFallbackGroupRequest {
  siteId: number | null
  groupKey: string
  displayName: string
  modelType: ModelFallbackModelType
  status: ModelFallbackStatus
  sortOrder: number
  /** 组级时长覆盖；两个字都不传 = 清除覆盖，按成员自动取交集 */
  durationMode?: 'range' | 'set'
  durations?: number[]
}

export interface FetchModelFallbackParams {
  type?: ModelFallbackModelType
  siteId?: number
  globalOnly?: boolean
}

const BASE_PATH = '/model-fallbacks'

function invalidateCatalog(): void {
  clearModelCatalogCache()
}

async function writeGroup(path: string, init: RequestInit): Promise<ModelFallbackGroup> {
  const group = await adminRequest<ModelFallbackGroup>(path, init)
  invalidateCatalog()
  return group
}

export async function fetchModelFallbackGroups(
  params: FetchModelFallbackParams = {},
): Promise<ModelFallbackGroup[]> {
  const query = new URLSearchParams()
  if (params.type) query.set('type', params.type)
  if (params.globalOnly) {
    query.set('globalOnly', 'true')
  } else if (params.siteId != null) {
    query.set('siteId', String(params.siteId))
  }
  const suffix = query.toString() ? `?${query.toString()}` : ''
  return adminRequest<ModelFallbackGroup[]>(`${BASE_PATH}${suffix}`)
}

export async function fetchModelFallbackGroup(id: number): Promise<ModelFallbackGroup> {
  return adminRequest<ModelFallbackGroup>(`${BASE_PATH}/${id}`)
}

export async function createModelFallbackGroup(
  payload: ModelFallbackGroupRequest,
): Promise<ModelFallbackGroup> {
  return writeGroup(BASE_PATH, {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function updateModelFallbackGroup(
  id: number,
  payload: ModelFallbackGroupRequest,
): Promise<ModelFallbackGroup> {
  return writeGroup(`${BASE_PATH}/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

export async function deleteModelFallbackGroup(id: number): Promise<void> {
  await adminRequest<void>(`${BASE_PATH}/${id}`, { method: 'DELETE' })
  invalidateCatalog()
}

export async function fetchModelFallbackCandidates(
  type: ModelFallbackModelType,
  siteId?: number | null,
): Promise<ModelFallbackCandidate[]> {
  const query = new URLSearchParams({ type })
  if (siteId != null) query.set('siteId', String(siteId))
  return adminRequest<ModelFallbackCandidate[]>(`${BASE_PATH}/candidates?${query.toString()}`)
}

export async function addModelFallbackMember(
  groupId: number,
  modelId: number,
  enabled = true,
): Promise<ModelFallbackGroup> {
  return writeGroup(`${BASE_PATH}/${groupId}/members`, {
    method: 'POST',
    body: JSON.stringify({ modelId, enabled }),
  })
}

export async function removeModelFallbackMember(
  groupId: number,
  modelId: number,
): Promise<ModelFallbackGroup> {
  return writeGroup(`${BASE_PATH}/${groupId}/members/${modelId}`, {
    method: 'DELETE',
  })
}

export async function setModelFallbackMemberEnabled(
  groupId: number,
  modelId: number,
  enabled: boolean,
): Promise<ModelFallbackGroup> {
  return writeGroup(`${BASE_PATH}/${groupId}/members/${modelId}/enabled`, {
    method: 'PUT',
    body: JSON.stringify({ enabled }),
  })
}

/**
 * 一次事务内批量启用/停用成员。
 *
 * 部分成功：不满足加入条件的成员会进 `skipped`（原因来自后端的 `memberProblem`），
 * 已经是目标状态的算 `unchanged`，根本不是成员的也算 skipped 而不是 404 —— 这样
 * 别人并发移除一个成员不会把整批拖死。所以调用方不该再逐条重试。
 */
export async function batchSetModelFallbackMemberEnabled(
  groupId: number,
  modelIds: number[],
  enabled: boolean,
): Promise<ModelFallbackBatchMemberResult> {
  const result = await adminRequest<ModelFallbackBatchMemberResult>(
    `${BASE_PATH}/${groupId}/members/batch-enabled`,
    {
      method: 'PUT',
      body: JSON.stringify({ modelIds, enabled }),
    },
  )
  invalidateCatalog()
  return result
}

/**
 * 一次事务内批量移除成员，并在删除落库后**只重排一次**优先级。
 *
 * 返回 `skipped` 里的 id 通常是「已经不是成员」，重复调用是幂等的。
 */
export async function batchRemoveModelFallbackMembers(
  groupId: number,
  modelIds: number[],
): Promise<ModelFallbackBatchMemberResult> {
  const result = await adminRequest<ModelFallbackBatchMemberResult>(
    `${BASE_PATH}/${groupId}/members/batch-remove`,
    {
      method: 'POST',
      body: JSON.stringify({ modelIds }),
    },
  )
  invalidateCatalog()
  return result
}

export async function reorderModelFallbackMembers(
  groupId: number,
  modelIds: number[],
): Promise<ModelFallbackGroup> {
  return writeGroup(`${BASE_PATH}/${groupId}/members/order`, {
    method: 'PUT',
    body: JSON.stringify({ modelIds }),
  })
}

export async function restoreModelFallbackPriceOrder(groupId: number): Promise<ModelFallbackGroup> {
  return writeGroup(`${BASE_PATH}/${groupId}/order/price`, {
    method: 'PUT',
  })
}

export async function fetchModelFallbackSites(): Promise<AdminSite[]> {
  return adminRequest<AdminSite[]>('/sites')
}
