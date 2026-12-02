import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const script = path.join(root, 'scripts', 'check-chat-boundary.mjs')

describe('chat module boundary', () => {
  it('blocks outside imports into @/views/chat', () => {
    const out = execFileSync(process.execPath, [script], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(out).toContain('OK:')
  })
})
