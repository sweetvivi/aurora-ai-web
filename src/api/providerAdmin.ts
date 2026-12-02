/**
 * 管理端 · New API 渠道目录接口层
 * ============================
 *
 * New API 是渠道的唯一写入源。console 仅读取渠道目录和手动触发同步，
 * 永远不读取、保存或展示渠道密钥。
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
import type { CatalogSyncResult } from '@/api/modelAdmin'

export type ProviderCategoryValue = 'CHAT' | 'IMAGE' | 'VIDEO' | 'AUDIO' | 'OTHER'
export type ProviderTab = 'language' | 'image' | 'video' | 'audio'

export const TAB_CATEGORY: Record<ProviderTab, ProviderCategoryValue> = {
  language: 'CHAT',
  image: 'IMAGE',
  video: 'VIDEO',
  audio: 'AUDIO',
}

export const PROVIDER_CATEGORY_TEXT: Record<ProviderCategoryValue, string> = {
  CHAT: '对话',
  IMAGE: '图片',
  VIDEO: '视频',
  AUDIO: '音频',
  OTHER: '其他',
}

export const PROVIDER_CATEGORY_OPTIONS = (Object.keys(PROVIDER_CATEGORY_TEXT) as ProviderCategoryValue[])
  .map((value) => ({ value, label: PROVIDER_CATEGORY_TEXT[value] }))

export interface LlmProvider {
  id: number
  source: string
  externalId?: string | null
  providerKey: string
  name: string
  category?: ProviderCategoryValue | null
  protocol: string
  baseUrl: string
  /**
   * 视频成品下载源（绝对 http(s) 源）。为空表示仍按提交地址（中继）解析相对路径。
   * 成片在上游供应商主机、中继只认用户 Relay Token 时需要填，例如 https://api.example.com
   */
  videoDownloadBaseUrl?: string | null
  status?: string | null
  upstreamAvailable: boolean
  providerGroup?: string | null
  priority: number
  weight: number
  sortOrder?: number
  createdAt?: string | null
  updatedAt?: string | null
}

export const PROVIDER_STATUS_ACTIVE = 'ACTIVE'
export const PROVIDER_STATUS_DISABLED = 'DISABLED'

export type ProviderAccess = 'live' | 'offline'
export type ProviderProbe = AdminProbe

export function categoryOf(provider: Pick<LlmProvider, 'category'>): ProviderCategoryValue {
  const value = String(provider.category || '').toUpperCase()
  return (value in PROVIDER_CATEGORY_TEXT ? value : 'CHAT') as ProviderCategoryValue
}

export interface FetchProviderParams {
  keyword?: string
  protocol?: string
  category?: ProviderCategoryValue
  status?: string
}

const OFFLINE_STORAGE_KEY = 'boundary_admin_provider_catalog_offline'

interface OfflineState {
  items: LlmProvider[]
}

function offlineSeed(): OfflineState {
  const items: LlmProvider[] = [
    {
      id: 1,
      source: 'NEW_API',
      externalId: '1',
      providerKey: 'newapi-channel-1',
      name: '示例中转',
      category: 'CHAT',
      protocol: 'OPENAI_COMPATIBLE',
      baseUrl: 'https://api.example.com/v1',
      videoDownloadBaseUrl: null,
      status: PROVIDER_STATUS_ACTIVE,
      upstreamAvailable: true,
      providerGroup: 'default',
      priority: 0,
      weight: 1,
      sortOrder: 1,
      createdAt: '2026-10-15T16:24:00',
      updatedAt: '2026-10-15T16:40:00',
    },
    {
      id: 2,
      source: 'NEW_API',
      externalId: '2',
      providerKey: 'newapi-channel-2',
      name: '示例中转 · 图像',
      category: 'IMAGE',
      protocol: 'OPENAI_COMPATIBLE',
      baseUrl: 'https://api.example.com/v1',
      videoDownloadBaseUrl: null,
      status: PROVIDER_STATUS_ACTIVE,
      upstreamAvailable: true,
      providerGroup: 'default',
      priority: 0,
      weight: 1,
      sortOrder: 2,
      createdAt: '2026-10-15T16:24:00',
      updatedAt: '2026-10-15T16:40:00',
    },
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

export function resetOfflineProviders() {
  writeOffline(offlineSeed())
}

function filterKeyword(list: LlmProvider[], keyword?: string): LlmProvider[] {
  const text = String(keyword || '').trim().toLowerCase()
  if (!text) return list
  return list.filter(
    (item) =>
      item.name.toLowerCase().includes(text) ||
      item.providerKey.toLowerCase().includes(text) ||
      (item.baseUrl || '').toLowerCase().includes(text) ||
      (item.providerGroup || '').toLowerCase().includes(text),
  )
}

function sortProviders(list: LlmProvider[]): LlmProvider[] {
  return [...list].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id)
}

function filterOffline(params: FetchProviderParams): LlmProvider[] {
  const items = readOffline().items.map((item) => ({ ...item }))
  return filterKeyword(
    items
      .filter((item) => !params.status || (item.status || '').toUpperCase() === params.status.toUpperCase())
      .filter((item) => !params.protocol || (item.protocol || '').toUpperCase() === params.protocol.toUpperCase())
      .filter((item) => !params.category || categoryOf(item) === params.category),
    params.keyword,
  )
}

export async function probeProviderAdmin(): Promise<ProviderProbe> {
  resetAdminAccess()
  try {
    await adminRequest<LlmProvider[]>('/providers')
    markAdminOnline()
  } catch (error) {
    markAdminOffline(error)
  }
  return getAdminAccess()
}

export { getAdminAccess as getProviderAccess, resetAdminAccess }

export async function fetchProviders(params: FetchProviderParams = {}): Promise<LlmProvider[]> {
  if (getAdminAccess().access === 'offline') return sortProviders(filterOffline(params))

  const search = new URLSearchParams()
  if (params.protocol) search.set('protocol', params.protocol)
  if (params.status) search.set('status', params.status)
  if (params.category) search.set('category', params.category)
  const suffix = search.toString() ? `?${search.toString()}` : ''

  try {
    const list = await adminRequest<LlmProvider[]>(`/providers${suffix}`)
    return sortProviders(filterKeyword(list, params.keyword))
  } catch (error) {
    if (isAccessFailure(error)) {
      markAdminOffline(error)
      return sortProviders(filterOffline(params))
    }
    throw error
  }
}

export async function syncProviders(): Promise<CatalogSyncResult> {
  if (getAdminAccess().access === 'offline') {
    return {
      source: 'DEMO',
      syncedAt: new Date().toISOString(),
      providersTotal: 2,
      providersCreated: 0,
      providersUpdated: 2,
      providersUnavailable: 0,
      modelsTotal: 3,
      modelsCreated: 0,
      modelsUpdated: 3,
      modelsUnavailable: 0,
    }
  }
  return adminRequest<CatalogSyncResult>('/providers/sync', { method: 'POST' })
}
