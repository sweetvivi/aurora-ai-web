import { describe, expect, it } from 'vitest'
import { normalizeImageCount, parseImageCountFromText, resolveImageCount } from './data'

describe('parseImageCountFromText', () => {
  it('reads an explicit count after a draw verb', () => {
    expect(parseImageCountFromText('画三张猫')).toBe(3)
    expect(parseImageCountFromText('帮我画 4 张海报')).toBe(4)
    expect(parseImageCountFromText('来两张')).toBe(2)
    expect(parseImageCountFromText('生成2张图')).toBe(2)
    expect(parseImageCountFromText('给我做一幅插画')).toBe(1)
  })

  it('reads a bare count when the whole message is just that', () => {
    expect(parseImageCountFromText('三张')).toBe(3)
    expect(parseImageCountFromText(' 2 张。')).toBe(2)
  })

  it('ignores counts that are not a request for that many images', () => {
    expect(parseImageCountFromText('上面有三张脸')).toBeNull()
    expect(parseImageCountFromText('第3张图改一下')).toBeNull()
    expect(parseImageCountFromText('画几张好呢')).toBeNull()
    expect(parseImageCountFromText('这张图是什么意思')).toBeNull()
    expect(parseImageCountFromText('')).toBeNull()
  })

  it('takes the first match, so the request wins over later prose', () => {
    expect(parseImageCountFromText('画一张海报，上面有三张脸')).toBe(1)
  })
})

describe('normalizeImageCount', () => {
  it('only ever returns 1, 2 or 4', () => {
    expect(normalizeImageCount(1)).toBe(1)
    expect(normalizeImageCount(2)).toBe(2)
    expect(normalizeImageCount(3)).toBe(2)
    expect(normalizeImageCount(4)).toBe(4)
    expect(normalizeImageCount(6)).toBe(4)
    expect(normalizeImageCount(9)).toBe(4)
  })

  it('never produces an odd count above one', () => {
    for (const n of [3, 5, 7, 9]) {
      const out = normalizeImageCount(n)
      expect(out === 1 || out % 2 === 0).toBe(true)
    }
  })
})

describe('resolveImageCount', () => {
  it('prefers the spoken count over the setting', () => {
    expect(resolveImageCount(2, 1)).toBe(2)
    expect(resolveImageCount(4, 1)).toBe(4)
  })

  it('downgrades a spoken odd count instead of producing one', () => {
    expect(resolveImageCount(3, 1)).toBe(2)
  })

  it('falls back to the setting when nothing was spoken', () => {
    expect(resolveImageCount(null, 4)).toBe(4)
    expect(resolveImageCount(null, 1)).toBe(1)
  })

  it('clamps to the 1-4 range', () => {
    expect(resolveImageCount(9, 1)).toBe(4)
    expect(resolveImageCount(0, 2)).toBe(1)
  })
})
