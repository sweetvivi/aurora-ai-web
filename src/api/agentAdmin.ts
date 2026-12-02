/**
 * 管理端 · 智能体接口层
 * =====================
 *
 * 契约来源：在线 Knife4j `http://localhost:18080/doc.html` → 分组「智能体管理」
 * 控制器：`modules/admin/agent/AgentAdminController`
 *
 * | 本层函数           | 方法   | 后端路径                  | 说明                       |
 * | ------------------ | ------ | ------------------------- | -------------------------- |
 * | fetchAgentAdmins   | GET    | /agents                   | 后台分页列表（含 DELETED） |
 * | fetchAgentCategories | GET  | /agents/categories        | 分类下拉                   |
 * | fetchAgentAdmin    | GET    | /agents/{id}              | 详情                       |
 * | createAgentAdmin   | POST   | /agents                   | 新建（201）                |
 * | updateAgentAdmin   | PUT    | /agents/{id}              | 按字段更新                 |
 * | unpublishAgentAdmin | POST   | /agents/{id}/unpublish    | 明确下架（可恢复）         |
 * | deleteAgentAdmin   | DELETE | /agents/{id}              | 软删除（204）              |
 *
 * 写入注意（Knife4j 接口说明）：
 *   - `name` / `systemPrompt` 必填，`ownerUserId` 留空即创建平台官方智能体；
 *   - **PUT 是按字段更新**：请求里为 `null` 的字段保持原值，集合字段传 `[]` 表示清空
 *     （与 `/models` 的「整体替换」不同，不必回填完整对象）；
 *   - `status=UNPUBLISHED` 是临时下架，保留发布状态；
 *   - `status=DELETED` 是软删除，恢复后发布状态重置为 `DRAFT`。
 *
 * 分类下拉使用后台接口 `GET /api/admin/v1/agents/categories`，与其余管理请求一样
 * 只携带 `X-Admin-Key`，不会触碰前台用户登录态。
 */

import {
  adminRequest,
  getAdminAccess,
  isAccessFailure,
  markAdminOffline,
  markAdminOnline,
  resetAdminAccess,
  type AdminProbe,
} from '@/api/adminHttp'
import { toNumber } from '@/api/backend'
import type { AgentPanelConfig } from '@/api/agent'

/* ------------------------------ 枚举 ------------------------------ */

/** 智能体状态：运行中 / 临时下架 / 软删除 */
export type AgentAdminStatus = 'ACTIVE' | 'UNPUBLISHED' | 'DELETED'

/** 智能体类型：OFFICIAL 平台官方 / CUSTOM 用户自建 */
export type AgentAdminType = 'OFFICIAL' | 'CUSTOM'

/** 发布可见性 */
export type AgentVisibility = 'PRIVATE' | 'PUBLIC'

/** 发布状态 */
export type AgentPublishStatus = 'DRAFT' | 'PUBLISHED' | 'DELETED'

export const AGENT_STATUS_OPTIONS: { value: AgentAdminStatus; label: string }[] = [
  { value: 'ACTIVE', label: '正常（ACTIVE）' },
  { value: 'UNPUBLISHED', label: '已下架（UNPUBLISHED）' },
  { value: 'DELETED', label: '已删除（DELETED）' },
]

export const AGENT_TYPE_OPTIONS: { value: AgentAdminType; label: string }[] = [
  { value: 'OFFICIAL', label: '官方智能体（OFFICIAL）' },
  { value: 'CUSTOM', label: '用户自建（CUSTOM）' },
]

export const AGENT_VISIBILITY_OPTIONS: { value: AgentVisibility; label: string }[] = [
  { value: 'PUBLIC', label: '公开（PUBLIC）' },
  { value: 'PRIVATE', label: '私有（PRIVATE）' },
]

export const AGENT_PUBLISH_STATUS_OPTIONS: { value: AgentPublishStatus; label: string }[] = [
  { value: 'PUBLISHED', label: '已发布（PUBLISHED）' },
  { value: 'DRAFT', label: '草稿（DRAFT）' },
  { value: 'DELETED', label: '已删除（DELETED）' },
]

/** 前端渲染类型：1 通用，2 自定义 */
export const AGENT_UI_TYPE_OPTIONS = [
  { value: 1, label: '通用（1）' },
  { value: 2, label: '自定义（2）' },
]

/** 展示范围：0 私有，1 公开 */
export const AGENT_SCOPE_OPTIONS = [
  { value: 0, label: '私有（0）' },
  { value: 1, label: '公开（1）' },
]

/** 后台列表排序：updated（默认）/ sort / score / hot / created */
export const AGENT_SORT_OPTIONS = [
  { value: 'updated', label: '按更新时间' },
  { value: 'sort', label: '按排序号' },
  { value: 'score', label: '按评分' },
  { value: 'hot', label: '按热度' },
  { value: 'created', label: '按创建时间' },
]

export const AGENT_STATUS_TEXT: Record<string, string> = {
  ACTIVE: '正常',
  UNPUBLISHED: '已下架',
  DELETED: '已删除',
}

export const AGENT_TYPE_TEXT: Record<string, string> = {
  OFFICIAL: '官方',
  CUSTOM: '自建',
}

export const AGENT_VISIBILITY_TEXT: Record<string, string> = {
  PUBLIC: '公开',
  PRIVATE: '私有',
}

export const AGENT_PUBLISH_STATUS_TEXT: Record<string, string> = {
  PUBLISHED: '已发布',
  DRAFT: '草稿',
  DELETED: '已删除',
}

/* ------------------------------ 类型 ------------------------------ */

/** 后台智能体条目（对应后端 Agent 响应，字段与公开详情一致） */
export interface AgentAdmin {
  id: number
  siteId?: number | null
  categoryId?: number | null
  categoryName?: string | null
  ownerUserId?: number | null
  agentKey?: string | null
  sn?: string | null
  agentType?: string | null
  uiType?: number | null
  scope?: number | null
  classify?: string | null
  childClassify?: string | null
  /**
   * 引用的电商工具 key。非空 = 「表单形态」：详情页左侧渲染该工具的表单，
   * 填完点「立即生成」走 compose 链路。对应参考站的「界面定制 = 自定义界面」。
   */
  linkedToolKey?: string | null
  chatSuggest?: boolean
  uiBg?: string | null
  name?: string | null
  description?: string | null
  iconUrl?: string | null
  systemPrompt?: string | null
  chatPrologue?: string | null
  sourceModel?: string | null
  sourcePath?: string | null
  visibility?: string | null
  publishStatus?: string | null
  status?: string | null
  score?: number | string | null
  seeCount?: number | null
  useCount?: number | null
  favoriteCount?: number | null
  hot?: boolean
  favorite?: boolean
  tags?: string[]
  modelIds?: number[]
  defaultModelId?: number | null
  abilityKeys?: string[]
  questions?: string[]
  publishedAt?: string | null
  sortOrder?: number | null
  createdAt?: string | null
  updatedAt?: string | null
  uiConfig?: AgentPanelConfig | null
}

/** 创建 / 更新请求体（对应后端 AgentAdminRequest）；null 字段在 PUT 时保持原值 */
export interface AgentAdminRequest {
  siteId?: number | null
  ownerUserId?: number | null
  agentType?: AgentAdminType | string | null
  status?: AgentAdminStatus | string | null
  sortOrder?: number | null
  hot?: boolean | null
  seeCount?: number | null
  useCount?: number | null
  name?: string | null
  description?: string | null
  iconUrl?: string | null
  systemPrompt?: string | null
  chatPrologue?: string | null
  sourceModel?: string | null
  sourcePath?: string | null
  categoryId?: number | null
  uiType?: number | null
  scope?: number | null
  classify?: string | null
  childClassify?: string | null
  /** 引用的电商工具 key；传空串表示改回纯对话形态 */
  linkedToolKey?: string | null
  uiConfig?: AgentPanelConfig | Record<string, never> | null
  chatSuggest?: boolean | null
  uiBg?: string | null
  score?: number | null
  visibility?: AgentVisibility | string | null
  publishStatus?: AgentPublishStatus | string | null
  tags?: string[]
  modelIds?: number[]
  defaultModelId?: number | null
  abilityKeys?: string[]
  questions?: string[]
}

export interface AgentAdminPage {
  items: AgentAdmin[]
  total: number
  page: number
  size: number
}

/** 后台列表筛选项，全部由服务端处理 */
export interface FetchAgentAdminParams {
  page?: number
  size?: number
  siteId?: number
  categoryId?: number
  ownerUserId?: number
  agentType?: string
  status?: string
  visibility?: string
  publishStatus?: string
  keyword?: string
  hot?: boolean
  /** updated（默认）/ sort / score / hot / created */
  sort?: string
}

/** 分类下拉项（对应管理端分类接口） */
export interface AgentCategoryOption {
  id: number
  key: string
  name: string
  iconUrl: string
}

/* ------------------------------ 离线演示数据 ------------------------------ */

const OFFLINE_STORAGE_KEY = 'boundary_admin_agent_offline'

interface OfflineState {
  seq: number
  items: AgentAdmin[]
}

function offlineSeed(): OfflineState {
  const base = {
    siteId: 1,
    ownerUserId: null,
    uiType: 1,
    scope: 1,
    chatSuggest: false,
    uiBg: null,
    iconUrl: null,
    chatPrologue: null,
    sourceModel: null,
    sourcePath: null,
    visibility: 'PUBLIC',
    publishStatus: 'PUBLISHED',
    status: 'ACTIVE',
    score: 5,
    favoriteCount: 0,
    hot: false,
    favorite: false,
    tags: [],
    modelIds: [],
    defaultModelId: null,
    abilityKeys: [],
    questions: [],
    publishedAt: '2026-10-15T18:04:16',
    createdAt: '2026-10-15T18:04:16',
    updatedAt: '2026-10-16T09:32:18',
  }

  const items: AgentAdmin[] = [
    {
      ...base,
      id: 1,
      categoryId: 1,
      categoryName: '编程语言专家',
      agentKey: 'csharp-pro',
      sn: 'csharp-pro',
      agentType: 'OFFICIAL',
      classify: '编程语言专家',
      childClassify: 'C#',
      name: 'C#专家',
      description: '使用记录、模式匹配与 async/await 编写现代 C# 代码，优化 .NET 应用。',
      systemPrompt: '你是一位专注于现代 .NET 开发与企业级应用的 C# 专家。',
      seeCount: 14,
      useCount: 3,
      sortOrder: 10,
    },
    {
      ...base,
      id: 5,
      categoryId: 3,
      categoryName: '数据与AI',
      agentKey: 'data-analyst',
      sn: 'data-analyst',
      agentType: 'OFFICIAL',
      classify: '数据与AI',
      childClassify: null,
      name: '数据分析师',
      description: '梳理指标、清洗数据并输出可复用的分析与可视化方案。',
      systemPrompt: '你是一位资深数据分析师，擅长把业务问题拆成可量化的指标。',
      seeCount: 42,
      useCount: 11,
      hot: true,
      score: 8.5,
      sortOrder: 20,
    },
    {
      ...base,
      id: 9,
      categoryId: 2,
      categoryName: '云架构与DevOps',
      agentKey: 'k8s-ops',
      sn: 'k8s-ops',
      agentType: 'CUSTOM',
      ownerUserId: 101,
      classify: '云架构与DevOps',
      childClassify: 'Kubernetes',
      name: 'K8s 运维助手',
      description: '排查集群异常、编写编排清单并复盘线上故障。',
      systemPrompt: '你是 Kubernetes 运维专家，回答时先给结论再给排查步骤。',
      visibility: 'PRIVATE',
      publishStatus: 'DRAFT',
      seeCount: 3,
      useCount: 1,
      sortOrder: 30,
    },
  ]

  return { seq: 100, items }
}

function readOffline(): OfflineState {
  try {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as OfflineState
      if (parsed && Array.isArray(parsed.items)) return parsed
    }
  } catch {
    /* 解析失败时回落到种子数据 */
  }
  const seed = offlineSeed()
  writeOffline(seed)
  return seed
}

function writeOffline(state: OfflineState) {
  try {
    localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* 隐私模式下 localStorage 可能不可写，忽略 */
  }
}

/** 清空离线演示数据，回到内置种子 */
export function resetOfflineAgents() {
  writeOffline(offlineSeed())
}

function offlineNowText() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/* ------------------------------ 可用性探测 ------------------------------ */

/** 进入页面时探测一次管理面（`GET /agents`），离线时降级为本机演示数据 */
export async function probeAgentAdmin(): Promise<AdminProbe> {
  resetAdminAccess()
  try {
    await adminRequest<AgentAdminPage>('/agents?page=0&size=1')
    markAdminOnline()
  } catch (error) {
    markAdminOffline(error)
  }
  return getAdminAccess()
}

export { getAdminAccess as getAgentAccess }

/* ------------------------------ 对外接口 ------------------------------ */

function buildQuery(params: FetchAgentAdminParams): string {
  const search = new URLSearchParams()
  const setNumber = (key: string, value: number | undefined) => {
    if (value !== undefined && value !== null && Number.isFinite(value))
      search.set(key, String(value))
  }
  setNumber('page', params.page ?? 0)
  setNumber('size', params.size ?? 10)
  setNumber('siteId', params.siteId)
  setNumber('categoryId', params.categoryId)
  setNumber('ownerUserId', params.ownerUserId)
  if (params.agentType) search.set('agentType', params.agentType)
  if (params.status) search.set('status', params.status)
  if (params.visibility) search.set('visibility', params.visibility)
  if (params.publishStatus) search.set('publishStatus', params.publishStatus)
  if (params.keyword?.trim()) search.set('keyword', params.keyword.trim())
  if (params.hot !== undefined) search.set('hot', String(params.hot))
  if (params.sort) search.set('sort', params.sort)
  const query = search.toString()
  return query ? `?${query}` : ''
}

/** 后台智能体分页列表（默认同时返回 ACTIVE 与 DELETED） */
export async function fetchAgentAdmins(
  params: FetchAgentAdminParams = {},
): Promise<AgentAdminPage> {
  if (getAdminAccess().access === 'offline') return offlinePage(params)
  try {
    const page = await adminRequest<AgentAdminPage>(`/agents${buildQuery(params)}`)
    return {
      items: page.items ?? [],
      total: toNumber(page.total) ?? 0,
      page: toNumber(page.page) ?? 0,
      size: toNumber(page.size) ?? 0,
    }
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlinePage(params)
    }
    throw error
  }
}

/** 单个智能体详情 */
export async function fetchAgentAdmin(id: number): Promise<AgentAdmin> {
  if (getAdminAccess().access === 'offline') {
    const found = readOffline().items.find((item) => item.id === id)
    if (!found) throw new Error('智能体不存在')
    return { ...found }
  }
  return adminRequest<AgentAdmin>(`/agents/${id}`)
}

/** 新建智能体；`name` / `systemPrompt` 必填 */
export async function createAgentAdmin(payload: AgentAdminRequest): Promise<AgentAdmin> {
  if (getAdminAccess().access === 'offline') return offlineCreate(payload)
  try {
    return await adminRequest<AgentAdmin>('/agents', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlineCreate(payload)
    }
    throw error
  }
}

/** 更新智能体（按字段更新：null 保持原值，`[]` 清空集合） */
export async function updateAgentAdmin(
  id: number,
  payload: AgentAdminRequest,
): Promise<AgentAdmin> {
  if (getAdminAccess().access === 'offline') return offlineUpdate(id, payload)
  try {
    return await adminRequest<AgentAdmin>(`/agents/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return offlineUpdate(id, payload)
    }
    throw error
  }
}

/** 明确下架智能体；保留配置与历史会话，后台可恢复 */
export async function unpublishAgentAdmin(id: number): Promise<AgentAdmin> {
  if (getAdminAccess().access === 'offline') {
    offlineSetStatus(id, 'UNPUBLISHED')
    const found = readOffline().items.find((item) => item.id === id)
    if (!found) throw new Error('智能体不存在')
    return { ...found }
  }
  try {
    return await adminRequest<AgentAdmin>(`/agents/${id}/unpublish`, { method: 'POST' })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      offlineSetStatus(id, 'UNPUBLISHED')
      const found = readOffline().items.find((item) => item.id === id)
      if (!found) throw new Error('智能体不存在')
      return { ...found }
    }
    throw error
  }
}

/** 软删除智能体；历史会话不会被移除，后台仍可查询并恢复 */
export async function deleteAgentAdmin(id: number): Promise<void> {
  if (getAdminAccess().access === 'offline') {
    offlineSetStatus(id, 'DELETED')
    return
  }
  try {
    await adminRequest<void>(`/agents/${id}`, { method: 'DELETE' })
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      offlineSetStatus(id, 'DELETED')
      return
    }
    throw error
  }
}

/**
 * 分类下拉。
 * 只走后台接口，避免误用需要前台用户登录的公开接口而触发 `/login` 跳转。
 * 离线或读取失败时回落到内置分类，避免表单无法选择分类。
 */
export const FALLBACK_AGENT_CATEGORIES: AgentCategoryOption[] = [
  { id: 1, key: 'programming', name: '编程语言专家', iconUrl: '' },
  { id: 2, key: 'cloud-devops', name: '云架构与DevOps', iconUrl: '' },
  { id: 3, key: 'data-ai', name: '数据与AI', iconUrl: '' },
  { id: 4, key: 'business-product', name: '业务与产品', iconUrl: '' },
  { id: 5, key: 'security-quality', name: '安全与质量', iconUrl: '' },
  { id: 6, key: 'mobile-game', name: '移动与游戏开发', iconUrl: '' },
  { id: 7, key: 'chinese-agents', name: '中文代理', iconUrl: '' },
  { id: 12, key: 'ai-education', name: 'AI 教育', iconUrl: '' },
  { id: 13, key: 'ai-commerce', name: 'AI 电商', iconUrl: '' },
]

interface AdminAgentCategory {
  id?: number | string
  categoryKey?: string
  name?: string
  iconUrl?: string | null
}

export async function fetchAgentCategories(): Promise<AgentCategoryOption[]> {
  try {
    const list = await adminRequest<AdminAgentCategory[]>('/agents/categories')
    const mapped = (list ?? [])
      .map((raw) => ({
        id: toNumber(raw.id) ?? 0,
        key: raw.categoryKey || String(raw.id ?? ''),
        name: raw.name || '未命名分类',
        iconUrl: raw.iconUrl || '',
      }))
      .filter((item) => item.id > 0)
    return mapped.length ? mapped : [...FALLBACK_AGENT_CATEGORIES]
  } catch (error) {
    if (isAccessFailure(error)) markAdminOffline(error)
    return [...FALLBACK_AGENT_CATEGORIES]
  }
}

/* ------------------------------ 离线实现 ------------------------------ */

function filterOffline(items: AgentAdmin[], params: FetchAgentAdminParams): AgentAdmin[] {
  const keyword = String(params.keyword || '')
    .trim()
    .toLowerCase()
  return items
    .filter((item) => !params.siteId || item.siteId === params.siteId)
    .filter((item) => !params.categoryId || item.categoryId === params.categoryId)
    .filter((item) => !params.ownerUserId || item.ownerUserId === params.ownerUserId)
    .filter((item) => !params.agentType || item.agentType === params.agentType)
    .filter((item) => !params.status || item.status === params.status)
    .filter((item) => !params.visibility || item.visibility === params.visibility)
    .filter((item) => !params.publishStatus || item.publishStatus === params.publishStatus)
    .filter((item) => params.hot === undefined || Boolean(item.hot) === params.hot)
    .filter(
      (item) =>
        !keyword ||
        (item.name || '').toLowerCase().includes(keyword) ||
        (item.description || '').toLowerCase().includes(keyword) ||
        (item.agentKey || '').toLowerCase().includes(keyword) ||
        (item.sn || '').toLowerCase().includes(keyword) ||
        (item.categoryName || '').toLowerCase().includes(keyword),
    )
    .sort((a, b) => offlineCompare(a, b, params.sort))
}

function offlineCompare(a: AgentAdmin, b: AgentAdmin, sort?: string): number {
  switch (sort) {
    case 'sort':
      return (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id
    case 'score':
      return Number(b.score ?? 0) - Number(a.score ?? 0) || a.id - b.id
    case 'hot':
      return Number(Boolean(b.hot)) - Number(Boolean(a.hot)) || a.id - b.id
    case 'created':
      return String(b.createdAt || '').localeCompare(String(a.createdAt || '')) || a.id - b.id
    default:
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')) || a.id - b.id
  }
}

function offlinePage(params: FetchAgentAdminParams): AgentAdminPage {
  const items = filterOffline(
    readOffline().items.map((item) => ({ ...item })),
    params,
  )
  const page = Math.max(0, Number(params.page) || 0)
  const size = Math.max(1, Number(params.size) || 10)
  return {
    items: items.slice(page * size, page * size + size),
    total: items.length,
    page,
    size,
  }
}

/** 与后端一致：PUT 里为 null / undefined 的字段保持原值 */
function mergeAgent(current: AgentAdmin, payload: AgentAdminRequest): AgentAdmin {
  const keep = <K extends keyof AgentAdminRequest>(key: K): boolean =>
    payload[key] !== undefined && payload[key] !== null
  const pick = <K extends keyof AgentAdminRequest>(
    key: K,
    fallback: AgentAdmin[K],
  ): AgentAdmin[K] => (keep(key) ? (payload[key] as unknown as AgentAdmin[K]) : fallback)

  return {
    ...current,
    siteId: pick('siteId', current.siteId),
    ownerUserId: pick('ownerUserId', current.ownerUserId),
    agentType: pick('agentType', current.agentType),
    uiType: pick('uiType', current.uiType),
    scope: pick('scope', current.scope),
    classify: pick('classify', current.classify),
    childClassify: pick('childClassify', current.childClassify),
    linkedToolKey: pick('linkedToolKey', current.linkedToolKey),
    uiConfig: pick('uiConfig', current.uiConfig),
    chatSuggest: pick('chatSuggest', current.chatSuggest),
    uiBg: pick('uiBg', current.uiBg),
    name: pick('name', current.name),
    description: pick('description', current.description),
    iconUrl: pick('iconUrl', current.iconUrl),
    systemPrompt: pick('systemPrompt', current.systemPrompt),
    chatPrologue: pick('chatPrologue', current.chatPrologue),
    sourceModel: pick('sourceModel', current.sourceModel),
    sourcePath: pick('sourcePath', current.sourcePath),
    categoryId: pick('categoryId', current.categoryId),
    visibility: pick('visibility', current.visibility),
    publishStatus: pick('publishStatus', current.publishStatus),
    status: pick('status', current.status),
    score: pick('score', current.score),
    seeCount: pick('seeCount', current.seeCount),
    useCount: pick('useCount', current.useCount),
    hot: pick('hot', current.hot),
    sortOrder: pick('sortOrder', current.sortOrder),
    tags: pick('tags', current.tags),
    modelIds: pick('modelIds', current.modelIds),
    defaultModelId: pick('defaultModelId', current.defaultModelId),
    abilityKeys: pick('abilityKeys', current.abilityKeys),
    questions: pick('questions', current.questions),
    updatedAt: offlineNowText(),
  }
}

function offlineCreate(payload: AgentAdminRequest): AgentAdmin {
  const state = readOffline()
  const id = ++state.seq
  const name = String(payload.name || '').trim()
  const created: AgentAdmin = mergeAgent(
    {
      id,
      sn: `${
        (name || 'agent')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'agent'
      }-${id}`,
      agentKey: null,
      categoryName: null,
      favoriteCount: 0,
      favorite: false,
      publishedAt: null,
      createdAt: offlineNowText(),
      updatedAt: offlineNowText(),
    },
    payload,
  )
  created.agentKey = created.agentKey || created.sn
  created.categoryName =
    FALLBACK_AGENT_CATEGORIES.find((item) => item.id === created.categoryId)?.name ?? null
  if (created.publishStatus === 'PUBLISHED') created.publishedAt = offlineNowText()
  state.items.unshift(created)
  writeOffline(state)
  return { ...created }
}

function offlineUpdate(id: number, payload: AgentAdminRequest): AgentAdmin {
  const state = readOffline()
  const index = state.items.findIndex((item) => item.id === id)
  const current = index === -1 ? undefined : state.items[index]
  if (!current) throw new Error('智能体不存在')
  const merged = mergeAgent(current, payload)
  merged.categoryName =
    FALLBACK_AGENT_CATEGORIES.find((item) => item.id === merged.categoryId)?.name ??
    merged.categoryName ??
    null
  // 与后端语义对齐：status=ACTIVE 会把发布状态从 DELETED 恢复为 DRAFT
  if (payload.status === 'ACTIVE' && current.status === 'DELETED') {
    merged.publishStatus = 'DRAFT'
  }
  if (merged.publishStatus === 'PUBLISHED' && !merged.publishedAt) {
    merged.publishedAt = offlineNowText()
  }
  state.items[index] = merged
  writeOffline(state)
  return { ...merged }
}

function offlineSetStatus(id: number, status: AgentAdminStatus) {
  const state = readOffline()
  const target = state.items.find((item) => item.id === id)
  if (!target) throw new Error('智能体不存在')
  target.status = status
  if (status === 'DELETED') target.publishStatus = 'DELETED'
  else if (status === 'ACTIVE' && target.publishStatus === 'DELETED') target.publishStatus = 'DRAFT'
  target.updatedAt = offlineNowText()
  writeOffline(state)
}
