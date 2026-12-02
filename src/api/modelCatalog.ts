import { fetchAppConfig } from '@/api/appConfig'
import { requestJson } from '@/api/backend'

export type ModelType = 'CHAT' | 'IMAGE' | 'VIDEO' | 'AUDIO'

export interface ModelGroup {
  groupKey: string
  label: string
  company: string | null
  modelCount: number
}

export interface ModelCapabilities {
  thinkingParameter?: string | null
  thinkingOnValue?: string | null
  thinkingOffValue?: string | null
  [key: string]: unknown
}

export interface ModelSummary {
  modelKey: string
  modelName: string
  modelType: ModelType
  company: string | null
  groupKey: string
  iconUrl: string | null
  description: string | null
  tags: string[]
  free: boolean
  thinking: boolean
  pointsOnly: boolean
  pointsAllowed: boolean
  consumePoints: number
  contextWindow: number | null
  maxOutputTokens: number | null
  supportsVision: boolean
  supportsTools: boolean
  /** Upstream built-in web_search tool (tools:[{type:"web_search"}]) */
  supportsWebSearch: boolean
  inputPointsPer1k: number | null
  outputPointsPer1k: number | null
  capabilities: ModelCapabilities | null
}

export interface ModelCatalogResponse {
  groups: ModelGroup[]
  models: ModelSummary[]
  totalModels: number
}

export interface ModelFamilySummary {
  modelKey: string
  modelName: string
  modelType: ModelType
  company: string | null
  groupKey: string
  iconUrl: string | null
  description: string | null
  capabilities: ModelCapabilities | null
}

export interface PublicModelFamily {
  familyKey: string
  displayName: string
  iconUrl: string | null
  description: string | null
  sortOrder: number
  configured: boolean
  modelCount: number
  models: ModelFamilySummary[]
}

export interface ModelFamilyCatalogResponse {
  families: PublicModelFamily[]
  totalFamilies: number
  totalModels: number
}

interface RawCatalog {
  groups?: Partial<ModelGroup>[]
  models?: Partial<ModelSummary>[]
  totalModels?: number
}

interface RawFamilyCatalog {
  families?: Partial<PublicModelFamily>[]
  totalFamilies?: number
  totalModels?: number
}

interface FetchModelCatalogOptions {
  force?: boolean
  group?: string
}

const catalogCache = new Map<string, ModelCatalogResponse>()
const familyCache = new Map<string, ModelFamilyCatalogResponse>()
const catalogRequests = new Map<string, Promise<ModelCatalogResponse>>()
const familyRequests = new Map<string, Promise<ModelFamilyCatalogResponse>>()

let siteKeyPromise: Promise<string> | null = null

function finiteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value)
  }
  return fallback
}

function nullableNumber(value: unknown): number | null {
  if (value == null || value === '') return null
  const number = finiteNumber(value, Number.NaN)
  return Number.isFinite(number) ? number : null
}

function nullableText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function modelTypeOf(value: unknown, fallback: ModelType): ModelType {
  const type = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return type === 'CHAT' || type === 'IMAGE' || type === 'VIDEO' || type === 'AUDIO'
    ? type
    : fallback
}

function normalizeCatalog(raw: RawCatalog, fallbackType: ModelType): ModelCatalogResponse {
  const groups = (raw.groups ?? [])
    .map((group): ModelGroup | null => {
      const groupKey = typeof group.groupKey === 'string' ? group.groupKey.trim() : ''
      if (!groupKey) return null
      return {
        groupKey,
        label: nullableText(group.label) || groupKey,
        company: nullableText(group.company),
        modelCount: Math.max(0, Math.trunc(finiteNumber(group.modelCount, 1))),
      }
    })
    .filter((group): group is ModelGroup => group != null)

  const models = (raw.models ?? [])
    .map((model): ModelSummary | null => {
      const modelKey = typeof model.modelKey === 'string' ? model.modelKey.trim() : ''
      const groupKey = typeof model.groupKey === 'string' ? model.groupKey.trim() : ''
      const normalizedKey = modelKey || groupKey
      if (!normalizedKey) return null
      const capabilities =
        model.capabilities && typeof model.capabilities === 'object'
          ? (model.capabilities as ModelCapabilities)
          : null
      return {
        modelKey: normalizedKey,
        modelName: nullableText(model.modelName) || nullableText(model.groupKey) || normalizedKey,
        modelType: modelTypeOf(model.modelType, fallbackType),
        company: nullableText(model.company),
        groupKey: groupKey || normalizedKey,
        iconUrl: nullableText(model.iconUrl),
        description: nullableText(model.description),
        tags: Array.isArray(model.tags)
          ? model.tags.filter((tag): tag is string => typeof tag === 'string' && !!tag.trim())
          : [],
        free: model.free === true,
        thinking: model.thinking === true,
        pointsOnly: model.pointsOnly === true,
        pointsAllowed: model.pointsAllowed !== false,
        consumePoints: finiteNumber(model.consumePoints),
        contextWindow: nullableNumber(model.contextWindow),
        maxOutputTokens: nullableNumber(model.maxOutputTokens),
        supportsVision: model.supportsVision === true,
        supportsTools: model.supportsTools === true,
        supportsWebSearch: model.supportsWebSearch === true,
        inputPointsPer1k: nullableNumber(model.inputPointsPer1k),
        outputPointsPer1k: nullableNumber(model.outputPointsPer1k),
        capabilities,
      }
    })
    .filter((model): model is ModelSummary => model != null)

  return {
    groups,
    models,
    totalModels: Math.max(0, Math.trunc(finiteNumber(raw.totalModels, models.length))),
  }
}

function normalizeFamilyCatalog(
  raw: RawFamilyCatalog,
  fallbackType: ModelType,
): ModelFamilyCatalogResponse {
  const families = (raw.families ?? [])
    .map((family): PublicModelFamily | null => {
      const familyKey = typeof family.familyKey === 'string' ? family.familyKey.trim() : ''
      if (!familyKey) return null
      const models = (family.models ?? [])
        .map((model): ModelFamilySummary | null => {
          const modelKey = typeof model.modelKey === 'string' ? model.modelKey.trim() : ''
          if (!modelKey) return null
          const capabilities =
            model.capabilities && typeof model.capabilities === 'object'
              ? (model.capabilities as ModelCapabilities)
              : null
          return {
            modelKey,
            modelName: nullableText(model.modelName) || modelKey,
            modelType: modelTypeOf(model.modelType, fallbackType),
            company: nullableText(model.company),
            groupKey: nullableText(model.groupKey) || modelKey,
            iconUrl: nullableText(model.iconUrl),
            description: nullableText(model.description),
            capabilities,
          }
        })
        .filter((model): model is ModelFamilySummary => model != null)
      if (!models.length) return null
      return {
        familyKey,
        displayName: nullableText(family.displayName) || familyKey,
        iconUrl: nullableText(family.iconUrl),
        description: nullableText(family.description),
        sortOrder: Math.max(0, Math.trunc(finiteNumber(family.sortOrder, 0))),
        configured: family.configured === true,
        modelCount: Math.max(0, Math.trunc(finiteNumber(family.modelCount, models.length))),
        models,
      }
    })
    .filter((family): family is PublicModelFamily => family != null)

  return {
    families,
    totalFamilies: Math.max(0, Math.trunc(finiteNumber(raw.totalFamilies, families.length))),
    totalModels: Math.max(
      0,
      Math.trunc(
        finiteNumber(
          raw.totalModels,
          families.reduce((total, family) => total + family.modelCount, 0),
        ),
      ),
    ),
  }
}

async function resolveSiteKey(): Promise<string> {
  if (!siteKeyPromise) {
    siteKeyPromise = fetchAppConfig()
      .then((config) => config.siteKey?.trim() || config.appName?.trim() || 'default')
      .catch(() => 'default')
  }
  return siteKeyPromise
}

function publicHeaders(siteKey: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'app-name': siteKey,
  }
}

function cacheKey(siteKey: string, type: ModelType, group = ''): string {
  return `${siteKey}\u0000${type}\u0000${group}`
}

export async function fetchModelCatalog(
  type: ModelType,
  options: FetchModelCatalogOptions = {},
): Promise<ModelCatalogResponse> {
  const siteKey = await resolveSiteKey()
  const key = cacheKey(siteKey, type, options.group?.trim() || '')
  if (!options.force) {
    const cached = catalogCache.get(key)
    if (cached) return cached
    const pending = catalogRequests.get(key)
    if (pending) return pending
  }

  const query = new URLSearchParams({ type })
  if (options.group?.trim()) query.set('group', options.group.trim())
  const request = requestJson<RawCatalog>(`/models?${query.toString()}`, {
    auth: false,
    redirectOnUnauthorized: false,
    cache: 'no-store',
    headers: publicHeaders(siteKey),
  })
    .then((raw) => normalizeCatalog(raw ?? {}, type))
    .then((catalog) => {
      catalogCache.set(key, catalog)
      return catalog
    })
    .finally(() => {
      if (catalogRequests.get(key) === request) catalogRequests.delete(key)
    })

  catalogRequests.set(key, request)
  return request
}

export async function fetchModel(modelKey: string): Promise<ModelSummary> {
  const trimmed = modelKey.trim()
  if (!trimmed) throw new Error('模型 key 不能为空')
  const siteKey = await resolveSiteKey()
  const raw = await requestJson<Partial<ModelSummary>>(`/models/${encodeURIComponent(trimmed)}`, {
    auth: false,
    redirectOnUnauthorized: false,
    cache: 'no-store',
    headers: publicHeaders(siteKey),
  })
  const catalog = normalizeCatalog({ models: [raw], totalModels: 1 }, 'CHAT')
  const model = catalog.models[0]
  if (!model) throw new Error('模型详情为空')
  return model
}

export async function fetchModelFamilies(
  type: ModelType,
  options: { force?: boolean } = {},
): Promise<ModelFamilyCatalogResponse> {
  const siteKey = await resolveSiteKey()
  const key = cacheKey(siteKey, type, 'families')
  if (!options.force) {
    const cached = familyCache.get(key)
    if (cached) return cached
    const pending = familyRequests.get(key)
    if (pending) return pending
  }

  const query = new URLSearchParams({ type })
  const request = requestJson<RawFamilyCatalog>(`/models/families?${query.toString()}`, {
    auth: false,
    redirectOnUnauthorized: false,
    cache: 'no-store',
    headers: publicHeaders(siteKey),
  })
    .then((raw) => normalizeFamilyCatalog(raw ?? {}, type))
    .then((catalog) => {
      familyCache.set(key, catalog)
      return catalog
    })
    .finally(() => {
      if (familyRequests.get(key) === request) familyRequests.delete(key)
    })

  familyRequests.set(key, request)
  return request
}

export function clearModelCatalogCache() {
  catalogCache.clear()
  familyCache.clear()
  catalogRequests.clear()
  familyRequests.clear()
  siteKeyPromise = null
}
