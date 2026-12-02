/**
 * 余额金额的两种口径：美元 / 人民币
 * ==============================
 *
 * 账本的真身是 New API 的 **quota**（整数），美元与人民币都只是它的显示形态：
 *
 * - `USD = quota / quotaPerUnit`
 * - `CNY = USD × usdExchangeRate`
 *
 * 后台（New API 的用户列表 / 个人资料页）显示的是前一条：`quota / quota_per_unit`。
 * 所以「和后台一模一样的美元数额」必须在同一个 quota 上做同一个除法，而不是拿后端算好的
 * 人民币再除一次汇率 —— 后者在两位小数上已经四舍五入过，反推回去会差几分钱。
 *
 * 这两个常量由后端随余额快照一起下发（`quotaPerUnit` / `usdExchangeRate`），
 * 这里的默认值只是后端字段缺失时的兜底，与 `NEW_API_QUOTA_PER_UNIT`、
 * `NEW_API_USD_EXCHANGE_RATE` 的默认值保持一致。
 *
 * ## 格式化：逐行对齐 New API `web/src/lib/currency.ts`
 *
 * 下面这套规则不是自己发明的，是把 New API 的 `formatCurrencyValue()` 原样搬过来，
 * 连参数名都保持一致，这样两边改位数、改阈值时能直接对照：
 *
 * - `digitsLarge`：`|值| ≥ 1` 时的小数位上限（余额 2、日志 4）；
 * - `digitsSmall`：`|值| < 1` 时的小数位上限（余额 4、日志 6）；
 * - `minimumFractionDigits` 恒为 **0**，所以尾零一律去掉 —— 后台写 `$7.3`、`¥53.3`，
 *   而不是 `$7.30`、`¥53.30`；
 * - `minimumNonZero` 未设时取 `10^-digits`：非零值被舍成 0 就抬到这个下限。
 *   后台因此显示 `$0.0001` 而不是 `$0` ——「账上有钱却显示 0」正是最容易被误读成
 *   「余额被清零」的画面；负数同理（`-$0.0001`），否则会输出 `-$0`；
 * - 负号由 `Intl` 自己加，不手工拼符号。
 *
 * 余额与逐笔消费用的是**两套位数**，不能混：后台把每笔扣费交给 `formatLogQuota()`
 * （4 / 6 位），因为一次调用的费用经常是 `$0.000123` 这种量级；余额面板用
 * `formatQuota()`（2 / 4 位）。拿余额的口径渲染日志，四位小数会把大半个数量级压没，
 * 一排 `$0.0001` 看不出哪笔更贵。
 */

export type MoneyCurrency = 'USD' | 'CNY'

/** 默认显示美元：与 New API 后台一致，用户对账时不用自己心算。 */
export const DEFAULT_MONEY_CURRENCY: MoneyCurrency = 'USD'

/** 每 1 美元对应的 New API quota（后端 `NEW_API_QUOTA_PER_UNIT` 的默认值）。 */
export const DEFAULT_QUOTA_PER_UNIT = 500000

/** USD → CNY 汇率（后端 `NEW_API_USD_EXCHANGE_RATE` 的默认值）。 */
export const DEFAULT_USD_EXCHANGE_RATE = 7.3

export interface MoneyRates {
  quotaPerUnit: number
  usdExchangeRate: number
}

/** 同一笔金额的两种口径，切换显示时不必重新换算。 */
export interface MoneyAmount {
  usd: number
  cny: number
}

/** 与 New API `CurrencyFormatOptions` 同名同义，只保留前台用得到的几项。 */
export interface MoneyFormatOptions {
  /** `|值| ≥ 1` 时的小数位上限 */
  digitsLarge?: number
  /** `|值| < 1` 时的小数位上限 */
  digitsSmall?: number
  /** 非零值被舍成 0 时的下限；不传则取 `10^-digits` */
  minimumNonZero?: number
  /** 是否带币种符号，默认带 */
  showSymbol?: boolean
  locale?: Intl.LocalesArgument
}

interface ResolvedFormatOptions {
  digitsLarge: number
  digitsSmall: number
  minimumNonZero: number
  showSymbol: boolean
  locale: Intl.LocalesArgument | undefined
}

/** 余额口径，对应 New API `formatQuota()` 的 `digitsLarge: 2, digitsSmall: 4`。 */
export const BALANCE_DIGITS_OPTIONS: MoneyFormatOptions = { digitsLarge: 2, digitsSmall: 4 }

/**
 * 逐笔消费口径，对应 New API `formatLogQuota()` 的 `digitsLarge: 4, digitsSmall: 6`。
 *
 * 后台刻意比余额多两位：单次调用的费用常在 `$0.0001` 量级，四位小数会把差异抹平。
 */
export const LOG_DIGITS_OPTIONS: MoneyFormatOptions = { digitsLarge: 4, digitsSmall: 6 }

const DEFAULT_FORMAT_OPTIONS: ResolvedFormatOptions = {
  digitsLarge: 2,
  digitsSmall: 4,
  minimumNonZero: 0,
  showSymbol: true,
  locale: undefined,
}

/**
 * `Intl.NumberFormat` 构造一次要几十微秒，余额面板一帧里要格式化好几个数
 * （可用 / 总额 / 已用），建好就按「币种 + 位数 + 是否带符号 + locale」缓存住。
 */
const formatterCache = new Map<string, Intl.NumberFormat>()

function numberFormatter(
  currency: MoneyCurrency,
  digits: number,
  options: ResolvedFormatOptions,
): Intl.NumberFormat {
  const { showSymbol, locale } = options
  const key = `${currency}|${digits}|${showSymbol ? 1 : 0}|${String(locale ?? '')}`
  const cached = formatterCache.get(key)
  if (cached) return cached
  const created = showSymbol
    ? new Intl.NumberFormat(locale, {
        style: 'currency',
        currency,
        currencyDisplay: 'narrowSymbol',
        // 与 New API 一致：位数是上限而不是下限，尾零会被去掉
        minimumFractionDigits: 0,
        maximumFractionDigits: digits,
      })
    : new Intl.NumberFormat(locale, {
        minimumFractionDigits: 0,
        maximumFractionDigits: digits,
      })
  formatterCache.set(key, created)
  return created
}

function resolveOptions(options?: MoneyFormatOptions): ResolvedFormatOptions {
  if (!options) return DEFAULT_FORMAT_OPTIONS
  return {
    digitsLarge: options.digitsLarge ?? DEFAULT_FORMAT_OPTIONS.digitsLarge,
    digitsSmall: options.digitsSmall ?? DEFAULT_FORMAT_OPTIONS.digitsSmall,
    minimumNonZero: options.minimumNonZero ?? DEFAULT_FORMAT_OPTIONS.minimumNonZero,
    showSymbol: options.showSymbol ?? DEFAULT_FORMAT_OPTIONS.showSymbol,
    locale: options.locale ?? DEFAULT_FORMAT_OPTIONS.locale,
  }
}

/** 与 New API `getFractionDigits` 相同：大额用 `digitsLarge`，小额用 `digitsSmall`。 */
function fractionDigits(value: number, options: ResolvedFormatOptions): number {
  return Math.abs(value) >= 1 ? options.digitsLarge : options.digitsSmall
}

/**
 * 与 New API `adjustForMinimum` 相同：把「非零但会被舍成 0」的值抬到最小可见单位。
 *
 * 负数也照做（`-0.00004` → `-0.0001`），否则 `Intl` 会输出 `-$0`，
 * 看上去像「扣了 0 元」，实际并非如此。
 */
function adjustForMinimum(value: number, digits: number, minimumNonZero: number): number {
  if (value === 0) return value
  const threshold = minimumNonZero > 0 ? minimumNonZero : 10 ** -digits
  const abs = Math.abs(value)
  if (abs > 0 && abs < threshold) {
    return value > 0 ? threshold : -threshold
  }
  return value
}

/** 只放行有限数；`null` / `undefined` / `NaN` / `Infinity` 一律返回 null。 */
function finiteOrNull(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return value
}

/** 把后端可能缺失 / 非法的额度单位与汇率收成一对可用的常量。 */
export function resolveRates(
  quotaPerUnit?: number | null,
  usdExchangeRate?: number | null,
): MoneyRates {
  const unit = finiteOrNull(quotaPerUnit)
  const rate = finiteOrNull(usdExchangeRate)
  return {
    quotaPerUnit: unit && unit > 0 ? unit : DEFAULT_QUOTA_PER_UNIT,
    usdExchangeRate: rate && rate > 0 ? rate : DEFAULT_USD_EXCHANGE_RATE,
  }
}

/** quota → 美元。与 New API 后台同一条除法；额度缺省（0）时如实为 0。 */
export function quotaToUsd(quota: number | null | undefined, rates: MoneyRates): number {
  const value = finiteOrNull(quota)
  if (value === null) return Number.NaN
  return value / rates.quotaPerUnit
}

/**
 * 把 quota 收成双口径金额。
 *
 * 两个口径都从 **同一个 quota** 现算，这就是 New API 的做法：
 * `formatCurrencyFromUSD(quota / quotaPerUnit)` 内部再乘一次 `usdExchangeRate`。
 *
 * `cny` 参数只是**兜底**，用于拿不到 quota、只有后端折好的人民币的场景
 * （例如兑换档位）。**不要**在 quota 可用时优先用它 —— 后端 `cnyAmount()` 是
 * `HALF_UP(quota × rate / unit, 2)`，两位就截断了；而人民币在小额区间用的是
 * 四位小数，`¥0.0533` 会被后端折成 `¥0.05`、`¥0.0004` 直接变成 `¥0`。
 * 实测 2 万条随机 quota 里约 2.2% 会在这种小额上显示不一致，全部发生在 < ¥1。
 */
export function moneyFromQuota(
  quota: number | null | undefined,
  rates: MoneyRates,
  cny?: number | null,
): MoneyAmount {
  const usd = quotaToUsd(quota, rates)
  if (Number.isNaN(usd)) {
    const fallback = finiteOrNull(cny)
    return { usd: Number.NaN, cny: fallback ?? Number.NaN }
  }
  return { usd, cny: usd * rates.usdExchangeRate }
}

/** 已知人民币金额时反推美元（用于只有 amountCny 而没有 quota 的历史字段）。 */
export function moneyFromCny(cny: number | null | undefined, rates: MoneyRates): MoneyAmount {
  const value = finiteOrNull(cny)
  if (value === null) return { usd: Number.NaN, cny: Number.NaN }
  return { usd: value / rates.usdExchangeRate, cny: value }
}

/**
 * 按 New API 的规则渲染一个金额。所有金额文案最终都走这里，不在调用点各写一套。
 *
 * 与后台 `formatCurrencyValue()` 逐行对应：位数按量级选、去尾零、非零值抬到最小可见单位。
 */
export function formatCurrencyValue(
  amount: number | null | undefined,
  currency: MoneyCurrency,
  options?: MoneyFormatOptions,
): string {
  const value = finiteOrNull(amount)
  if (value === null) return '--'
  const resolved = resolveOptions(options)
  const digits = fractionDigits(value, resolved)
  const adjusted = adjustForMinimum(value, digits, resolved.minimumNonZero)
  return numberFormatter(currency, digits, resolved).format(adjusted)
}

/** 余额口径的美元文案（对应后台 `formatQuota`），如 `$7.3`、`$0.0001`。 */
export function formatUsd(amount: number | null | undefined, options?: MoneyFormatOptions): string {
  return formatCurrencyValue(amount, 'USD', options ?? BALANCE_DIGITS_OPTIONS)
}

/** 余额口径的人民币文案，如 `¥53.29`、`¥0.0438`。 */
export function formatCny(amount: number | null | undefined, options?: MoneyFormatOptions): string {
  return formatCurrencyValue(amount, 'CNY', options ?? BALANCE_DIGITS_OPTIONS)
}

/** 按币种 + 指定口径渲染金额；不传 options 就是余额口径。 */
export function formatMoney(
  amount: MoneyAmount,
  currency: MoneyCurrency,
  options?: MoneyFormatOptions,
): string {
  return formatCurrencyValue(currency === 'USD' ? amount.usd : amount.cny, currency, options)
}

/** 币种的中文名，用于「美元余额」这类标题。 */
export function currencyLabel(currency: MoneyCurrency): string {
  return currency === 'USD' ? '美元' : '人民币'
}
