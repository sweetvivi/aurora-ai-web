/**
 * assetDrag.ts
 *
 * 素材库 → 画布 拖拽的共享约定。
 *
 * 拖拽数据放在自定义 MIME 里而不是 `text/plain`：后者会让浏览器把这次拖拽
 * 当成「拖一段文本」，在画布外松手时可能触发默认行为（例如用文本内容打开
 * 新标签）。用自定义类型还能让画布的 drop 精确判断「这次拖拽是不是我该管的」，
 * 从而放行系统文件拖入等其它来源。
 */

/** 素材拖拽携带的 MIME 类型 */
export const ASSET_DRAG_MIME = 'application/x-demo-relay-asset';

export interface AssetDragPayload {
    url: string;
    type: 'image' | 'video';
    name: string;
}

/** 把素材信息写入 dataTransfer */
export const writeAssetDragData = (dataTransfer: DataTransfer, payload: AssetDragPayload) => {
    dataTransfer.setData(ASSET_DRAG_MIME, JSON.stringify(payload));
    dataTransfer.effectAllowed = 'copy';
};

/** 从 dataTransfer 读取素材信息；不是素材拖拽时返回 null */
export const readAssetDragData = (dataTransfer: DataTransfer): AssetDragPayload | null => {
    const raw = dataTransfer.getData(ASSET_DRAG_MIME);
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw) as Partial<AssetDragPayload>;
        if (!parsed?.url) return null;
        return {
            url: parsed.url,
            type: parsed.type === 'video' ? 'video' : 'image',
            name: typeof parsed.name === 'string' && parsed.name ? parsed.name : '素材库项目'
        };
    } catch {
        return null;
    }
};

/** 当前拖拽是否由素材库发起（用于 dragover 阶段决定要不要接管） */
export const hasAssetDragData = (dataTransfer: DataTransfer): boolean =>
    Array.from(dataTransfer.types || []).includes(ASSET_DRAG_MIME);
