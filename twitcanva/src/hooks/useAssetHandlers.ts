/**
 * useAssetHandlers.ts
 * 
 * Handles asset-related operations: selecting from history/library,
 * uploading files, and saving to library.
 * Self-contained with close functions passed as parameters.
 */

import React, { useState, useCallback } from 'react';
import { NodeData, NodeType, NodeStatus, Viewport, ContextMenuState } from '../types';
import {
    resolveMediaUrl,
    uploadCanvasAsset,
    uploadCanvasAssetFromUrl,
    ApiError
} from '../services/apiClient';
import { createUuid } from '../utils/uuid';

const IMAGE_EXTENSION = /\.(png|jpe?g|jfif|gif|webp|bmp|avif|apng|svg|ico)$/i;
const VIDEO_EXTENSION = /\.(mp4|webm|mov|m4v|mkv|avi|mpe?g|3gp|ogv)$/i;
const HEIC_EXTENSION = /\.(heic|heif)$/i;

/**
 * 把上传失败的原因翻译成可读的中文提示。
 *
 * 后端会返回具体原因（不支持的格式 / 超出配额 / 未登录等），但以前这里统一弹
 * 「上传文件到服务器失败。」，导致用户无法判断是格式问题还是别的问题。
 *
 * 画布节点上传和素材库上传共用这一套口径，导出给 `AssetLibraryPanel` 使用。
 */
export function describeUploadFailure(error: unknown): string {
    const status = error instanceof ApiError ? error.status : undefined;
    const message = (error instanceof Error ? error.message : String(error ?? '')).trim();

    if (status === 401 || status === 403) {
        return '登录状态已失效，请刷新页面重新登录后再上传。';
    }
    if (status === 413 || message.includes('exceeds')) {
        return '文件过大：图片 / 视频最大支持 200MB，素材库总容量上限 5GB。';
    }
    if (message.includes('quota')) {
        return '素材库空间已满（单用户上限 5GB），请先删除部分素材再上传。';
    }
    if (/heic|heif/i.test(message)) {
        return 'HEIC / HEIF 格式浏览器无法直接显示，请先转换为 JPG 或 PNG 再上传。';
    }
    if (message.includes('Unsupported AI Canvas asset')) {
        const detail = message.split(':').slice(1).join(':').trim();
        return `不支持的文件格式${detail ? `（${detail}）` : ''}，请改用 JPG / PNG / WebP / GIF 等常见格式。`;
    }
    if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
        return '无法连接服务器，请检查网络后重试。';
    }
    return message ? `上传文件到服务器失败：${message}` : '上传文件到服务器失败，请稍后重试。';
}

interface UseAssetHandlersOptions {
    nodes: NodeData[];
    viewport: Viewport;
    contextMenu: ContextMenuState;
    setNodes: React.Dispatch<React.SetStateAction<NodeData[]>>;
}

export const useAssetHandlers = ({
    nodes,
    viewport,
    contextMenu,
    setNodes,
}: UseAssetHandlersOptions) => {
    // ============================================================================
    // CREATE ASSET MODAL STATE
    // ============================================================================

    const [isCreateAssetModalOpen, setIsCreateAssetModalOpen] = useState(false);
    const [nodeToSnapshot, setNodeToSnapshot] = useState<NodeData | null>(null);

    // ============================================================================
    // HANDLERS
    // ============================================================================

    /**
     * Convert pixel dimensions to closest standard aspect ratio
     * Returns the ratio string (e.g., "16:9", "1:1") for the dropdown
     */
    const getClosestAspectRatio = (width: number, height: number): string => {
        const ratio = width / height;

        // Standard ratios and their numeric values
        const standardRatios = [
            { label: '1:1', value: 1 },
            { label: '16:9', value: 16 / 9 },
            { label: '9:16', value: 9 / 16 },
            { label: '4:3', value: 4 / 3 },
            { label: '3:4', value: 3 / 4 },
            { label: '3:2', value: 3 / 2 },
            { label: '2:3', value: 2 / 3 },
            { label: '5:4', value: 5 / 4 },
            { label: '4:5', value: 4 / 5 },
            { label: '21:9', value: 21 / 9 }
        ];

        // Find closest match
        let closest = standardRatios[0];
        let minDiff = Math.abs(ratio - closest.value);

        for (const r of standardRatios) {
            const diff = Math.abs(ratio - r.value);
            if (diff < minDiff) {
                minDiff = diff;
                closest = r;
            }
        }

        return closest.label;
    };

    /**
     * Handle selecting an asset from history - creates new node with the image/video
     * closeHistoryPanel and closeAssetLibrary passed as params to avoid dependency
     */
    const handleSelectAsset = useCallback((
        type: 'images' | 'videos',
        url: string,
        prompt: string,
        closeHistoryPanel: () => void,
        closeAssetLibrary: () => void
    ) => {
        // Calculate position at center of canvas
        const centerX = (window.innerWidth / 2 - viewport.x) / viewport.zoom - 170;
        const centerY = (window.innerHeight / 2 - viewport.y) / viewport.zoom - 150;

        // Detect aspect ratio for images/videos
        const createNode = (resultAspectRatio?: string, aspectRatio?: string) => {
            const isVideo = type === 'videos';
            const newNode: NodeData = {
                id: Date.now().toString(),
                type: isVideo ? NodeType.VIDEO : NodeType.IMAGE,
                x: centerX,
                y: centerY,
                prompt: prompt,
                status: NodeStatus.SUCCESS,
                resultUrl: url,
                resultAspectRatio,
                model: isVideo ? 'veo-3.1' : 'imagen-3.0-generate-002',
                videoModel: isVideo ? 'veo-3.1' : undefined,
                aspectRatio: aspectRatio || '16:9',
                resolution: isVideo ? 'Auto' : '1024x1024'
            };

            setNodes(prev => [...prev, newNode]);
            closeHistoryPanel();
            closeAssetLibrary();
        };

        if (type === 'images') {
            // 受保护地址需要先取回 blob 才能被 new Image() 读取
            resolveMediaUrl(url)
                .catch(() => url)
                .then((displayUrl) => {
                    const img = new Image();
                    img.onload = () => {
                        const resultAspectRatio = `${img.naturalWidth}/${img.naturalHeight}`;
                        const aspectRatio = getClosestAspectRatio(img.naturalWidth, img.naturalHeight);
                        console.log(`[AssetHandler] Image loaded: ${img.naturalWidth}x${img.naturalHeight} -> ${aspectRatio}`);
                        createNode(resultAspectRatio, aspectRatio);
                    };
                    img.onerror = (e) => {
                        console.log('[AssetHandler] Image load error, using default 16:9', e);
                        createNode(undefined, '16:9');
                    };
                    img.src = displayUrl;
                });
        } else {
            // Detect video dimensions
            resolveMediaUrl(url)
                .catch(() => url)
                .then((displayUrl) => {
                    const video = document.createElement('video');
                    video.onloadedmetadata = () => {
                        const resultAspectRatio = `${video.videoWidth}/${video.videoHeight}`;
                        const aspectRatio = getClosestAspectRatio(video.videoWidth, video.videoHeight);
                        console.log(`[AssetHandler] Video loaded: ${video.videoWidth}x${video.videoHeight} -> ${aspectRatio}`);
                        createNode(resultAspectRatio, aspectRatio);
                    };
                    video.onerror = (e) => {
                        console.log('[AssetHandler] Video load error, using default 16:9', e);
                        createNode(undefined, '16:9');
                    };
                    video.src = displayUrl;
                });
        }
    }, [viewport.x, viewport.y, viewport.zoom, setNodes]);

    /**
     * Handle library item selection
     */
    const handleLibrarySelect = useCallback((
        url: string,
        type: 'image' | 'video',
        closeHistoryPanel: () => void,
        closeAssetLibrary: () => void
    ) => {
        handleSelectAsset(
            type === 'image' ? 'images' : 'videos',
            url,
            'Asset Library Item',
            closeHistoryPanel,
            closeAssetLibrary
        );
    }, [handleSelectAsset]);

    /**
     * Open create asset modal for a node
     */
    const handleOpenCreateAsset = useCallback((nodeId: string) => {
        const node = nodes.find(n => n.id === nodeId);
        if (node && (node.type === NodeType.IMAGE || node.type === NodeType.VIDEO)) {
            setNodeToSnapshot(node);
            setIsCreateAssetModalOpen(true);
        } else {
            alert("请先选择一个图片或视频节点，再创建素材。");
        }
    }, [nodes]);

    /**
     * Save asset to library
     *
     * 把画布节点当前的图片 / 视频重新上传到画布素材库（`POST /api/v1/ai-canvas/assets`），
     * 上传成功后会在素材面板里出现，并可用于分镜参考图等场景。
     */
    const handleSaveAssetToLibrary = useCallback(async (name: string, category: string) => {
        if (!nodeToSnapshot?.resultUrl) return;

        // 后端按 category 枚举（character/scene/object/style/sound/other）归档，
        // 由 apiClient 里的 toApiCategory 负责映射。
        await uploadCanvasAssetFromUrl(nodeToSnapshot.resultUrl, { name, category });
    }, [nodeToSnapshot]);

    /**
     * Handle file upload from context menu
     */
    const handleContextUpload = useCallback(async (file: File) => {
        if (!file) return;

        // HEIC / HEIF 浏览器无法解码，后端也不收，先给出明确的转换指引。
        if (HEIC_EXTENSION.test(file.name) || /heic|heif/i.test(file.type)) {
            alert("HEIC / HEIF 格式浏览器无法直接显示，请先转换为 JPG 或 PNG 再上传。");
            return;
        }

        // 部分系统（例如相册 / 某些下载工具导出的文件）不会给 file.type，这里再按扩展名兜底。
        const isVideo = file.type.startsWith('video/') || VIDEO_EXTENSION.test(file.name);
        const isImage = file.type.startsWith('image/') || IMAGE_EXTENSION.test(file.name);

        if (!isVideo && !isImage) {
            alert("只支持上传图片或视频文件。");
            return;
        }

        // Check file size (server limit 200MB)
        if (file.size > 200 * 1024 * 1024) {
            alert("文件过大，最大支持 200MB。");
            return;
        }

        try {
            // 上传到素材库，返回的 asset.url 是受保护地址（/assets/{key}/content），
            // 展示时由全局媒体观察器换成 blob URL。
            const asset = await uploadCanvasAsset(file, {
                category: 'other',
                name: file.name,
                prompt: file.name,
            });
            const resultUrl = asset.url;

            // Convert screen/menu coordinates to canvas coordinates
            const canvasX = (contextMenu.x - viewport.x) / viewport.zoom;
            const canvasY = (contextMenu.y - viewport.y) / viewport.zoom;

            // Detect aspect ratio for images/videos and set both resultAspectRatio and aspectRatio
            let resultAspectRatio: string | undefined;
            let aspectRatio = '16:9'; // Default

            const displayUrl = await resolveMediaUrl(resultUrl).catch(() => resultUrl);

            if (isImage) {
                const img = new Image();
                await new Promise<void>((resolve) => {
                    img.onload = () => {
                        resultAspectRatio = `${img.naturalWidth}/${img.naturalHeight}`;
                        aspectRatio = getClosestAspectRatio(img.naturalWidth, img.naturalHeight);
                        resolve();
                    };
                    img.onerror = () => resolve();
                    img.src = displayUrl;
                });
            } else if (isVideo) {
                const video = document.createElement('video');
                await new Promise<void>((resolve) => {
                    video.onloadedmetadata = () => {
                        resultAspectRatio = `${video.videoWidth}/${video.videoHeight}`;
                        aspectRatio = getClosestAspectRatio(video.videoWidth, video.videoHeight);
                        resolve();
                    };
                    video.onerror = () => resolve();
                    video.src = displayUrl;
                });
            }

            const newNode: NodeData = {
                id: createUuid(),
                type: isVideo ? NodeType.VIDEO : NodeType.IMAGE,
                x: canvasX,
                y: canvasY,
                prompt: file.name,
                status: NodeStatus.SUCCESS,
                resultUrl,
                resultAspectRatio,
                model: 'Upload',
                aspectRatio,
                resolution: 'Auto',
            };

            setNodes(prev => [...prev, newNode]);
        } catch (error) {
            console.error("Upload failed:", error);
            alert(describeUploadFailure(error));
        }
    }, [contextMenu.x, contextMenu.y, viewport.x, viewport.y, viewport.zoom, setNodes]);

    // ============================================================================
    // RETURN
    // ============================================================================

    return {
        // Create asset modal
        isCreateAssetModalOpen,
        setIsCreateAssetModalOpen,
        nodeToSnapshot,

        // Handlers
        handleSelectAsset,
        handleLibrarySelect,
        handleOpenCreateAsset,
        handleSaveAssetToLibrary,
        handleContextUpload
    };
};
