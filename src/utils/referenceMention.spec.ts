import { describe, expect, it } from 'vitest'
import {
  emphasizeReferenceMentions,
  findMentionAnchor,
  mentionedReferenceNumbers,
  shiftReferenceMentionsAfterRemoval,
  splitPromptMentions,
  stripReferenceMentionLegend,
} from './referenceMention'

describe('findMentionAnchor', () => {
  it('triggers on the very first @ of the prompt', () => {
    expect(findMentionAnchor('@', 1)).toBe(0)
  })

  it('triggers when @ is typed right after a Chinese character', () => {
    // 中文用户不会在字和 @ 之间敲空格，第二个 @ 必须也能弹
    expect(findMentionAnchor('一只猫在@', 5)).toBe(4)
  })

  it('triggers on a later @ in the middle of a sentence', () => {
    const value = '@参考图2 的女孩在@'
    expect(findMentionAnchor(value, value.length)).toBe(10)
  })

  it('does not trigger once the mention is finished with a space', () => {
    expect(findMentionAnchor('@参考图2 ', 6)).toBe(-1)
  })

  it('does not trigger when the caret moved into a new word', () => {
    expect(findMentionAnchor('@参考图2 的', 6)).toBe(-1)
  })

  it('does not trigger inside an email address', () => {
    expect(findMentionAnchor('a@b.com', 3)).toBe(-1)
    expect(findMentionAnchor('user@example.com', 5)).toBe(-1)
  })

  it('triggers after spaces and punctuation', () => {
    expect(findMentionAnchor('看 @参考', 4)).toBe(2)
    expect(findMentionAnchor('好的，@', 4)).toBe(3)
  })

  it('returns -1 for empty text', () => {
    expect(findMentionAnchor('', 0)).toBe(-1)
  })
})

describe('splitPromptMentions', () => {
  it('marks @参考图N and bare @ as mentions', () => {
    const parts = splitPromptMentions('@参考图2 的女孩在@')
    const mentions = parts.filter((part) => part.mention).map((part) => part.text)
    expect(mentions).toEqual(['@参考图2', '@'])
  })

  it('keeps plain text with a stray @ unhighlighted', () => {
    const parts = splitPromptMentions('@abc 这段不该高亮')
    expect(parts.every((part) => !part.mention)).toBe(true)
  })

  it('does not let 参考图1 swallow 参考图12', () => {
    const parts = splitPromptMentions('@参考图12')
    expect(parts.filter((part) => part.mention).map((part) => part.text)).toEqual(['@参考图12'])
  })

  it('returns an empty list for empty text', () => {
    expect(splitPromptMentions('')).toEqual([])
  })
})

describe('mentionedReferenceNumbers', () => {
  it('collects distinct numbers, ignoring duplicates and out-of-range text', () => {
    expect(
      [...mentionedReferenceNumbers('@参考图2 和 @参考图10 还有 @参考图2')].sort((a, b) => a - b),
    ).toEqual([2, 10])
  })

  it('returns an empty set without mentions', () => {
    expect(mentionedReferenceNumbers('小猫在跑').size).toBe(0)
  })
})

describe('emphasizeReferenceMentions', () => {
  it('appends an index legend for every mentioned reference', () => {
    const result = emphasizeReferenceMentions('让 @参考图2 里的人转身', 3)
    expect(result).toContain('让 @参考图2 里的人转身')
    expect(result).toContain('[参考图索引]')
    expect(result).toContain('按顺序附带 3 张参考图')
    expect(result).toContain('- @参考图2 = 第 2 张参考图')
  })

  it('marks out-of-range mentions as not attached', () => {
    const result = emphasizeReferenceMentions('@参考图5 走路', 2)
    expect(result).toContain('本次请求未附带这张图，忽略该引用')
  })

  it('leaves the prompt untouched when there is nothing to explain', () => {
    expect(emphasizeReferenceMentions('小猫在跑', 3)).toBe('小猫在跑')
    expect(emphasizeReferenceMentions('@参考图1 在跑', 0)).toBe('@参考图1 在跑')
    expect(emphasizeReferenceMentions('', 3)).toBe('')
  })

  it('is idempotent so retries do not stack legends', () => {
    const once = emphasizeReferenceMentions('@参考图1 在跑', 1)
    const twice = emphasizeReferenceMentions(once, 1)
    expect(twice).toBe(once)
  })

  it('round-trips through stripReferenceMentionLegend', () => {
    const prompt = '让 @参考图1 和 @参考图3 同框'
    expect(stripReferenceMentionLegend(emphasizeReferenceMentions(prompt, 3))).toBe(prompt)
  })
})

describe('stripReferenceMentionLegend', () => {
  it('keeps user text that merely looks like a marker but is not ours', () => {
    const prompt = '正文\n\n[参考图索引] 我自己写的说明\n不是我们的格式'
    expect(stripReferenceMentionLegend(prompt)).toBe(prompt)
  })

  it('keeps the prompt unchanged when no legend exists', () => {
    expect(stripReferenceMentionLegend('小猫在跑')).toBe('小猫在跑')
    expect(stripReferenceMentionLegend('')).toBe('')
  })
})

describe('shiftReferenceMentionsAfterRemoval', () => {
  it('drops the removed reference and shifts later numbers down', () => {
    const prompt = '@参考图1 在跑，@参考图2 跳舞，@参考图3 入镜'
    expect(shiftReferenceMentionsAfterRemoval(prompt, 2)).toBe('@参考图1 在跑，跳舞，@参考图2 入镜')
  })

  it('keeps numbers below the removed one untouched', () => {
    expect(shiftReferenceMentionsAfterRemoval('@参考图1 在跑', 3)).toBe('@参考图1 在跑')
  })

  it('shifts later numbers even when the removed one was never mentioned', () => {
    expect(shiftReferenceMentionsAfterRemoval('@参考图1 和 @参考图3 同框', 2)).toBe(
      '@参考图1 和 @参考图2 同框',
    )
  })

  it('only rewrites whole tokens', () => {
    expect(shiftReferenceMentionsAfterRemoval('@参考图12', 1)).toBe('@参考图11')
  })
})
