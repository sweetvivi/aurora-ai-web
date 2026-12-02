/**
 * AI 画布常量与兜底数据
 * ======================
 *
 * - `createSampleWorkflow()` 对应参考站的「示例工作流」（原站从
 *   `GET /api/public-workflows` 取，本地在接口不可用时用它兜底）。
 * - 模型目录只使用公开版本组接口，空目录保持为空。
 */

import type {
  CanvasAssetCategory,
  CanvasNode,
  CanvasNodeType,
  CanvasPublicWorkflow,
  CanvasWorkflow,
} from './types'

/** 示例工作流静态资源（本站 `public/canvas-demo`） */
const DEMO_ASSETS = '/canvas-demo'

/** 画布逻辑尺寸的上限（仅用于滚动区撑高，画布本身是无限的） */
export const CANVAS_STAGE_WIDTH = 2400
export const CANVAS_STAGE_HEIGHT = 1500

/** 缩放区间，与参考站的 10%~200% 一致 */
export const MIN_ZOOM = 10
export const MAX_ZOOM = 200

/** 节点卡片宽度（px，设计坐标系） */
export const NODE_BASE_WIDTH = 300

/** 节点类型文案：菜单、卡片标题、节点类型徽标共用 */
export const NODE_TYPE_LABEL: Record<CanvasNodeType, string> = {
  Text: '文本',
  Image: '图像生成',
  Video: '视频生成',
  Audio: '音频',
  'Image Editor': '图像编辑器',
  'Video Editor': '视频编辑器',
  'Storyboard Manager': '分镜生成器',
  'Camera Angle': '调整视角',
  'Local Image Model': '本地图像模型',
  'Local Video Model': '本地视频模型',
}

/** 节点类型徽标用的 remixicon 类名 */
export const NODE_TYPE_ICON: Record<CanvasNodeType, string> = {
  Text: 'ri-text',
  Image: 'ri-image-2-line',
  Video: 'ri-video-line',
  Audio: 'ri-music-2-line',
  'Image Editor': 'ri-magic-line',
  'Video Editor': 'ri-film-line',
  'Storyboard Manager': 'ri-layout-masonry-line',
  'Camera Angle': 'ri-camera-lens-line',
  'Local Image Model': 'ri-computer-line',
  'Local Video Model': 'ri-hard-drive-3-line',
}

/** 素材库分类（顺序即页签顺序） */
export const ASSET_CATEGORIES: Array<{ key: CanvasAssetCategory; label: string }> = [
  { key: 'character', label: '角色' },
  { key: 'scene', label: '场景' },
  { key: 'object', label: '物品' },
  { key: 'style', label: '风格' },
  { key: 'sound', label: '音效' },
  { key: 'other', label: '其他' },
]

/** 图像画面比例选项 */
export const ASPECT_RATIOS = ['Auto', '1:1', '16:9', '9:16', '4:3', '3:4'] as const

/** 清晰度档位 */
export const RESOLUTIONS = ['1K', '2K', '4K'] as const

/** 视频时长档位（秒），与参考站的「时长」下拉一致 */
export const VIDEO_DURATIONS = [3, 5, 8, 10] as const

/** 可添加到画布的节点类型（左侧「添加节点」菜单） */
export const ADDABLE_NODE_TYPES: Array<{ type: CanvasNodeType; label: string; desc?: string }> = [
  { type: 'Image', label: '图像生成', desc: '宣传图、海报、封面' },
  { type: 'Video', label: '视频生成' },
  { type: 'Audio', label: '音频' },
  { type: 'Text', label: '文本生成' },
  { type: 'Image Editor', label: '图像编辑器' },
  { type: 'Video Editor', label: '视频编辑器' },
  { type: 'Storyboard Manager', label: '分镜生成器' },
  { type: 'Camera Angle', label: '调整视角' },
  { type: 'Local Image Model', label: '本地图像模型' },
  { type: 'Local Video Model', label: '本地视频模型' },
]

/** 各类型节点的默认尺寸（宽 × 高，设计坐标系） */
export function nodeSize(type: CanvasNodeType): { width: number; height: number } {
  switch (type) {
    case 'Video':
    case 'Video Editor':
      return { width: 340, height: 260 }
    case 'Storyboard Manager':
    case 'Camera Angle':
    case 'Local Image Model':
    case 'Local Video Model':
      return { width: 340, height: 300 }
    case 'Text':
      return { width: 320, height: 220 }
    case 'Audio':
      return { width: 340, height: 160 }
    default:
      return { width: NODE_BASE_WIDTH, height: 365 }
  }
}

/** 新建节点的默认标题 */
export function defaultNodeTitle(type: CanvasNodeType): string {
  const seq = Math.random().toString(36).slice(2, 5)
  return `${NODE_TYPE_LABEL[type]}-${seq}`
}

/** 新建一个空白节点（坐标由调用方按视口中心算好传入） */
export function createNode(type: CanvasNodeType, x: number, y: number): CanvasNode {
  const node: CanvasNode = {
    id: `node-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    title: defaultNodeTitle(type),
    x,
    y,
    prompt: '',
    status: 'idle',
    parentIds: [],
    childIds: [],
  }
  if (type === 'Text') node.text = ''
  if (type === 'Image' || type === 'Image Editor') node.aspectRatio = 'Auto'
  if (type === 'Image' || type === 'Image Editor') node.resolution = '1K'
  if (type === 'Video' || type === 'Video Editor') node.videoDuration = 5
  return node
}

/** 生成/裁剪把结果写回节点后，重新计算出的结果宽高比 */
export function aspectRatioOf(value: string | undefined): string | undefined {
  if (!value || value === 'Auto') return undefined
  const [width, height] = value.split(':')
  if (!width || !height) return undefined
  return `${width}/${height}`
}

/**
 * 示例工作流：橘猫的圣诞夜。
 * 节点 JSON 与参考站 `GET /api/public-workflows/cat-demo` 返回体逐字段一致，
 * 只有 `resultUrl` 换成了绝对地址（原站返回相对路径，前端按同源拼接）。
 */
export function createSampleWorkflow(): CanvasWorkflow {
  const nodes: CanvasNode[] = [
    {
      id: 'cat-src',
      type: 'Image',
      title: '原图',
      x: 80,
      y: 340,
      prompt: '一只可爱的橘猫，毛色金黄，眼神灵动，温暖柔和的光线，写实摄影',
      status: 'success',
      model: '豆包 Seedream',
      imageModel: 'doubao-seedream-5-0-260128',
      aspectRatio: '1:1',
      resolution: '2K',
      parentIds: [],
      childIds: ['cat-hat', 'cat-vid'],
      resultUrl: `${DEMO_ASSETS}/cat.jpg`,
      resultAspectRatio: '1/1',
    },
    {
      id: 'cat-hat',
      type: 'Image',
      title: '图生图·戴圣诞帽',
      x: 560,
      y: 160,
      prompt:
        '给这只橘猫戴上一顶红色的圣诞帽，保持猫的姿势、模样和背景完全不变，只增加帽子，节日氛围',
      status: 'success',
      model: '豆包 Seedream',
      imageModel: 'doubao-seedream-5-0-260128',
      aspectRatio: '1:1',
      resolution: '2K',
      parentIds: ['cat-src'],
      childIds: ['cat-tree', 'cat-angle'],
      resultUrl: `${DEMO_ASSETS}/cat-hat.jpg`,
      resultAspectRatio: '1/1',
    },
    {
      id: 'cat-tree',
      type: 'Image',
      title: '图生图·圣诞树下',
      x: 1040,
      y: 160,
      prompt:
        '保持橘猫的模样、姿态和红色圣诞帽完全不变，把背景换成温馨的客厅，有一棵装饰华丽的圣诞树，树下堆着彩色礼物盒，暖黄色灯光，浓郁节日氛围',
      status: 'success',
      model: '豆包 Seedream',
      imageModel: 'doubao-seedream-5-0-260128',
      aspectRatio: '1:1',
      resolution: '2K',
      parentIds: ['cat-hat'],
      childIds: ['cat-gift-vid'],
      resultUrl: `${DEMO_ASSETS}/cat-tree.jpg`,
      resultAspectRatio: '1/1',
    },
    {
      id: 'cat-gift-vid',
      type: 'Video',
      title: '图生视频·拆礼物',
      x: 1520,
      y: 160,
      prompt: '橘猫好奇地用爪子轻轻拨弄圣诞树下的礼物盒，微微摇头晃脑，灵动的眼神',
      status: 'success',
      model: '豆包 Seedance',
      videoModel: 'doubao-seedance-1-5-pro-251215',
      aspectRatio: '16:9',
      resolution: '720p',
      videoDuration: 5,
      parentIds: ['cat-tree'],
      childIds: [],
      // 示例视频不进仓库（体积过大）；用封面图占位，避免依赖外链 CDN
      resultUrl: `${DEMO_ASSETS}/cat-tree.jpg`,
      resultAspectRatio: '16/9',
    },
    {
      id: 'cat-angle',
      type: 'Image',
      title: '改视角·俯视',
      x: 560,
      y: 600,
      prompt:
        '保持画面主体与内容不变，仅改变相机视角：相机俯视约45度向下拍摄，呈现从上往下看的俯视角度，重新生成。原始场景：戴圣诞帽的橘猫',
      status: 'success',
      model: '豆包 Seedream',
      imageModel: 'doubao-seedream-5-0-260128',
      aspectRatio: '1:1',
      resolution: '2K',
      parentIds: ['cat-hat'],
      childIds: [],
      resultUrl: `${DEMO_ASSETS}/cat-angle.jpg`,
      resultAspectRatio: '1/1',
    },
    {
      id: 'cat-vid',
      type: 'Video',
      title: '图生视频·转头',
      x: 1040,
      y: 600,
      prompt: '橘猫好奇地缓缓转头看向镜头，轻轻晃动尾巴，眼神灵动',
      status: 'success',
      model: '豆包 Seedance',
      videoModel: 'doubao-seedance-1-5-pro-251215',
      aspectRatio: '16:9',
      resolution: '720p',
      videoDuration: 5,
      parentIds: ['cat-src'],
      childIds: [],
      resultUrl: `${DEMO_ASSETS}/cat.jpg`,
      resultAspectRatio: '16/9',
    },
  ]

  return {
    id: 'sample',
    title: '橘猫的圣诞夜',
    nodes,
    groups: [],
    viewport: { x: 40, y: 0, zoom: 0.6 },
  }
}

/**
 * 公开工作流目录兜底数据。
 * 与 `GET /api/public-workflows` 的真实返回体保持一致（当前线上有两条）。
 */
export const FALLBACK_PUBLIC_WORKFLOWS: CanvasPublicWorkflow[] = [
  {
    id: 'cat-demo',
    title: '橘猫的圣诞夜',
    description: 'Workflow with 4 Images, 2 Videos',
    nodeCount: 6,
    coverUrl: `${DEMO_ASSETS}/cat-tree.jpg`,
  },
  {
    id: 'beauty-demo',
    title: '美女的风格实验',
    description: 'Workflow with 5 Images, 1 Video',
    nodeCount: 6,
    coverUrl: `${DEMO_ASSETS}/beauty-hanfu.jpg`,
  },
]
