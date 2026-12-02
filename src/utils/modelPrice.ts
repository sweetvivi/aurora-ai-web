import type { ModelPriceView } from '@/api/modelFallbackAdmin'

/** 金额展示：USD，最多 4 位小数，去掉无意义的尾零 */
export function formatUsd(value?: number | string | null): string {
  const number = Number(value)
  if (!Number.isFinite(number) || number <= 0) return ''
  return `$${new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  }).format(number)}`
}

/**
 * 后台「有效价格」的展示文案。
 *
 * 价格来自 New API 网关，不是站内积分。图片模型在网关里跑 tier 表达式
 * （如 `p * 5 + c * 30`），没有单一单价，所以显示表达式里的输入 / 输出系数
 * （USD / 百万 tokens），与 New API 定价页一致；按次计费的模型显示每次价格。
 */
export function priceLabel(pricing?: ModelPriceView | null): string {
  if (!pricing || pricing.mode === 'UNPRICED') return '未定价'
  if (pricing.mode === 'PER_REQUEST') {
    const perRequest = formatUsd(pricing.usdPerRequest)
    return perRequest ? `${perRequest} / 次` : '未定价'
  }
  const input = formatUsd(pricing.inputUsdPerMillion)
  const output = formatUsd(pricing.outputUsdPerMillion)
  if (input && output) return `${input} / ${output} / 1M`
  if (input) return `${input} / 1M`
  if (output) return `${output} / 1M`
  return '未定价'
}

/** 悬停说明：讲清楚这一列的单位与来源，避免被当成站内积分 */
export function priceHint(pricing?: ModelPriceView | null): string {
  if (!pricing || pricing.mode === 'UNPRICED') return 'New API 里没有为该模型配置价格'
  if (pricing.mode === 'PER_REQUEST') return 'New API 按次计费：每次调用（每张图）的价格'
  if (pricing.mode === 'EXPRESSION') {
    return 'New API 动态计费：表达式中的输入 / 输出系数，单位 USD / 百万 tokens'
  }
  return 'New API 按 token 计费：输入 / 输出，单位 USD / 百万 tokens'
}

/** 组内价格排序用的数值；无价视为无穷大，排在最后 */
export function sortPriceOf(pricing?: ModelPriceView | null): number {
  const value = Number(pricing?.sortPrice)
  return Number.isFinite(value) && value > 0 ? value : Number.POSITIVE_INFINITY
}
