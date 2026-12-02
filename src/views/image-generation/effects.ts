/**
 * 「图片生成」空状态灵感效果数据（移植自参考项目 stores/imageGeneration）
 *
 * 效果可多选叠加。生成时只附加通用 instruction；example 仅在用户选择示例时填入输入框。
 * 选中的效果在底部输入框上方以标签展示，并可逐项移除。
 */

export interface ImageEffectCategory {
  value: string
  label: string
}

export interface ImageEffect {
  value: string
  category: string
  title: string
  emoji: string
  tags: string[]
  /** 预览卡两段式背景色（左“原图”右“效果图”） */
  before: string
  after: string
  desc: string
  steps: string[]
  /** 选中后在输入框提示条与占位文案中展示 */
  hint: string
  /** 生成时附加的通用要求；不得覆盖或冲突于用户描述 */
  instruction: string
  /** 需要上传参考图的编辑效果 */
  requiresReference: boolean
  /** 需要用户提供画面描述的效果 */
  requiresPrompt?: boolean
  /** 用户主动选择示例时填入输入框的可编辑文案 */
  example: string
}

export const IMAGE_EFFECT_CATEGORIES: ImageEffectCategory[] = [
  { value: 'all', label: '全部' },
  { value: 'portrait', label: '人像美化' },
  { value: 'scene', label: '场景优化' },
  { value: 'creative', label: '创意设计' },
  { value: 'style', label: '风格迁移' },
  { value: 'repair', label: '图片修复' },
  { value: 'paint', label: 'AI 绘画' },
]

export const IMAGE_EFFECTS: ImageEffect[] = [
  {
    value: 'hair-transform',
    category: 'portrait',
    title: '发型变换',
    emoji: '💇‍♀️',
    tags: ['发型', '换发'],
    before: '#f3d3d8',
    after: '#e7b7c4',
    desc: 'AI 智能发型变换，支持多种流行发型一键试戴。',
    steps: ['上传参考图片', '发送描述文字，给图片中的人物换一个满意的发型'],
    hint: '给图片中的人物换一个满意的发型',
    requiresReference: true,
    instruction: '仅调整参考图人物的发型，尽量保持人物身份、五官、姿势、服装、背景、构图与光线不变；具体发型和发色以用户描述为准，未描述时选择自然协调的方案。',
    example: '给图片中的人物换一个蓬松的羊毛卷短发，发色深棕，整体自然协调',
  },
  {
    value: 'outfit-swap',
    category: 'portrait',
    title: '服装换装',
    emoji: '👗',
    tags: ['换装', '穿搭'],
    before: '#f6e3d5',
    after: '#d9c1e8',
    desc: '为图片里的人物换上一条新裙子的样式，让整体画面焕然日新。',
    steps: ['上传参考图片', '发送描述文字，为图片里的人物换上一条新裙子的样式'],
    hint: '为图片里的人物换上一条新裙子的样式',
    requiresReference: true,
    instruction: '仅调整参考图人物的服装，尽量保持人物身份、脸部、姿势、身形、背景、构图与光线不变；服装款式和颜色以用户描述为准，未描述时选择与原图协调的服饰。',
    example: '为图片里的人物换上一条白色碎花长裙，材质轻薄，光照与原图保持一致',
  },
  {
    value: 'sky-replace',
    category: 'scene',
    title: '天空替换',
    emoji: '🌤️',
    tags: ['天空', '替换'],
    before: '#b8c6d4',
    after: '#8ec9f2',
    desc: '智能识别天空区域，替换为更好的天空效果。',
    steps: ['上传参考图片', '发送描述文字，将图片中的天空替换成蓝天白云的效果'],
    hint: '将图片中的天空替换成蓝天白云的效果',
    requiresReference: true,
    instruction: '仅替换参考图中的天空，保留地面、建筑、人物及其他前景内容；天空风格以用户描述为准，未描述时采用自然协调的天空，并匹配原图光线。',
    example: '将图片中的天空替换成黄昏火烧云效果，云层有层次，与地面光影自然融合',
  },
  {
    value: 'scene-enhance',
    category: 'scene',
    title: '画质增强',
    emoji: '🏞️',
    tags: ['画质', '增强'],
    before: '#cdd6cf',
    after: '#a7d8b1',
    desc: '一键优化照片的光线、色彩与细节，让画面更通透。',
    steps: ['上传参考图片', '发送优化诉求，如提升清晰度、增强色彩'],
    hint: '优化这张照片的光线与色彩，让画面更通透清晰',
    requiresReference: true,
    instruction: '自然改善参考图的曝光、色彩和细节清晰度，保留原有主体、构图和真实质感；具体优化方向以用户描述为准，避免过度锐化或改变主体。',
    example: '提升这张照片的清晰度与色彩饱和度，修正暗部细节，保持自然观感',
  },
  {
    value: 'photo-repair',
    category: 'repair',
    title: '老照片修复',
    emoji: '🖼️',
    tags: ['修复', '高清'],
    before: '#d8d2c4',
    after: '#f2e6cf',
    desc: '修复老照片的划痕、噪点与模糊，重现清晰面部细节。',
    steps: ['上传老照片', '发送修复诉求，如上色、去划痕、增强清晰度'],
    hint: '修复这张老照片的划痕与模糊，并为黑白照片自然上色',
    requiresReference: true,
    instruction: '修复参考图的划痕、噪点、褪色和模糊，同时保留人物身份、五官、构图与原始内容；是否上色以及其他修复偏好以用户描述为准。',
    example: '修复这张老照片的划痕与噪点，增强清晰度并自然上色，保持人物原貌',
  },
  {
    value: 'style-transfer',
    category: 'style',
    title: '风格迁移',
    emoji: '🎨',
    tags: ['艺术', '画风'],
    before: '#c9d8e8',
    after: '#f0c8a8',
    desc: '将照片转换成油画、水彩、动漫等艺术画风格。',
    steps: ['上传参考图片', '发送目标风格，如油画、水彩、动漫'],
    hint: '把这张照片转换成宫崎骏风格的手绘插画',
    requiresReference: true,
    instruction: '将参考图转换为艺术风格作品，同时保留主要主体和构图；目标画风以用户描述为准，未指定时采用协调的插画风格。',
    example: '把这张照片转换成水彩画风格，笔触轻盈，保留原图构图与主体特征',
  },
  {
    value: 'creative-expand',
    category: 'creative',
    title: '创意扩图',
    emoji: '✨',
    tags: ['扩图', '延展'],
    before: '#e3d9c8',
    after: '#c8e3d9',
    desc: '智能扩展画面边界，补全更广阔的场景与细节。',
    steps: ['上传参考图片', '发送扩图方向，如向两侧延展成全景'],
    hint: '向左右两侧扩展这张图片的边界，补全成完整的全景画面',
    requiresReference: true,
    instruction: '在参考图边缘向外扩展并自然补全场景，尽量保持原图区域不变；扩展方向和新增内容以用户描述为准，未指定方向时向左右延展。',
    example: '向左右两侧扩展这张图片的边界，风格与光影与原图保持一致，补全成全景',
  },
  {
    value: 'ai-paint',
    category: 'paint',
    title: 'AI 绘画',
    emoji: '🪄',
    tags: ['文生图', '绘画'],
    before: '#d6d1e8',
    after: '#f5c6d0',
    desc: '输入一句话描述，从零生成一幅属于你的艺术画作。',
    steps: ['直接输入画面描述', '选择比例与数量，点击立即生成'],
    hint: '描述你想画的画面，例如：月光下的灯塔与翻涌的海浪',
    requiresReference: false,
    instruction: '根据用户提供的画面描述创作图片，不要自行加入与描述相冲突的主体或场景。',
    requiresPrompt: true,
    example: '一座漂浮在云海上的未来城市，清晨金色阳光，电影级构图',
  },
]

export function buildEffectPrompt(text: string, effects: readonly ImageEffect[]): string {
  const userPrompt = text.trim()
  const instructions = effects.map((effect) => effect.instruction.trim()).filter(Boolean)
  if (!instructions.length) return userPrompt
  if (!userPrompt) return instructions.join('\n')
  return [
    '用户具体要求（优先遵循）：',
    userPrompt,
    '',
    '效果通用要求（仅在不与用户要求冲突时适用）：',
    ...instructions.map((instruction) => '- ' + instruction),
  ].join('\n')
}

export function findEffect(value: string): ImageEffect | undefined {
  return IMAGE_EFFECTS.find((item) => item.value === value)
}
