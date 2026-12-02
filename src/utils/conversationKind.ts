/**
 * 会话归属判定
 * ============
 *
 * 绘画（`/painting`）和早期的视频工作台，都把会话当「作品容器」用：每生成一次就建一个会话，
 * 提示词以一条 user 消息挂在会话下，产物以附件形式指向它。它们和模型对话**共用 `conversations` 表**。
 *
 * 于是必须区分「这是聊天还是作品」，否则这些容器会出现在聊天的对话记录里 ——
 * 点开只有一句提示词和一张图，看上去像画画的指令窜进了模型对话。
 *
 * 现在的口径是后端 `conversation_type`：
 * - 聊天只查 `CHAT`；
 * - 绘画建会话声明 `PAINTING`，作品列表只查 `PAINTING`；
 * - 存量绘画会话由迁移 V94、存量视频会话由迁移 V95 按标题前缀回填。
 *
 * 标题前缀判定仅保留给「后端还没升级」的过渡期兜底：前端拿到列表后再过滤一次，
 * 避免灰度期间旧后端把作品容器混进来。后端就绪时这里是空操作。
 */

/** 后端 `conversation_type` 取值：模型对话 */
export const CONVERSATION_TYPE_CHAT = 'CHAT'

/** 后端 `conversation_type` 取值：绘画作品容器 */
export const CONVERSATION_TYPE_PAINTING = 'PAINTING'

/** 后端 `conversation_type` 取值：视频工作台容器（仅存量数据，不开放创建） */
export const CONVERSATION_TYPE_VIDEO = 'VIDEO'

/** 绘画会话标题前缀，与绘画页创建会话时的拼法一致 */
export const PAINTING_TITLE_PREFIX = 'AI绘画：'

/** 视频工作台会话标题前缀，存量数据里还在用 */
export const VIDEO_TITLE_PREFIX = 'AI视频：'

/** 作品容器的标题前缀，聊天历史里一律不显示 */
const WORKBENCH_TITLE_PREFIXES = [PAINTING_TITLE_PREFIX, VIDEO_TITLE_PREFIX]

/**
 * 这个会话是不是绘画模块建的（标题兜底判定，不涉及请求）。
 *
 * 只用于兼容旧后端：新接口已经能按类型过滤，这里的命中率不影响正确性，
 * 只影响灰度期多藏几条聊天记录的风险，所以宁可判定保守。
 */
export function isPaintingConversationTitle(title?: string | null): boolean {
  return (title || '').startsWith(PAINTING_TITLE_PREFIX)
}

/** 这个会话是不是视频工作台建的（存量数据兜底判定） */
export function isVideoConversationTitle(title?: string | null): boolean {
  return (title || '').startsWith(VIDEO_TITLE_PREFIX)
}

/**
 * 这个会话是不是「作品容器」，而不是真正的模型对话。
 *
 * 聊天历史只需要模型对话，所以任何命中作品前缀的会话都要剔除。
 */
export function isWorkbenchConversationTitle(title?: string | null): boolean {
  const value = title || ''
  return WORKBENCH_TITLE_PREFIXES.some((prefix) => value.startsWith(prefix))
}
