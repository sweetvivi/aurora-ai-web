import { requestJson } from '@/api/backend'

export interface SiteVisitResponse {
  recorded: boolean
}

/**
 * 记录一次前台 SPA 页面访问。统计上报不能影响导航，调用方负责吞掉失败。
 */
export function recordSiteVisit(path: string): Promise<SiteVisitResponse> {
  return requestJson<SiteVisitResponse>('/analytics/visits', {
    method: 'POST',
    auth: false,
    redirectOnUnauthorized: false,
    keepalive: true,
    body: JSON.stringify({ path }),
  })
}
