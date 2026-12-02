import { describe, expect, it } from 'vitest'
import { summarizeFileUsages, usageNoticeNode } from './fileUsageNotice'
import type { FileUsage } from '@/api/imageWorks'

function usage(fileId: number, groups: FileUsage['groups'], total?: number): FileUsage {
  return {
    fileId,
    total: total ?? groups.reduce((sum, group) => sum + group.count, 0),
    groups,
  }
}

describe('summarizeFileUsages', () => {
  it('没有引用时不显示任何提示', () => {
    const summary = summarizeFileUsages([usage(1, []), usage(2, [])])
    expect(summary.total).toBe(0)
    expect(summary.lines).toEqual([])
    expect(usageNoticeNode(summary, '这张图')).toBeNull()
  })

  it('按页面合并同一模块的多张图，并保留样本', () => {
    const summary = summarizeFileUsages([
      usage(1, [{ module: 'commerce', label: '电商历史', count: 2, samples: ['白底主图'] }]),
      usage(2, [{ module: 'commerce', label: '电商历史', count: 1, samples: ['模特换装'] }]),
    ])
    expect(summary.total).toBe(3)
    expect(summary.lines).toEqual(['电商历史 3 处（白底主图、模特换装）'])
  })

  it('每个页面最多留两条样本，避免提示变成一长串', () => {
    const summary = summarizeFileUsages([
      usage(1, [
        {
          module: 'commerce',
          label: '电商历史',
          count: 5,
          samples: ['甲', '乙', '丙'],
        },
      ]),
    ])
    expect(summary.lines).toEqual(['电商历史 5 处（甲、乙）'])
  })

  it('没有样本时只报数量，不留空括号', () => {
    const summary = summarizeFileUsages([
      usage(1, [{ module: 'agent', label: 'AI 对话', count: 1, samples: [] }]),
    ])
    expect(summary.lines).toEqual(['AI 对话 1 处'])
    expect(usageNoticeNode(summary, '这张图')).not.toBeNull()
  })

  it('不同页面的顺序按出现顺序排列，同一样本不重复计入', () => {
    const summary = summarizeFileUsages([
      usage(1, [
        { module: 'canvas', label: 'AI 画布素材', count: 1, samples: ['商品图'] },
        { module: 'agent', label: 'AI 对话', count: 1, samples: [] },
      ]),
      usage(2, [{ module: 'canvas', label: 'AI 画布素材', count: 1, samples: ['商品图'] }]),
    ])
    expect(summary.lines).toEqual(['AI 画布素材 2 处（商品图）', 'AI 对话 1 处'])
  })
})
