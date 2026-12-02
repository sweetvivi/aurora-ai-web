import { adminRequest } from '@/api/adminHttp'
import type { NavigationSectionConfig } from '@/api/appConfig'

export interface NavigationSettings {
  siteKey: string
  navigation: Record<string, boolean>
  navigationSections: NavigationSectionConfig[]
}

export interface NavigationSettingsUpdate {
  navigation?: Record<string, boolean>
  navigationSections?: NavigationSectionConfig[]
}

export function fetchNavigationSettings(): Promise<NavigationSettings> {
  return adminRequest<NavigationSettings>('/navigation-settings')
}

export function updateNavigationSettings(
  settings: NavigationSettingsUpdate,
): Promise<NavigationSettings> {
  return adminRequest<NavigationSettings>('/navigation-settings', {
    method: 'PUT',
    body: JSON.stringify(settings),
  })
}
