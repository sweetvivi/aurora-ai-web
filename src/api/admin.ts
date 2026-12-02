/**
 * 后台管理接口层。
 *
 * 后端目前没有管理员账号 / RBAC 接口，管理面唯一可验证凭据是
 * `X-Admin-Key`。前端不再接受本地生成的伪 token。
 */

import {
  clearAdminSession,
  clearLegacyAdminToken,
  getAdminApiKey,
  setAdminApiKey,
  ADMIN_API_KEY_STORAGE,
  LEGACY_ADMIN_TOKEN_KEY,
} from './adminSession'
import { adminRequest, markAdminOffline, markAdminOnline, verifyAdminKeyValue } from './adminHttp'

export {
  ADMIN_API_KEY_STORAGE,
  clearAdminSession,
  clearLegacyAdminToken,
  getAdminApiKey,
  setAdminApiKey,
}

/** 兼容旧导入名，但该键仅用于清理历史伪令牌。 */
export const ADMIN_TOKEN_KEY = LEGACY_ADMIN_TOKEN_KEY

export interface AdminLoginResult {
  username: string
}

export interface AdminUser {
  id: number
  username: string
  nickname: string
  status: 'active' | 'disabled'
  createdAt: string
  remark: string
}

export interface AdminUserPage {
  list: AdminUser[]
  total: number
}

export interface AdminConversation {
  id: number
  username: string
  title: string
  modelId: string
  messageCount: number
  status: 'active' | 'archived'
  createdAt: string
  updatedAt: string
}

export interface AdminConversationPage {
  list: AdminConversation[]
  total: number
}

export interface AdminTask {
  id: string
  username: string
  prompt: string
  model: string
  status: 'pending' | 'generating' | 'success' | 'failed'
  createdAt: string
}

export interface AdminTaskPage {
  list: AdminTask[]
  total: number
}

/* ⚠️ 以下「模型供应商 / 模型」部分已废弃（2026-10-15）
 * ------------------------------------------------------------------
 * 后端已提供真实管理接口，前台改为：
 *   - 供应商 → `src/api/providerAdmin.ts`（/api/admin/v1/providers）
 *   - 模型   → `src/api/modelAdmin.ts`  （/api/admin/v1/models）
 * 两者的类型（LlmProvider / AdminModel）与契约均以 `docs/provider-admin-api.md` 为准。
 *
 * 本区块的 `AdminProvider` / `AdminModel` / `ModelCapability` 及
 * fetchProviderList / createProvider / updateProvider / updateProviderStatus /
 * deleteProvider / fetchModelList / createModel / updateModel / deleteModel
 * 已无调用方，仅作历史保留；**新代码请勿再 import 这里的同名类型**。
 */

export type ModelCapability = 'chat' | 'image' | 'embedding'

export interface AdminProvider {
  id: number
  name: string
  code: string
  baseUrl: string
  /** 页面只展示打码值，真实密钥不回显 */
  apiKeyMasked: string
  protocol: string
  status: 'active' | 'disabled'
  sort: number
  remark: string
  modelCount: number
  createdAt: string
  updatedAt: string
}

export interface AdminProviderPage {
  list: AdminProvider[]
  total: number
}

export interface AdminModel {
  id: number
  providerId: number
  providerName: string
  modelKey: string
  displayName: string
  groupKey: string
  company: string
  capability: ModelCapability
  free: boolean
  thinking: boolean
  isDefault: boolean
  status: 'active' | 'disabled'
  sort: number
  remark: string
  createdAt: string
}

export interface AdminModelPage {
  list: AdminModel[]
  total: number
}

/* ------------------------------ 工具 ------------------------------ */

function delay(ms = 180) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function adminQuery(params: Record<string, string | number | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

/* ------------------------------ 内存数据 ------------------------------ */

let providerSeq = 2
let modelSeq = 104

/** 内部保存真实密钥；对外只存/回传打码后的 apiKeyMasked */
interface ProviderRecord extends Omit<AdminProvider, 'apiKeyMasked' | 'modelCount'> {
  apiKey: string
}

const providers: ProviderRecord[] = [
  { id: 1, name: '智谱AI', code: 'zhipu', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', apiKey: 'sk-demo-zhipu-000', protocol: 'openai', status: 'active', sort: 1, remark: '主对话供应商', createdAt: '2026-10-01 10:00:00', updatedAt: '2026-10-13 09:00:00' },
  { id: 2, name: 'DeepSeek', code: 'deepseek', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-demo-ds-000', protocol: 'openai', status: 'active', sort: 2, remark: '', createdAt: '2026-10-02 11:30:00', updatedAt: '2026-10-12 15:00:00' },
]

const adminModels: AdminModel[] = [
  { id: 101, providerId: 1, providerName: '智谱AI', modelKey: 'glm-4', displayName: 'GLM-4', groupKey: 'glm', company: '智谱', capability: 'chat', free: false, thinking: false, isDefault: true, status: 'active', sort: 1, remark: '', createdAt: '2026-10-02 10:00:00' },
  { id: 102, providerId: 2, providerName: 'DeepSeek', modelKey: 'deepseek-v4', displayName: 'DeepSeek-V4', groupKey: 'deepseek', company: '深度求索', capability: 'chat', free: true, thinking: true, isDefault: false, status: 'active', sort: 2, remark: '', createdAt: '2026-10-02 10:05:00' },
  { id: 103, providerId: 2, providerName: 'DeepSeek', modelKey: 'deepseek-v4-flash', displayName: 'DeepSeek-V4-Flash', groupKey: 'deepseek', company: '深度求索', capability: 'chat', free: true, thinking: false, isDefault: false, status: 'disabled', sort: 3, remark: '流量受限时启用', createdAt: '2026-10-03 10:00:00' },
]

function nowFullText() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`
}

function maskApiKey(value: string): string {
  if (!value) return ''
  if (value.length <= 8) return '****'
  return `${value.slice(0, 4)}****${value.slice(-4)}`
}

/* ------------------------------ 对外接口 ------------------------------ */

/**
 * 管理端登录：先在服务端验证管理密钥，通过后才保存会话。
 */
export async function adminLogin(apiKey: string): Promise<AdminLoginResult> {
  const key = String(apiKey || '').trim()
  await verifyAdminKeyValue(key)
  setAdminApiKey(key)
  markAdminOnline()
  return { username: '管理密钥' }
}

/**
 * 路由守卫使用的会话校验；任何本地 key 都必须重新经过服务端确认。
 * 网络异常同样拒绝进入，避免离线时绕过鉴权。
 */
export async function verifyAdminSession(): Promise<boolean> {
  clearLegacyAdminToken()
  const key = getAdminApiKey()
  if (!key) return false

  try {
    await verifyAdminKeyValue(key)
    markAdminOnline()
    return true
  } catch (error) {
    clearAdminSession()
    markAdminOffline(error)
    return false
  }
}

export async function fetchUserList(params: { keyword?: string; status?: string; page?: number; pageSize?: number }): Promise<AdminUserPage> {
  const status = params.status && params.status !== 'all' ? params.status : undefined
  return adminRequest<AdminUserPage>(`/users${adminQuery({
    keyword: String(params.keyword || '').trim() || undefined,
    status,
    page: params.page,
    pageSize: params.pageSize,
  })}`)
}

export async function createUser(payload: { username: string; nickname?: string; remark?: string }): Promise<AdminUser> {
  return adminRequest<AdminUser>('/users', {
    method: 'POST',
    body: JSON.stringify({
      username: String(payload.username || '').trim(),
      nickname: payload.nickname?.trim() || undefined,
      remark: payload.remark?.trim() || undefined,
    }),
  })
}

export async function updateUserStatus(id: number, status: AdminUser['status']): Promise<{ ok: boolean }> {
  return adminRequest<{ ok: boolean }>(`/users/${id}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  })
}

export async function deleteUser(id: number): Promise<{ ok: boolean; warning?: string }> {
  return adminRequest<{ ok: boolean; warning?: string }>(`/users/${id}`, { method: 'DELETE' })
}

export async function fetchConversationList(params: { keyword?: string; page?: number; pageSize?: number }): Promise<AdminConversationPage> {
  return adminRequest<AdminConversationPage>(`/conversations${adminQuery({
    keyword: String(params.keyword || '').trim() || undefined,
    page: params.page,
    pageSize: params.pageSize,
  })}`)
}

export async function deleteConversation(id: number): Promise<{ ok: boolean }> {
  return adminRequest<{ ok: boolean }>(`/conversations/${id}`, { method: 'DELETE' })
}

export async function fetchTaskList(params: { keyword?: string; status?: string; page?: number; pageSize?: number }): Promise<AdminTaskPage> {
  const status = params.status && params.status !== 'all' ? params.status : undefined
  return adminRequest<AdminTaskPage>(`/tasks${adminQuery({
    keyword: String(params.keyword || '').trim() || undefined,
    status,
    page: params.page,
    pageSize: params.pageSize,
  })}`)
}

/* --------------------------- 模型供应商 / 模型 --------------------------- */

/** ProviderRecord → 页面 DTO：密钥打码 + 计算模型数 */
function toProviderDto(record: ProviderRecord): AdminProvider {
  return { ...record, apiKeyMasked: maskApiKey(record.apiKey), modelCount: adminModels.filter((m) => m.providerId === record.id).length }
}

export async function fetchProviderList(params: { keyword?: string; status?: string; page?: number; pageSize?: number } = {}): Promise<AdminProviderPage> {
  await delay()
  const keyword = String(params.keyword || '').trim().toLowerCase()
  const status = params.status || 'all'
  const filtered = providers
    .filter((item) => {
      const matchKeyword = !keyword || item.name.toLowerCase().includes(keyword) || item.code.toLowerCase().includes(keyword)
      const matchStatus = status === 'all' || item.status === status
      return matchKeyword && matchStatus
    })
    .sort((a, b) => a.sort - b.sort || a.id - b.id)
  const page = Math.max(1, Number(params.page) || 1)
  const pageSize = Math.max(1, Number(params.pageSize) || 10)
  return {
    list: filtered.slice((page - 1) * pageSize, page * pageSize).map(toProviderDto),
    total: filtered.length,
  }
}

/**
 * 新增供应商。apiKey 仅传入不回传，真实后端应加密落库。
 * 对应后端接口：POST /admin/providers
 */
export async function createProvider(payload: {
  name: string
  code: string
  baseUrl: string
  apiKey: string
  protocol?: string
  remark?: string
}): Promise<AdminProvider> {
  await delay()
  const name = String(payload.name || '').trim()
  const code = String(payload.code || '').trim()
  const baseUrl = String(payload.baseUrl || '').trim()
  if (!name || !code) throw new Error('名称和编码必填')
  if (!baseUrl) throw new Error('接口地址必填')
  if (!String(payload.apiKey || '').trim()) throw new Error('API Key 必填')
  if (providers.some((item) => item.code === code)) throw new Error('供应商编码已存在')

  const created: ProviderRecord = {
    id: ++providerSeq,
    name,
    code,
    baseUrl,
    apiKey: payload.apiKey.trim(),
    protocol: payload.protocol || 'openai',
    status: 'active',
    sort: providers.length + 1,
    remark: payload.remark?.trim() || '',
    createdAt: nowFullText(),
    updatedAt: nowFullText(),
  }
  providers.push(created)
  return toProviderDto(created)
}

/**
 * 编辑供应商。payload.apiKey 不传（或传空）表示保留原密钥。
 * 对应后端接口：PUT /admin/providers/{id}
 */
export async function updateProvider(
  id: number,
  payload: { name?: string; baseUrl?: string; apiKey?: string; protocol?: string; remark?: string },
): Promise<AdminProvider> {
  await delay()
  const target = providers.find((item) => item.id === id)
  if (!target) throw new Error('供应商不存在')
  const data = payload as { name?: string; baseUrl?: string; apiKey?: string; protocol?: string; remark?: string }
  if (data.name !== undefined) target.name = String(data.name).trim() || target.name
  if (data.baseUrl !== undefined) target.baseUrl = String(data.baseUrl).trim() || target.baseUrl
  if (data.protocol !== undefined) target.protocol = data.protocol || target.protocol
  if (data.remark !== undefined) target.remark = String(data.remark).trim()
  if (typeof data.apiKey === 'string' && data.apiKey.trim()) target.apiKey = data.apiKey.trim()
  target.updatedAt = nowFullText()
  return toProviderDto(target)
}

export async function updateProviderStatus(id: number, status: AdminProvider['status']): Promise<{ ok: boolean }> {
  await delay(80)
  const target = providers.find((item) => item.id === id)
  if (!target) throw new Error('供应商不存在')
  target.status = status
  target.updatedAt = nowFullText()
  return { ok: true }
}

/** 供应商下仍有启用模型时禁止删除，避免前台目录断档 */
export async function deleteProvider(id: number): Promise<{ ok: boolean }> {
  await delay(80)
  const index = providers.findIndex((item) => item.id === id)
  if (index === -1) throw new Error('供应商不存在')
  if (adminModels.some((m) => m.providerId === id && m.status === 'active')) {
    throw new Error('该供应商下仍有启用模型，请先处理后再删除')
  }
  providers.splice(index, 1)
  return { ok: true }
}

export async function fetchModelList(params: { keyword?: string; providerId?: number; capability?: string; status?: string; page?: number; pageSize?: number } = {}): Promise<AdminModelPage> {
  await delay()
  const keyword = String(params.keyword || '').trim().toLowerCase()
  const capability = params.capability || 'all'
  const status = params.status || 'all'
  const filtered = adminModels
    .filter((item) => {
      const matchKeyword = !keyword
        || item.modelKey.toLowerCase().includes(keyword)
        || item.displayName.toLowerCase().includes(keyword)
        || item.providerName.toLowerCase().includes(keyword)
      const matchProvider = !params.providerId || item.providerId === params.providerId
      const matchCapability = capability === 'all' || item.capability === capability
      const matchStatus = status === 'all' || item.status === status
      return matchKeyword && matchProvider && matchCapability && matchStatus
    })
    .sort((a, b) => a.sort - b.sort || a.id - b.id)
  const page = Math.max(1, Number(params.page) || 1)
  const pageSize = Math.max(1, Number(params.pageSize) || 10)
  return {
    list: filtered.slice((page - 1) * pageSize, page * pageSize).map((item) => ({ ...item })),
    total: filtered.length,
  }
}

/** 对应后端接口：POST /admin/models */
export async function createModel(payload: {
  providerId: number
  modelKey: string
  displayName: string
  groupKey?: string
  company?: string
  capability?: ModelCapability
  free?: boolean
  thinking?: boolean
  isDefault?: boolean
  sort?: number
  remark?: string
}): Promise<AdminModel> {
  await delay()
  const provider = providers.find((item) => item.id === payload.providerId)
  if (!provider) throw new Error('所属供应商不存在')
  const modelKey = String(payload.modelKey || '').trim()
  if (!modelKey) throw new Error('模型标识必填')
  if (adminModels.some((m) => m.providerId === payload.providerId && m.modelKey === modelKey)) {
    throw new Error('该供应商下已存在同名模型标识')
  }

  const created: AdminModel = {
    id: ++modelSeq,
    providerId: provider.id,
    providerName: provider.name,
    modelKey,
    displayName: payload.displayName?.trim() || modelKey,
    groupKey: payload.groupKey?.trim() || provider.code,
    company: payload.company?.trim() || provider.name,
    capability: payload.capability || 'chat',
    free: payload.free ?? false,
    thinking: payload.thinking ?? false,
    isDefault: payload.isDefault ?? false,
    status: 'active',
    sort: payload.sort ?? adminModels.length + 1,
    remark: payload.remark?.trim() || '',
    createdAt: nowFullText(),
  }
  adminModels.push(created)
  return { ...created }
}

/** 对应后端接口：PUT /admin/models/{id} */
export async function updateModel(
  id: number,
  payload: {
    displayName?: string
    groupKey?: string
    company?: string
    capability?: ModelCapability
    free?: boolean
    thinking?: boolean
    isDefault?: boolean
    status?: AdminModel['status']
    sort?: number
    remark?: string
  },
): Promise<AdminModel> {
  await delay(80)
  const target = adminModels.find((item) => item.id === id)
  if (!target) throw new Error('模型不存在')
  if (payload.displayName !== undefined) target.displayName = payload.displayName.trim() || target.displayName
  if (payload.groupKey !== undefined) target.groupKey = payload.groupKey.trim() || target.groupKey
  if (payload.company !== undefined) target.company = payload.company.trim() || target.company
  if (payload.capability) target.capability = payload.capability
  if (payload.free !== undefined) target.free = payload.free
  if (payload.thinking !== undefined) target.thinking = payload.thinking
  if (payload.isDefault !== undefined) target.isDefault = payload.isDefault
  if (payload.status) target.status = payload.status
  if (payload.sort !== undefined) target.sort = payload.sort
  if (payload.remark !== undefined) target.remark = String(payload.remark).trim()
  return { ...target }
}

export async function deleteModel(id: number): Promise<{ ok: boolean }> {
  await delay(80)
  const index = adminModels.findIndex((item) => item.id === id)
  if (index === -1) throw new Error('模型不存在')
  adminModels.splice(index, 1)
  return { ok: true }
}
