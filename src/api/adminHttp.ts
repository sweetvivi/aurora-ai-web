/**
 * 后台管理接口基建（adminHttp）
 * ============================
 *
 * 统一收口后台管理面的四件事：拼地址、带 `X-Admin-Key`、解 `ApiError`、探测可用性。
 *
 * 后端：`D:\hub\backend-service`（Spring Boot，http://localhost:8080）
 * 文档：`docs/banner-admin-api.md`；在线 Knife4j：http://localhost:8080/doc.html#/default
 *
 * 约定（见 provider-admin-api.md §2 / §8）：
 *   - 管理面统一前缀 `/api/admin/v1`，与业务接口 `/api/v1` 分开；
 *   - 鉴权头 `X-Admin-Key` = 后端 `app.admin.api-key`；
 *   - `app.admin.api-key` **默认为空，为空时所有管理接口一律 401**，而不是放行；
 *   - 失败返回统一 `ApiError { status, message, details }`，成功即 2xx（**没有 code 信封**）。
 */

import { errorMessageOf } from '@/api/backend'
import { clearAdminSession, getAdminApiKey } from '@/api/adminSession'

/** 管理接口前缀；后端挂在 /api/admin/v1，与前台 /api/v1 不同 */
export const ADMIN_API_BASE = import.meta.env.VITE_ADMIN_API_BASE || '/api/admin/v1'

/** 已登录后台在请求过程中发现管理密钥失效时广播，由路由层统一回到登录页。 */
export const ADMIN_UNAUTHORIZED_EVENT = 'boundary:admin-unauthorized'

/** 后端在未显式提交密钥时使用的凭据引用默认值（见 LlmProviderService） */
export const DEFAULT_CREDENTIAL_REF = 'config:app.llm.api-key'

/** 兜底的鉴权方式，后端会按协议取默认值，这里只避免出现空串 */
export const DEFAULT_AUTH_TYPE = 'BEARER'

/** 带 HTTP 状态码的错误，便于页面区分 400 / 401 / 404 / 409 / 502 */
export class AdminApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'AdminApiError'
    this.status = status
  }
}

export function adminHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json', ...(extra || {}) }
  const key = getAdminApiKey()
  if (key) headers['X-Admin-Key'] = key
  return headers
}

export async function adminRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init?.body instanceof FormData
  const res = await fetch(`${ADMIN_API_BASE}${path}`, {
    ...init,
    headers: adminHeaders({
      ...(init?.body && !isFormData ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers as Record<string, string> | undefined),
    }),
  })

  if (res.status === 204) return undefined as T

  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }

  if (!res.ok) {
    if (res.status === 401) {
      clearAdminSession()
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event(ADMIN_UNAUTHORIZED_EVENT))
      }
      throw new AdminApiError('管理密钥已失效或未填写，请重新登录管理端', 401)
    }
    throw new AdminApiError(errorMessageOf(body, `请求失败（HTTP ${res.status}）`), res.status)
  }
  return body as T
}

/**
 * 用候选密钥访问管理接口，确认服务端确实认可该凭据。
 * `/providers` 是一个只读且轻量的管理端点，适合作为登录校验。
 */
export async function verifyAdminKeyValue(value: string): Promise<void> {
  const key = String(value || '').trim()
  if (!key) throw new AdminApiError('请输入管理密钥', 401)

  let res: Response
  try {
    res = await fetch(`${ADMIN_API_BASE}/providers`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Admin-Key': key,
      },
      cache: 'no-store',
    })
  } catch {
    throw new AdminApiError('无法连接后端管理接口，请确认服务已启动', 0)
  }

  if (res.ok) return

  const text = await res.text()
  let body: unknown = null
  if (text) {
    try {
      body = JSON.parse(text)
    } catch {
      body = text
    }
  }
  const message =
    res.status === 401
      ? '管理密钥无效，或后端尚未配置 app.admin.api-key'
      : errorMessageOf(body, `管理接口验证失败（HTTP ${res.status}）`)
  throw new AdminApiError(message, res.status)
}

/* ------------------------------ 可用性探测 ------------------------------ */

/**
 * `live`   = 管理面可用，走真实接口
 * `offline`= 401/403/5xx/网络异常，页面展示本机演示数据并说明原因
 */
export type AdminAccess = 'live' | 'offline'

export interface AdminProbe {
  access: AdminAccess
  message: string
}

let access: AdminAccess | 'unknown' = 'unknown'
let accessMessage = ''

/**
 * 401/403/5xx/网络异常 = 管理面整体不可用；
 * 其余（400 字段校验、404 不存在、409 冲突、502 上游失败）是**业务错误**，必须照常抛给页面。
 */
export function isAccessFailure(error: unknown): boolean {
  if (error instanceof AdminApiError) {
    return error.status === 401 || error.status === 403 || error.status >= 500
  }
  return error instanceof TypeError
}

export function describeAccessFailure(error: unknown): string {
  if (error instanceof AdminApiError) {
    if (error.status === 401) {
      return `后端管理接口拒绝访问：${error.message}。请确认服务端已配置 app.admin.api-key，并在管理端登录页填入同一密钥。`
    }
    return `后端管理接口不可用（HTTP ${error.status}）：${error.message}`
  }
  return '无法连接后端管理接口（localhost:8080），请确认服务已启动。'
}

export function markAdminOffline(error: unknown): string {
  access = 'offline'
  accessMessage = describeAccessFailure(error)
  return accessMessage
}

export function markAdminOnline() {
  access = 'live'
  accessMessage = ''
}

/** 供页面在渲染前读取（未探测前按 live 处理，避免横幅闪烁） */
export function getAdminAccess(): AdminProbe {
  return { access: access === 'offline' ? 'offline' : 'live', message: accessMessage }
}

/** 复位为「未探测」，下一次请求重新判定 */
export function resetAdminAccess() {
  access = 'unknown'
  accessMessage = ''
}
