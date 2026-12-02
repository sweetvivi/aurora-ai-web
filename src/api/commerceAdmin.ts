/**
 * 管理端 · 电商工具接口层
 * =======================
 *
 * 控制器：`modules/admin/commerce/CommerceToolAdminController`
 *
 * | 本层函数                    | 方法   | 后端路径                            |
 * | --------------------------- | ------ | ----------------------------------- |
 * | fetchCommerceTools          | GET    | /commerce-tools                     |
 * | fetchCommerceCategories     | GET    | /commerce-tools/categories          |
 * | fetchCommerceTool           | GET    | /commerce-tools/{id}                |
 * | createCommerceTool          | POST   | /commerce-tools                     |
 * | updateCommerceTool          | PUT    | /commerce-tools/{id}                |
 * | deleteCommerceTool          | DELETE | /commerce-tools/{id}                |
 * | duplicateCommerceTool       | POST   | /commerce-tools/{id}/duplicate      |
 *
 * 写入语义（与 /agents 一致）：
 *   - **PUT 按字段更新**：请求里为 `null` 的字段保持原值，不必回填整份对象；
 *   - 清空 `formSchema` / `uploadRoles` 传 `{}`，清空 `retouchModes` 传 `[]`；
 *   - `toolKey` 创建后不可改（会 400），要新标识请用「复制」；
 *   - `DELETE` 是软删除（status=DELETED），前台立即不再下发，后台可改回 ACTIVE 恢复。
 *
 * 改完**不需要重启后端**，前台 `/e-commerce` 刷新即生效 —— 两边读的是同一张表。
 */

import {
  ADMIN_API_BASE,
  AdminApiError,
  adminHeaders,
  adminRequest,
  getAdminAccess,
  isAccessFailure,
  markAdminOffline,
  markAdminOnline,
  resetAdminAccess,
  type AdminProbe,
} from '@/api/adminHttp'
import { toNumber } from '@/api/backend'
import type { CommerceForm, CommerceFormSchema } from '@/views/e-commerce/data'

/* ------------------------------ 枚举 ------------------------------ */

export type CommerceToolStatus = 'ACTIVE' | 'DELETED'

export const COMMERCE_STATUS_OPTIONS: { value: CommerceToolStatus; label: string }[] = [
  { value: 'ACTIVE', label: '正常（ACTIVE）' },
  { value: 'DELETED', label: '已下架（DELETED）' },
]

export const COMMERCE_STATUS_TEXT: Record<string, string> = {
  ACTIVE: '正常',
  DELETED: '已下架',
}

/**
 * 场景文案。两者共用 `commerce_tools` 一张表，列表里分不清就会出现
 * 「在电商页找不到这个工具，原来是建到绘画场景去了」。
 */
export const COMMERCE_SCENE_TEXT: Record<string, string> = {
  commerce: '电商',
  painting: '绘画',
}

/** 参数面板形态 —— 必须与后端 `FORMS` 白名单、前端 `CommerceForm` 三方一致 */
export const COMMERCE_FORM_OPTIONS: { value: CommerceForm; label: string; hint: string }[] = [
  { value: 'background', label: '背景替换', hint: '商品图 + 背景图' },
  { value: 'pattern', label: '图案替换', hint: '商品图 + 图案图' },
  { value: 'placeholder', label: '展台 / 占位替换', hint: '商品图 + 替换素材' },
  { value: 'replace', label: '通用替换', hint: '商品图 + 替换素材' },
  { value: 'retouch', label: '修图', hint: '仅商品图 + 修图模式' },
  { value: 'try-on', label: '模特试穿', hint: '服装图 + 模特图' },
]

export const COMMERCE_SORT_OPTIONS = [
  { value: 'sort', label: '按排序号' },
  { value: 'updated', label: '按更新时间' },
  { value: 'created', label: '按创建时间' },
  { value: 'name', label: '按名称' },
]

/* ------------------------------ 类型 ------------------------------ */

/** 工具归属场景：`commerce` 出现在电商工作台，`painting` 出现在绘画页工具库 */
export type CommerceToolScene = 'commerce' | 'painting'

export interface CommerceToolAdmin {
  id: number
  siteId?: number | null
  scene?: CommerceToolScene | string | null
  toolKey: string
  category: string
  name: string
  description?: string | null
  prompt?: string | null
  form: string
  glyph?: string | null
  iconUrl?: string | null
  accent?: string | null
  uploadRoles?: Record<string, unknown> | null
  retouchModes?: string[] | null
  formSchema?: CommerceFormSchema | null
  sortOrder: number
  status: string
  createdAt?: string | null
  updatedAt?: string | null
}

/** 创建 / 更新请求体；null / undefined 字段在 PUT 时保持原值 */
export interface CommerceToolAdminRequest {
  siteId?: number | null
  scene?: CommerceToolScene | null
  toolKey?: string | null
  category?: string | null
  name?: string | null
  description?: string | null
  prompt?: string | null
  form?: string | null
  glyph?: string | null
  iconUrl?: string | null
  accent?: string | null
  uploadRoles?: Record<string, unknown> | null
  retouchModes?: string[] | null
  formSchema?: CommerceFormSchema | Record<string, never> | null
  sortOrder?: number | null
  status?: string | null
}

export interface CommerceToolAdminPage {
  items: CommerceToolAdmin[]
  total: number
  page: number
  size: number
}

export interface FetchCommerceToolParams {
  page?: number
  size?: number
  siteId?: number
  scene?: CommerceToolScene | ''
  category?: string
  status?: string
  keyword?: string
  /** sort（默认）/ updated / created / name */
  sort?: string
}

/* ------------------------------ 请求 ------------------------------ */

function buildQuery(params: FetchCommerceToolParams): string {
  const search = new URLSearchParams()
  if (params.page != null) search.set('page', String(params.page))
  if (params.size != null) search.set('size', String(params.size))
  if (params.siteId != null) search.set('siteId', String(params.siteId))
  if (params.scene) search.set('scene', params.scene)
  if (params.category) search.set('category', params.category)
  if (params.status) search.set('status', params.status)
  if (params.keyword) search.set('keyword', params.keyword)
  if (params.sort) search.set('sort', params.sort)
  const query = search.toString()
  return query ? `?${query}` : ''
}

/** 探测管理面是否可用；不可用时页面只读展示，不做假数据兜底 */
export async function probeCommerceAdmin(): Promise<AdminProbe> {
  resetAdminAccess()
  try {
    await adminRequest<CommerceToolAdminPage>('/commerce-tools?page=0&size=1')
    markAdminOnline()
  } catch (error) {
    markAdminOffline(error)
  }
  return getAdminAccess()
}

export async function fetchCommerceTools(
  params: FetchCommerceToolParams = {},
): Promise<CommerceToolAdminPage> {
  try {
    const page = await adminRequest<CommerceToolAdminPage>(`/commerce-tools${buildQuery(params)}`)
    markAdminOnline()
    return {
      items: page.items ?? [],
      total: toNumber(page.total) ?? 0,
      page: toNumber(page.page) ?? 0,
      size: toNumber(page.size) ?? 0,
    }
  } catch (error) {
    if (isAccessFailure(error)) markAdminOffline(error)
    throw error
  }
}

/** 分类下拉（含已下架工具的分类，按排序号首次出现顺序） */
export async function fetchCommerceCategories(
  scene?: CommerceToolScene,
  siteId?: number,
): Promise<string[]> {
  const params = new URLSearchParams()
  if (scene) params.set('scene', scene)
  if (siteId != null) params.set('siteId', String(siteId))
  const qs = params.toString()
  const query = qs ? `?${qs}` : ''
  try {
    const list = await adminRequest<string[]>(`/commerce-tools/categories${query}`)
    markAdminOnline()
    return Array.isArray(list) ? list : []
  } catch (error) {
    if (isAccessFailure(error)) markAdminOffline(error)
    throw error
  }
}

export async function fetchCommerceTool(id: number): Promise<CommerceToolAdmin> {
  return adminRequest<CommerceToolAdmin>(`/commerce-tools/${id}`)
}

export async function createCommerceTool(
  payload: CommerceToolAdminRequest,
): Promise<CommerceToolAdmin> {
  return adminRequest<CommerceToolAdmin>('/commerce-tools', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function updateCommerceTool(
  id: number,
  payload: CommerceToolAdminRequest,
): Promise<CommerceToolAdmin> {
  return adminRequest<CommerceToolAdmin>(`/commerce-tools/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
}

/** 软删除：前台立即不再下发，后台可恢复 */
export async function deleteCommerceTool(id: number): Promise<void> {
  await adminRequest<void>(`/commerce-tools/${id}`, { method: 'DELETE' })
}

/**
 * 彻底删除（物理删行，不可恢复）。
 *
 * 后端要求先下架，否则 400 —— 这一步没有回收站，先下架能让误删有一次被看见的机会。
 */
export async function purgeCommerceTool(id: number): Promise<void> {
  await adminRequest<void>(`/commerce-tools/${id}/purge`, { method: 'DELETE' })
}

/** 整份复制为新工具，toolKey 自动加 -copy 后缀 */
export async function duplicateCommerceTool(id: number): Promise<CommerceToolAdmin> {
  return adminRequest<CommerceToolAdmin>(`/commerce-tools/${id}/duplicate`, { method: 'POST' })
}

/* ------------------------------ 素材上传 ------------------------------ */

export interface CommerceAsset {
  /** 可直接填进 iconUrl 或 gallery[].url，形如 /media/commerce/xxx.png */
  url: string
  size: number
  contentType: string
}

/** 后台允许上传的图片类型，与后端白名单一致 */
export const COMMERCE_ASSET_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif'

/** 前端先挡一次大小，省得传完 5MB 才被后端拒 */
export const COMMERCE_ASSET_MAX_BYTES = 5 * 1024 * 1024

/**
 * 上传图标 / 案例图。
 *
 * 不走 `adminRequest`：它会给带 body 的请求补 `Content-Type: application/json`，
 * 而 multipart 必须让浏览器自己写 boundary。这里只借它的鉴权头。
 */
export async function uploadCommerceAsset(file: File): Promise<CommerceAsset> {
  if (file.size > COMMERCE_ASSET_MAX_BYTES) {
    throw new Error('图片不能超过 5MB')
  }

  const body = new FormData()
  body.append('file', file)

  const res = await fetch(`${ADMIN_API_BASE}/commerce-assets`, {
    method: 'POST',
    headers: adminHeaders(),
    body,
  })

  const text = await res.text()
  let parsed: unknown = null
  if (text) {
    try {
      parsed = JSON.parse(text)
    } catch {
      parsed = text
    }
  }
  if (!res.ok) {
    const message =
      parsed && typeof parsed === 'object' && 'message' in parsed
        ? String((parsed as { message: unknown }).message)
        : `上传失败（HTTP ${res.status}）`
    throw new AdminApiError(message, res.status)
  }
  return parsed as CommerceAsset
}

/* ------------------------------ schema 编辑辅助 ------------------------------ */

/** 后台默认给出的表单 schema 骨架：新增工具时少从零写起 */
export const EMPTY_SCHEMA_TEMPLATE = `{
  "uploads": [
    { "key": "product", "label": "上传商品图", "required": true, "hint": "主体商品，建议白底或干净背景" },
    { "key": "background", "label": "上传背景图", "hint": "期望的商品所处环境" }
  ],
  "fields": [
    {
      "key": "style",
      "type": "chips",
      "label": "画面风格",
      "multiple": false,
      "options": ["简约白底", "生活场景", "质感棚拍"]
    }
  ],
  "guide": {
    "intro": "上传商品图与背景图，模型会保留商品细节并融合新场景。",
    "steps": ["上传商品图", "上传背景图", "选择风格后提交"],
    "tips": ["商品主体完整、边缘清晰时效果最好"]
  },
  "gallery": [
    { "url": "", "title": "案例标题", "caption": "一句话说明改了什么" }
  ],
  "credits": { "perImage": 2, "note": "生成一张图约需 2 积分" }
}`

export { getAdminAccess }
export { parseCommerceSchema } from '@/views/e-commerce/schema'
export type { SchemaParseResult } from '@/views/e-commerce/schema'
