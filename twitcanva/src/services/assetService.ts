/**
 * assetService.ts
 * 
 * Service for managing assets (images/videos) via the backend API.
 *
 * 统一走Aurora AI 后端的画布素材接口：`POST /api/v1/ai-canvas/assets`（multipart）。
 * 返回的 `asset.url` 是受保护地址（`/assets/{key}/content`），展示时由
 * apiClient 的全局媒体观察器换成带 Bearer 的 blob URL。
 */

import { uploadCanvasAsset, uploadCanvasAssetFromUrl } from './apiClient';

/**
 * 上传素材并返回后端地址。
 *
 * @param dataUrl base64 Data URL、受保护地址或公网 http(s) 地址
 * @param type 仅用于选择文件名后缀（后端按 MIME 识别类型）
 * @param prompt 关联的提示词 / 备注
 * @returns 素材的受保护地址，形如 `/api/v1/ai-canvas/assets/{key}/content`
 */
export const uploadAsset = async (
    dataUrl: string,
    type: 'image' | 'video' = 'image',
    prompt: string = ''
): Promise<string> => {
    try {
        // 已经是后端素材地址时无需重复上传
        if (dataUrl.includes('/api/v1/ai-canvas/assets/')) {
            return dataUrl;
        }

        const filename = `canvas-${type}-${Date.now()}.${type === 'image' ? 'png' : 'mp4'}`;

        if (dataUrl.startsWith('data:')) {
            const [, payload] = dataUrl.split(',');
            const mime = /data:([^;]+)/.exec(dataUrl)?.[1] || 'application/octet-stream';
            const binary = atob(payload || '');
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) {
                bytes[i] = binary.charCodeAt(i);
            }
            const asset = await uploadCanvasAsset(
                new File([bytes], filename, { type: mime }),
                { category: 'other', prompt },
            );
            return asset.url;
        }

        const asset = await uploadCanvasAssetFromUrl(dataUrl, {
            category: 'other',
            name: filename,
            prompt,
        });
        return asset.url;
    } catch (error) {
        console.error('Asset upload failed:', error);
        throw error;
    }
};
