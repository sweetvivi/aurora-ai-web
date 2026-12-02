import { beforeAll, describe, expect, it, vi } from 'vitest'

// Node 环境没有 window，DOMPurify 无 sanitize；此处只验证 Markdown→KaTeX 链路
vi.mock('dompurify', () => ({
  default: { sanitize: (html: string) => html },
}))

import {
  ensureKatex,
  normalizeTexDelimiters,
  renderMarkdown,
} from './markdown'

describe('normalizeTexDelimiters', () => {
  it('把 \\( \\) 转成 $ $', () => {
    expect(normalizeTexDelimiters('面积 \\( \\pi r^2 \\) 公式')).toBe('面积 $\\pi r^2$ 公式')
  })

  it('把 \\[ \\] 转成独立 $$ 块', () => {
    expect(normalizeTexDelimiters('块级\n\\[\nE = mc^2\n\\]\n完')).toBe(
      '块级\n\n$$\nE = mc^2\n$$\n\n完',
    )
  })

  it('不改动代码块里的定界符', () => {
    const src = '见 `\\(x\\)` 与\n```tex\n\\(y\\)\n```'
    expect(normalizeTexDelimiters(src)).toBe(src)
  })
})

describe('renderMarkdown 数学公式', () => {
  beforeAll(async () => {
    await ensureKatex()
  })

  it('渲染 $...$ 行内公式为 katex', () => {
    const html = renderMarkdown('公式 $x^2+1$ 结束')
    expect(html).toContain('class="katex"')
    expect(html).toContain('x')
    expect(html).not.toContain('$x^2')
  })

  it('渲染 \\( \\) 行内公式（经定界符归一化）', () => {
    const html = renderMarkdown('积分 \\( \\int_0^1 x\\,dx \\) 值')
    expect(html).toContain('class="katex"')
    // 不应再被 Markdown 剥成裸 ( \int
    expect(html).not.toMatch(/\( \\int/)
  })

  it('渲染 \\[ \\] 块级公式', () => {
    const html = renderMarkdown('牛顿\n\\[\n\\int_a^b f(x)\\,dx = F(b)-F(a)\n\\]\n完')
    expect(html).toContain('class="katex"')
    expect(html).toContain('katex-display')
  })

  it('渲染 $$ 块级公式', () => {
    const html = renderMarkdown('$$\n\\sin^2 x + \\cos^2 x = 1\n$$')
    expect(html).toContain('class="katex"')
  })

  it('未闭合定界符不抛错', () => {
    expect(() => renderMarkdown('流式半截 \\( \\ln')).not.toThrow()
    expect(() => renderMarkdown('半截 $ \\frac{a')).not.toThrow()
  })

  it('代码块带 data-code 供一键复制', () => {
    const html = renderMarkdown('```js\nconst x = 1\n```')
    expect(html).toContain('md-code-copy')
    expect(html).toContain('data-code=')
    const m = html.match(/data-code="([^"]*)"/)
    expect(m?.[1]).toBeTruthy()
    expect(decodeURIComponent(m![1]!)).toContain('const x = 1')
  })

  it('受保护附件链接降级为纯文本（避免假下载链）', () => {
    const html = renderMarkdown(
      '[点击下载工资表](/api/v1/files/42/content)',
    )
    expect(html).toContain('点击下载工资表')
    expect(html).not.toContain('<a ')
    expect(html).not.toContain('/api/v1/files/42/content')
  })

  it('普通外链仍渲染为 a 标签', () => {
    const html = renderMarkdown('[官网](https://example.com)')
    expect(html).toContain('<a href="https://example.com"')
    expect(html).toContain('官网')
  })

  it('相同内容第二次命中缓存', () => {
    const src = '缓存探针 **bold**'
    const a = renderMarkdown(src)
    const b = renderMarkdown(src)
    expect(a).toBe(b)
    expect(a).toContain('<strong>bold</strong>')
  })
})
