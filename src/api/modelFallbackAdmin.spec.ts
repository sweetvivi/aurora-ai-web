import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addModelFallbackMember,
  batchRemoveModelFallbackMembers,
  batchSetModelFallbackMemberEnabled,
  createModelFallbackGroup,
  deleteModelFallbackGroup,
  fetchModelFallbackCandidates,
  fetchModelFallbackGroups,
  removeModelFallbackMember,
  reorderModelFallbackMembers,
  restoreModelFallbackPriceOrder,
  setModelFallbackMemberEnabled,
  updateModelFallbackGroup,
  type ModelFallbackBatchMemberResult,
  type ModelFallbackGroup,
  type ModelFallbackGroupRequest,
} from './modelFallbackAdmin'
import { ADMIN_API_KEY_STORAGE } from './adminSession'
import { clearModelCatalogCache } from './modelCatalog'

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

const groupPayload: ModelFallbackGroupRequest = {
  siteId: null,
  groupKey: 'gpt-image-2.0',
  displayName: 'GPT-Image-2.0',
  modelType: 'IMAGE',
  status: 'ACTIVE',
  sortOrder: 10,
}

const groupResponse: ModelFallbackGroup = {
  id: 12,
  siteId: null,
  global: true,
  groupKey: groupPayload.groupKey,
  displayName: groupPayload.displayName,
  modelType: groupPayload.modelType,
  status: groupPayload.status,
  sortOrder: groupPayload.sortOrder,
  orderCustomized: false,
  orderingMode: 'PRICE_ASC',
  memberCount: 1,
  eligibleMemberCount: 1,
  members: [],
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
    vi.fn(async () => jsonResponse(groupResponse)),
  )
  vi.spyOn(await import('./modelCatalog'), 'clearModelCatalogCache').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  clearModelCatalogCache()
})

describe('模型降级管理 API', () => {
  it('按类型和互斥作用域构造列表与候选请求，并携带管理密钥', async () => {
    await fetchModelFallbackGroups({ type: 'IMAGE', siteId: 7, globalOnly: true })
    await fetchModelFallbackGroups({ type: 'CHAT', siteId: 7 })
    await fetchModelFallbackCandidates('IMAGE', 7)

    expect(requestUrl(0)).toBe('/api/admin/v1/model-fallbacks?type=IMAGE&globalOnly=true')
    expect(requestUrl(1)).toBe('/api/admin/v1/model-fallbacks?type=CHAT&siteId=7')
    expect(requestUrl(2)).toBe('/api/admin/v1/model-fallbacks/candidates?type=IMAGE&siteId=7')

    for (let index = 0; index < 3; index += 1) {
      expect(new Headers(requestInit(index)?.headers).get('X-Admin-Key')).toBe('test-admin-key')
    }
  })

  it('版本组 CRUD 使用约定方法与完整路径，写成功后清理目录缓存', async () => {
    await createModelFallbackGroup(groupPayload)
    await updateModelFallbackGroup(12, groupPayload)
    await deleteModelFallbackGroup(12)

    expect(requestUrl(0)).toBe('/api/admin/v1/model-fallbacks')
    expect(requestInit(0)?.method).toBe('POST')
    expect(JSON.parse(String(requestInit(0)?.body))).toEqual(groupPayload)

    expect(requestUrl(1)).toBe('/api/admin/v1/model-fallbacks/12')
    expect(requestInit(1)?.method).toBe('PUT')
    expect(JSON.parse(String(requestInit(1)?.body))).toEqual(groupPayload)

    expect(requestUrl(2)).toBe('/api/admin/v1/model-fallbacks/12')
    expect(requestInit(2)?.method).toBe('DELETE')
    expect(clearModelCatalogCache).toHaveBeenCalledTimes(3)
  })

  it('成员添加、启停、排序、恢复价格顺序和移除均更新完整组', async () => {
    await addModelFallbackMember(12, 41, false)
    await setModelFallbackMemberEnabled(12, 41, true)
    await reorderModelFallbackMembers(12, [42, 41])
    await restoreModelFallbackPriceOrder(12)
    await removeModelFallbackMember(12, 41)

    expect(requestUrl(0)).toBe('/api/admin/v1/model-fallbacks/12/members')
    expect(requestInit(0)?.method).toBe('POST')
    expect(JSON.parse(String(requestInit(0)?.body))).toEqual({
      modelId: 41,
      enabled: false,
    })

    expect(requestUrl(1)).toBe('/api/admin/v1/model-fallbacks/12/members/41/enabled')
    expect(requestInit(1)?.method).toBe('PUT')
    expect(JSON.parse(String(requestInit(1)?.body))).toEqual({ enabled: true })

    expect(requestUrl(2)).toBe('/api/admin/v1/model-fallbacks/12/members/order')
    expect(requestInit(2)?.method).toBe('PUT')
    expect(JSON.parse(String(requestInit(2)?.body))).toEqual({
      modelIds: [42, 41],
    })

    expect(requestUrl(3)).toBe('/api/admin/v1/model-fallbacks/12/order/price')
    expect(requestInit(3)?.method).toBe('PUT')

    expect(requestUrl(4)).toBe('/api/admin/v1/model-fallbacks/12/members/41')
    expect(requestInit(4)?.method).toBe('DELETE')
    expect(clearModelCatalogCache).toHaveBeenCalledTimes(5)
  })

  it('写请求失败时不清理仍有效的目录缓存', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse({ message: 'member is ineligible' }, 400))

    await expect(setModelFallbackMemberEnabled(12, 41, true)).rejects.toThrow(
      'member is ineligible',
    )
    expect(clearModelCatalogCache).not.toHaveBeenCalled()
  })

  it('批量启停走专用路径，并把整组快照与 skipped 原样带回', async () => {
    const batchResult: ModelFallbackBatchMemberResult = {
      group: { ...groupResponse, memberCount: 3 },
      requested: 3,
      applied: 1,
      unchanged: 1,
      skipped: [{ modelId: 43, reason: 'upstream is unavailable' }],
    }
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(batchResult))

    const result = await batchSetModelFallbackMemberEnabled(12, [41, 42, 43], false)

    expect(requestUrl(0)).toBe('/api/admin/v1/model-fallbacks/12/members/batch-enabled')
    expect(requestInit(0)?.method).toBe('PUT')
    expect(JSON.parse(String(requestInit(0)?.body))).toEqual({
      modelIds: [41, 42, 43],
      enabled: false,
    })
    // 部分成功不能被吞成「全部成功」或「全部失败」
    expect(result.applied).toBe(1)
    expect(result.unchanged).toBe(1)
    expect(result.skipped).toEqual([{ modelId: 43, reason: 'upstream is unavailable' }])
    expect(result.group.memberCount).toBe(3)
    expect(clearModelCatalogCache).toHaveBeenCalledTimes(1)
  })

  it('批量移除用 POST 携带 id 列表，因为部分网关会丢掉 DELETE 的 body', async () => {
    const batchResult: ModelFallbackBatchMemberResult = {
      group: { ...groupResponse, memberCount: 0 },
      requested: 2,
      applied: 2,
      unchanged: 0,
      skipped: [],
    }
    vi.mocked(fetch).mockResolvedValueOnce(jsonResponse(batchResult))

    const result = await batchRemoveModelFallbackMembers(12, [41, 42])

    expect(requestUrl(0)).toBe('/api/admin/v1/model-fallbacks/12/members/batch-remove')
    expect(requestInit(0)?.method).toBe('POST')
    expect(JSON.parse(String(requestInit(0)?.body))).toEqual({ modelIds: [41, 42] })
    expect(result.applied).toBe(2)
    expect(clearModelCatalogCache).toHaveBeenCalledTimes(1)
  })

  it('批量接口失败时不清理目录缓存', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      jsonResponse({ message: 'modelIds must not be empty' }, 400),
    )

    await expect(batchSetModelFallbackMemberEnabled(12, [], true)).rejects.toThrow(
      'modelIds must not be empty',
    )
    expect(clearModelCatalogCache).not.toHaveBeenCalled()
  })
})
