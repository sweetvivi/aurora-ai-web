export interface StretchSize {
  width: number
  height: number
}

export interface StretchPoint {
  x: number
  y: number
}

export interface StretchRect extends StretchPoint {
  w: number
  h: number
}

export interface StretchSavePayload {
  image: Blob
  mask: Blob
  width: number
  height: number
}

export interface StretchPreset extends StretchSize {
  key: string
  label: string
}

export const OUTPAINT_SIZE_MULTIPLE = 16
export const MIN_OUTPAINT_SIDE = 64
export const MAX_OUTPAINT_WIDTH = 3840
export const MAX_OUTPAINT_HEIGHT = 2160

export const STRETCH_PRESETS: readonly StretchPreset[] = [
  { key: '1:1', label: '1:1', width: 1024, height: 1024 },
  { key: '4:3', label: '4:3', width: 1360, height: 1024 },
  { key: '3:4', label: '3:4', width: 1024, height: 1360 },
  { key: '16:9', label: '16:9', width: 1824, height: 1024 },
  { key: '9:16', label: '9:16', width: 1024, height: 1824 },
]

interface StretchPlacementInput {
  natural: StretchSize
  target: StretchSize
  zoom: number
  anchor: string
  offset: StretchPoint
}

function snapSide(value: number, max: number) {
  const finiteValue = Number.isFinite(value) ? value : MIN_OUTPAINT_SIDE
  const clamped = Math.max(MIN_OUTPAINT_SIDE, Math.min(max, finiteValue))
  return Math.round(clamped / OUTPAINT_SIZE_MULTIPLE) * OUTPAINT_SIZE_MULTIPLE
}

/**
 * gpt-image-2 only accepts dimensions divisible by 16. Keeping the submitted size
 * identical to the exported canvas also prevents the gateway from silently snapping
 * it to another aspect ratio and shifting the protected image.
 */
export function snapStretchSize(size: StretchSize): StretchSize {
  let width = snapSide(size.width, MAX_OUTPAINT_WIDTH)
  let height = snapSide(size.height, MAX_OUTPAINT_HEIGHT)

  if (width > height * 3) {
    width = Math.round((height * 3) / OUTPAINT_SIZE_MULTIPLE) * OUTPAINT_SIZE_MULTIPLE
  } else if (height > width * 3) {
    height = Math.round((width * 3) / OUTPAINT_SIZE_MULTIPLE) * OUTPAINT_SIZE_MULTIPLE
  }

  return { width, height }
}

/**
 * 扩图源图和蒙版必须共用同一个整数矩形。小数坐标会让 Canvas 在边缘做
 * 亚像素插值，保护区和模型补画区之间就会出现一条白色或灰色接缝。
 */
export function computeStretchPlacement({
  natural,
  target,
  zoom,
  anchor,
  offset,
}: StretchPlacementInput): StretchRect {
  const safeNaturalWidth = Math.max(1, natural.width)
  const safeNaturalHeight = Math.max(1, natural.height)
  const fit = Math.min(target.width / safeNaturalWidth, target.height / safeNaturalHeight)
  const w = safeNaturalWidth * fit * zoom
  const h = safeNaturalHeight * fit * zoom
  let x = 0
  let y = 0
  if (anchor.includes('right')) x = target.width - w
  else if (!anchor.includes('left')) x = (target.width - w) / 2
  if (anchor.includes('bottom')) y = target.height - h
  else if (!anchor.includes('top')) y = (target.height - h) / 2

  return {
    x: Math.round(x + offset.x),
    y: Math.round(y + offset.y),
    w: Math.max(1, Math.round(w)),
    h: Math.max(1, Math.round(h)),
  }
}

/**
 * Outpainting input uses a literal binary canvas: opaque black means "missing
 * pixels to generate" and the original rectangle is the untouched reference.
 * The mask uses the same rectangle in white, so image and mask cannot drift apart.
 */
export function drawOutpaintSource(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  box: StretchRect,
  target: StretchSize,
) {
  ctx.save()
  ctx.fillStyle = '#000000'
  ctx.fillRect(0, 0, target.width, target.height)
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, box.x, box.y, box.w, box.h)
  ctx.restore()
}

/**
 * 蒙版中的白色区域是原图保护区的完整边界。保护区域不能向内缩进，否则模型
 * 会重绘原图边缘，人物、草地等细节容易被移动后产生重复条带和错位接缝。
 */
export function computeOutpaintMaskRect(box: StretchRect, target: StretchSize): StretchRect {
  const left = Math.max(0, box.x)
  const top = Math.max(0, box.y)
  const right = Math.min(target.width, box.x + box.w)
  const bottom = Math.min(target.height, box.y + box.h)
  if (right <= left || bottom <= top) {
    return { x: left, y: top, w: 0, h: 0 }
  }

  return {
    x: left,
    y: top,
    w: right - left,
    h: bottom - top,
  }
}
