/** 公开顶部 Banner 接口；旧后端返回 404 或接口暂不可用时返回 null */
import { requestJson } from '@/api/backend'
import type { BannerConfig } from '@/api/bannerAdmin'

export async function fetchCurrentBanner(): Promise<BannerConfig | null> {
  try {
    return await requestJson<BannerConfig | null>('/banners/current', {
      auth: false,
      redirectOnUnauthorized: false,
    })
  } catch {
    return null
  }
}
