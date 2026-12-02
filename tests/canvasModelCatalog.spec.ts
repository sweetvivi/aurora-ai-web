import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { apiJson } = vi.hoisted(() => ({ apiJson: vi.fn() }))
vi.mock('../twitcanva/src/services/apiClient', () => ({ apiJson }))

import {
  clearCanvasModelCatalogCache,
  getCanvasModelCatalog,
} from '../twitcanva/src/services/modelCatalogService'

let durations: number[]
let failVideo: boolean

beforeEach(() => {
  clearCanvasModelCatalogCache()
  durations = [5, 15]
  failVideo = false
  apiJson.mockReset()
  apiJson.mockImplementation(async (url: string) => {
    if (url.includes('type=VIDEO')) {
      if (failVideo) throw new Error('video catalog unavailable')
      return { models: [{ modelKey: 'demo-video', capabilities: { durations } }] }
    }
    return { models: [{ modelKey: 'demo-image' }] }
  })
})

afterEach(() => {
  clearCanvasModelCatalogCache()
  vi.restoreAllMocks()
})

describe('canvas model duration configuration refresh', () => {
  it('loads backend duration bounds and refreshes them even after a successful load', async () => {
    const initial = await getCanvasModelCatalog()
    expect(initial.videoModels[0]?.durations).toEqual([5, 15])
    durations = [3, 12]
    expect((await getCanvasModelCatalog()).videoModels[0]?.durations).toEqual([5, 15])
    expect(apiJson).toHaveBeenCalledTimes(2)

    const [first, second] = await Promise.all([
      getCanvasModelCatalog(true),
      getCanvasModelCatalog(true),
    ])
    expect(first).toBe(second)
    expect(first.videoModels[0]?.durations).toEqual([3, 12])
    expect(apiJson).toHaveBeenCalledTimes(4)
  })

  it('preserves a fixed duration declaration', async () => {
    durations = [8]
    expect((await getCanvasModelCatalog()).videoModels[0]?.durations).toEqual([8])
  })

  it('does not permanently cache fallback video durations after a partial failure', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    failVideo = true
    const fallback = await getCanvasModelCatalog()
    expect(fallback.imageFromApi).toBe(true)
    expect(fallback.videoFromApi).toBe(false)

    failVideo = false
    const refreshed = await getCanvasModelCatalog(true)
    expect(refreshed.videoFromApi).toBe(true)
    expect(refreshed.videoModels[0]?.durations).toEqual([5, 15])
    expect(apiJson).toHaveBeenCalledTimes(4)
  })
})
