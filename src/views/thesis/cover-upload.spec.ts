import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * 读取上传的封面图。
 *
 * 这里断言的都不是「函数能跑」，而是**用户会踩到的具体坑**：
 * 拖进来一个 .docx、图片 30MB、文件损坏 —— 每一种都要给出能照着做的一句话，
 * 而不是抛异常让弹窗白屏。
 */
import {
  MAX_COVER_BYTES,
  isCoverImageError,
  readCoverImage,
} from './cover-upload'

/** 1×1 的合法 PNG：只要过了文件头校验，createImageBitmap 才会给出尺寸。 */
const PNG_BYTES = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
)

function makeFile(bytes: Uint8Array, name: string, type: string): File {
  // File/Blob 要 ArrayBuffer 而不是 Uint8Array<ArrayBufferLike>，显式切一刀
  const copy = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(copy).set(bytes)
  return new File([copy], name, { type })
}

/** node 环境没有 FileReader / createImageBitmap，按测试需要打桩。 */
function stubBrowserApis(options: { width?: number; height?: number; failDecode?: boolean } = {}) {
  const { width = 1240, height = 1754, failDecode = false } = options

  vi.stubGlobal(
    'FileReader',
    class {
      result: string | ArrayBuffer | null = null
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      readAsDataURL(file: File) {
        const buffer = file.arrayBuffer()
        buffer.then(async () => {
          const bytes = new Uint8Array(await file.arrayBuffer())
          const base64 = Buffer.from(bytes).toString('base64')
          this.result = `data:${file.type};base64,${base64}`
          this.onload?.()
        })
      }
    },
  )

  vi.stubGlobal('fetch', async (url: string) => ({
    blob: async () => {
      const base64 = String(url).split(',')[1] ?? ''
      return new Blob([Buffer.from(base64, 'base64')])
    },
  }))

  if (failDecode) {
    vi.stubGlobal('createImageBitmap', async () => {
      throw new Error('decode failed')
    })
    return
  }
  vi.stubGlobal('createImageBitmap', async () => ({
    width,
    height,
    close: () => {},
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('readCoverImage', () => {
  it('正常的 PNG 读出 data URL 与真实像素尺寸', async () => {
    stubBrowserApis({ width: 1240, height: 1754 })
    const result = await readCoverImage(makeFile(PNG_BYTES, 'cover.png', 'image/png'))

    expect(isCoverImageError(result)).toBe(false)
    if (isCoverImageError(result)) return
    expect(result.width).toBe(1240)
    expect(result.height).toBe(1754)
    expect(result.name).toBe('cover.png')
    expect(result.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('上传 Word 文档时提示「截图或转图片」，而不是只说格式不对', async () => {
    stubBrowserApis()
    const result = await readCoverImage(
      makeFile(new Uint8Array([1, 2, 3]), '封面模板.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    )
    expect(isCoverImageError(result)).toBe(true)
    if (!isCoverImageError(result)) return
    // 文案必须给出下一步动作：学生手里拿的正是 docx
    expect(result.message).toContain('Word')
    expect(result.message).toContain('截图')
  })

  it('上传 PDF 时说明要另存为图片', async () => {
    stubBrowserApis()
    const result = await readCoverImage(makeFile(new Uint8Array([1, 2, 3]), 'cover.pdf', 'application/pdf'))
    expect(isCoverImageError(result)).toBe(true)
    if (!isCoverImageError(result)) return
    expect(result.message).toContain('PDF')
  })

  it('超过 20MB 直接拒绝，并报出实际大小', async () => {
    stubBrowserApis()
    const big = new File([new Uint8Array(1)], 'huge.png', { type: 'image/png' })
    // 不真的分配 20MB，改 size 即可（只读属性用 defineProperty 覆盖）
    Object.defineProperty(big, 'size', { value: MAX_COVER_BYTES + 1024 * 1024 })
    const result = await readCoverImage(big)
    expect(isCoverImageError(result)).toBe(true)
    if (!isCoverImageError(result)) return
    expect(result.message).toContain('20MB')
    expect(result.message).toMatch(/\d+\.\d+MB/)
  })

  it('文件头写着 image/png 但内容损坏时报「无法解析」，不是白屏', async () => {
    stubBrowserApis({ failDecode: true })
    const result = await readCoverImage(makeFile(PNG_BYTES, 'broken.png', 'image/png'))
    expect(isCoverImageError(result)).toBe(true)
    if (!isCoverImageError(result)) return
    expect(result.message).toContain('无法解析')
  })
})
