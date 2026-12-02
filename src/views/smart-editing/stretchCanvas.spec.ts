import { describe, expect, it, vi } from 'vitest'
import {
  MAX_OUTPAINT_HEIGHT,
  MAX_OUTPAINT_WIDTH,
  OUTPAINT_SIZE_MULTIPLE,
  STRETCH_PRESETS,
  computeOutpaintMaskRect,
  computeStretchPlacement,
  drawOutpaintSource,
  snapStretchSize,
  type StretchRect,
} from './stretchCanvas'

describe('snapStretchSize', () => {
  it('uses dimensions accepted by the image editing API', () => {
    expect(snapStretchSize({ width: 1365, height: 1024 })).toEqual({
      width: 1360,
      height: 1024,
    })
  })

  it('keeps every preset within the API size constraints', () => {
    for (const preset of STRETCH_PRESETS) {
      expect(preset.width % OUTPAINT_SIZE_MULTIPLE).toBe(0)
      expect(preset.height % OUTPAINT_SIZE_MULTIPLE).toBe(0)
      expect(preset.width).toBeLessThanOrEqual(MAX_OUTPAINT_WIDTH)
      expect(preset.height).toBeLessThanOrEqual(MAX_OUTPAINT_HEIGHT)
      expect(preset.width).toBeLessThanOrEqual(preset.height * 3)
      expect(preset.height).toBeLessThanOrEqual(preset.width * 3)
    }
  })

  it('clamps invalid bounds and aspect ratios to divisible dimensions', () => {
    expect(snapStretchSize({ width: 4096, height: 64 })).toEqual({
      width: 192,
      height: 64,
    })
    expect(snapStretchSize({ width: 1024, height: 4096 })).toEqual({
      width: 1024,
      height: 2160,
    })
  })
})

describe('computeStretchPlacement', () => {
  it('aligns the image and mask to the same integer pixel rectangle', () => {
    const box = computeStretchPlacement({
      natural: { width: 403, height: 777 },
      target: { width: 1360, height: 1024 },
      zoom: 0.93,
      anchor: 'center',
      offset: { x: 17.6, y: -9.4 },
    })

    expect(Number.isInteger(box.x)).toBe(true)
    expect(Number.isInteger(box.y)).toBe(true)
    expect(Number.isInteger(box.w)).toBe(true)
    expect(Number.isInteger(box.h)).toBe(true)
    expect(box.w).toBeGreaterThan(0)
    expect(box.h).toBeGreaterThan(0)
  })

  it('keeps the rounded placement centered within half a pixel', () => {
    const box = computeStretchPlacement({
      natural: { width: 999, height: 997 },
      target: { width: 1600, height: 913 },
      zoom: 0.87,
      anchor: 'center',
      offset: { x: 0, y: 0 },
    })

    expect(Math.abs(box.x + box.w / 2 - 800)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(box.y + box.h / 2 - 456.5)).toBeLessThanOrEqual(0.5)
  })
})

describe('drawOutpaintSource', () => {
  it('places the original on a literal black missing-pixel canvas', () => {
    const drawImage = vi.fn()
    const fillRect = vi.fn()
    const fillStyles: string[] = []
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      drawImage,
      fillRect,
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      get fillStyle() {
        return fillStyles.at(-1) ?? '#000000'
      },
      set fillStyle(value: string) {
        fillStyles.push(value)
      },
    } as unknown as CanvasRenderingContext2D
    const box: StretchRect = { x: 20, y: 10, w: 60, h: 80 }

    drawOutpaintSource(ctx, {} as CanvasImageSource, box, {
      width: 100,
      height: 100,
    })

    expect(fillStyles).toContain('#000000')
    expect(fillRect).toHaveBeenCalledOnce()
    expect(fillRect).toHaveBeenCalledWith(0, 0, 100, 100)
    expect(drawImage).toHaveBeenCalledOnce()
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), box.x, box.y, box.w, box.h)
  })
})

describe('computeOutpaintMaskRect', () => {
  it('protects the complete original image rectangle without an inset', () => {
    const box: StretchRect = { x: 100, y: 80, w: 800, h: 600 }
    const mask = computeOutpaintMaskRect(box, { width: 1400, height: 1000 })

    expect(mask).toEqual(box)
  })

  it('uses the exact centered rectangle for the 4:3 outpainting preset', () => {
    const box = computeStretchPlacement({
      natural: { width: 1024, height: 1024 },
      target: { width: 1360, height: 1024 },
      zoom: 1,
      anchor: 'center',
      offset: { x: 0, y: 0 },
    })

    expect(computeOutpaintMaskRect(box, { width: 1360, height: 1024 })).toEqual({
      x: 168,
      y: 0,
      w: 1024,
      h: 1024,
    })
  })

  it('clips the protected rectangle to the target canvas without shifting its edges', () => {
    const mask = computeOutpaintMaskRect(
      { x: -50, y: -30, w: 500, h: 400 },
      { width: 1000, height: 800 },
    )

    expect(mask).toEqual({ x: 0, y: 0, w: 450, h: 370 })
  })
})
