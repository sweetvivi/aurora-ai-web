import { describe, expect, it } from 'vitest'
import {
  DEFAULT_TOOL,
  READY_TOOLS,
  TOOL_FALLBACKS,
  TOOL_MATRIX,
  TOOL_PROMPTS,
  isToolReady,
  promptTemplateFor,
  resolveToolClick,
} from './toolSupport'

describe('isToolReady', () => {
  it('accepts every tool the page can actually generate with', () => {
    for (const tool of READY_TOOLS) expect(isToolReady(tool)).toBe(true)
  })

  it('rejects tools that were removed from the matrix', () => {
    // 智能识别 / 批量处理 / 其他 已从工具矩阵删掉；这里留着断言是为了
    // 防止它们哪天又被加回工具栏却没配任何实现。
    for (const tool of ['智能识别', '批量处理', '其他']) {
      expect(isToolReady(tool)).toBe(false)
    }
  })

  it('treats blank input as not ready', () => {
    expect(isToolReady('')).toBe(false)
    expect(isToolReady('   ')).toBe(false)
  })
})

describe('TOOL_PROMPTS', () => {
  it('never claims a template for a tool that can already generate', () => {
    // 模板是给「没有专用接口、但能用重绘表达」的工具准备的。
    // 给已就绪的工具也配模板，会让两套路径并存，迟早对不上。
    for (const tool of READY_TOOLS) expect(TOOL_PROMPTS[tool]).toBeUndefined()
  })

  it('writes every template as an edit, not a fresh drawing', () => {
    // 这类需求最容易翻车的地方是模型顺手把主体也换了：模板里必须点名保持不变。
    for (const [tool, text] of Object.entries(TOOL_PROMPTS)) {
      expect(text, tool).toMatch(/不变|保持|不改变|主体/)
      expect(text.length, tool).toBeGreaterThan(20)
    }
  })

  it('handles matting here instead of the smart-editing endpoint', () => {
    // `/smart-editing/matting` 底层就是「图 + 固定提示词」的图像编辑调用，
    // 结果会记到 source=smart_edit，于是绘画页点的抠图跑到「修图成果」里去。
    // 既然模型调用一样，就走本页的重绘链路，归属才对。
    expect(promptTemplateFor('智能抠图')).toContain('背景')
    expect(promptTemplateFor('图片融合')).toContain('融合')
  })

  it('returns null for an unknown tool', () => {
    expect(promptTemplateFor('尺寸调整')).toBeNull()
    expect(promptTemplateFor('')).toBeNull()
  })
})

describe('resolveToolClick', () => {
  it('selects the tool when it is ready', () => {
    expect(resolveToolClick('参考图重绘')).toEqual({
      select: '参考图重绘',
      promptText: null,
      notice: null,
    })
    expect(resolveToolClick('  文生图  ')).toEqual({
      select: '文生图',
      promptText: null,
      notice: null,
    })
  })

  it('fills the prompt box for a template tool instead of switching the mode', () => {
    const click = resolveToolClick('风格转换')
    expect(click.select).toBeNull()
    expect(click.promptText).toBe(TOOL_PROMPTS['风格转换'])
    expect(click.notice).toContain('提示词')
  })

  it('leaves the current tool untouched for an unfinished one', () => {
    // select 必须是 null：返回工具名会让它顶掉「文生图」，
    // 整页随即卡进「选什么都不能生成」的状态。
    const click = resolveToolClick('批量处理')
    expect(click.select).toBeNull()
    expect(click.promptText).toBeNull()
    expect(click.notice).toContain('即将上线')
  })

  it('keeps the default selection usable after any unfinished click', () => {
    expect(isToolReady(DEFAULT_TOOL)).toBe(true)
    expect(resolveToolClick(DEFAULT_TOOL).select).toBe(DEFAULT_TOOL)
  })
})

describe('TOOL_MATRIX', () => {
  it('does not show the removed size adjustment tool', () => {
    expect(TOOL_MATRIX.flatMap((group) => group.items).map((tool) => tool.name)).not.toContain('尺寸调整')
  })

  it('gives every tool on screen something to do when clicked', () => {
    // 用户能看到的就是这块矩阵。任何一个工具点了只回一句「暂不可用」，
    // 都是这轮在修的问题——所以新加工具必须同时配上工具库入口、模板、动作或替代建议。
    const orphans: string[] = []
    for (const group of TOOL_MATRIX) {
      for (const tool of group.items) {
        const handled =
          isToolReady(tool.name) ||
          Boolean(tool.library) ||
          promptTemplateFor(tool.name) !== null ||
          tool.name in TOOL_FALLBACKS
        if (!handled) orphans.push(`${group.title} / ${tool.name}`)
      }
    }
    expect(orphans).toEqual([])
  })

  it('points every library shortcut at a category the library really has', () => {
    // 分类名是后端数据（`commerce_tools.category`，V81/V82 种子）。写错一个字，
    // 页面就会打开工具库却停在一个不存在的分类上——右侧空白，看起来像没加载出来。
    // 这份清单与迁移脚本里的 category 值必须一字不差。
    const KNOWN_CATEGORIES = [
      '抠图去背',
      '修复增强',
      '风格转换',
      '人像美化',
      '调色与光效',
      '创意与合成',
    ]
    const known = new Set(KNOWN_CATEGORIES)
    const unknown = TOOL_MATRIX.flatMap((group) =>
      group.items
        .filter((tool) => tool.library && !known.has(tool.library))
        .map((tool) => `${group.title} / ${tool.name} → ${tool.library}`),
    )
    expect(unknown).toEqual([])
  })

  it('has no duplicate tool names across groups', () => {
    const seen = TOOL_MATRIX.flatMap((group) => group.items.map((tool) => tool.name))
    expect(seen.length).toBe(new Set(seen).size)
  })
})
