import { NodeType } from '../types';

/**
 * 节点类型的中文展示名。
 *
 * NodeType 的枚举值会随工作流一起持久化到后端，也会参与类型判断，
 * 因此这里只负责“展示”，不改动枚举值本身。
 */
const NODE_TYPE_LABELS: Record<string, string> = {
  [NodeType.TEXT]: '文本',
  [NodeType.IMAGE]: '图片',
  [NodeType.VIDEO]: '视频',
  [NodeType.AUDIO]: '音频',
  [NodeType.IMAGE_EDITOR]: '图片编辑器',
  [NodeType.VIDEO_EDITOR]: '视频编辑器',
  [NodeType.STORYBOARD]: '分镜管理',
  [NodeType.CAMERA_ANGLE]: '镜头角度',
  [NodeType.LOCAL_IMAGE_MODEL]: '本地图片模型',
  [NodeType.LOCAL_VIDEO_MODEL]: '本地视频模型',
};

export const nodeTypeLabel = (type: string): string => NODE_TYPE_LABELS[type] || type;

