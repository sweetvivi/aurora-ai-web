/** 与微信一致：相邻消息间隔超过该阈值才再插时间条 */
export const MESSAGE_TIME_GAP_MS = 5 * 60 * 1000

export function parseMessageTime(value?: string | null): number | null {
  if (!value) return null
  const normalized = value.includes('T') ? value : value.replace(' ', 'T')
  const ms = Date.parse(normalized)
  return Number.isFinite(ms) ? ms : null
}

/** 历史侧栏分组：按自然日（与 ChatGPT 等一致），不用滚动 24h */
export type HistoryGroupLabel = '今天' | '昨天' | '近 7 天' | '更早'

export function historyGroupLabel(
  value?: string | null,
  nowMs = Date.now(),
): HistoryGroupLabel {
  const ms = parseMessageTime(value)
  if (ms == null) return '更早'
  const dayDiff = Math.round((startOfDay(new Date(nowMs)) - startOfDay(new Date(ms))) / 86_400_000)
  if (dayDiff <= 0) return '今天'
  if (dayDiff === 1) return '昨天'
  if (dayDiff < 7) return '近 7 天'
  return '更早'
}

/** 历史列表副行：精简相对时间；无效时间戳返回 null（侧栏有分组时不必再显示） */
export function formatHistoryRelativeTime(
  value?: string | null,
  nowMs = Date.now(),
): string | null {
  const ms = parseMessageTime(value)
  if (ms == null) return null
  const delta = Math.max(0, nowMs - ms)
  if (delta < 60_000) return '刚刚'
  const d = new Date(ms)
  const now = new Date(nowMs)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  const dayDiff = Math.round((startOfDay(now) - startOfDay(d)) / 86_400_000)
  if (dayDiff === 0) return `今天 ${hm}`
  if (dayDiff === 1) return '昨天'
  if (dayDiff > 1 && dayDiff < 30) return `${dayDiff}天前`
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日`
  }
  return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`
}

/** 微信风格相对日期 + 时分 */
export function formatWeChatTime(ms: number, nowMs = Date.now()): string {
  const d = new Date(ms)
  const now = new Date(nowMs)
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  const dayDiff = startOfDay(now) - startOfDay(d)
  const days = Math.round(dayDiff / 86_400_000)

  if (days === 0) return hm
  if (days === 1) return `昨天 ${hm}`
  if (days > 1 && days < 7) {
    const week = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六']
    return `${week[d.getDay()]} ${hm}`
  }
  if (d.getFullYear() === now.getFullYear()) {
    return `${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
  }
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${hm}`
}

/** 按间隔为每条消息生成前置时间文案；无时间戳则跳过 */
export function buildMessageTimeLabels(
  messages: { createdAt?: string | null }[],
  nowMs = Date.now(),
): (string | null)[] {
  const labels: (string | null)[] = []
  let prevTs: number | null = null
  for (const m of messages) {
    const ts = parseMessageTime(m.createdAt)
    if (ts == null) {
      labels.push(null)
      continue
    }
    if (prevTs == null || ts - prevTs >= MESSAGE_TIME_GAP_MS) {
      labels.push(formatWeChatTime(ts, nowMs))
    } else {
      labels.push(null)
    }
    prevTs = ts
  }
  return labels
}

function pad2(n: number) {
  return String(n).padStart(2, '0')
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}
