/**
 * AI 画布（`/canvas`）数据模型
 * ==========================
 *
 * 字段命名与 TwitCanva 画布协议保持一致，
 * 这样后端按 `docs/aiCanvasApi.md` 落库时可以直接存这份 JSON，不需要再做字段翻译。
 */

/**
 * 节点类型。取值就是参考站 bundle 里的枚举原文（`Image` / `Video` / `Image Editor`…），
 * 后端不需要认识每种类型，只当作字符串透传即可。
 */
export type CanvasNodeType =
  | 'Text'
  | 'Image'
  | 'Video'
  | 'Audio'
  | 'Image Editor'
  | 'Video Editor'
  | 'Storyboard Manager'
  | 'Camera Angle'
  | 'Local Image Model'
  | 'Local Video Model'

/** 节点生成状态 */
export type CanvasNodeStatus = 'idle' | 'loading' | 'success' | 'error'

/** 画布上的一个工作流节点 */
export interface CanvasNode {
  id: string
  type: CanvasNodeType
  /** 标题，双击可重命名 */
  title: string
  /** 画布坐标（未缩放的设计坐标系） */
  x: number
  y: number
  /** 生成提示词 */
  prompt: string
  status: CanvasNodeStatus
  /** 文本节点的正文 */
  text?: string
  /** 通用模型名（文本节点用） */
  model?: string
  imageModel?: string
  videoModel?: string
  /** `1:1` / `16:9` / `Auto`… */
  aspectRatio?: string
  /** `1K` / `2K` / `4K` */
  resolution?: string
  /** 视频时长（秒） */
  videoDuration?: number
  /** 上游节点（连线指向本节点的一端） */
  parentIds: string[]
  /** 下游节点，由 parentIds 反推后回写，便于快速渲染 */
  childIds?: string[]
  /** 结果地址：http(s) / /uploads / blob: / idb: */
  resultUrl?: string
  /** 结果宽高比，如 `16/9`，用于还原卡片尺寸 */
  resultAspectRatio?: string
  errorMessage?: string
  /** 异步任务 ID：刷新页面后凭它续接轮询 */
  imageTaskId?: string
  videoTaskId?: string
  /** 视频裁剪区间（秒），供「视频编辑器」节点使用 */
  trimStart?: number
  trimEnd?: number
  /** 素材库引用键（IndexedDB），本地素材节点用它回读原图 */
  assetKey?: string
}

/** 节点分组（参考站的框选分组） */
export interface CanvasGroup {
  id: string
  name?: string
  nodeIds: string[]
}

/** 视口：平移量 + 缩放（1 = 100%） */
export interface CanvasViewport {
  x: number
  y: number
  zoom: number
}

/** 工作流详情 */
export interface CanvasWorkflow {
  id: string
  title: string
  nodes: CanvasNode[]
  groups: CanvasGroup[]
  viewport: CanvasViewport
  createdAt?: string
  updatedAt?: string
  /** 封面在素材库里的键 */
  coverKey?: string
}

/** 工作流列表项 */
export interface CanvasWorkflowSummary {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  nodeCount: number
  coverKey?: string
  /** 列表接口直接给封面地址时优先用它 */
  coverUrl?: string
}

/** 素材分类，与参考站素材库的六个 tab 一致 */
export type CanvasAssetCategory = 'character' | 'scene' | 'object' | 'style' | 'sound' | 'other'

/** 素材库条目 */
export interface CanvasAsset {
  /** 存储键；本地素材是 `asset-*`，上游任务素材是任务 ID */
  key: string
  name: string
  category: CanvasAssetCategory
  type: 'image' | 'video' | 'audio'
  prompt?: string
  model?: string
  createdAt: string
  status?: string
  errorMessage?: string
  /** 展示地址（本地素材是 object URL） */
  url?: string
}

/** 灵感画板会话 */
export interface CanvasChatSession {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  messageCount: number
}

/** 灵感画板消息 */
export interface CanvasChatMessage {
  id: string
  sessionId: string
  role: 'user' | 'assistant' | 'system'
  content: string
  createdAt: string
  /** 从画布节点拖进聊天框的引用 */
  refs?: Array<{ nodeId: string; type: CanvasNodeType; title: string }>
}

/** 公开（示例）工作流 */
export interface CanvasPublicWorkflow {
  id: string
  title: string
  description?: string
  nodeCount?: number
  coverUrl?: string
}
