/**
 * 管理端 · 顶部 Banner 接口层
 * ============================
 *
 * 后端契约见 `docs/banner-admin-api.md`。后端已实现这组接口：
 * - 管理端 CRUD：`/api/admin/v1/banners`
 * - 启停：`/api/admin/v1/banners/{id}/status`
 * - 公开读取：`/api/v1/banners/current`
 *
 * `missing` 仅用于兼容尚未升级的旧后端：接口返回 404 时进入本机草稿模式。
 * 这不是管理面整体 offline，避免影响供应商 / 模型页面的真实接口调用。
 */
import { toUserFacingError } from '@/utils/backendError'
import {
  AdminApiError,
  adminRequest,
  isAccessFailure,
  type AdminProbe,
} from '@/api/adminHttp'

export type BannerStatus = 'ACTIVE' | 'DISABLED'

export const BANNER_STATUS_ACTIVE: BannerStatus = 'ACTIVE'
export const BANNER_STATUS_DISABLED: BannerStatus = 'DISABLED'

export const BANNER_STATUS_OPTIONS: { value: BannerStatus; label: string }[] = [
  { value: BANNER_STATUS_ACTIVE, label: '启用（ACTIVE）' },
  { value: BANNER_STATUS_DISABLED, label: '停用（DISABLED）' },
]

export interface BannerConfig {
  id: number
  name: string
  title: string
  content: string
  highlightText?: string | null
  buttonText?: string | null
  linkUrl?: string | null
  imageUrl?: string | null
  status: BannerStatus
  siteId?: number | null
  startAt?: string | null
  endAt?: string | null
  dismissible: boolean
  sortOrder: number
  createdAt?: string | null
  updatedAt?: string | null
}

export interface BannerRequest {
  name: string
  title: string
  content: string
  highlightText?: string | null
  buttonText?: string | null
  linkUrl?: string | null
  imageUrl?: string | null
  status?: BannerStatus
  siteId?: number | null
  startAt?: string | null
  endAt?: string | null
  dismissible?: boolean
  sortOrder?: number | null
}

export type BannerBackendState = 'unknown' | 'live' | 'missing' | 'offline'

export interface BannerBackendProbe extends AdminProbe {
  state: BannerBackendState
}

let backendState: BannerBackendState = 'unknown'
let backendMessage = ''

export function getBannerBackend(): BannerBackendProbe {
  return {
    state: backendState,
    access: backendState === 'live' ? 'live' : 'offline',
    message: backendMessage,
  }
}

function setBackend(state: BannerBackendState, message = '') {
  backendState = state
  backendMessage = message
}

function resetBackend() {
  backendState = 'unknown'
  backendMessage = ''
}

export async function probeBannerBackend(): Promise<BannerBackendProbe> {
  resetBackend()
  try {
    await adminRequest<BannerConfig[]>('/banners?status=ACTIVE')
    setBackend('live')
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) {
      setBackend(
        'missing',
        '当前后端未提供 Banner 管理接口（404，可能仍是旧版本）。当前为本机草稿数据，接口契约见 docs/banner-admin-api.md。',
      )
    } else if (isAccessFailure(error)) {
      setBackend(
        'offline',
        toUserFacingError(error, '后端 Banner 管理接口不可用，当前为本机草稿数据。'),
      )
    } else {
      setBackend(
        'offline',
        toUserFacingError(error, '后端 Banner 管理接口返回异常，当前为本机草稿数据。'),
      )
    }
  }
  return getBannerBackend()
}

const OFFLINE_STORAGE_KEY = 'boundary_admin_banner_offline'

interface OfflineState {
  seq: number
  items: BannerConfig[]
}

function offlineNowText() {
  const d = new Date()
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function offlineSeed(): OfflineState {
  const now = offlineNowText()
  const items: BannerConfig[] = [
    {
      id: 1,
      name: '四周年会员活动',
      title: 'Aurora AI 四周年庆',
      content: '会员低至 8 折，畅享全场模型与工具',
      highlightText: '8 折',
      buttonText: '查看活动',
      linkUrl: '/user-center/points',
      imageUrl: '',
      status: BANNER_STATUS_ACTIVE,
      siteId: null,
      startAt: null,
      endAt: null,
      dismissible: true,
      sortOrder: 10,
      createdAt: now,
      updatedAt: now,
    },
  ]
  return { seq: items.length, items }
}

function readOffline(): OfflineState {
  try {
    const raw = localStorage.getItem(OFFLINE_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as OfflineState
      if (parsed && Array.isArray(parsed.items) && Number.isFinite(parsed.seq)) return parsed
    }
  } catch {
    /* 解析失败则重建种子数据 */
  }
  const seed = offlineSeed()
  writeOffline(seed)
  return seed
}

function writeOffline(state: OfflineState) {
  try {
    localStorage.setItem(OFFLINE_STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* localStorage 不可写时忽略 */
  }
}

export function resetOfflineBanners() {
  writeOffline(offlineSeed())
}

function offlineList(keyword = '') {
  const text = keyword.trim().toLowerCase()
  return readOffline()
    .items.map((item) => ({ ...item }))
    .filter((item) => !text || item.name.toLowerCase().includes(text) || item.title.toLowerCase().includes(text))
    .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
}

function offlineUpsert(payload: BannerRequest, id?: number): BannerConfig {
  const state = readOffline()
  const now = offlineNowText()
  const base: BannerConfig = {
    id: id ?? ++state.seq,
    name: payload.name.trim(),
    title: payload.title.trim(),
    content: payload.content.trim(),
    highlightText: payload.highlightText?.trim() || null,
    buttonText: payload.buttonText?.trim() || null,
    linkUrl: payload.linkUrl?.trim() || null,
    imageUrl: payload.imageUrl?.trim() || null,
    status: payload.status || BANNER_STATUS_ACTIVE,
    siteId: payload.siteId ?? null,
    startAt: payload.startAt || null,
    endAt: payload.endAt || null,
    dismissible: payload.dismissible !== false,
    sortOrder: payload.sortOrder ?? 0,
    createdAt: now,
    updatedAt: now,
  }

  if (id === undefined) {
    state.items.push(base)
  } else {
    const index = state.items.findIndex((item) => item.id === id)
    if (index === -1) throw new AdminApiError('Banner 不存在', 404)
    base.createdAt = state.items[index]?.createdAt || now
    state.items[index] = base
  }
  writeOffline(state)
  return { ...base }
}

export async function fetchBanners(keyword = ''): Promise<BannerConfig[]> {
  if (backendState !== 'live') return offlineList(keyword)
  try {
    const list = await adminRequest<BannerConfig[]>('/banners')
    const text = keyword.trim().toLowerCase()
    return list
      .filter((item) => !text || item.name.toLowerCase().includes(text) || item.title.toLowerCase().includes(text))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.id - b.id)
  } catch (error) {
    if (error instanceof AdminApiError && error.status === 404) {
      setBackend('missing', '当前后端未提供 Banner 管理接口（可能仍是旧版本），当前为本机草稿数据。')
      return offlineList(keyword)
    }
    throw error
  }
}

export async function createBanner(payload: BannerRequest): Promise<BannerConfig> {
  if (backendState !== 'live') return offlineUpsert(payload)
  return adminRequest<BannerConfig>('/banners', { method: 'POST', body: JSON.stringify(payload) })
}

export async function updateBanner(id: number, payload: BannerRequest): Promise<BannerConfig> {
  if (backendState !== 'live') return offlineUpsert(payload, id)
  return adminRequest<BannerConfig>(`/banners/${id}`, { method: 'PUT', body: JSON.stringify(payload) })
}

export async function updateBannerStatus(id: number, status: BannerStatus): Promise<BannerConfig> {
  if (backendState !== 'live') {
    const state = readOffline()
    const target = state.items.find((item) => item.id === id)
    if (!target) throw new AdminApiError('Banner 不存在', 404)
    target.status = status
    target.updatedAt = offlineNowText()
    writeOffline(state)
    return { ...target }
  }
  return adminRequest<BannerConfig>(`/banners/${id}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
}

export async function deleteBanner(id: number): Promise<void> {
  if (backendState !== 'live') {
    const state = readOffline()
    const index = state.items.findIndex((item) => item.id === id)
    if (index === -1) throw new AdminApiError('Banner 不存在', 404)
    state.items.splice(index, 1)
    writeOffline(state)
    return
  }
  await adminRequest<void>(`/banners/${id}`, { method: 'DELETE' })
}
