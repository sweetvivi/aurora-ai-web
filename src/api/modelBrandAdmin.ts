/**
 * 管理端 · 模型厂商（品牌）接口
 * ============================
 *
 * | 函数 | 方法 | 路径 |
 * | --- | --- | --- |
 * | fetchModelBrands | GET | /model-brands |
 * | createModelBrand | POST | /model-brands |
 * | updateModelBrand | PUT | /model-brands/{id} |
 * | updateModelBrandStatus | PUT | /model-brands/{id}/status |
 * | deleteModelBrand | DELETE | /model-brands/{id} |
 *
 * 厂商是运营装饰层：New API 仍同步模型；前台 families 用 brand_key / display_name
 * 匹配 `llm_models.company` 后带上图标与排序。
 */
import { adminRequest } from '@/api/adminHttp'
import { toNumber } from '@/api/backend'

export type ModelBrandStatus = 'ACTIVE' | 'DISABLED'

export const MODEL_BRAND_STATUS_ACTIVE: ModelBrandStatus = 'ACTIVE'
export const MODEL_BRAND_STATUS_DISABLED: ModelBrandStatus = 'DISABLED'

export const MODEL_BRAND_STATUS_OPTIONS: { value: ModelBrandStatus; label: string }[] = [
  { value: MODEL_BRAND_STATUS_ACTIVE, label: '启用' },
  { value: MODEL_BRAND_STATUS_DISABLED, label: '停用' },
]

export interface ModelBrand {
  id: number
  brandKey: string
  displayName: string
  iconUrl: string | null
  description: string | null
  sortOrder: number
  status: ModelBrandStatus
  linkedModelCount: number
  createdAt?: string | null
  updatedAt?: string | null
}

export interface ModelBrandRequest {
  brandKey: string
  displayName: string
  iconUrl?: string | null
  description?: string | null
  sortOrder?: number | null
  status?: ModelBrandStatus
}

function normalizeBrand(raw: Partial<ModelBrand>): ModelBrand | null {
  const id = toNumber(raw.id)
  const brandKey = typeof raw.brandKey === 'string' ? raw.brandKey.trim() : ''
  const displayName = typeof raw.displayName === 'string' ? raw.displayName.trim() : ''
  if (!id || !brandKey || !displayName) return null
  const status =
    raw.status === MODEL_BRAND_STATUS_DISABLED
      ? MODEL_BRAND_STATUS_DISABLED
      : MODEL_BRAND_STATUS_ACTIVE
  return {
    id,
    brandKey,
    displayName,
    iconUrl: typeof raw.iconUrl === 'string' && raw.iconUrl.trim() ? raw.iconUrl.trim() : null,
    description:
      typeof raw.description === 'string' && raw.description.trim()
        ? raw.description.trim()
        : null,
    sortOrder: Math.max(0, Math.trunc(toNumber(raw.sortOrder) || 0)),
    status,
    linkedModelCount: Math.max(0, Math.trunc(toNumber(raw.linkedModelCount) || 0)),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : null,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  }
}

export async function fetchModelBrands(params?: {
  status?: ModelBrandStatus | 'all'
  keyword?: string
}): Promise<ModelBrand[]> {
  const query = new URLSearchParams()
  if (params?.status && params.status !== 'all') query.set('status', params.status)
  if (params?.keyword?.trim()) query.set('keyword', params.keyword.trim())
  const suffix = query.toString() ? `?${query.toString()}` : ''
  const rows = await adminRequest<Partial<ModelBrand>[]>(`/model-brands${suffix}`)
  return (rows ?? [])
    .map(normalizeBrand)
    .filter((row): row is ModelBrand => row != null)
}

export async function createModelBrand(payload: ModelBrandRequest): Promise<ModelBrand> {
  const row = await adminRequest<Partial<ModelBrand>>('/model-brands', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  const normalized = normalizeBrand(row ?? {})
  if (!normalized) throw new Error('创建厂商返回为空')
  return normalized
}

export async function updateModelBrand(
  id: number,
  payload: ModelBrandRequest,
): Promise<ModelBrand> {
  const row = await adminRequest<Partial<ModelBrand>>(`/model-brands/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })
  const normalized = normalizeBrand(row ?? {})
  if (!normalized) throw new Error('更新厂商返回为空')
  return normalized
}

export async function updateModelBrandStatus(
  id: number,
  status: ModelBrandStatus,
): Promise<ModelBrand> {
  const row = await adminRequest<Partial<ModelBrand>>(`/model-brands/${id}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  })
  const normalized = normalizeBrand(row ?? {})
  if (!normalized) throw new Error('更新厂商状态返回为空')
  return normalized
}

export async function deleteModelBrand(id: number): Promise<void> {
  await adminRequest(`/model-brands/${id}`, { method: 'DELETE' })
}

/** 由展示名建议 brand_key；纯中文返回空，需运营手填 */
export function suggestBrandKey(displayName: string): string {
  const slug = displayName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
  return slug === 'other' ? '' : slug
}
