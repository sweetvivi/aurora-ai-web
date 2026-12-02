/**
 * 余额币种偏好（美元 / 人民币）
 * ==========================
 *
 * 全站共用一个偏好：余额页切换后，侧栏、账户悬浮卡、论文页的余额一起跟着变，
 * 不会出现「余额页写 $7.3、侧栏还写 ¥53.29」这种自相矛盾的画面。
 *
 * 默认 **USD**，因为 New API 后台显示的就是 `quota / quota_per_unit` 的美元数；
 * 用户拿前台和后台对账时数字应当一模一样，而不是先心算一遍汇率。
 * 偏好写入 localStorage，刷新、切页、切模块都不丢。
 */
import { computed, ref } from 'vue'
import {
  DEFAULT_MONEY_CURRENCY,
  moneyFromCny,
  moneyFromQuota,
  resolveRates,
  formatMoney,
  currencyLabel,
  type MoneyAmount,
  type MoneyCurrency,
  type MoneyFormatOptions,
  type MoneyRates,
} from '@/utils/money'
import type { TokenUsageSnapshot } from '@/api/usage'

const STORAGE_KEY = 'balance_currency'

function readStoredCurrency(): MoneyCurrency {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw === 'USD' || raw === 'CNY') return raw
  } catch {
    /* 隐私模式 / 配额写满：用默认值即可 */
  }
  return DEFAULT_MONEY_CURRENCY
}

const currency = ref<MoneyCurrency>(readStoredCurrency())

function setCurrency(next: MoneyCurrency) {
  if (currency.value === next) return
  currency.value = next
  try {
    localStorage.setItem(STORAGE_KEY, next)
  } catch {
    /* 存不下不影响本次会话内的显示 */
  }
}

export function useBalanceCurrency() {
  const isUsd = computed(() => currency.value === 'USD')
  const label = computed(() => currencyLabel(currency.value))

  function toggle() {
    setCurrency(currency.value === 'USD' ? 'CNY' : 'USD')
  }

  /**
   * 按当前偏好渲染任意一笔金额。
   *
   * `options` 用来切精度档位：余额面板走默认的 2 / 4 位（对齐后台 `formatQuota`），
   * 逐笔消费日志传 `LOG_DIGITS_OPTIONS` 走 4 / 6 位（对齐 `formatLogQuota`）。
   */
  function format(amount: MoneyAmount | null | undefined, options?: MoneyFormatOptions): string {
    if (!amount) return '--'
    return formatMoney(amount, currency.value, options)
  }

  return { currency, isUsd, label, setCurrency, toggle, format }
}

/** 余额快照里的三个金额（总额 / 已用 / 可用）换算成双口径。 */
export interface UsageMoney {
  rates: MoneyRates
  granted: MoneyAmount
  used: MoneyAmount
  available: MoneyAmount
}

/**
 * 从余额快照取金额。
 *
 * 美元一律由 **quota** 现算（`quota / quotaPerUnit`），这是与 New API 后台对齐的唯一途径；
 * 人民币优先用后端算好的 `totalAvailableCny` 等字段，字段缺失才退回「美元 × 汇率」。
 */
export function usageMoney(snapshot: TokenUsageSnapshot | null | undefined): UsageMoney | null {
  if (!snapshot) return null
  const rates = resolveRates(snapshot.quotaPerUnit, snapshot.usdExchangeRate)
  return {
    rates,
    granted: moneyFromQuota(snapshot.totalGranted, rates, snapshot.totalGrantedCny),
    used: moneyFromQuota(snapshot.totalUsed, rates, snapshot.totalUsedCny),
    available: moneyFromQuota(snapshot.totalAvailable, rates, snapshot.totalAvailableCny),
  }
}

/** 只有人民币字段的金额（兑换档位等）反推双口径。 */
export function cnyMoney(cny: number | null | undefined, rates: MoneyRates): MoneyAmount {
  return moneyFromCny(cny, rates)
}

/** 由 quota 还原双口径（兑换到账等以 quota 为准的金额）。 */
export function quotaMoney(
  quota: number | null | undefined,
  rates: MoneyRates,
  cny?: number | null,
): MoneyAmount {
  return moneyFromQuota(quota, rates, cny)
}
