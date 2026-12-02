import { describe, expect, it } from 'vitest'
import { centerCropRect } from './cropImage'

describe('centerCropRect', () => {
  it('crops the sides of a wide image for a square target', () => {
    expect(centerCropRect(1920, 1080, 1)).toEqual({ sx: 420, sy: 0, sw: 1080, sh: 1080 })
  })

  it('crops the top and bottom of a tall image for a square target', () => {
    expect(centerCropRect(1080, 1920, 1)).toEqual({ sx: 0, sy: 420, sw: 1080, sh: 1080 })
  })

  it('leaves an image that already matches the ratio untouched', () => {
    expect(centerCropRect(1600, 900, 16 / 9)).toEqual({ sx: 0, sy: 0, sw: 1600, sh: 900 })
  })

  it('handles a widescreen target on a square image', () => {
    // 1024x1024 裁成 16:9：宽度顶满，上下各去掉一截
    const rect = centerCropRect(1024, 1024, 16 / 9)
    expect(rect).toEqual({ sx: 0, sy: 224, sw: 1024, sh: 576 })
  })

  it('always stays inside the source image', () => {
    // 极端比例也必须在框内，否则 drawImage 会画出空白边
    const cases: Array<[number, number, number]> = [
      [1, 1, 100],
      [1, 1, 0.01],
      [4000, 3, 3 / 2],
      [7, 5000, 16 / 9],
      [1920, 1080, 1.7777777],
    ]
    for (const [width, height, ratio] of cases) {
      const rect = centerCropRect(width, height, ratio)
      expect(rect.sx).toBeGreaterThanOrEqual(0)
      expect(rect.sy).toBeGreaterThanOrEqual(0)
      expect(rect.sx + rect.sw).toBeLessThanOrEqual(width)
      expect(rect.sy + rect.sh).toBeLessThanOrEqual(height)
      expect(rect.sw).toBeGreaterThanOrEqual(1)
      expect(rect.sh).toBeGreaterThanOrEqual(1)
    }
  })

  it('produces the requested ratio within rounding error', () => {
    for (const ratio of [1, 3 / 2, 16 / 9, 2 / 3, 4 / 3]) {
      const rect = centerCropRect(1001, 743, ratio)
      expect(rect.sw / rect.sh).toBeCloseTo(ratio, 1)
    }
  })

  it('rejects invalid input instead of returning a broken rect', () => {
    expect(() => centerCropRect(0, 100, 1)).toThrow('图片尺寸无效')
    expect(() => centerCropRect(100, -1, 1)).toThrow('图片尺寸无效')
    expect(() => centerCropRect(Number.NaN, 100, 1)).toThrow('图片尺寸无效')
    expect(() => centerCropRect(100, 100, 0)).toThrow('目标比例无效')
    expect(() => centerCropRect(100, 100, Number.NaN)).toThrow('目标比例无效')
  })
})
