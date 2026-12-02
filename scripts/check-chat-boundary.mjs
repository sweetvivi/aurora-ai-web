/**
 * 门禁：views/chat 以外禁止 import `@/views/chat/**`（或相对路径指向该目录）。
 * 例外：
 * - src/router/** （懒加载对话页）
 * - src/views/chat/** 自身
 */
import fs from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..')
const SRC = path.join(ROOT, 'src')

const IMPORT_RE =
  /(?:from\s+|import\s*\()\s*['"](@\/views\/chat(?:\/[^'"]*)?|\.{1,2}(?:\/[^'"]*)*\/views\/chat(?:\/[^'"]*)?)['"]/g

const ALLOWED_PREFIXES = [
  path.join(SRC, 'views', 'chat') + path.sep,
  path.join(SRC, 'router') + path.sep,
]

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (/\.(vue|ts|tsx|js|mjs|cjs)$/.test(entry.name)) out.push(full)
  }
  return out
}

function isAllowed(file) {
  return ALLOWED_PREFIXES.some((prefix) => file.startsWith(prefix))
}

const violations = []
for (const file of walk(SRC)) {
  if (isAllowed(file)) continue
  const text = fs.readFileSync(file, 'utf8')
  IMPORT_RE.lastIndex = 0
  let match
  while ((match = IMPORT_RE.exec(text))) {
    violations.push({ file: path.relative(ROOT, file), spec: match[1] })
  }
}

if (violations.length) {
  console.error('Chat module boundary violated. Outside code must not import @/views/chat/**:\n')
  for (const v of violations) {
    console.error(`  ${v.file}  ->  ${v.spec}`)
  }
  console.error('\nMove shared pieces to layout / navigation / composables / constants instead.')
  process.exit(1)
}

console.log('OK: no forbidden imports into @/views/chat outside router + chat itself.')
