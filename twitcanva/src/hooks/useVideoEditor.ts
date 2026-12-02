/**
 * useVideoEditor.ts
 * 
 * Custom hook for managing video editor modal state and handlers.
 * Handles opening/closing the editor and exporting trimmed videos to library.
 */

import { useState, useCallback } from 'react';
import { NodeData, NodeStatus } from '../types';
import { apiSend, resolveVideoDataSource, downloadMedia } from '../services/apiClient';

// ============================================================================
// TYPES
// ============================================================================

interface VideoEditorModalState {
    isOpen: boolean;
    nodeId: string | null;
    videoUrl?: string;
}

interface UseVideoEditorOptions {
    nodes: NodeData[];
    updateNode: (id: string, updates: Partial<NodeData>) => void;
}

// ============================================================================
// HELPERS
// ============================================================================

/** 把秒数转成文件名里安全的片段（1.234s -> 1s234）。 */
const formatSecondsForName = (seconds: number): string => {
    const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    const whole = Math.floor(safe);
    const millis = Math.round((safe - whole) * 1000);
    return millis > 0 ? `${whole}s${String(millis).padStart(3, '0')}` : `${whole}s`;
};

// ============================================================================
// HOOK
// ============================================================================

export const useVideoEditor = ({ nodes, updateNode }: UseVideoEditorOptions) => {
    const [videoEditorModal, setVideoEditorModal] = useState<VideoEditorModalState>({
        isOpen: false,
        nodeId: null
    });

    /**
     * Open the video editor for a specific node
     * Gets video from connected parent Video node
     */
    const handleOpenVideoEditor = useCallback((nodeId: string) => {
        const node = nodes.find(n => n.id === nodeId);
        if (!node) return;

        // Get video from parent node if connected
        let videoUrl: string | undefined;

        if (node.parentIds && node.parentIds.length > 0) {
            const parentNode = nodes.find(n => n.id === node.parentIds![0]);
            if (parentNode?.resultUrl) {
                videoUrl = parentNode.resultUrl;
            }
        }

        // Also check if the node itself has a resultUrl (from previous export)
        if (!videoUrl && node.resultUrl) {
            videoUrl = node.resultUrl;
        }

        setVideoEditorModal({
            isOpen: true,
            nodeId,
            videoUrl
        });
    }, [nodes]);

    /**
     * Close the video editor
     */
    const handleCloseVideoEditor = useCallback(() => {
        setVideoEditorModal({
            isOpen: false,
            nodeId: null
        });
    }, []);

    /**
     * 调用后端裁剪接口，返回裁剪后的视频地址。
     *
     * 导出与下载共用这一段：两条链路都要的是「同一段裁剪结果」，
     * 差别只在最后一步是落到素材库还是落到本地磁盘。
     */
    const requestTrimmedVideo = useCallback(async (
        videoUrl: string,
        trimStart: number,
        trimEnd: number
    ): Promise<string> => {
        // 后端裁剪接口只接受 base64 Data URL 或公网 http(s) 地址；
        // 受保护地址（/assets/{key}/content）先取回字节再转 Data URL。
        const videoDataUrl = await resolveVideoDataSource(videoUrl);

        const result = await apiSend<{ videoUrl?: string; url?: string }>(
            '/videos/trim',
            'POST',
            {
                videoDataUrl,
                startTime: trimStart,
                endTime: trimEnd
            }
        );

        const trimmedUrl = result.videoUrl || result.url;
        if (!trimmedUrl) {
            throw new Error('服务端未返回裁剪结果');
        }
        return trimmedUrl;
    }, []);

    /**
     * 导出裁剪视频到素材库并更新节点
     * @param nodeId - The video editor node ID
     * @param trimStart - Trim start time in seconds
     * @param trimEnd - Trim end time in seconds
     * @param videoUrl - Original video URL
     */
    const handleExportTrimmedVideo = useCallback(async (
        nodeId: string,
        trimStart: number,
        trimEnd: number,
        videoUrl: string
    ) => {
        try {
            // Update node to loading state
            updateNode(nodeId, {
                status: NodeStatus.LOADING,
                trimStart,
                trimEnd
            });

            const trimmedUrl = await requestTrimmedVideo(videoUrl, trimStart, trimEnd);

            // Update node with trimmed video URL
            updateNode(nodeId, {
                status: NodeStatus.SUCCESS,
                resultUrl: trimmedUrl,
                trimStart,
                trimEnd
            });

            // Close the editor
            handleCloseVideoEditor();

        } catch (error: any) {
            console.error('Error exporting trimmed video:', error);
            updateNode(nodeId, {
                status: NodeStatus.ERROR,
                errorMessage: error.message || '导出视频失败'
            });
            // 继续向上抛：弹窗要能显示失败原因并解除 loading，
            // 否则用户看到的就是「点了没反应」。
            throw error instanceof Error ? error : new Error('导出视频失败');
        }
    }, [updateNode, handleCloseVideoEditor, requestTrimmedVideo]);

    /**
     * 裁剪后下载到本地。
     *
     * 与导出的唯一区别是不写回节点、不关弹窗：用户可能想连续截几段。
     * 裁剪失败时（例如后端没装 ffmpeg）同样把原因抛给弹窗。
     */
    const handleDownloadTrimmedVideo = useCallback(async (
        nodeId: string,
        trimStart: number,
        trimEnd: number,
        videoUrl: string
    ) => {
        try {
            const trimmedUrl = await requestTrimmedVideo(videoUrl, trimStart, trimEnd);
            const duration = Math.max(0, trimEnd - trimStart);
            await downloadMedia(
                trimmedUrl,
                `canvas-trim-${formatSecondsForName(trimStart)}-${formatSecondsForName(trimStart + duration)}.mp4`
            );
        } catch (error: any) {
            console.error('Error downloading trimmed video:', error);
            throw error instanceof Error ? error : new Error('下载视频失败');
        }
    }, [requestTrimmedVideo]);

    return {
        videoEditorModal,
        handleOpenVideoEditor,
        handleCloseVideoEditor,
        handleExportTrimmedVideo,
        handleDownloadTrimmedVideo
    };
};
