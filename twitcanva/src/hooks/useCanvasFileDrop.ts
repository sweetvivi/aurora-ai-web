/**
 * useCanvasFileDrop.ts
 *
 * 把「从电脑拖进来的图片 / 视频文件」直接变成画布节点。
 *
 * 为什么不能只是「读一下 drop 里的 files 然后建节点」：
 *
 * 1. **先给结果、再等上传**。拖进来的是本地文件，用户期望松手就看到画面。
 *    这里先用 `URL.createObjectURL` 建一个本地 blob 地址立即渲染节点，再在后
 *    台上传到素材库；上传完成才把 `resultUrl` 换成受保护地址。
 *    如果反过来（等上传完再建节点），弱网下用户会盯着一个空画布十几秒，还以为
 *    拖拽失败了。
 *
 * 2. **`resultUrl` 最终必须是服务端地址**。工作流是整体存到后端的，节点上的
 *    `blob:` 地址只在本页面生命周期内有效——存进去的 blob 地址下次打开画布就是
 *    一张破图。所以上传成功后一定要换掉，本地 blob 只是「上传期间的临时显示」。
 *
 * 3. **节点位置按落点居中**，多个文件按网格排布，避免叠成一坨。
 */

import React, { useCallback } from 'react';
import { NodeData, NodeStatus, NodeType, Viewport } from '../types';
import { uploadCanvasAsset } from '../services/apiClient';
import { createUuid } from '../utils/uuid';
import { getClosestAspectRatio } from '../utils/aspectRatio';
import { getScaledNodeSize } from '../utils/nodeDimensions';
import {
    ClassifiedDroppedFile,
    MAX_DROPPED_FILE_BYTES,
    classifyDroppedFiles,
    describeSkippedFiles
} from '../utils/droppedFiles';
import { describeUploadFailure } from './useAssetHandlers';

/** 一次最多接收多少个文件：超出的部分给提示，避免一口气建上百个节点 */
const MAX_FILES_PER_DROP = 20;
/** 节点之间的间距（画布坐标，未乘缩放） */
const NODE_GAP = 48;
/** 网格最多几列 */
const MAX_COLUMNS = 4;
/** 上传并发数：太高会把浏览器连接池占满，连画布自己的请求都被排队 */
const UPLOAD_CONCURRENCY = 2;

interface DropPoint {
    x: number;
    y: number;
}

interface UseCanvasFileDropOptions {
    viewport: Viewport;
    setNodes: React.Dispatch<React.SetStateAction<NodeData[]>>;
    updateNode: (id: string, updates: Partial<NodeData>) => void;
    setSelectedNodeIds: React.Dispatch<React.SetStateAction<string[]>>;
}

/** 读取图片像素尺寸；读不到时返回 null，由调用方兜底默认比例 */
const readImageSize = (url: string): Promise<{ width: number; height: number } | null> =>
    new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
        img.onerror = () => resolve(null);
        img.src = url;
    });

/** 读取视频像素尺寸（只要元数据，不解码整段视频） */
const readVideoSize = (url: string): Promise<{ width: number; height: number } | null> =>
    new Promise((resolve) => {
        const video = document.createElement('video');
        video.preload = 'metadata';
        video.onloadedmetadata = () =>
            resolve({ width: video.videoWidth, height: video.videoHeight });
        video.onerror = () => resolve(null);
        video.src = url;
    });

/** 视频模型的画幅只有 16:9 / 9:16 两档，与 App 里的取整口径保持一致 */
const toVideoAspectLabel = (width: number, height: number): string =>
    width / height >= 1 ? '16:9' : '9:16';

interface PreparedFile {
    item: ClassifiedDroppedFile;
    isVideo: boolean;
    /** 本地预览地址（blob:），上传成功后会被服务端地址替换 */
    localUrl: string;
    width: number;
    height: number;
}

export const useCanvasFileDrop = ({
    viewport,
    setNodes,
    updateNode,
    setSelectedNodeIds
}: UseCanvasFileDropOptions) => {
    /**
     * 单个文件的上传：成功则把 `resultUrl` 换成服务端地址，失败则保留本地预览
     * 并在节点上留一条原因（否则用户只看到「图还在」，下次打开画布却发现图没了，
     * 完全不知道中间出过事）。
     */
    const uploadOne = useCallback(
        async (nodeId: string, prepared: PreparedFile) => {
            try {
                const asset = await uploadCanvasAsset(prepared.item.file, {
                    category: 'other',
                    name: prepared.item.name,
                    prompt: prepared.item.name
                });
                console.log('[CanvasFileDrop] 已上传:', nodeId, asset.key);
                updateNode(nodeId, { resultUrl: asset.url, errorMessage: undefined });
                /*
                 * 换源之后再释放本地 blob。延迟一会儿是必要的：React 更新后
                 * <img>/<video> 还拿着旧地址，立刻 revoke 会让画面闪一下破图，
                 * 而新的受保护地址还要经全局媒体观察器取流才可用。
                 *
                 * 留足 60 秒是因为撤销栈里还存着「blob 版本」的那一步：用户上传完
                 * 发现拖错了、马上 Ctrl+Z 回去，撤销出来的就是 blob 地址。revoke
                 * 太早会让这次撤销得到一个破图，体验上像「撤销把图弄坏了」。
                 */
                window.setTimeout(() => URL.revokeObjectURL(prepared.localUrl), 60_000);
            } catch (error) {
                console.error('[CanvasFileDrop] 上传失败:', error);
                updateNode(nodeId, {
                    errorMessage: `上传到素材库失败，这张图只在本次会话可见：${describeUploadFailure(error)}`
                });
            }
        },
        [updateNode]
    );

    /**
     * 处理画布上的文件投放。
     *
     * @param files  从 dataTransfer 取到的文件列表
     * @param point  松手位置（相对画布容器的屏幕坐标）
     * @returns 是否至少有一个文件被接收（用于决定要不要 preventDefault）
     */
    const handleFilesDrop = useCallback(
        async (files: FileList | File[] | null, point: DropPoint): Promise<boolean> => {
            const classified = classifyDroppedFiles(files);
            if (!classified.length) return false;

            const accepted = classified.filter(
                (item) => item.kind === 'image' || item.kind === 'video'
            );
            const skipped = classified.filter(
                (item) => item.kind !== 'image' && item.kind !== 'video'
            );

            const skippedNotice = describeSkippedFiles(skipped);
            if (skippedNotice) console.warn('[CanvasFileDrop]', skippedNotice);

            if (!accepted.length) {
                if (skippedNotice) alert(skippedNotice);
                // 抖进来的都不是能放的格式：仍然算「已处理」，避免浏览器自己打开文件
                return true;
            }

            let toPlace = accepted;
            let overflowNotice = '';
            if (accepted.length > MAX_FILES_PER_DROP) {
                toPlace = accepted.slice(0, MAX_FILES_PER_DROP);
                overflowNotice = `一次最多添加 ${MAX_FILES_PER_DROP} 个文件，多出的 ${
                    accepted.length - MAX_FILES_PER_DROP
                } 个已忽略。`;
            }

            // 先把尺寸都读出来，后面才能算准每个节点的宽高与网格排布
            const prepared = await Promise.all(
                toPlace.map(async (item): Promise<PreparedFile> => {
                    const localUrl = URL.createObjectURL(item.file);
                    const isVideo = item.kind === 'video';
                    const size = isVideo ? await readVideoSize(localUrl) : await readImageSize(localUrl);
                    return {
                        item,
                        isVideo,
                        localUrl,
                        width: size?.width || 0,
                        height: size?.height || 0
                    };
                })
            );

            // 尺寸读取期间用户可能已经切了画布 / 清了画布，落点换算要按最新视口来
            const dropCanvasX = (point.x - viewport.x) / viewport.zoom;
            const dropCanvasY = (point.y - viewport.y) / viewport.zoom;

            // 逐个算出节点尺寸，再按网格把整块排布居中到落点
            const sized = prepared.map((entry) => {
                const ratio = entry.width && entry.height ? entry.width / entry.height : 0;
                const resultAspectRatio = ratio ? `${entry.width}/${entry.height}` : undefined;
                const aspectRatio = ratio
                    ? entry.isVideo
                        ? toVideoAspectLabel(entry.width, entry.height)
                        : getClosestAspectRatio(entry.width, entry.height)
                    : entry.isVideo
                      ? '16:9'
                      : '4:3';

                const probe: NodeData = {
                    id: 'probe',
                    type: entry.isVideo ? NodeType.VIDEO : NodeType.IMAGE,
                    x: 0,
                    y: 0,
                    prompt: entry.item.name,
                    status: NodeStatus.SUCCESS,
                    resultUrl: entry.localUrl,
                    resultAspectRatio,
                    model: 'Upload',
                    aspectRatio,
                    resolution: 'Auto'
                };
                // 与画布其它节点的尺寸来源保持一致：宽高由 nodeDimensions 统一决定
                const size = getScaledNodeSize(probe);
                return { ...entry, resultAspectRatio, aspectRatio, width: size.width, height: size.height };
            });

            const columns = Math.min(sized.length, MAX_COLUMNS);
            const rows = Math.ceil(sized.length / columns);
            const cellWidth = Math.max(...sized.map((entry) => entry.width));
            const cellHeight = Math.max(...sized.map((entry) => entry.height));
            const gridWidth = columns * cellWidth + (columns - 1) * NODE_GAP;
            const gridHeight = rows * cellHeight + (rows - 1) * NODE_GAP;
            const gridLeft = dropCanvasX - gridWidth / 2;
            const gridTop = dropCanvasY - gridHeight / 2;

            const newNodes: NodeData[] = sized.map((entry, index) => {
                const col = index % columns;
                const row = Math.floor(index / columns);
                return {
                    id: createUuid(),
                    type: entry.isVideo ? NodeType.VIDEO : NodeType.IMAGE,
                    // 单元格内居中，避免大小不一时贴左上角留一堆空白
                    x: gridLeft + col * (cellWidth + NODE_GAP) + (cellWidth - entry.width) / 2,
                    y: gridTop + row * (cellHeight + NODE_GAP) + (cellHeight - entry.height) / 2,
                    title: entry.item.name,
                    prompt: entry.item.name,
                    // 一开始就是 SUCCESS：本地 blob 已经能显示，不该给用户一个转圈的空节点
                    status: NodeStatus.SUCCESS,
                    resultUrl: entry.localUrl,
                    resultAspectRatio: entry.resultAspectRatio,
                    model: 'Upload',
                    aspectRatio: entry.aspectRatio,
                    resolution: 'Auto'
                };
            });

            setNodes((prev) => [...prev, ...newNodes]);
            setSelectedNodeIds(newNodes.map((node) => node.id));

            // 后台上传：并发受控，避免一次拖十个文件把连接池打满
            const pairs = newNodes.map((node, index) => ({ node, prepared: sized[index] }));
            let cursor = 0;
            const worker = async () => {
                while (cursor < pairs.length) {
                    const current = pairs[cursor];
                    cursor += 1;
                    await uploadOne(current.node.id, current.prepared);
                }
            };
            await Promise.all(
                Array.from({ length: Math.min(UPLOAD_CONCURRENCY, pairs.length) }, worker)
            );

            if (overflowNotice) alert(overflowNotice);
            if (skippedNotice) console.warn('[CanvasFileDrop] 部分文件已跳过:', skippedNotice);

            return true;
        },
        [setNodes, setSelectedNodeIds, updateNode, uploadOne, viewport.x, viewport.y, viewport.zoom]
    );

    return { handleFilesDrop };
};

/** 供 UI 提示复用的上限说明 */
export const DROPPED_FILE_LIMIT_LABEL = `图片 / 视频，单个不超过 ${
    MAX_DROPPED_FILE_BYTES / 1024 / 1024
}MB`;
