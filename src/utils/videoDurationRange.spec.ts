import { describe, expect, it } from 'vitest'
import {
  buildVideoDurationRange,
  buildVideoDurationValues,
  getVideoDurationBounds,
  getVideoDurationMode,
  getVideoDurationValues,
} from './videoDurationRange'

describe('getVideoDurationBounds', () => {
  it('uses the extrema of old sparse, unordered declarations', () => {
    expect(getVideoDurationBounds([10, 5, 8, 15, 6])).toEqual({ min: 5, max: 15 })
  })

  it('preserves fixed durations', () => {
    expect(getVideoDurationBounds([8])).toEqual({ min: 8, max: 8 })
  })

  it.each([undefined, null, []])('defaults absent declarations: %j', (durations) => {
    expect(getVideoDurationBounds(durations)).toEqual({ min: 5, max: 10 })
  })

  it('ignores invalid stored values', () => {
    expect(getVideoDurationBounds([NaN, Infinity, 0, -1, 61, 5.5, 4, 12])).toEqual({ min: 4, max: 12 })
  })
})

describe('buildVideoDurationRange', () => {
  it('stores inclusive endpoints without enumerating every second', () => {
    expect(buildVideoDurationRange(5, 15)).toEqual({ ok: true, durations: [5, 15] })
  })

  it('preserves the API limits', () => {
    expect(buildVideoDurationRange(1, 60)).toEqual({ ok: true, durations: [1, 60] })
  })

  it('stores a fixed duration once', () => {
    expect(buildVideoDurationRange(8, 8)).toEqual({ ok: true, durations: [8] })
  })

  it('rejects reversed bounds without silently swapping them', () => {
    expect(buildVideoDurationRange(15, 5)).toEqual({ ok: false, error: '最短时长不能大于最长时长' })
  })

  it.each([[0, 10], [-1, 10], [5, 61], [61, 61], [1, 0]])('rejects out-of-range bounds %j, %j', (min, max) => {
    expect(buildVideoDurationRange(min, max)).toEqual({ ok: false, error: '生成时长必须在 1–60 秒之间' })
  })

  it.each([[undefined, 10], [5, undefined], [null, 10], ['5', 10], [5.5, 10], [5, 10.5], [NaN, 10], [5, Infinity]])(
    'rejects missing or non-integer bounds %j, %j',
    (min, max) => {
      expect(buildVideoDurationRange(min, max)).toEqual({ ok: false, error: '请填写最短和最长时长，且必须为整数秒' })
    },
  )
})

describe('durationMode', () => {
  it('treats an absent mode as a range so old rows keep working', () => {
    expect(getVideoDurationMode(undefined)).toBe('range')
    expect(getVideoDurationMode(null)).toBe('range')
    expect(getVideoDurationMode('')).toBe('range')
    expect(getVideoDurationMode('range')).toBe('range')
    expect(getVideoDurationMode('set')).toBe('set')
  })

  it('expands a range to every legal second, not just the two endpoints', () => {
    expect(getVideoDurationValues([4, 15], 'range')).toEqual([
      4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15,
    ])
  })

  it('keeps set declarations exactly as listed', () => {
    expect(getVideoDurationValues([10, 15], 'set')).toEqual([10, 15])
    expect(getVideoDurationValues([15], 'set')).toEqual([15])
    expect(getVideoDurationValues([30, 15, 15], 'set')).toEqual([15, 30])
  })

  it('expands a single fixed duration to itself', () => {
    expect(getVideoDurationValues([15], 'range')).toEqual([15])
  })
})

describe('buildVideoDurationValues', () => {
  it('sorts and stores the listed seconds', () => {
    expect(buildVideoDurationValues([15, 5, 10])).toEqual({ ok: true, durations: [5, 10, 15] })
  })

  it('rejects duplicates instead of silently collapsing them', () => {
    expect(buildVideoDurationValues([10, 10])).toEqual({ ok: false, error: '时长档位不能重复' })
  })

  it('rejects empty and out-of-range values', () => {
    expect(buildVideoDurationValues([])).toEqual({ ok: false, error: '请至少填写一个可用时长' })
    expect(buildVideoDurationValues([0])).toEqual({ ok: false, error: '时长必须是 1–60 之间的整数秒' })
    expect(buildVideoDurationValues([61])).toEqual({ ok: false, error: '时长必须是 1–60 之间的整数秒' })
    expect(buildVideoDurationValues([5.5])).toEqual({ ok: false, error: '时长必须是 1–60 之间的整数秒' })
  })
})
