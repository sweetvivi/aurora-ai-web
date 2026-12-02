/**
 * useWorkflow.ts
 * 
 * Custom hook for managing workflow save/load functionality.
 * Handles persistence to the backend server.
 */

import React, { useState, useCallback, useRef, Dispatch, SetStateAction } from 'react';
import { NodeData, NodeGroup, NodeStatus, NodeType, Viewport } from '../types';
import { ApiError, apiJson, apiSend } from '../services/apiClient';
import { canvasOwnerId } from '../utils/canvasOwner';
import { hasPendingVideoTask } from '../services/videoTaskRegistry';

const CURRENT_WORKFLOW_STORAGE_PREFIX = 'twitcanva_current_workflow';
/**
 * 「最近打开过的工作流」与「当前工作流」分开记：
 * 用户点「新建」会清空 current（避免污染旧画布），但他下次进来仍希望直接回到
 * 上次真正打开/保存的那个工作流，所以再存一份 last-opened 作为兜底。
 */
const LAST_OPENED_WORKFLOW_STORAGE_PREFIX = 'twitcanva_last_opened_workflow';

function currentWorkflowStorageKey(): string {
    return `${CURRENT_WORKFLOW_STORAGE_PREFIX}:${canvasOwnerId()}`;
}

function lastOpenedWorkflowStorageKey(): string {
    return `${LAST_OPENED_WORKFLOW_STORAGE_PREFIX}:${canvasOwnerId()}`;
}

export function readCurrentWorkflowId(): string | null {
    try {
        return localStorage.getItem(currentWorkflowStorageKey());
    } catch {
        return null;
    }
}

/** 上次真正打开（或保存）过的工作流 id，用于「新建」之后仍能回到旧画布。 */
export function readLastOpenedWorkflowId(): string | null {
    try {
        return localStorage.getItem(lastOpenedWorkflowStorageKey());
    } catch {
        return null;
    }
}

function persistLastOpenedWorkflowId(id: string | null): void {
    try {
        const key = lastOpenedWorkflowStorageKey();
        if (id) localStorage.setItem(key, id);
        else localStorage.removeItem(key);
    } catch {
        /* localStorage 不可用时退化为不记录 */
    }
}

/**
 * 账号下最近更新的工作流 id。
 * 本地没有记录（换设备、清了缓存）时用它兜底，让画布打开就落在上次的工作上，
 * 而不是一片空白。匿名 / 无工作流 / 请求失败都返回 null。
 */
export async function fetchLatestWorkflowId(): Promise<string | null> {
    try {
        const list = await apiJson<{ id: string; updatedAt?: string }[]>('/workflows');
        if (!Array.isArray(list) || list.length === 0) return null;
        const sorted = [...list].sort(
            (a, b) => Date.parse(b.updatedAt || '') - Date.parse(a.updatedAt || '')
        );
        return sorted[0]?.id || null;
    } catch {
        return null;
    }
}

function persistCurrentWorkflowId(id: string | null): void {
    try {
        const key = currentWorkflowStorageKey();
        if (id) localStorage.setItem(key, id);
        else localStorage.removeItem(key);
    } catch {
        /* localStorage is optional; the canvas still works without auto-restore. */
    }
}

/**
 * A page can close after a node entered LOADING but before its successful state
 * was saved. If the result already exists the image is complete; otherwise the
 * interrupted loading state must not spin forever on the next visit.
 *
 * 例外：视频任务登记表里还有这个节点的 taskId，说明任务在服务端仍在跑，
 * 回到画布会由 `useGenerationRecovery` 续轮询 —— 这种节点要保留 loading，
 * 否则会被提前判成「上次生成未完成」，成片就再也补不回来了。
 */
export interface NormalizeLoadedNodesOptions {
    /** 该节点是否有可续跑的生成任务 */
    isResumable?: (node: NodeData) => boolean;
}

export function normalizeLoadedWorkflowNodes(
    rawNodes?: NodeData[] | null,
    options?: NormalizeLoadedNodesOptions
): NodeData[] {
    return (rawNodes || []).map((node) => {
        /*
         * 从电脑拖进来的文件是「先本地预览、后台上传」：上传没完成就自动保存的话，
         * 节点里的 `resultUrl` 会是一个 `blob:` 地址。blob 只在创建它的那个文档
         * 生命周期内有效，重新打开画布必然是一张破图，而且用户完全看不出原因。
         *
         * 这里把这类节点标成失败并给出可操作的提示，比留下一个静态破图好得多。
         */
        if (node.resultUrl?.startsWith('blob:')) {
            return {
                ...node,
                status: NodeStatus.ERROR,
                resultUrl: undefined,
                lastFrame: undefined,
                errorMessage: '这个文件上次没能上传完成，请重新拖入。'
            };
        }

        if (node.status !== NodeStatus.LOADING) return node;
        if (node.resultUrl) {
            return {
                ...node,
                status: NodeStatus.SUCCESS,
                errorMessage: undefined
            };
        }
        if (options?.isResumable?.(node)) {
            return node;
        }
        return {
            ...node,
            status: NodeStatus.ERROR,
            errorMessage: node.errorMessage || '上次生成未完成，请重新生成。'
        };
    });
}

function normalizeViewport(viewport?: Partial<Viewport> | null): Viewport | null {
    if (!viewport) return null;
    const { x, y, zoom } = viewport;
    if (![x, y, zoom].every((value) => typeof value === 'number' && Number.isFinite(value))) {
        return null;
    }
    return {
        x: x as number,
        y: y as number,
        zoom: Math.min(Math.max(zoom as number, 0.1), 2)
    };
}

interface WorkflowData {
    id: string | null;
    title: string;
    nodes: NodeData[];
    groups: NodeGroup[];
    viewport: Viewport;
}

interface UseWorkflowOptions {
    nodes: NodeData[];
    groups: NodeGroup[];
    viewport: Viewport;
    canvasTitle: string;
    setNodes: Dispatch<SetStateAction<NodeData[]>>;
    setGroups: Dispatch<SetStateAction<NodeGroup[]>>; // For restoring groups when loading
    setSelectedNodeIds: Dispatch<SetStateAction<string[]>>;
    setViewport: Dispatch<SetStateAction<Viewport>>;
    setCanvasTitle: (title: string) => void;
    setEditingTitleValue: (value: string) => void;
    onPanelOpen?: () => void; // Called when workflow panel opens
}

export const useWorkflow = ({
    nodes,
    groups,
    viewport,
    canvasTitle,
    setNodes,
    setGroups,
    setSelectedNodeIds,
    setViewport,
    setCanvasTitle,
    setEditingTitleValue,
    onPanelOpen
}: UseWorkflowOptions) => {
    // Workflow state
    const [workflowId, setWorkflowId] = useState<string | null>(() => readCurrentWorkflowId());
    const [isWorkflowPanelOpen, setIsWorkflowPanelOpen] = useState(false);
    const [workflowPanelY, setWorkflowPanelY] = useState(0);
    const workflowIdRef = useRef<string | null>(workflowId);
    const saveChainRef = useRef<Promise<string | null> | null>(null);

    const rememberWorkflowId = useCallback((id: string | null) => {
        workflowIdRef.current = id;
        setWorkflowId(id);
        persistCurrentWorkflowId(id);
    }, []);

    /**
     * Save current workflow to server
     */
    const handleSaveWorkflow = useCallback(async (): Promise<string | null> => {
        const executeSave = async (): Promise<string | null> => {
            try {
                const workflow: WorkflowData = {
                    id: workflowIdRef.current,
                    title: canvasTitle || '未命名',
                    nodes,
                    groups,
                    viewport
                };

                const result = await apiSend<{ id: string }>('/workflows', 'POST', workflow);
                rememberWorkflowId(result.id);
                persistLastOpenedWorkflowId(result.id);
                console.log('Workflow saved:', result.id);
                return result.id;
            } catch (error) {
                console.error('Failed to save workflow:', error);
                return null;
            }
        };

        // Serialize saves so a generation-start save and a generation-complete
        // save cannot create two workflows with the same null initial id.
        const previous = saveChainRef.current || Promise.resolve(null);
        const next = previous.then(executeSave, executeSave);
        saveChainRef.current = next;
        try {
            return await next;
        } finally {
            if (saveChainRef.current === next) {
                saveChainRef.current = null;
            }
        }
    }, [canvasTitle, nodes, groups, viewport, rememberWorkflowId]);

    /**
     * Load workflow from server
     * Supports both user workflows and public workflows (prefixed with "public:")
     * Returns the loaded workflow's node count and title for tracking
     */
    const handleLoadWorkflow = useCallback(async (id: string): Promise<{ nodeCount: number; title: string } | null> => {
        try {
            // Check if loading a public workflow
            const isPublic = id.startsWith('public:');
            const workflowId = isPublic ? id.replace('public:', '') : id;

            const workflow = await apiJson<{
                id: string;
                title?: string;
                nodes?: NodeData[];
                groups?: NodeGroup[];
                viewport?: Viewport;
            }>(isPublic ? `/public-workflows/${workflowId}` : `/workflows/${workflowId}`);

            // For public workflows, don't set the workflowId so it saves as a new workflow
            if (!isPublic) {
                rememberWorkflowId(workflow.id);
                persistLastOpenedWorkflowId(workflow.id);
            } else {
                rememberWorkflowId(null); // New copy, not linked to public workflow
            }

            setCanvasTitle(workflow.title || '未命名');
            setEditingTitleValue(workflow.title || '未命名');
            setNodes(normalizeLoadedWorkflowNodes(workflow.nodes, {
                isResumable: (node) => node.type === NodeType.VIDEO && hasPendingVideoTask(node.id)
            }));
            setGroups(workflow.groups || []); // Restore groups
            const restoredViewport = normalizeViewport(workflow.viewport);
            if (restoredViewport) {
                setViewport(restoredViewport);
            }
            // Reset selection
            setSelectedNodeIds([]);
            setIsWorkflowPanelOpen(false);
            console.log(isPublic ? 'Public workflow loaded:' : 'Workflow loaded:', workflowId);
            // Return info for tracking
            return {
                nodeCount: (workflow.nodes || []).length,
                title: workflow.title || '未命名'
            };
        } catch (error) {
            console.error('Failed to load workflow:', error);
            if (error instanceof ApiError && error.status === 404) {
                // 工作流已被删除：当前与「最近打开」记录都失效，交给上层兜底到最新的一个
                rememberWorkflowId(null);
                persistLastOpenedWorkflowId(null);
            }
        }
        return null;
    }, [
        setNodes,
        setGroups,
        setSelectedNodeIds,
        setViewport,
        setCanvasTitle,
        setEditingTitleValue,
        rememberWorkflowId
    ]);

    /**
     * Handle workflow panel toggle from toolbar click
     */
    const handleWorkflowsClick = useCallback((e: React.MouseEvent) => {
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setWorkflowPanelY(rect.top);
        setIsWorkflowPanelOpen(prev => !prev);
        onPanelOpen?.(); // Close other panels
    }, [onPanelOpen]);

    /**
     * Close workflow panel
     */
    const closeWorkflowPanel = useCallback(() => {
        setIsWorkflowPanelOpen(false);
    }, []);

    /**
     * Reset workflow ID (for creating a new canvas)
     */
    const resetWorkflowId = useCallback(() => {
        rememberWorkflowId(null);
    }, [rememberWorkflowId]);

    return {
        workflowId,
        isWorkflowPanelOpen,
        workflowPanelY,
        handleSaveWorkflow,
        handleLoadWorkflow,
        handleWorkflowsClick,
        closeWorkflowPanel,
        resetWorkflowId
    };
};
