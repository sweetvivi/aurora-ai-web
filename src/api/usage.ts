import { requestJson, toNumber, toTimeText } from './backend'

export type UsagePeriodDays = 7 | 30 | 90

export interface TokenUsageSnapshot {
  maskedKey: string
  tokenName: string
  totalGranted: number
  totalUsed: number
  totalAvailable: number
  currency: string
  totalGrantedCny: number
  totalUsedCny: number
  totalAvailableCny: number
  /** 每 1 美元对应的 quota，与 New API 后台同一换算口径；缺失时前端按 500000 兜底。 */
  quotaPerUnit: number | null
  /** USD→CNY 汇率；缺失时前端按 7.3 兜底。 */
  usdExchangeRate: number | null
  unlimitedQuota: boolean
  expiresAt: string | null
  lastSyncedAt: string | null
}

export interface DailyTokenUsage {
  date: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
}

export interface TokenUsageHistory {
  days: number
  from: string
  to: string
  totalPromptTokens: number
  totalCompletionTokens: number
  totalTokens: number
  daily: DailyTokenUsage[]
}

/**
 * 一行的「方向」。
 *
 * New API 把方向记在日志类型上，金额本身永远是正数：
 * - `consume` 扣费（对话 / 生图 / 视频…）
 * - `refund` 失败任务退回的额度（视频、异步任务失败时由上游结算写入）
 * - `topup` 充值（兑换码、在线支付）
 * - `system` 运维行（系统 / 报错），金额恒为 0
 */
export type TokenConsumptionLogType = 'consume' | 'refund' | 'topup' | 'system'

export interface TokenConsumptionLogItem {
  id: number
  createdAt: string
  modelName: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  quota: number
  amountCny: number
  useTime: number
  stream: boolean
  type: TokenConsumptionLogType
}

export interface TokenConsumptionLogPage {
  page: number
  pageSize: number
  total: number
  items: TokenConsumptionLogItem[]
}

interface RawTokenUsage {
  maskedKey?: unknown
  tokenName?: unknown
  totalGranted?: unknown
  totalUsed?: unknown
  totalAvailable?: unknown
  currency?: unknown
  totalGrantedCny?: unknown
  totalUsedCny?: unknown
  totalAvailableCny?: unknown
  quotaPerUnit?: unknown
  usdExchangeRate?: unknown
  unlimitedQuota?: unknown
  expiresAt?: unknown
  lastSyncedAt?: unknown
}

interface RawDailyTokenUsage {
  date?: unknown
  promptTokens?: unknown
  completionTokens?: unknown
  totalTokens?: unknown
}

interface RawTokenUsageHistory {
  days?: unknown
  from?: unknown
  to?: unknown
  totalPromptTokens?: unknown
  totalCompletionTokens?: unknown
  totalTokens?: unknown
  daily?: unknown
}

interface RawTokenConsumptionLogItem {
  id?: unknown
  createdAt?: unknown
  modelName?: unknown
  promptTokens?: unknown
  completionTokens?: unknown
  totalTokens?: unknown
  quota?: unknown
  amountCny?: unknown
  useTime?: unknown
  stream?: unknown
  type?: unknown
}

interface RawTokenConsumptionLogPage {
  page?: unknown
  pageSize?: unknown
  total?: unknown
  items?: unknown
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function count(value: unknown): number {
  return Math.max(0, toNumber(value) ?? 0)
}

function positiveCount(value: unknown, fallback: number): number {
  const normalized = Math.floor(count(value))
  return normalized > 0 ? normalized : fallback
}

/**
 * 额度单位 / 汇率这类「有值就必须大于 0」的常量。
 *
 * 缺失和 0 都返回 null，让调用方走兜底默认值 —— 拿 0 去做除数会得到 Infinity，
 * 界面上就是 `$∞`，比显示兜底值危险得多。
 */
function optionalPositive(value: unknown): number | null {
  const parsed = toNumber(value)
  return parsed !== undefined && parsed > 0 ? parsed : null
}

function normalizeDaily(value: RawDailyTokenUsage): DailyTokenUsage | null {
  const date = text(value.date)
  if (!date) return null
  return {
    date,
    promptTokens: count(value.promptTokens),
    completionTokens: count(value.completionTokens),
    totalTokens: count(value.totalTokens),
  }
}

/**
 * 缺失 → `consume`（兼容还没升级的后端）；给了但不认识 → `system`。
 * 日志页要能容错：上游多出一种行，不该让整页记录消失。
 */
function normalizeLogType(value: unknown): TokenConsumptionLogType {
  const raw = text(value).trim().toLowerCase()
  if (!raw) return 'consume'
  if (raw === 'consume' || raw === 'refund' || raw === 'topup' || raw === 'system') return raw
  return 'system'
}

function normalizeConsumptionLog(
  value: RawTokenConsumptionLogItem,
): TokenConsumptionLogItem | null {
  const id = Math.floor(count(value.id))
  const createdAt = text(value.createdAt)
  if (id <= 0 || !createdAt || Number.isNaN(Date.parse(createdAt))) {
    return null
  }

  const type = normalizeLogType(value.type)
  const modelName = text(value.modelName).trim()
  // 扣费行必须说清是哪个模型；充值 / 运维行本来就没有模型名，不能因此丢掉记录
  if (!modelName && type === 'consume') {
    return null
  }

  const promptTokens = Math.floor(count(value.promptTokens))
  const completionTokens = Math.floor(count(value.completionTokens))
  const totalTokens = Math.max(
    promptTokens + completionTokens,
    Math.floor(count(value.totalTokens)),
  )
  return {
    id,
    createdAt,
    modelName,
    promptTokens,
    completionTokens,
    totalTokens,
    quota: Math.floor(count(value.quota)),
    amountCny: count(value.amountCny),
    useTime: Math.floor(count(value.useTime)),
    stream: value.stream === true,
    type,
  }
}

/**
 * 当前账户的余额快照，余额以 New API 返回的用户额度为准。
 *
 * <p><b>刻意不弹「确认登录密码」。</b>`/usage/token` 不是纯查询接口 —— 它要拿到
 * 该账号的中继 key，服务端因此会走一次开通流程；进程重启后内存里的密码没了，
 * 这个接口就答 428，前端随即弹密码框。</p>
 *
 * <p>但余额只是**辅助信息**（页面上是「余额 ¥12.34」这种小字，取不到就不显示），
 * 让它把整个页面变成「请输入登录密码」，代价和收益完全不成比例：用户只是刷新了一下
 * 论文页，就被告知要重新输密码，而真正要密码的生成操作可能根本还没开始。
 * 所以这里关掉自动弹窗，让 428 静默失败、余额显示为「--」；等用户真正点生成时，
 * 生成请求自己会带上弹窗（那条路径上补密码是有意义的）。</p>
 *
 * <p>`force` 只该在「刚刚确定扣过费 / 退过款」时传：后端的余额快照默认有 3 分钟 TTL
 * （保护 New API 20 次 / 20 分钟的限额），不带它的话，页面刷新再多次也还是旧数字。
 * 服务端另有最小刷新间隔，重复调用不会额外打上游。</p>
 */
export async function getTokenUsage(
  options: { force?: boolean } = {},
): Promise<TokenUsageSnapshot> {
  const data = await requestJson<RawTokenUsage>(
    options.force ? '/usage/token?refresh=true' : '/usage/token',
    {
      promptForSessionPassword: false,
    },
  )
  return {
    maskedKey: text(data.maskedKey),
    tokenName: text(data.tokenName),
    totalGranted: count(data.totalGranted),
    totalUsed: count(data.totalUsed),
    totalAvailable: count(data.totalAvailable),
    currency: text(data.currency) || 'CNY',
    totalGrantedCny: count(data.totalGrantedCny),
    totalUsedCny: count(data.totalUsedCny),
    totalAvailableCny: count(data.totalAvailableCny),
    quotaPerUnit: optionalPositive(data.quotaPerUnit),
    usdExchangeRate: optionalPositive(data.usdExchangeRate),
    unlimitedQuota: data.unlimitedQuota === true,
    expiresAt: toTimeText(data.expiresAt) || null,
    lastSyncedAt: toTimeText(data.lastSyncedAt) || null,
  }
}

/** 按日汇总普通对话与智能体对话已经记录的 Token 用量。 */
export async function getTokenUsageHistory(days: UsagePeriodDays): Promise<TokenUsageHistory> {
  const data = await requestJson<RawTokenUsageHistory>(
    `/usage/token/history?days=${encodeURIComponent(String(days))}`,
  )
  const rawDaily = Array.isArray(data.daily) ? data.daily : []
  const daily = rawDaily
    .map((item) => normalizeDaily(item as RawDailyTokenUsage))
    .filter((item): item is DailyTokenUsage => item !== null)
    .sort((left, right) => left.date.localeCompare(right.date))

  return {
    days: count(data.days) || days,
    from: text(data.from),
    to: text(data.to),
    totalPromptTokens: count(data.totalPromptTokens),
    totalCompletionTokens: count(data.totalCompletionTokens),
    totalTokens: count(data.totalTokens),
    daily,
  }
}

/**
 * 当前账户在 New API 中的流水日志。
 *
 * 后端不再只取 `type=2`（消费），失败任务的退款行（`type=6`）也在这份列表里，
 * 所以「扣了钱又没出片」的用户能当场看到额度已经退回，而不是只看到一条扣费。
 */
export async function getTokenConsumptionLogs(
  page = 1,
  pageSize = 20,
): Promise<TokenConsumptionLogPage> {
  const requestedPage = positiveCount(page, 1)
  const requestedPageSize = positiveCount(pageSize, 20)
  const data = await requestJson<RawTokenConsumptionLogPage>(
    `/usage/token/logs?page=${encodeURIComponent(String(requestedPage))}&pageSize=${encodeURIComponent(String(requestedPageSize))}`,
  )
  const rawItems = Array.isArray(data.items) ? data.items : []
  const items = rawItems
    .map((item) => normalizeConsumptionLog(item as RawTokenConsumptionLogItem))
    .filter((item): item is TokenConsumptionLogItem => item !== null)
    .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))

  return {
    page: positiveCount(data.page, requestedPage),
    pageSize: positiveCount(data.pageSize, requestedPageSize),
    total: Math.floor(count(data.total)),
    items,
  }
}
