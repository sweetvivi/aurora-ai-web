import { describe, expect, it } from 'vitest'
import {
  MESSAGE_TIME_GAP_MS,
  buildMessageTimeLabels,
  formatHistoryRelativeTime,
  formatWeChatTime,
  historyGroupLabel,
  parseMessageTime,
} from './formatMessageTime'

describe('formatMessageTime', () => {
  it('parses ISO and space-separated timestamps', () => {
    expect(parseMessageTime('2026-10-29T08:30:00')).toBe(Date.parse('2026-10-29T08:30:00'))
    expect(parseMessageTime('2026-10-29 08:30:00')).toBe(Date.parse('2026-10-29T08:30:00'))
    expect(parseMessageTime('')).toBeNull()
    expect(parseMessageTime(undefined)).toBeNull()
  })

  it('formats compact history relative times', () => {
    const now = Date.parse('2026-10-29T18:00:00')
    expect(formatHistoryRelativeTime('2026-10-29T17:59:30', now)).toBe('刚刚')
    expect(formatHistoryRelativeTime('2026-10-29T09:05:00', now)).toBe('今天 09:05')
    expect(formatHistoryRelativeTime('2026-10-28T09:05:00', now)).toBe('昨天')
    expect(formatHistoryRelativeTime('2026-10-26T09:05:00', now)).toBe('3天前')
    expect(formatHistoryRelativeTime('2026-03-01T09:05:00', now)).toBe('3月1日')
    expect(formatHistoryRelativeTime('2025-03-01T09:05:00', now)).toBe('2025/3/1')
    expect(formatHistoryRelativeTime(undefined, now)).toBeNull()
  })

  it('groups history by calendar day, not rolling 24h', () => {
    const now = Date.parse('2026-10-29T02:00:00')
    // 昨天 22:00：距现在不到 24h，但自然日应是「昨天」
    expect(historyGroupLabel('2026-10-28T22:00:00', now)).toBe('昨天')
    expect(historyGroupLabel('2026-10-29T01:00:00', now)).toBe('今天')
    expect(historyGroupLabel('2026-10-27T12:00:00', now)).toBe('近 7 天')
    expect(historyGroupLabel('2026-10-01T12:00:00', now)).toBe('更早')
    expect(historyGroupLabel(undefined, now)).toBe('更早')
  })

  it('formats like WeChat relative dates', () => {
    const now = Date.parse('2026-10-29T18:00:00')
    expect(formatWeChatTime(Date.parse('2026-10-29T09:05:00'), now)).toBe('09:05')
    expect(formatWeChatTime(Date.parse('2026-10-28T09:05:00'), now)).toBe('昨天 09:05')
    expect(formatWeChatTime(Date.parse('2026-10-26T09:05:00'), now)).toBe('星期一 09:05')
    expect(formatWeChatTime(Date.parse('2026-03-01T09:05:00'), now)).toBe('3月1日 09:05')
    expect(formatWeChatTime(Date.parse('2025-03-01T09:05:00'), now)).toBe('2025年3月1日 09:05')
  })

  it('inserts labels only for first message and after gap', () => {
    const t0 = '2026-10-29T10:00:00'
    const t1 = '2026-10-29T10:01:00'
    const t2Ms = Date.parse(t1) + MESSAGE_TIME_GAP_MS + 1
    const labels = buildMessageTimeLabels(
      [
        { createdAt: t0 },
        { createdAt: t1 },
        { createdAt: new Date(t2Ms).toISOString() },
        { createdAt: undefined },
      ],
      Date.parse('2026-10-29T18:00:00'),
    )
    expect(labels[0]).toBe('10:00')
    expect(labels[1]).toBeNull()
    expect(labels[2]).toBeTruthy()
    expect(labels[3]).toBeNull()
  })
})
