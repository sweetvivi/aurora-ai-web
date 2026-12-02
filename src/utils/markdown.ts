import { marked, Renderer } from 'marked'
import DOMPurify from 'dompurify'

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** 轻量语法着色（避免额外依赖）；按 token 切分，不嵌套冲突 */
function highlightCode(src: string, lang: string): string {
  const escaped = escapeHtml(src)
  const l = lang.toLowerCase()
  const isJs =
    /^(javascript|js|typescript|ts|jsx|tsx|java|go|golang|c|cpp|csharp|cs|kotlin|swift|rust|php)$/.test(
      l,
    )
  const isPy = /^(python|py)$/.test(l)
  const isSql = l === 'sql'
  const isShell = /^(bash|shell|sh|zsh|powershell|ps1)$/.test(l)
  const isJson = /^(json|yaml|yml)$/.test(l)

  let keywords = ''
  if (isJs) {
    keywords =
      'break|case|catch|class|const|continue|debugger|default|delete|do|else|enum|export|extends|false|finally|for|function|if|import|in|instanceof|let|new|null|return|static|super|switch|this|throw|true|try|typeof|undefined|var|void|while|with|yield|async|await|of|interface|type|package|public|private|protected|implements|struct|map|chan|func|defer|go|range|select'
  } else if (isPy) {
    keywords =
      'False|None|True|and|as|assert|async|await|break|class|continue|def|del|elif|else|except|finally|for|from|global|if|import|in|is|lambda|nonlocal|not|or|pass|raise|return|try|while|with|yield'
  } else if (isSql) {
    keywords =
      'SELECT|FROM|WHERE|AND|OR|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|TABLE|INDEX|JOIN|LEFT|RIGHT|INNER|OUTER|ON|AS|ORDER|BY|GROUP|HAVING|LIMIT|OFFSET|DISTINCT|NULL|NOT|IN|LIKE|BETWEEN|ASC|DESC|PRIMARY|KEY|FOREIGN|REFERENCES|ALTER|DROP|UNION|ALL|CASE|WHEN|THEN|ELSE|END'
  } else if (isShell) {
    keywords =
      'if|then|else|elif|fi|for|while|do|done|case|esac|function|return|in|export|local|readonly|unset|shift|echo|cd|ls|rm|cp|mv|mkdir|cat|grep|sed|awk|sudo|apt|npm|yarn|git|docker'
  } else if (!isJson && !l) {
    return escaped
  }

  const parts: string[] = []
  const re =
    /(`(?:\\.|[^`])*`|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(\/\/[^\n]*|#[^\n]*|\/\*[\s\S]*?\*\/)|(\b\d+(?:\.\d+)?\b)/g
  let last = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(escaped))) {
    if (m.index > last) parts.push(colorKeywords(escaped.slice(last, m.index), keywords))
    if (m[1]) parts.push(`<span class="tok-str">${m[1]}</span>`)
    else if (m[2]) parts.push(`<span class="tok-cmt">${m[2]}</span>`)
    else if (m[3]) parts.push(`<span class="tok-num">${m[3]}</span>`)
    last = m.index + m[0].length
  }
  if (last < escaped.length) parts.push(colorKeywords(escaped.slice(last), keywords))
  return parts.join('')
}

function colorKeywords(chunk: string, keywords: string): string {
  if (!keywords) return chunk
  const re = new RegExp(`\\b(?:${keywords})\\b`, 'gi')
  return chunk.replace(re, (k) => `<span class="tok-kw">${k}</span>`)
}

/**
 * 将 TeX 定界符 \(...\) / \[...\] 转为 $...$ / $$...$$。
 * 否则 CommonMark 会把 \( 当成转义，渲染成 ( ，公式整段失效。
 * 代码块 / 行内代码内不转换。
 *
 * 块级公式两侧补空行，避免在 breaks:true 下被并入同一段落导致 $$ 无法识别。
 */
export function normalizeTexDelimiters(src: string): string {
  const slots: string[] = []
  const park = (s: string) => {
    slots.push(s)
    return `\0MD${slots.length - 1}\0`
  }

  let s = src
    .replace(/```[\s\S]*?```/g, (m) => park(m))
    .replace(/`[^`\n]+`/g, (m) => park(m))

  // 块级 \[...\]（可多行）→ 独立 $$ 块
  s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, tex: string) => `\n\n$$\n${tex.trim()}\n$$\n\n`)
  // 行内 \(...\)
  s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, tex: string) => `$${tex.trim()}$`)
  // 已有 $$...$$ 若夹在正文中，同样拆成独立块
  s = s.replace(/(?:^|\n)\$\$\n([\s\S]+?)\n\$\$(?=\n|$)/g, (_m, tex: string) => `\n\n$$\n${String(tex).trim()}\n$$\n\n`)

  return s
    .replace(/\0MD(\d+)\0/g, (_m, i: string) => slots[Number(i)] ?? '')
    .replace(/\n{3,}/g, '\n\n')
}

const renderer = new Renderer()

/** 平台附件需 Bearer，普通 <a href> 打不开；下载走聊内文件卡。 */
function isProtectedFileHref(href: string | null | undefined): boolean {
  if (!href) return false
  return /\/(?:api\/v1\/)?files\/\d+\/content\/?/i.test(href)
}

const defaultLink = renderer.link.bind(renderer)
renderer.link = function (token) {
  if (isProtectedFileHref(token.href)) {
    return this.parser.parseInline(token.tokens)
  }
  return defaultLink(token)
}

renderer.code = function ({ text, lang }: { text: string; lang?: string }) {
  const rawLang = (lang || '').trim().split(/\s+/)[0] || ''
  const label = escapeHtml(rawLang || 'text')
  const highlighted = highlightCode(text, rawLang)
  // 原文放 data-code，复制时不依赖高亮 DOM 的 textContent（更稳）
  const dataCode = escapeHtml(encodeURIComponent(text))
  return (
    `<div class="md-code-block">` +
    `<div class="md-code-bar">` +
    `<span class="md-code-lang">${label}</span>` +
    `<button type="button" class="md-code-copy" aria-label="复制代码" data-code="${dataCode}">复制</button>` +
    `</div>` +
    `<pre><code class="language-${escapeHtml(rawLang || 'text')}">${highlighted}</code></pre>` +
    `</div>`
  )
}

marked.setOptions({
  gfm: true,
  breaks: true,
  renderer,
})

/** KaTeX HTML 输出可能带 svg；复制按钮仍需 button */
const PURIFY = {
  USE_PROFILES: { html: true } as const,
  ADD_TAGS: ['button', 'svg', 'path', 'line', 'rect', 'use'],
  ADD_ATTR: [
    'type',
    'aria-label',
    'aria-hidden',
    'class',
    'style',
    'data-code',
    'viewBox',
    'xmlns',
    'd',
    'width',
    'height',
    'preserveAspectRatio',
    'fill',
    'stroke',
    'stroke-width',
    'x',
    'y',
    'x1',
    'y1',
    'x2',
    'y2',
  ],
  ALLOW_DATA_ATTR: true,
}

const RENDER_CACHE_MAX = 256
const renderCache = new Map<string, string>()

let katexReady = false
let katexLoading: Promise<void> | null = null

/** 粗判是否含数学定界符（误报只是多拉一次 KaTeX，可接受） */
export function needsKatex(src: string): boolean {
  return /\$|\\\(|\\\[/.test(src)
}

export function isKatexReady(): boolean {
  return katexReady
}

/** 首次遇到公式时动态加载 KaTeX（css + marked 扩展）；无公式用户永不下载 */
export function ensureKatex(): Promise<void> {
  if (katexReady) return Promise.resolve()
  if (!katexLoading) {
    katexLoading = (async () => {
      const [{ default: markedKatex }] = await Promise.all([
        import('marked-katex-extension'),
        import('katex/dist/katex.min.css'),
      ])
      marked.use(
        markedKatex({
          throwOnError: false,
          nonStandard: true,
          output: 'html',
        }),
      )
      katexReady = true
    })().catch((err) => {
      katexLoading = null
      throw err
    })
  }
  return katexLoading
}

function cacheSet(key: string, value: string): void {
  if (renderCache.size >= RENDER_CACHE_MAX) {
    const oldest = renderCache.keys().next().value
    if (oldest !== undefined) renderCache.delete(oldest)
  }
  renderCache.set(key, value)
}

/** 将 Markdown 转为安全 HTML（供助手气泡渲染，含数学公式） */
export function renderMarkdown(src: string): string {
  if (!src) return ''
  const hit = renderCache.get(src)
  if (hit !== undefined) return hit

  const math = needsKatex(src)
  if (math && !katexReady) {
    void ensureKatex()
  }

  const prepared = normalizeTexDelimiters(src)
  const html = marked.parse(prepared, { async: false }) as string
  const result = DOMPurify.sanitize(html, PURIFY)

  // 公式尚未加载 KaTeX 时不入缓存，加载完成后由调用方重渲
  if (!math || katexReady) {
    cacheSet(src, result)
  }
  return result
}
