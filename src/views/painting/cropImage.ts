/**
 * 参考图的按比例居中裁剪（纯前端，不过后端）。
 *
 * 这里只解决「比例对不对」——用户要精确裁掉画面某一角，应该去智能修图页的
 * 画布编辑器，那里有选区。绘画页裁的是**输入素材**，不是成品，所以不做拖框。
 *
 * 特意拆成两层：
 * - `centerCropRect` 只负责算矩形，纯数学、可单测；
 * - `cropImageFile` 接受**任意**矩形。
 * 将来要上自由拖框，换掉的只是「怎么算出这个矩形」，裁剪那段一行不用改。
 */
export interface CropRect {
  /** 裁剪框左上角在原图中的横坐标 */
  sx: number
  /** 裁剪框左上角在原图中的纵坐标 */
  sy: number
  /** 裁剪框宽度（像素） */
  sw: number
  /** 裁剪框高度（像素） */
  sh: number
}

/**
 * 在 `width × height` 的图里取一个宽高比为 `targetRatio` 的居中矩形。
 *
 * 结果保证落在原图内且宽高至少 1 像素：比例算出来取整后可能溢出边界，
 * 这里用 `Math.min` 夹住，宁可少裁一个像素也不要产出非法矩形。
 */
export function centerCropRect(width: number, height: number, targetRatio: number): CropRect {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new Error('图片尺寸无效')
  }
  if (!Number.isFinite(targetRatio) || targetRatio <= 0) {
    throw new Error('目标比例无效')
  }

  if (width / height > targetRatio) {
    // 原图更宽：高度顶满，左右各裁一半。
    const sw = Math.min(width, Math.max(1, Math.round(height * targetRatio)))
    return { sx: Math.floor((width - sw) / 2), sy: 0, sw, sh: height }
  }

  // 原图更高：宽度顶满，上下各裁一半。
  const sh = Math.min(height, Math.max(1, Math.round(width / targetRatio)))
  return { sx: 0, sy: Math.floor((height - sh) / 2), sw: width, sh }
}

/** 读出图片原始像素尺寸。 */
async function readImageSize(file: File): Promise<{ width: number; height: number }> {
  const url = URL.createObjectURL(file)
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    // 解码失败的原始报错是英文（"The source image could not be decoded."），
    // 不能直接透给用户。
    throw new Error('图片读取失败，请换一张图片试试')
  } finally {
    URL.revokeObjectURL(url)
  }
  if (!image.naturalWidth || !image.naturalHeight) throw new Error('图片尺寸无效')
  return { width: image.naturalWidth, height: image.naturalHeight }
}

/**
 * 按给定矩形裁剪，重新编码成 `File`。
 *
 * 文件名沿用原图（扩展名和 MIME 是对应的），这样后续上传与展示都不用特殊处理。
 */
export async function cropImageFile(file: File, rect: CropRect): Promise<File> {
  const url = URL.createObjectURL(file)
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch {
    URL.revokeObjectURL(url)
    throw new Error('图片读取失败，请换一张图片试试')
  }
  try {
    const { sx, sy, sw, sh } = rect
    if (sx < 0 || sy < 0 || sw < 1 || sh < 1) throw new Error('裁剪区域无效')
    if (sx + sw > image.naturalWidth || sy + sh > image.naturalHeight) {
      throw new Error('裁剪区域超出图片范围')
    }

    const canvas = document.createElement('canvas')
    canvas.width = sw
    canvas.height = sh
    const context = canvas.getContext('2d')
    if (!context) throw new Error('当前浏览器不支持图片裁剪')
    context.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh)

    const type = file.type || 'image/png'
    const blob = await new Promise<Blob | null>((resolve) => {
      if (type === 'image/png') canvas.toBlob(resolve, type)
      else canvas.toBlob(resolve, type, 0.95)
    })
    if (!blob) throw new Error('裁剪失败，请重试')
    return new File([blob], file.name, { type: blob.type || type })
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** 便捷入口：读尺寸 → 算居中矩形 → 裁剪。 */
export async function cropImageToRatio(file: File, targetRatio: number): Promise<File> {
  const { width, height } = await readImageSize(file)
  const rect = centerCropRect(width, height, targetRatio)
  // 比例本来就对，别白跑一次 canvas 重新编码（会掉画质、也会让文件变大）。
  if (rect.sw === width && rect.sh === height) return file
  return cropImageFile(file, rect)
}
