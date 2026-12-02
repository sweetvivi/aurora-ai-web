import { requestJson } from '@/api/backend'
import type { BrandingLogoSlot, SiteBrandingLogos } from '@/api/brandingAdmin'

export type { BrandingLogoSlot, SiteBrandingLogos }

export interface NavigationSectionConfig {
  id: string
  title: string
  itemKeys: string[]
}

export interface AppConfig {
  siteKey: string
  appName: string
  domain: string | null
  status: string
  defaultModel: string
  navigation?: Record<string, boolean>
  navigationSections?: NavigationSectionConfig[]
  features?: Record<string, boolean>
  announcement?: string | null
  /** 站点 Logo 原始配置；未配置槽位可能缺省或为 null */
  logos?: SiteBrandingLogos | null
  serverTime: string
}

export function fetchAppConfig(): Promise<AppConfig> {
  return requestJson<AppConfig>('/app/config', {
    auth: false,
    redirectOnUnauthorized: false,
    cache: 'no-store',
  })
}
