import { describe, expect, it } from 'vitest'
import { formatUsd, priceHint, priceLabel, sortPriceOf } from './modelPrice'
import type { ModelPriceView } from '@/api/modelFallbackAdmin'

function pricing(overrides: Partial<ModelPriceView>): ModelPriceView {
  return { mode: 'UNPRICED', ...overrides }
}

describe('priceLabel', () => {
  it('动态计费（图片模型）显示输入 / 输出 / 每百万 tokens', () => {
    expect(
      priceLabel(
        pricing({ mode: 'EXPRESSION', inputUsdPerMillion: 5, outputUsdPerMillion: 30 }),
      ),
    ).toBe('$5 / $30 / 1M')
  })

  it('token 计费显示两位单价', () => {
    expect(
      priceLabel(pricing({ mode: 'TOKEN', inputUsdPerMillion: 0.16, outputUsdPerMillion: 0.64 })),
    ).toBe('$0.16 / $0.64 / 1M')
  })

  it('按次计费显示每次价格', () => {
    expect(priceLabel(pricing({ mode: 'PER_REQUEST', usdPerRequest: 0.4 }))).toBe('$0.4 / 次')
  })

  it('缺价格时显示未定价，而不是 0', () => {
    expect(priceLabel(pricing({ mode: 'UNPRICED' }))).toBe('未定价')
    expect(priceLabel(null)).toBe('未定价')
    expect(priceLabel(pricing({ mode: 'PER_REQUEST', usdPerRequest: null }))).toBe('未定价')
    expect(priceLabel(pricing({ mode: 'TOKEN' }))).toBe('未定价')
  })

  it('只有输入价时也能显示', () => {
    expect(priceLabel(pricing({ mode: 'EXPRESSION', inputUsdPerMillion: 5 }))).toBe('$5 / 1M')
  })
})

describe('formatUsd', () => {
  it('最多 4 位小数并去掉尾零', () => {
    expect(formatUsd(5)).toBe('$5')
    expect(formatUsd('0.160000')).toBe('$0.16')
    expect(formatUsd(1.23456)).toBe('$1.2346')
  })

  it('非正数与非法值返回空串', () => {
    expect(formatUsd(0)).toBe('')
    expect(formatUsd(null)).toBe('')
    expect(formatUsd('abc')).toBe('')
  })
})

describe('sortPriceOf', () => {
  it('有价按数值比较，无价排到最后', () => {
    expect(sortPriceOf(pricing({ mode: 'TOKEN', sortPrice: 0.16 }))).toBe(0.16)
    expect(sortPriceOf(pricing({ mode: 'UNPRICED' }))).toBe(Number.POSITIVE_INFINITY)
    expect(sortPriceOf(null)).toBe(Number.POSITIVE_INFINITY)
  })
})

describe('priceHint', () => {
  it('区分三种计费口径', () => {
    expect(priceHint(pricing({ mode: 'PER_REQUEST' }))).toContain('按次计费')
    expect(priceHint(pricing({ mode: 'EXPRESSION' }))).toContain('动态计费')
    expect(priceHint(pricing({ mode: 'TOKEN' }))).toContain('按 token 计费')
    expect(priceHint(pricing({ mode: 'UNPRICED' }))).toContain('没有为该模型配置价格')
  })
})
