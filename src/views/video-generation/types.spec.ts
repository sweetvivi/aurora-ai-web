import { describe, expect, it } from 'vitest'
import type { VideoTask } from '@/api/video'
import {
  durationLabel,
  normalizeResolution,
  resolutionLabel,
  resolveCardModelLabel,
  resolveSupportedOption,
  toCardItem,
} from './types'

describe('resolveSupportedOption', () => {
  it('selects the first supported value when the current default is unsupported', () => {
    expect(resolveSupportedOption(5, [6], [5, 10])).toBe(6)
  })

  it('keeps the current value when the model supports it', () => {
    expect(resolveSupportedOption(10, [5, 10], [5, 10])).toBe(10)
  })

  it('uses fallback options when the model has no declared options', () => {
    expect(resolveSupportedOption(5, [], [5, 10])).toBe(5)
  })
})

describe('resolution / duration labels', () => {
  it('maps API values to HTML display labels', () => {
    expect(resolutionLabel('720p')).toBe('720p HD')
    expect(resolutionLabel('1080p')).toBe('1080p Full HD')
    expect(resolutionLabel('2160p')).toBe('4K Ultra HD')
    expect(durationLabel(5)).toBe('5 秒')
    expect(durationLabel(10)).toBe('10 秒 · 耗算力更高')
  })

  it('normalizes HTML 4K to API 2160p', () => {
    expect(normalizeResolution('4K')).toBe('2160p')
    expect(normalizeResolution('1080p')).toBe('1080p')
  })
})

describe('resolveCardModelLabel / toCardItem (BUG-1 / BUG-3)', () => {
  it('prefers an existing friendly label over catalog or key', () => {
    expect(
      resolveCardModelLabel({
        modelKey: 'seedance-2',
        catalogName: 'Seedance 2',
        preferred: '已展示名',
      }),
    ).toBe('已展示名')
  })

  it('falls back to catalog name then model key', () => {
    expect(
      resolveCardModelLabel({ modelKey: 'seedance-2', catalogName: 'Seedance 2' }),
    ).toBe('Seedance 2')
    expect(resolveCardModelLabel({ modelKey: 'seedance-2' })).toBe('seedance-2')
  })

  it('keeps modelKey / mode / reference ids for retry restore', () => {
    const task: VideoTask = {
      taskId: 'vt_1',
      status: 'failed',
      progress: 0,
      model: 'grok-imagine-video',
      prompt: '猫走路',
      mode: 'image2video',
      aspectRatio: '9:16',
      resolution: '720p',
      duration: 6,
      referenceFileId: 11,
      referenceUrl: '/api/v1/files/11/content',
      lastFrameFileId: null,
      errorMessage: '失败',
      createdAt: '2026-11-04T00:00:00',
    }
    const card = toCardItem(task, 'Grok Video')
    expect(card.modelKey).toBe('grok-imagine-video')
    expect(card.modelLabel).toBe('Grok Video')
    expect(card.mode).toBe('image2video')
    expect(card.aspectRatio).toBe('9:16')
    expect(card.resolution).toBe('720p')
    expect(card.duration).toBe(6)
    expect(card.referenceFileId).toBe(11)
    expect(card.referenceUrl).toContain('/files/11/content')
    expect(card.referenceFileIds).toEqual([])
    expect(card.canRetry).toBe(true)
  })

  it('keeps multi reference ids for reference2video retry', () => {
    const task: VideoTask = {
      taskId: 'vt_2',
      status: 'failed',
      progress: 0,
      model: 'grok-imagine-video',
      prompt: '角色走入画面',
      mode: 'reference2video',
      aspectRatio: '16:9',
      resolution: '720p',
      duration: 8,
      referenceFileIds: [21, 22],
      referenceUrls: ['/api/v1/files/21/content', '/api/v1/files/22/content'],
      errorMessage: '失败',
      createdAt: '2026-11-05T00:00:00',
    }
    const card = toCardItem(task, 'Grok Video')
    expect(card.mode).toBe('reference2video')
    expect(card.referenceFileIds).toEqual([21, 22])
    expect(card.referenceUrls[0]).toContain('/files/21/content')
    expect(card.referenceUrls[1]).toContain('/files/22/content')
  })
})
