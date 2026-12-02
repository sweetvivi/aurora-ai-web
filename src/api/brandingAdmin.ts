/**
 * 管理端 · 站点 Logo
 * ==================
 *
 * 读写 `branding.logo.*` 站点设置。空字符串表示清除该位置覆盖，
 * 前台会按「位置 → 统一默认 → 内置图」回退。
 */

import { adminRequest } from '@/api/adminHttp'

export type BrandingLogoSlot =
  | 'default'
  | 'auth'
  | 'sidenav'
  | 'chat'
  | 'assistant'
  | 'toast'

export type SiteBrandingLogos = Partial<Record<BrandingLogoSlot, string | null>>

export interface SiteBranding {
  logos: SiteBrandingLogos
}

export interface SiteBrandingHistoryItem {
  id: number
  slot: BrandingLogoSlot | string
  oldUrl?: string | null
  newUrl?: string | null
  createdAt: string
}

export interface SiteBrandingHistory {
  items: SiteBrandingHistoryItem[]
}

export async function fetchSiteBranding(): Promise<SiteBranding> {
  return adminRequest<SiteBranding>('/site-settings/branding')
}

export async function fetchSiteBrandingHistory(): Promise<SiteBrandingHistory> {
  return adminRequest<SiteBrandingHistory>('/site-settings/branding/history')
}

export async function updateSiteBranding(logos: SiteBrandingLogos): Promise<SiteBranding> {
  return adminRequest<SiteBranding>('/site-settings/branding', {
    method: 'PUT',
    body: JSON.stringify({
      default: logos.default ?? null,
      auth: logos.auth ?? null,
      sidenav: logos.sidenav ?? null,
      chat: logos.chat ?? null,
      assistant: logos.assistant ?? null,
      toast: logos.toast ?? null,
    }),
  })
}
