import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useBalanceCurrency, cnyMoney, quotaMoney, usageMoney } from './useBalanceCurrency'
import type { TokenUsageSnapshot } from '@/api/usage'

/**
 * 余额币种偏好
 * ============
 *
 * 这里守的是三件事：
 * 1. 默认 USD —— 用户第一眼看到的数字必须和 New API 后台一致；
 * 2. 切换会持久化 —— 刷新页面不该又跳回美元（或反过来跳回人民币）；
 * 3. 美元金额一律由 quota 现算 —— 不是拿后端四舍五入过的人民币除汇率反推，
 *    否则 `$7.3` 会变成 `$7.29`，和后台对不上账。
 */
const storage = new Map<string, string>()

function snapshot(overrides: Partial<TokenUsageSnapshot> = {}): TokenUsageSnapshot {
  return {
    maskedKey: 'sk-***',
    tokenName: 'relay',
    totalGranted: 3650000,
    totalUsed: 0,
    totalAvailable: 3650000,
    totalGrantedCny: 53.29,
    totalUsedCny: 0,
    totalAvailableCny: 53.29,
    quotaPerUnit: 500000,
    usdExchangeRate: 7.3,
    unlimitedQuota: false,
    ...overrides,
  } as TokenUsageSnapshot
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  // 模块级 ref 在整个测试文件里共享，每条用例自己归位
  useBalanceCurrency().setCurrency('USD')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('币种偏好', () => {
  it('默认是美元', () => {
    expect(useBalanceCurrency().currency.value).toBe('USD')
    expect(useBalanceCurrency().label.value).toBe('美元')
  })

  it('切换后写入 localStorage', () => {
    const { setCurrency } = useBalanceCurrency()
    setCurrency('CNY')
    expect(storage.get('balance_currency')).toBe('CNY')
    expect(useBalanceCurrency().format(usageMoney(snapshot())!.available)).toBe('¥53.29')
    setCurrency('USD')
    expect(useBalanceCurrency().format(usageMoney(snapshot())!.available)).toBe('$7.3')
  })

  it('toggle 在两个币种之间来回', () => {
    const { toggle, currency } = useBalanceCurrency()
    toggle()
    expect(currency.value).toBe('CNY')
    toggle()
    expect(currency.value).toBe('USD')
  })

  it('金额为空时显示占位符', () => {
    expect(useBalanceCurrency().format(null)).toBe('--')
  })
})

describe('金额换算', () => {
  it('美元由 quota 现算，与后台同口径', () => {
    const money = usageMoney(snapshot())!
    expect(money.available.usd).toBeCloseTo(7.3, 10)
    expect(useBalanceCurrency().format(money.available)).toBe('$7.3')
  })

  it('后端没下发换算常量时退回 500000 / 7.3', () => {
    const money = usageMoney(snapshot({ quotaPerUnit: null, usdExchangeRate: null }))!
    expect(money.rates.quotaPerUnit).toBe(500000)
    expect(money.available.usd).toBeCloseTo(7.3, 10)
  })

  it('人民币优先采用后端字段，不被汇率误差带偏', () => {
    // 后端按 7.3 折算并 HALL_UP 到 2 位；若前端自己算会得到 53.29 之外的零头
    const money = usageMoney(snapshot({ totalAvailableCny: 53.29 }))!
    expect(money.available.cny).toBe(53.29)
  })

  it('只有人民币的金额可反推美元', () => {
    const money = cnyMoney(73, { quotaPerUnit: 500000, usdExchangeRate: 7.3 })
    expect(money.usd).toBeCloseTo(10, 10)
    expect(money.cny).toBe(73)
  })

  it('兑换到账按 quota 还原双口径', () => {
    const money = quotaMoney(1825000, { quotaPerUnit: 500000, usdExchangeRate: 7.3 })
    expect(money.usd).toBeCloseTo(3.65, 10)
    expect(money.cny).toBeCloseTo(26.645, 10)
  })
})
