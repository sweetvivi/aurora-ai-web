import { describe, expect, it } from 'vitest'
import {
  PAINTING_TITLE_PREFIX,
  VIDEO_TITLE_PREFIX,
  isPaintingConversationTitle,
  isVideoConversationTitle,
  isWorkbenchConversationTitle,
} from './conversationKind'

/**
 * 绘画会话的标题约定（灰度期兜底）。
 *
 * 正式口径是后端 `conversation_type`；聊天侧已按 `CHAT` 过滤。
 * 这里的前缀判定只在「前端先上、后端未升级」时挡住作品容器。
 */
describe('isPaintingConversationTitle', () => {
  it('绘画会话被认出', () => {
    expect(isPaintingConversationTitle(`${PAINTING_TITLE_PREFIX}一只戴帽子的猫`)).toBe(true)
    expect(isPaintingConversationTitle('AI绘画：')).toBe(true)
  })

  it('普通对话不误伤', () => {
    expect(isPaintingConversationTitle('杭州旅行计划')).toBe(false)
    expect(isPaintingConversationTitle('帮我画一只猫')).toBe(false)
    // 前缀必须出现在开头才算
    expect(isPaintingConversationTitle('关于 AI绘画：的讨论')).toBe(false)
  })

  it('空标题按非绘画处理，不抛错', () => {
    expect(isPaintingConversationTitle('')).toBe(false)
    expect(isPaintingConversationTitle(null)).toBe(false)
    expect(isPaintingConversationTitle(undefined)).toBe(false)
  })
})

/** 视频工作台早期也把每次生成存成一个会话，标题带 `AI视频：` */
describe('isVideoConversationTitle', () => {
  it('视频会话被认出', () => {
    expect(isVideoConversationTitle(`${VIDEO_TITLE_PREFIX}a cat walking on the beach`)).toBe(true)
  })

  it('普通对话不误伤', () => {
    expect(isVideoConversationTitle('怎么做 AI 视频')).toBe(false)
    expect(isVideoConversationTitle('关于 AI视频：的讨论')).toBe(false)
  })
})

/**
 * 聊天历史只留模型对话：任何「作品容器」（绘画 / 视频）都要剔除。
 * 这条是多模块共用的总闸，新增工作台模块时改这里即可。
 */
describe('isWorkbenchConversationTitle', () => {
  it('绘画与视频的容器会话都算作品容器', () => {
    expect(isWorkbenchConversationTitle(`${PAINTING_TITLE_PREFIX}一只戴帽子的猫`)).toBe(true)
    expect(isWorkbenchConversationTitle(`${VIDEO_TITLE_PREFIX}一段海浪`)).toBe(true)
  })

  it('真正的模型对话不算作品容器', () => {
    expect(isWorkbenchConversationTitle('杭州旅行计划')).toBe(false)
    expect(isWorkbenchConversationTitle('帮我画一只猫')).toBe(false)
    expect(isWorkbenchConversationTitle('')).toBe(false)
    expect(isWorkbenchConversationTitle(null)).toBe(false)
    expect(isWorkbenchConversationTitle(undefined)).toBe(false)
  })
})
