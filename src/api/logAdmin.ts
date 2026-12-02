/**
 * 管理端 · 运行日志
 * ==================
 *
 * 两块数据，两个页面 Tab：
 *
 * - `GET /api/admin/v1/logs/requests` —— 访问日志（`request_logs`，一次 HTTP 请求一行）
 * - `GET /api/admin/v1/logs/audits`   —— 审计日志（`audit_logs`，一次写操作一行）
 * - `GET /api/admin/v1/logs/overview` —— 顶部统计（请求量、错误率、Top 接口、错误码分布）
 *
 * 约定：
 * - 列表接口返回的正文（请求体 / 错误明细 / before-after 快照）**已截断到 300 字符**，
 *   点开详情要再调 `/requests/{id}` 或 `/audits/{id}` 拿全文；
 * - `route` 是路由模板（`/api/v1/chat/requests/{requestId}/messages`），`uri` 是本次真实地址。
 *   界面上把 route 作为主列、uri 放进详情，就是为了让人按接口聚合而不是被 ID 淹没；
 * - 后端未给时间范围时默认近 24 小时，这里每次请求都会显式带上 from/to，避免两边默认值不一致。
 */

import { adminRequest } from '@/api/adminHttp'

/* ------------------------------ 类型 ------------------------------ */

export interface AdminLogPage<T> {
  list: T[]
  total: number
}

/** 与后端 `AdminRequestLogResponse` 一一对应 */
export interface AdminRequestLog {
  id: number
  traceId: string
  requestTime: string
  level: string
  userId: number | null
  /** 后端按 userId 现查的用户名；账号已注销时为 null，只能退回显示 id */
  username: string | null
  siteId: number | null
  clientIp: string | null
  userAgent: string | null
  browser: string | null
  os: string | null
  httpMethod: string
  route: string | null
  uri: string
  queryString: string | null
  requestBody: string | null
  responseStatus: number
  outcome: string
  errorCode: string | null
  errorMessage: string | null
  errorDetails: string | null
  durationMs: number
  upstreamJson: string | null
  bizType: string | null
  bizId: string | null
}

/** 与后端 `AdminAuditLogResponse` 一一对应 */
export interface AdminAuditLog {
  id: number
  occurredAt: string
  traceId: string | null
  action: string
  target: string
  targetId: string | null
  actorType: string
  actorId: string | null
  /** 仅 actorType=USER 时有值：后端按 actorId 现查的用户名 */
  actorUsername: string | null
  clientIp: string | null
  userAgent: string | null
  httpMethod: string | null
  route: string | null
  beforeJson: string | null
  afterJson: string | null
  changedJson: string | null
  outcome: string
  errorMessage: string | null
  durationMs: number
}

export interface AdminLogBucket {
  key: string
  count: number
}

export interface AdminLogRouteStat {
  route: string
  count: number
  errors: number
  avgMs: number
}

export interface AdminLogOverview {
  from: string
  to: string
  requests: {
    total: number
    errors: number
    clientErrors: number
    serverErrors: number
    /** 百分比，0~100 */
    errorRate: number
    avgMs: number
    maxMs: number
  }
  outcomes: AdminLogBucket[]
  topRoutes: AdminLogRouteStat[]
  slowRoutes: AdminLogRouteStat[]
  errorCodes: AdminLogBucket[]
  audits: {
    total: number
    failures: number
    actions: AdminLogBucket[]
  }
}

export interface RequestLogQuery {
  keyword?: string
  level?: string
  outcome?: string
  method?: string
  /** success | client | server */
  status?: string
  userId?: number
  traceId?: string
  from?: string
  to?: string
  page?: number
  pageSize?: number
}

export interface AuditLogQuery {
  keyword?: string
  action?: string
  target?: string
  outcome?: string
  from?: string
  to?: string
  page?: number
  pageSize?: number
}

/* ------------------------------ 工具 ------------------------------ */

function withQuery(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    search.set(key, String(value))
  }
  const query = search.toString()
  return query ? `?${query}` : ''
}

/* ------------------------------ 接口 ------------------------------ */

export async function fetchRequestLogs(
  params: RequestLogQuery = {},
): Promise<AdminLogPage<AdminRequestLog>> {
  return adminRequest<AdminLogPage<AdminRequestLog>>(
    `/logs/requests${withQuery({
      keyword: params.keyword?.trim() || undefined,
      level: params.level || undefined,
      outcome: params.outcome || undefined,
      method: params.method || undefined,
      status: params.status || undefined,
      userId: params.userId,
      traceId: params.traceId?.trim() || undefined,
      from: params.from,
      to: params.to,
      page: params.page,
      pageSize: params.pageSize,
    })}`,
  )
}

/** 详情接口返回完整正文（列表里是截断的） */
export async function fetchRequestLogDetail(id: number): Promise<AdminRequestLog> {
  return adminRequest<AdminRequestLog>(`/logs/requests/${id}`)
}

export async function fetchAuditLogs(
  params: AuditLogQuery = {},
): Promise<AdminLogPage<AdminAuditLog>> {
  return adminRequest<AdminLogPage<AdminAuditLog>>(
    `/logs/audits${withQuery({
      keyword: params.keyword?.trim() || undefined,
      action: params.action?.trim() || undefined,
      target: params.target?.trim() || undefined,
      outcome: params.outcome || undefined,
      from: params.from,
      to: params.to,
      page: params.page,
      pageSize: params.pageSize,
    })}`,
  )
}

export async function fetchAuditLogDetail(id: number): Promise<AdminAuditLog> {
  return adminRequest<AdminAuditLog>(`/logs/audits/${id}`)
}

export async function fetchLogOverview(params: {
  from?: string
  to?: string
  hours?: number
}): Promise<AdminLogOverview> {
  return adminRequest<AdminLogOverview>(
    `/logs/overview${withQuery({ from: params.from, to: params.to, hours: params.hours })}`,
  )
}
