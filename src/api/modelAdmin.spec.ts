import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN_MODEL_BATCH_LIMIT,
  ADMIN_MODEL_PURGE_LIMIT,
  batchUpdateAdminModels,
  deleteOfflineAdminModel,
  fetchAdminModels,
  purgeOfflineAdminModels,
  type AdminModel,
  type AdminModelBatchUpdateItem,
} from './modelAdmin'
import { ADMIN_API_KEY_STORAGE } from './adminSession'

const storage = new Map<string, string>()

function memoryStorage(): Storage {
  return {
    get length() {
      return storage.size
    },
    clear: () => storage.clear(),
    getItem: (key: string) => storage.get(key) ?? null,
    key: (index: number) => [...storage.keys()][index] ?? null,
    removeItem: (key: string) => {
      storage.delete(key)
    },
    setItem: (key: string, value: string) => {
      storage.set(key, value)
    },
  }
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function modelOf(id: number, overrides: Partial<AdminModel> = {}): AdminModel {
  return {
    id,
    source: 'NEW_API',
    externalId: null,
    modelKey: `model-${id}`,
    modelName: `Model ${id}`,
    modelType: 'CHAT',
    company: null,
    route: null,
    status: 'ACTIVE',
    upstreamAvailable: true,
    tags: [],
    free: false,
    thinking: false,
    thinkingParameter: null,
    thinkingOnValue: null,
    thinkingOffValue: null,
    consumePoints: 0,
    contextWindow: null,
    maxOutputTokens: null,
    supportsVision: false,
    supportsTools: false,
    supportsWebSearch: false,
    inputPointsPer1k: null,
    outputPointsPer1k: null,
    sortOrder: id,
    updatedAt: null,
    ...overrides,
  }
}

function requestUrl(index: number) {
  return String(vi.mocked(fetch).mock.calls[index]?.[0])
}

function requestInit(index: number) {
  return vi.mocked(fetch).mock.calls[index]?.[1]
}

beforeEach(async () => {
  storage.clear()
  storage.set(ADMIN_API_KEY_STORAGE, 'test-admin-key')
  vi.stubGlobal('sessionStorage', memoryStorage())
  vi.stubGlobal('localStorage', memoryStorage())
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      jsonResponse({
        requested: 1,
        updated: 1,
        models: [modelOf(23)],
      }),
    ),
  )
  // 目录缓存清理是副作用，单独打桩，避免真实清缓存影响同一用例里的多次读取
  vi.spyOn(await import('./modelCatalog'), 'clearModelCatalogCache').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('模型批量修改 API', () => {
  it('一次请求提交全部行，含显隐与展示字段', async () => {
    const items: AdminModelBatchUpdateItem[] = [
      { modelId: 23, status: 'DISABLED', thinking: false, sortOrder: 0 },
      { modelId: 24, status: 'DISABLED', thinking: false, sortOrder: 1 },
    ]

    const result = await batchUpdateAdminModels(items)

    expect(requestUrl(0)).toBe('/api/admin/v1/models/batch')
    expect(requestInit(0)?.method).toBe('PUT')
    expect(JSON.parse(String(requestInit(0)?.body))).toEqual({ items })
    expect(new Headers(requestInit(0)?.headers).get('X-Admin-Key')).toBe('test-admin-key')
    expect(result.updated).toBe(1)
    expect(result.models[0]?.id).toBe(23)
  })

  it('未赋值的字段不会出现在请求体里，避免误清空', async () => {
    await batchUpdateAdminModels([{ modelId: 23 }])

    const body = JSON.parse(String(requestInit(0)?.body))
    expect(Object.keys(body.items[0])).toEqual(['modelId'])
  })

  it('空列表与超上限在本地就拦下，不发请求', async () => {
    await expect(batchUpdateAdminModels([])).rejects.toThrow('请先选择要修改的模型')

    const tooMany = Array.from({ length: ADMIN_MODEL_BATCH_LIMIT + 1 }, (_, index) => ({
      modelId: index + 1,
    }))
    await expect(batchUpdateAdminModels(tooMany)).rejects.toThrow(
      `单次最多修改 ${ADMIN_MODEL_BATCH_LIMIT} 个模型`,
    )
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('后端整批回滚时错误原样抛给页面', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ message: 'model 99 not found' }, 404))

    await expect(batchUpdateAdminModels([{ modelId: 99 }])).rejects.toThrow('model 99 not found')
  })
})

describe('清理已下线模型 API', () => {
  it('单条删除走 DELETE /models/{id}，成功后清掉前台目录缓存', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 204 }))
    const spy = vi.spyOn(await import('./modelCatalog'), 'clearModelCatalogCache')
    spy.mockClear()

    await deleteOfflineAdminModel(31)

    expect(requestUrl(0)).toBe('/api/admin/v1/models/31')
    expect(requestInit(0)?.method).toBe('DELETE')
    expect(new Headers(requestInit(0)?.headers).get('X-Admin-Key')).toBe('test-admin-key')
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('单条删除仍可用模型时把 409 抛给页面，且不动缓存', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ message: 'model 31 is still available upstream' }, 409),
    )
    const spy = vi.spyOn(await import('./modelCatalog'), 'clearModelCatalogCache')
    spy.mockClear()

    await expect(deleteOfflineAdminModel(31)).rejects.toThrow('still available upstream')
    expect(spy).not.toHaveBeenCalled()
  })

  it('批量清理走 POST /models/batch-delete，去重后提交并透传 skipped', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({
        requested: 3,
        deleted: 2,
        skipped: [{ modelId: 32, reason: '模型上游仍可用' }],
      }),
    )

    const result = await purgeOfflineAdminModels([31, 32, 31])

    expect(requestUrl(0)).toBe('/api/admin/v1/models/batch-delete')
    expect(requestInit(0)?.method).toBe('POST')
    expect(JSON.parse(String(requestInit(0)?.body))).toEqual({ modelIds: [31, 32] })
    expect(result.deleted).toBe(2)
    expect(result.skipped).toEqual([{ modelId: 32, reason: '模型上游仍可用' }])
  })

  it('空列表与超上限在本地就拦下，不发请求', async () => {
    await expect(purgeOfflineAdminModels([])).rejects.toThrow('请先选择要删除的模型')

    const tooMany = Array.from({ length: ADMIN_MODEL_PURGE_LIMIT + 1 }, (_, index) => index + 1)
    await expect(purgeOfflineAdminModels(tooMany)).rejects.toThrow(
      `单次最多删除 ${ADMIN_MODEL_PURGE_LIMIT} 个模型`,
    )
    expect(vi.mocked(fetch)).not.toHaveBeenCalled()
  })

  it('可用性筛选只把已下线的行算作可删对象', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([modelOf(1), modelOf(2, { upstreamAvailable: false })]),
    )

    const offlineOnly = await fetchAdminModels({ availability: 'OFFLINE' })
    expect(offlineOnly.map((row) => row.id)).toEqual([2])

    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse([modelOf(1), modelOf(2, { upstreamAvailable: false })]),
    )
    const onlineOnly = await fetchAdminModels({ availability: 'ONLINE' })
    expect(onlineOnly.map((row) => row.id)).toEqual([1])
  })
})
