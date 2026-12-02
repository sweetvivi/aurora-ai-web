/**
 * 把 `toUserFacingError(err, '删除失败')` 迁移为 `toUserMessage(err, 'delete')`。
 *
 * 只替换「scene 语义与原文案完全一致」的调用点：
 *   生成 / 加载 / 保存 / 删除 / 上传 / 下载 / 导出 / 登录 / 支付
 * 管理端的细分动作（复制 / 恢复 / 切换 / 同步 / 成员变更…）保持原样——
 * 那些按钮在表格行内，文案是唯一的上下文线索，泛化成「保存失败」会让用户不知道哪步失败。
 *
 * 用法：
 *   node scripts/migrate-error-scene.cjs          # dry-run
 *   node scripts/migrate-error-scene.cjs --write  # 落盘
 */
const fs = require('fs')
const path = require('path')

const ROOT = process.cwd()
const SRC = path.join(ROOT, 'src')
const WRITE = process.argv.includes('--write')

/** 文案里出现这些核心词，才认为 scene 语义与原文案一致。 */
const RULES = [
  { scene: 'delete', re: /删除|移除/ },
  { scene: 'upload', re: /上传/ },
  { scene: 'download', re: /下载/ },
  { scene: 'export', re: /导出/ },
  { scene: 'auth', re: /登录|注册|验证码|密码/ },
  { scene: 'payment', re: /支付|充值|兑换/ },
  { scene: 'generate', re: /生成|生图|出图|绘制|绘图|绘画|视频|抠图|消除|处理|渲染/ },
  { scene: 'load', re: /加载|获取|读取|拉取|查询|请求|打开/ },
  { scene: 'save', re: /保存|更新|修改/ },
]

function sceneOf(text) {
  for (const rule of RULES) if (rule.re.test(text)) return rule.scene
  return null
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue
      walk(p, out)
    } else if (/\.(ts|vue)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) {
      out.push(p)
    }
  }
  return out
}

function findClose(src, open) {
  let depth = 0
  let quote = null
  for (let i = open; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '(') depth++
    else if (c === ')') {
      depth--
      if (depth === 0) return i
    }
  }
  return -1
}

function splitArgs(inner) {
  const args = []
  let depth = 0
  let quote = null
  let cur = ''
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]
    if (quote) {
      cur += c
      if (c === '\\') cur += inner[++i]
      else if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') {
      quote = c
      cur += c
    } else if (c === '(' || c === '[' || c === '{') {
      depth++
      cur += c
    } else if (c === ')' || c === ']' || c === '}') {
      depth--
      cur += c
    } else if (c === ',' && depth === 0) {
      args.push(cur.trim())
      cur = ''
    } else cur += c
  }
  if (cur.trim()) args.push(cur.trim())
  return args
}

const MARKER = 'toUserFacingError('
let changedFiles = 0
let changedCalls = 0
const skipped = []

for (const file of walk(SRC)) {
  const original = fs.readFileSync(file, 'utf8')
  let src = original
  const edits = []
  let idx = 0
  while ((idx = src.indexOf(MARKER, idx)) >= 0) {
    const open = idx + MARKER.length - 1
    const close = findClose(src, open)
    if (close < 0) break
    const args = splitArgs(src.slice(open + 1, close))
    idx = close + 1

    if (args.length < 2) continue
    const second = args.slice(1).join(', ')
    if (!/^(['"`]).*\1$/s.test(second)) {
      skipped.push(`${path.relative(ROOT, file)}: ${second.slice(0, 30)}（非字面量）`)
      continue
    }
    const text = second.slice(1, -1)
    const scene = sceneOf(text)
    if (!scene) {
      skipped.push(`${path.relative(ROOT, file)}: ${text}`)
      continue
    }
    edits.push({
      start: idx - MARKER.length,
      end: close + 1,
      replacement: `toUserMessage(${args[0]}, '${scene}')`,
    })
  }

  if (!edits.length) continue

  for (let i = edits.length - 1; i >= 0; i--) {
    const e = edits[i]
    src = src.slice(0, e.start) + e.replacement + src.slice(e.end)
  }

  const hasRemaining = src.includes(MARKER)
  src = src.replace(
    /import\s*\{([\s\S]*?)\}\s*from\s*(['"][^'"]*backendError['"])/g,
    (whole, names, from) => {
      const list = names
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      const hasOld = list.includes('toUserFacingError')
      const hasNew = list.includes('toUserMessage')
      if (!hasOld) return whole
      let next
      if (hasRemaining) {
        next = hasNew ? list : [...list, 'toUserMessage']
      } else {
        next = list.map((n) => (n === 'toUserFacingError' ? 'toUserMessage' : n))
        next = [...new Set(next)]
      }
      const oneLine = `import { ${next.join(', ')} } from ${from}`
      if (oneLine.length <= 100) return oneLine
      return `import {\n${next.map((n) => `  ${n},`).join('\n')}\n} from ${from}`
    },
  )

  if (src !== original) {
    changedFiles++
    changedCalls += edits.length
    if (WRITE) fs.writeFileSync(file, src, 'utf8')
  }
}

console.log(`${WRITE ? '已写入' : '将改动'}：${changedFiles} 个文件 / ${changedCalls} 处调用`)
console.log(`保留原样（语义不完全一致或非字面量）：${skipped.length} 处`)
for (const s of skipped) console.log(`  - ${s}`)
