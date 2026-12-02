import { describe, expect, it } from 'vitest'
import {
  BALANCE_DIGITS_OPTIONS,
  DEFAULT_QUOTA_PER_UNIT,
  DEFAULT_USD_EXCHANGE_RATE,
  LOG_DIGITS_OPTIONS,
  formatCny,
  formatCurrencyValue,
  formatMoney,
  formatUsd,
  moneyFromCny,
  moneyFromQuota,
  quotaToUsd,
  resolveRates,
} from './money'

const RATES = { quotaPerUnit: 500000, usdExchangeRate: 7.3 }

/**
 * 这些断言不是「我们觉得该怎么显示」，而是从 New API `web/src/lib/currency.ts`
 * 的 `formatCurrencyValue()` 逐条推出来的期望值。改这里之前先改那边，否则前台
 * 和后台会出现「同一个余额、两个数字」。
 */

describe('quota → 美元', () => {
  it('与 New API 后台一致：quota / quota_per_unit', () => {
    // 后台用户列表里 3650000 quota 就是 $7.3
    expect(quotaToUsd(3650000, RATES)).toBeCloseTo(7.3, 10)
    expect(quotaToUsd(500000, RATES)).toBe(1)
    expect(quotaToUsd(0, RATES)).toBe(0)
  })

  it('缺数值时给 NaN，让展示层落回「--」而不是 0', () => {
    expect(Number.isNaN(quotaToUsd(null, RATES))).toBe(true)
    expect(Number.isNaN(quotaToUsd(undefined, RATES))).toBe(true)
  })
})

describe('resolveRates', () => {
  it('字段缺失或非正数时退回后端默认常量，避免拿 0 做除数', () => {
    expect(resolveRates(null, null)).toEqual({
      quotaPerUnit: DEFAULT_QUOTA_PER_UNIT,
      usdExchangeRate: DEFAULT_USD_EXCHANGE_RATE,
    })
    expect(resolveRates(0, 0)).toEqual({
      quotaPerUnit: DEFAULT_QUOTA_PER_UNIT,
      usdExchangeRate: DEFAULT_USD_EXCHANGE_RATE,
    })
  })

  it('后端下发的口径优先', () => {
    expect(resolveRates(1000000, 8)).toEqual({ quotaPerUnit: 1000000, usdExchangeRate: 8 })
  })
})

describe('位数规则（New API getFractionDigits）', () => {
  it('余额档：≥1 用 2 位、<1 用 4 位', () => {
    expect(formatUsd(7.3)).toBe('$7.3')
    expect(formatUsd(12.3456)).toBe('$12.35')
    expect(formatUsd(0.123456)).toBe('$0.1235')
    expect(formatUsd(0.00012345)).toBe('$0.0001')
  })

  it('日志档：≥1 用 4 位、<1 用 6 位，比余额多两位', () => {
    // 单次调用常见费用，余额口径会把它抹成 $0.0001，日志口径能看清
    expect(formatUsd(0.000123, LOG_DIGITS_OPTIONS)).toBe('$0.000123')
    expect(formatUsd(0.0012345, LOG_DIGITS_OPTIONS)).toBe('$0.001235')
    expect(formatUsd(0.012345, LOG_DIGITS_OPTIONS)).toBe('$0.012345')
    expect(formatUsd(1.2345678, LOG_DIGITS_OPTIONS)).toBe('$1.2346')
    expect(formatUsd(12.3456, LOG_DIGITS_OPTIONS)).toBe('$12.3456')
  })

  it('两个档位确实不同 —— 防止有人「统一精度」把日志压回 4 位', () => {
    expect(BALANCE_DIGITS_OPTIONS).not.toEqual(LOG_DIGITS_OPTIONS)
    expect(formatUsd(0.012345, BALANCE_DIGITS_OPTIONS)).toBe('$0.0123')
    expect(formatUsd(0.012345, LOG_DIGITS_OPTIONS)).toBe('$0.012345')
  })
})

describe('尾零与最小可见单位（New API removeTrailingZeros / adjustForMinimum）', () => {
  it('不补尾零：后台写 $7.3、¥53.3，而不是 $7.30、¥53.30', () => {
    expect(formatUsd(7.3)).toBe('$7.3')
    expect(formatCny(53.3)).toBe('¥53.3')
    expect(formatCny(53)).toBe('¥53')
    expect(formatCny(1000.5)).toBe('¥1,000.5')
  })

  it('零就是零，不该显示成 ¥0.0000 或 $0.0001', () => {
    expect(formatUsd(0)).toBe('$0')
    expect(formatCny(0)).toBe('¥0')
  })

  it('非零值被舍成 0 时抬到最小可见单位，正负都抬', () => {
    expect(formatUsd(0.00001)).toBe('$0.0001')
    expect(formatUsd(0.00004)).toBe('$0.0001')
    // 负数是扣费方向；不抬会输出 -$0，看起来像「扣了 0 元」
    expect(formatUsd(-0.00004)).toBe('-$0.0001')
    expect(formatCny(0.000001)).toBe('¥0.0001')
    expect(formatCny(-0.00004)).toBe('-¥0.0001')
  })

  it('四位仍能表达的小额要如实显示，不要收成「< ¥0.01」', () => {
    expect(formatCny(0.0001)).toBe('¥0.0001')
    expect(formatCny(0.0438)).toBe('¥0.0438')
  })

  it('接近整数时进到整数并去掉小数位', () => {
    expect(formatUsd(0.99999)).toBe('$1')
    expect(formatCny(0.99999)).toBe('¥1')
    expect(formatUsd(1.005)).toBe('$1.01')
  })
})

describe('formatCurrencyValue', () => {
  it('可关闭符号，供表格列头已经标明币种的场景使用', () => {
    expect(formatCurrencyValue(1234.5678, 'USD', { showSymbol: false })).toBe('1,234.57')
    expect(formatCurrencyValue(0.000123, 'CNY', { ...LOG_DIGITS_OPTIONS, showSymbol: false })).toBe(
      '0.000123',
    )
  })

  it('可指定 minimumNonZero，把门槛从最小单位改大', () => {
    expect(formatUsd(0.0002, { ...LOG_DIGITS_OPTIONS, minimumNonZero: 0.001 })).toBe('$0.001')
  })

  it('缺数值与非有限数一律「--」', () => {
    expect(formatCurrencyValue(null, 'USD')).toBe('--')
    expect(formatCurrencyValue(undefined, 'CNY')).toBe('--')
    expect(formatCurrencyValue(Number.NaN, 'USD')).toBe('--')
    expect(formatCurrencyValue(Number.POSITIVE_INFINITY, 'USD')).toBe('--')
  })
})

describe('moneyFromQuota', () => {
  it('两个口径都从同一个 quota 现算，人民币不落后端的两位截断', () => {
    const amount = moneyFromQuota(3650000, RATES)
    expect(amount.usd).toBeCloseTo(7.3, 10)
    expect(amount.cny).toBeCloseTo(53.29, 10)
  })

  it('后端折好的人民币只在小额上明显吃亏，这里以现算为准', () => {
    // 后端 HALF_UP 到 2 位：quota=3650 → 0.0533 → ¥0.05；现算是 ¥0.0533
    expect(formatCny(moneyFromQuota(3650, RATES, 0.05).cny)).toBe('¥0.0533')
    // quota=100 → 0.00146 → 后端给 0，会出现「有余额却显示 ¥0」
    expect(formatCny(moneyFromQuota(100, RATES, 0).cny)).toBe('¥0.0015')
  })

  it('拿不到 quota 时才退回后端字段', () => {
    expect(moneyFromQuota(null, RATES, 53.29).cny).toBe(53.29)
    expect(Number.isNaN(moneyFromQuota(null, RATES).cny)).toBe(true)
  })
})

describe('moneyFromCny', () => {
  it('只有人民币的金额（兑换档位）可反推美元', () => {
    const amount = moneyFromCny(73, RATES)
    expect(amount.usd).toBeCloseTo(10, 10)
    expect(amount.cny).toBe(73)
  })
})

describe('formatMoney', () => {
  it('按选择切换符号与位数', () => {
    const amount = moneyFromQuota(3650000, RATES, 53.29)
    expect(formatMoney(amount, 'USD')).toBe('$7.3')
    expect(formatMoney(amount, 'CNY')).toBe('¥53.29')
  })

  it('可带精度档位，供逐笔消费日志使用', () => {
    const amount = moneyFromQuota(4415, RATES)
    expect(formatMoney(amount, 'USD')).toBe('$0.0088')
    expect(formatMoney(amount, 'USD', LOG_DIGITS_OPTIONS)).toBe('$0.00883')
  })
})
