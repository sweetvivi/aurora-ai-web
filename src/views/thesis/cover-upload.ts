/**
 * 读取本地封面图
 * ==============
 *
 * 用户在弹窗里选一张学校给的封面（截图或扫描件），这里把它读成 data URL
 * 并量出真实像素尺寸 —— docx 排版需要像素尺寸才能按 A4 等比缩放。
 *
 * 为什么不做成「解析上传的 .docx 取第一页」：那要重写整个 OOXML 版式引擎
 * （分节、域、图文框、页边距），而且学校模板常带文本框与艺术字，
 * 转出来的版面一定和原稿有出入 —— 交上去照样被退回。
 * 图片是「所见即所得」的路子：学生用 Word 打开学校模板、截个图或导出 PDF 再转图，
 * 我们原样贴成整页，不会走样。
 */

import type { CoverImage } from './cover-templates'

/** 单张封面图的上限。A4 300dpi 的 PNG 约 3–8MB，20MB 足够放下扫描件。 */
export const MAX_COVER_BYTES = 20 * 1024 * 1024

/** docx 的 ImageRun 只认这几种位图格式。 */
const ACCEPTED_TYPES = ['image/png', 'image/jpeg']

export interface CoverImageError {
  /** 直接给用户看的文案，不要技术术语 */
  message: string
}

/** 读文件并量尺寸。失败时返回错误文案，不抛异常（调用方要显示提示而不是崩页）。 */
export async function readCoverImage(file: File): Promise<CoverImage | CoverImageError> {
  if (!ACCEPTED_TYPES.includes(file.type)) {
    // Word 文档、PDF、HEIC 都走这里。提示要给出下一步动作，不能只说「格式不对」
    return {
      message: `只支持 PNG 或 JPG 图片。${describeType(file)}请先用 Word 打开模板截图，或把 PDF 另存为图片。`,
    }
  }
  if (file.size > MAX_COVER_BYTES) {
    return {
      message: `图片有 ${(file.size / 1024 / 1024).toFixed(1)}MB，超过 20MB 上限。请压缩后再上传。`,
    }
  }

  let dataUrl: string
  try {
    dataUrl = await readAsDataUrl(file)
  } catch {
    return { message: '读取文件失败，请重试或换一张图片。' }
  }

  let size: { width: number; height: number }
  try {
    size = await measure(dataUrl)
  } catch {
    // 文件头写着 image/png 但内容其实损坏，也会走到这里
    return { message: '这张图片无法解析，可能已损坏。请换一张试试。' }
  }
  if (!size.width || !size.height) {
    return { message: '这张图片的尺寸读不出来，请换一张试试。' }
  }

  return { dataUrl, width: size.width, height: size.height, name: file.name }
}

/** 判断是「结果」还是「错误」。两者都是普通对象，靠 message 字段区分。 */
export function isCoverImageError(value: CoverImage | CoverImageError): value is CoverImageError {
  return typeof (value as CoverImageError).message === 'string'
}

function describeType(file: File): string {
  if (/word|document/.test(file.type) || /\.docx?$/i.test(file.name)) {
    return 'Word 文档不能直接当封面用（会把正文一起贴进去）。'
  }
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    return 'PDF 不能直接当封面用。'
  }
  return ''
}

function readAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

/**
 * 量图片的原始像素尺寸。
 *
 * 用 `createImageBitmap` 而不是 `new Image()`：前者不依赖 DOM 与解码时机，
 * 在测试环境（node）里也更容易打桩，后者要等 onload 且在某些容器里不触发。
 */
async function measure(dataUrl: string): Promise<{ width: number; height: number }> {
  const response = await fetch(dataUrl)
  const blob = await response.blob()
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob)
    const size = { width: bitmap.width, height: bitmap.height }
    bitmap.close?.()
    return size
  }
  // 老环境（部分 Safari 版本）退回 Image
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
    image.onerror = () => reject(new Error('decode failed'))
    image.src = dataUrl
  })
}
