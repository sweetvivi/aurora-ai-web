/**
 * 删除前的引用提示
 * =================
 *
 * 删除附件是不可逆的（字节会被一起清掉），而同一个附件可能同时被电商历史、AI 对话、
 * 画布素材引用着。删掉之后那些位置只会表现为「破图」「附件 404」「素材卡消失」，
 * 用户根本不会把它和自己刚才的删除操作联系起来 —— 所以要在删之前说清楚。
 *
 * 这里只做两件事：把接口返回的分组压成一段人话、拼成消息框正文。
 * 真正的判定（是不是同一个账号、有没有引用）在服务端 `FileUsageService` 里。
 */
import { h, type VNode } from 'vue'
import type { FileUsage } from '@/api/imageWorks'

export interface UsageSummary {
  /** 引用总数；0 表示删了不影响别的页面 */
  total: number
  /** 每个页面一行，如「电商历史 2 处（白底主图、模特换装）」 */
  lines: string[]
}

/** 按页面把多张图的引用合并成一段摘要（批量删除时会有多张同时带引用） */
export function summarizeFileUsages(usages: FileUsage[]): UsageSummary {
  const byLabel = new Map<string, { count: number; samples: string[] }>()
  let total = 0

  for (const usage of usages) {
    total += usage.total
    for (const group of usage.groups) {
      const entry = byLabel.get(group.label) ?? { count: 0, samples: [] }
      entry.count += group.count
      for (const sample of group.samples) {
        // 每个页面最多留两条样本：够认出是哪张图/哪段对话，再多就是噪音
        if (entry.samples.length < 2 && !entry.samples.includes(sample)) {
          entry.samples.push(sample)
        }
      }
      byLabel.set(group.label, entry)
    }
  }

  const lines = [...byLabel.entries()].map(([label, entry]) =>
    entry.samples.length
      ? `${label} ${entry.count} 处（${entry.samples.join('、')}）`
      : `${label} ${entry.count} 处`,
  )
  return { total, lines }
}

/**
 * 拼成消息框正文。
 *
 * @param subject 主语，如「这张图」「已选的 3 张图」
 * @returns 没有引用时返回 null，调用方回退到原来的「删除后无法恢复」文案
 */
export function usageNoticeNode(summary: UsageSummary, subject: string): VNode | null {
  if (summary.total <= 0) return null
  return h('div', { style: 'line-height: 1.7' }, [
    h('p', { style: 'margin: 0' }, `${subject}还在 ${summary.total} 处被使用，删除后这些位置会失效：`),
    ...summary.lines.map((line) =>
      h('p', { style: 'margin: 4px 0 0; color: #b23c3c' }, `· ${line}`),
    ),
  ])
}
