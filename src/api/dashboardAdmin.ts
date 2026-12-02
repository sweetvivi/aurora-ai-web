/**
 * 管理端 · 数据概览聚合
 * ====================
 *
 * 平台资源指标读取管理面已提供的五组真实数据，在前端完成计数聚合：
 *
 * - GET /api/admin/v1/providers
 * - GET /api/admin/v1/models
 * - GET /api/admin/v1/agents?page=0&size=1
 * - GET /api/admin/v1/sites
 * - GET /api/admin/v1/banners
 *
 * 访问、Token 消费与新增用户趋势来自专用统计接口，和上述资源指标独立加载。
 * 任意接口失败时保留其他已成功的数据，并返回来源级错误，页面不降级到演示数字。
 */
import { adminRequest } from '@/api/adminHttp'
import type { AgentAdminPage } from '@/api/agentAdmin'
import type { BannerConfig } from '@/api/bannerAdmin'
import type { AdminModel, AdminSite } from '@/api/modelAdmin'
import type { LlmProvider } from '@/api/providerAdmin'
import { toUserMessage } from '@/utils/backendError'

export const DASHBOARD_ENDPOINTS = {
  providers: '/providers',
  models: '/models',
  agents: '/agents?page=0&size=1',
  sites: '/sites',
  banners: '/banners',
} as const

export type DashboardSourceKey = keyof typeof DASHBOARD_ENDPOINTS

export interface DashboardMetric {
  total: number | null
  active: number | null
}

export interface DashboardAgentMetric {
  total: number | null
}

export interface DashboardSourceState {
  available: boolean
  error: string | null
}

export interface DashboardOverview {
  providers: DashboardMetric
  models: DashboardMetric
  agents: DashboardAgentMetric
  sites: DashboardMetric
  banners: DashboardMetric
  sources: Record<DashboardSourceKey, DashboardSourceState>
  errors: Array<{ source: DashboardSourceKey; message: string }>
  updatedAt: string
}

export interface DashboardDailyNewUser {
  date: string
  count: number
}

export interface DashboardStats {
  totalVisits: number
  totalTokens: number
  newUsers: {
    days: number
    daily: DashboardDailyNewUser[]
  }
  generatedAt: string
}

interface SettledResult<T> {
  key: DashboardSourceKey
  data: T | null
  error: string | null
}

async function settle<T>(
  key: DashboardSourceKey,
  request: Promise<T>,
): Promise<SettledResult<T>> {
  try {
    return { key, data: await request, error: null }
  } catch (error) {
    return {
      key,
      data: null,
      error: toUserMessage(error, 'load'),
    }
  }
}

function isActive(status?: string | null): boolean {
  return String(status || '').toUpperCase() === 'ACTIVE'
}

function metricOf(items: Array<{ status?: string | null }> | null): DashboardMetric {
  if (!items) return { total: null, active: null }
  return {
    total: items.length,
    active: items.filter((item) => isActive(item.status)).length,
  }
}

function sourceState(result: SettledResult<unknown>): DashboardSourceState {
  return {
    available: result.error === null,
    error: result.error,
  }
}

export async function fetchDashboardOverview(): Promise<DashboardOverview> {
  const [providers, models, agents, sites, banners] = await Promise.all([
    settle('providers', adminRequest<LlmProvider[]>(DASHBOARD_ENDPOINTS.providers)),
    settle('models', adminRequest<AdminModel[]>(DASHBOARD_ENDPOINTS.models)),
    settle('agents', adminRequest<AgentAdminPage>(DASHBOARD_ENDPOINTS.agents)),
    settle('sites', adminRequest<AdminSite[]>(DASHBOARD_ENDPOINTS.sites)),
    settle('banners', adminRequest<BannerConfig[]>(DASHBOARD_ENDPOINTS.banners)),
  ])

  const results: SettledResult<unknown>[] = [providers, models, agents, sites, banners]
  const errors = results
    .filter((result): result is SettledResult<unknown> & { error: string } => Boolean(result.error))
    .map((result) => ({ source: result.key, message: result.error }))

  return {
    providers: metricOf(providers.data),
    models: metricOf(models.data),
    agents: {
      total: agents.data && Number.isFinite(Number(agents.data.total))
        ? Number(agents.data.total)
        : null,
    },
    sites: metricOf(sites.data),
    banners: metricOf(banners.data),
    sources: {
      providers: sourceState(providers),
      models: sourceState(models),
      agents: sourceState(agents),
      sites: sourceState(sites),
      banners: sourceState(banners),
    },
    errors,
    updatedAt: new Date().toISOString(),
  }
}

export async function fetchDashboardStats(days = 30): Promise<DashboardStats> {
  const normalizedDays = Math.min(90, Math.max(1, Math.trunc(days)))
  return adminRequest<DashboardStats>(`/dashboard/stats?days=${normalizedDays}`)
}
