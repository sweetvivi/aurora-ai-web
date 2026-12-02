/**
 * floatingUiScale.ts
 *
 * 画布节点上叠着的「悬浮 UI」（工具栏、镜头角度面板等）不跟画布一起缩放。
 * 画布缩放 zoom 与节点自身缩放 nodeScale 会累乘到这些元素上，
 * 这里给出反向系数把它们的屏幕尺寸拉回恒定，并做上下限保护，
 * 避免极端缩放下被无限放大 / 缩小。
 */

export const MIN_FLOATING_UI_SCALE = 0.5;
export const MAX_FLOATING_UI_SCALE = 6;

export function getFloatingUiScale(zoom: number, nodeScale: number = 1): number {
    const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
    const safeNodeScale = Number.isFinite(nodeScale) && nodeScale > 0 ? nodeScale : 1;
    const raw = 1 / (safeZoom * safeNodeScale);
    return Math.min(Math.max(raw, MIN_FLOATING_UI_SCALE), MAX_FLOATING_UI_SCALE);
}
