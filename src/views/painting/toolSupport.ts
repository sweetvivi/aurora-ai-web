/**
 * 绘画页工具条摆了几十个工具名，但只有这四个能真正落实成一次生成。
 *
 * 其余工具以前的行为是：弹一句「专用编辑接口暂未提供」，**然后照常按文生图提交**，
 * 用户点「智能抠图」拿到的是一张重绘的图，积分照扣。现在的约定是：
 * 未接入的工具不改变当前生成方式，也不允许提交。
 *
 * 判断一个新工具该怎么接，先看它的本质：
 * - 只是「换一段提示词」→ 加进 `TOOL_PROMPTS`，别去写接口；
 * - 需要额外输入（蒙版、裁剪框、目标尺寸）→ 才值得补提交分支，最后加进 `READY_TOOLS`。
 * 反过来做就会重演那次「警告完照做」。
 */
export const READY_TOOLS = ['文生图', '参考图重绘', '图片重绘', '参考图'] as const

/** 页面初始生成方式，也是未接入工具发生点选时的实际保底。 */
export const DEFAULT_TOOL: string = '文生图'

const ready = new Set<string>(READY_TOOLS)

/** 这个工具能不能真的生成一次。提交前的最后一道闸门也用它。 */
export function isToolReady(name: string): boolean {
  return ready.has(name.trim())
}

export interface ToolClick {
  /** 应当切换到的生成方式；`null` 表示保持原值不动。 */
  select: string | null
  /** 要填进输入框的提示词模板；`null` 表示不动输入框。 */
  promptText: string | null
  /** 需要提示给用户的文案；`null` 表示静默生效。 */
  notice: string | null
}

/**
 * 这些工具**本质就是提示词模板**，用「参考图重绘」提交本来就是对的。
 *
 * 之前对它们也说「专用编辑接口暂未提供」，反而误导：用户以为缺的是算法，
 * 其实缺的只是一段默认提示词。点选后把模板填进输入框、允许用户改，比
 * 假装有个专用接口诚实得多，也比什么都不给有用。
 *
 * 每条都写明「保持主体/构图不变」——这类需求是**编辑**而不是重新创作，
 * 不说清楚模型会顺手把人也换了。
 *
 * 矩阵里已经能在工具库对上分类的工具（智能抠图 / 图片融合 / 风格转换 …），
 * 点卡片时走的是工具库那条路，这里的模板退居兜底：工具库加载失败、或后端
 * 分类改了名，至少还有一段能用的提示词，而不是点了没反应。
 *
 * 「智能抠图」特意没有去接 `/smart-editing/matting`：那个接口打开一看就是
 * `imageEditingClient.edit(image + 固定英文提示词)`，和这边的重绘是同一个模型
 * 调用；差别只在结果记账到 `source=smart_edit`，于是用户从绘画页点的抠图会出现在
 * 「修图成果」里。既然底层一样，走本页的链路，归属才是对的。
 */
export const TOOL_PROMPTS: Record<string, string> = {
  智能抠图:
    '去掉背景，只保留画面中的主体，边缘干净、不留背景色残留，主体本身的颜色和质感保持不变。',
  图片融合:
    '把参考图中的主体自然地融合到同一张画面里，保持各主体的原有特征，统一光影方向与透视关系，边缘过渡自然，不出现拼接痕迹。',
  图片处理:
    '在保持主体、构图和人物特征不变的前提下优化这张图：调整亮度与对比度，让色彩自然通透，整体更清晰干净。',
  图片修复:
    '修复这张图的瑕疵：去除噪点、划痕、污渍和压缩伪影，补齐缺失的细节，保持原有内容和风格不变。',
  人像处理:
    '优化这张图的人像：磨皮祛斑、提亮肤色、修饰五官与发丝细节，保持容貌真实自然，不要过度美颜或改变脸型。',
  场景优化:
    '优化这张图的环境氛围：丰富背景层次与光影，增强空间感与真实感，主体保持原样不动。',
  风格转换:
    '把这张图转换成油画风格：笔触清晰、色彩浓郁、有布面质感，保持原有构图和主体位置不变。',
  色彩调整:
    '调整这张图的色调：提升饱和度与对比度，让画面更通透，阴影与高光过渡自然，不改变画面内容。',
  细节优化:
    '提升这张图的清晰度与细节：锐化边缘、增强材质纹理、修复轻微模糊，画面内容保持不变，避免噪点和过度锐化的生硬感。',
  特效处理:
    '为这张图添加电影感光效：柔和的暖色逆光、轻微胶片颗粒，主体依然清晰，氛围自然不夸张。',
  创意设计:
    '以这张图为素材设计一张海报：主体居中或按构图规则摆放，留出标题与文案空间，配色协调，整体有设计感。',
}

/**
 * 还没接、但页面上**有别的办法达到同样目的**的工具。
 *
 * 这类工具不该只说「暂不可用」——用户真正想知道的是「那我现在该怎么办」。
 */
export const TOOL_FALLBACKS: Record<string, string> = {}

/** 这个工具有没有现成的提示词模板。 */
export function promptTemplateFor(name: string): string | null {
  return TOOL_PROMPTS[name.trim()] ?? null
}

/**
 * 点选一个工具之后该发生什么。
 *
 * 优先级：能直接生成 → 切过去；有模板 → 填进输入框；
 * 都没有 → 只提示。
 * 未接入的工具返回 `select: null`，调用方必须保持原值——让「智能抠图」顶掉
 * 「文生图」，整页会卡进「选什么都不能生成」的状态，比弹提示更糟。
 */
export function resolveToolClick(name: string): ToolClick {
  const trimmed = name.trim()
  if (ready.has(trimmed)) {
    return { select: trimmed, promptText: null, notice: null }
  }

  const template = TOOL_PROMPTS[trimmed]
  if (template) {
    return {
      select: null,
      promptText: template,
      notice: `已填入「${trimmed}」的提示词模板，可以改完再生成`,
    }
  }

  return {
    select: null,
    promptText: null,
    notice: TOOL_FALLBACKS[trimmed] ?? `「${trimmed}」即将上线，暂时无法使用`,
  }
}

export interface PaintingToolItem {
  name: string
  icon: string
  desc: string
  /**
   * 有值表示这个工具在工具库里有对应分类（后端 `commerce_tools.category`，
   * 且 `scene = 'painting'`）：点它就打开工具库并定位到该分类，而不是往输入框
   * 里塞一段模板。对不上分类的工具仍然走模板。
   */
  library?: string
}

export interface PaintingToolGroup {
  key: string
  title: string
  bar: string
  iconBox: string
  items: PaintingToolItem[]
}

/**
 * 主区「图片创作」工具矩阵。
 *
 * 放在这里而不是 `.vue` 里，是为了让测试能遍历它：矩阵里每个工具名都必须在
 * `resolveToolClick` 里有明确归宿（能生成 / 有模板 / 有替代建议）。加一个新
 * 工具却忘了配实现，就会变成点了没反应的死路——那正是这轮在修的问题。
 */
export const TOOL_MATRIX: PaintingToolGroup[] = [
  {
    key: 'core',
    title: '核心功能',
    bar: 'bg-emerald-500',
    iconBox: 'bg-teal-50 text-teal-600',
    items: [
      { name: '图片处理', icon: 'ri-magic-line', desc: '调色 · 增强 · 编辑', library: '调色与光效' },
      { name: '图片修复', icon: 'ri-tools-line', desc: '去噪 · 修复瑕疵', library: '修复增强' },
      { name: '智能抠图', icon: 'ri-scissors-line', desc: '一键去背景', library: '抠图去背' },
      { name: '人像处理', icon: 'ri-user-smile-line', desc: '美颜 · 证件照', library: '人像美化' },
      { name: '场景优化', icon: 'ri-landscape-line', desc: '换景 · 增强氛围', library: '创意与合成' },
    ],
  },
  {
    key: 'edit',
    title: '编辑与优化',
    bar: 'bg-blue-500',
    iconBox: 'bg-blue-50 text-blue-600',
    items: [
      { name: '风格转换', icon: 'ri-palette-line', desc: '油画 · 动漫风', library: '风格转换' },
      { name: '色彩调整', icon: 'ri-contrast-line', desc: '亮度 · 对比度', library: '调色与光效' },
      { name: '细节优化', icon: 'ri-focus-2-line', desc: '锐化 · 提清晰', library: '修复增强' },
      { name: '特效处理', icon: 'ri-brush-3-line', desc: '滤镜 · 光效', library: '调色与光效' },
    ],
  },
  {
    key: 'lab',
    title: '创意实验室',
    bar: 'bg-emerald-500',
    iconBox: 'bg-emerald-50 text-emerald-600',
    items: [
      { name: '创意设计', icon: 'ri-lightbulb-line', desc: '海报 · 插画', library: '创意与合成' },
      { name: '图片融合', icon: 'ri-stack-line', desc: '多图 · 风格合成', library: '创意与合成' },
    ],
  },
]
