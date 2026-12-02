/**
 * 提示词里的「@参考图」引用（视频生成 3.0、智能修图共用）。
 *
 * 最初从 AI 画布（twitcanva/src/components/canvas/NodeControls.tsx）搬过来，规则刻意逐条对齐：
 * 同一个 token 前缀、同一套锚点判定、同一段提交前索引说明。三个入口用户看到的是同一种写法，
 * 出问题时也能对着同一套规则排查，不必记几套。
 *
 * 与画布的差异只有一处：这几个模块的参考图列表可以直接删中间某张（画布是拖拽排序），
 * 删完编号会整体前移，所以这里多一个 `shiftReferenceMentionsAfterRemoval`，
 * 否则 @参考图2 会悄悄指到删完之后的新第 2 张图上。
 */

/** 提示词里 @ 出来的参考图叫什么；要换成上游那套写法（部分中转是「@图片1」）只改这里 */
export const REFERENCE_MENTION_PREFIX = '参考图'

/** 我们自己追加的索引说明的开头，用来识别并剥离，避免重复提交时越滚越长 */
export const REFERENCE_INDEX_MARKER = '[参考图索引]'

/** 提示词拆分后的一段：mention 为 true 表示这段就是 @ 引用，需要上色 */
export interface PromptMentionPart {
  text: string
  mention: boolean
}

/** @ 选择器里的一个候选：编号（0 起）+ 缩略图 + 展示名 */
export interface PromptMentionCandidate {
  index: number
  url: string
  label: string
}

const MENTION_TOKEN_SOURCE = `@${REFERENCE_MENTION_PREFIX}\\d+(?!\\d)`

/**
 * 光标前那个 @ 是不是「引用锚点」—— 是就返回它的下标，不是返回 -1。
 *
 * 判断只看两件事：
 * 1. @ 前面不能是字母 / 数字 / 邮箱常见符号。否则 `a@b.com`、`@username` 敲到一半就弹列表；
 * 2. @ 到光标之间不能有空白。有空白说明这个 @ 已经写完了，光标在后面的新词里。
 *
 * 不能要求「@ 前面必须是空白」：中文里用户就是贴着前一个字打 @（「在@」），
 * 那样第二个、第三个 @ 永远弹不出来。
 */
export function findMentionAnchor(value: string, caret: number): number {
  if (!value) return -1
  const atIndex = value.lastIndexOf('@', Math.max(0, caret - 1))
  if (atIndex === -1) return -1
  const charBefore = atIndex > 0 ? value[atIndex - 1]! : ''
  if (/[A-Za-z0-9._+-]/.test(charBefore)) return -1
  if (/\s/.test(value.slice(atIndex + 1, caret))) return -1
  return atIndex
}

/** 提示词里已经 @ 过的参考图编号（1 起）；编号后不能紧跟数字，避免「参考图1」吃掉「参考图10」 */
export function mentionedReferenceNumbers(text: string): Set<number> {
  const numbers = new Set<number>()
  if (!text) return numbers
  const pattern = new RegExp(`${MENTION_TOKEN_SOURCE}`, 'g')
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    // match[0] 形如「@参考图12」，取数字部分
    const digits = match[0].slice(1 + REFERENCE_MENTION_PREFIX.length)
    const index = Number(digits)
    if (Number.isFinite(index) && index > 0) numbers.add(index)
  }
  return numbers
}

/** 是否像「参考图N」这样的完整 token（用于正文上色，避免把普通以 @ 开头的片段点亮） */
function isFullMentionToken(part: string): boolean {
  return new RegExp(`^@${REFERENCE_MENTION_PREFIX}\\d+$`).test(part)
}

/**
 * 把提示词拆成「普通文本 / @ 引用」两类片段，供彩色文字层渲染。
 *
 * 裸 @（刚敲下、还没选图）同样算引用，用同一套颜色：用户在意的是「这个 @ 生效没有」，
 * 分出第二种颜色只会让他再判断一次。
 */
export function splitPromptMentions(text: string): PromptMentionPart[] {
  if (!text) return []
  return text
    .split(new RegExp(`(${MENTION_TOKEN_SOURCE}|@(?![\\w\\u4e00-\\u9fa5]))`, 'g'))
    .map((part) => ({ text: part, mention: part === '@' || isFullMentionToken(part) }))
}

/**
 * 去掉提交时追加的索引说明，还原成用户自己写的那段提示词。
 *
 * 任务记录里存的是提交给上游的完整文本，作品库卡片、详情弹窗、同款创作都会读它；
 * 不剥掉的话，用户会在历史里看到一段自己没写过的说明，同款创作还会越堆越多。
 * 只认「我们追加的那一段」——开头是固定说明、后面每行都是 `- @参考图N = ...`，否则原样返回。
 */
export function stripReferenceMentionLegend(prompt: string): string {
  if (!prompt) return prompt
  const marker = `\n\n${REFERENCE_INDEX_MARKER}`
  const index = prompt.indexOf(marker)
  if (index === -1) return prompt

  const tail = prompt.slice(index + marker.length)
  const [head, ...rest] = tail.split('\n')
  // 第一行必须是我们的固定说明，后面只能是编号行；用户自己写的内容不碰
  if (!head?.includes('本次请求按顺序附带')) return prompt
  if (rest.some((line) => line.trim() && !/^- @.*参考图\d+ = /.test(line))) return prompt

  return prompt.slice(0, index)
}

/**
 * 参考图模式下的提示词强化。
 *
 * 用户用「@参考图2」指认某张参考图，但这个 token 只在我们自己的界面里有意义：
 * 上游拿到的是 prompt 字符串 + 参考图数组，它并不知道「参考图2」对应第几张，
 * 很容易把整句当普通描述读过去，于是图被传了、却没真正被参考。
 *
 * 所以提交前补一段索引说明，把每个 @ 显式映射成「第 N 张参考图」并写明要参考什么。
 * 正文本身不动：用户写的句子保持原样，说明只追加在末尾。
 *
 * 幂等：先剥掉上一次的说明再拼，重试 / 同款创作不会叠加出第二段。
 */
export function emphasizeReferenceMentions(prompt: string, referenceCount: number): string {
  const base = stripReferenceMentionLegend(prompt ?? '')
  if (!base || referenceCount <= 0) return base

  const mentioned = [...mentionedReferenceNumbers(base)].sort((a, b) => a - b)
  // 没写 @ 就不加噪音：模型对无用的索引说明只会更困惑
  if (mentioned.length === 0) return base

  const lines = mentioned.map((index) =>
    index <= referenceCount
      ? // 命中实际送出的图：写成硬约束，而不是「可以参考」
        `- @参考图${index} = 第 ${index} 张参考图：必须严格参考该图中的人物长相、服装、场景与风格。`
      : // 编号越界（图还没传完 / 已被上限截断）：让模型忽略，别把姿势猜成别的图
        `- @参考图${index} = 第 ${index} 张参考图：本次请求未附带这张图，忽略该引用。`,
  )

  return [
    base,
    '',
    `${REFERENCE_INDEX_MARKER} 本次请求按顺序附带 ${referenceCount} 张参考图（第 1 张…第 ${referenceCount} 张）。提示词中的 @ 引用含义如下：`,
    ...lines,
  ].join('\n')
}

/**
 * 删掉第 removedNumber 张参考图后，把提示词里的编号对齐。
 *
 * 后面的编号整体前移一位；指向被删那张的引用一并抹掉（连同一个空格），
 * 留着只会指向别的图，比没有更糟。
 */
export function shiftReferenceMentionsAfterRemoval(prompt: string, removedNumber: number): string {
  if (!prompt || removedNumber <= 0) return prompt
  // 把 token 后面那个空格一起匹配进来：删掉引用时不至于留下双空格，
  // 改写编号时也能把原来的空格原样还回去（末尾没有空格就不要凭空补一个）。
  const pattern = new RegExp(`(${MENTION_TOKEN_SOURCE})( ?)`, 'g')
  return prompt.replace(pattern, (whole: string, token: string, space: string) => {
    const index = Number(token.slice(1 + REFERENCE_MENTION_PREFIX.length))
    if (!Number.isFinite(index)) return whole
    if (index === removedNumber) return ''
    if (index > removedNumber) return `@${REFERENCE_MENTION_PREFIX}${index - 1}${space}`
    return whole
  })
}
