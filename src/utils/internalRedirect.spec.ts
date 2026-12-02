import { describe, expect, it } from 'vitest'
import { readInternalRedirect, resolveInternalRedirect } from './internalRedirect'

describe('readInternalRedirect', () => {
  it('接受站内相对路径（含 query / hash）', () => {
    expect(readInternalRedirect('/chat')).toBe('/chat')
    expect(readInternalRedirect('/user-center/balance?tab=1')).toBe('/user-center/balance?tab=1')
    expect(readInternalRedirect('/painting#tools')).toBe('/painting#tools')
  })

  it('拒绝外链与协议相对地址', () => {
    expect(readInternalRedirect('https://evil.com')).toBeUndefined()
    expect(readInternalRedirect('//evil.com')).toBeUndefined()
    expect(readInternalRedirect('/\\evil.com')).toBeUndefined()
    expect(readInternalRedirect('javascript:alert(1)')).toBeUndefined()
  })

  it('拒绝空值、数组脏数据与反斜杠', () => {
    expect(readInternalRedirect('')).toBeUndefined()
    expect(readInternalRedirect('   ')).toBeUndefined()
    expect(readInternalRedirect(undefined)).toBeUndefined()
    expect(readInternalRedirect(['/ok', '/no'])).toBe('/ok')
    expect(readInternalRedirect('/a\\b')).toBeUndefined()
  })
})

describe('resolveInternalRedirect', () => {
  it('非法时回退 fallback', () => {
    expect(resolveInternalRedirect('//evil.com', '/')).toBe('/')
    expect(resolveInternalRedirect(null, '/admin')).toBe('/admin')
    expect(resolveInternalRedirect('/painting', '/')).toBe('/painting')
  })
})
