import type { ImageModelOption } from '@/api/imageGeneration'

/** 参考图：同时保留服务端地址、附件 ID 和本地预览 */
export interface ImageReference {
  id: string
  fileId: number | null
  url: string
  previewUrl: string
  fileName: string
  file: File
}

/** 画廊里的一张图片（前端内存态；agent-server 不提供作品持久化存储） */
export interface GalleryImageItem {
  /** 平台附件 ID；直链返回时为 null（本地记录，无法在后端删除） */
  fileId: number | null
  url: string
  /** 图片是否由本平台存储（直链外部图时为 false） */
  owned: boolean
  mimeType: string
  /** 资源用途；展示 generated / edit_result */
  assetType?: string | null
  /** 上游实际使用的提示词，可能为空 */
  revisedPrompt: string
  prompt: string
  conversationId: number
  createdAt: string
  /** 本地记录：生成时选用的模型展示名，用于卡片回显 */
  modelName?: string
}

export interface GenerationCardItem extends GalleryImageItem {
  key: string
  displayUrl: string
  ageText: string
  timeText: string
  modelLabel: string
  pointsText: string
  canRegenerate: boolean
}

/** 供底部输入栏模型选择器使用的图片模型项（对接 agent-server 的模型目录） */
export type PromptModelOption = ImageModelOption
