/**
 * useGenerationRecovery.ts
 *
 * 视频任务「切页续跑」。
 *
 * 画布是 iframe 子站，用户切到前台别的页面时整个 React 应用会被销毁，
 * 而视频生成刚好是分钟级的异步任务（提交拿 taskId → 每 3 秒轮询）。
 * 原先这里是个空实现，注释里写「画布生成接口全部同步返回」——在视频接上
 * 异步任务之后已经不成立：轮询一断，节点就永远停在 loading，下次打开画布
 * 还会被 `normalizeLoadedWorkflowNodes` 判成「上次生成未完成」，成片明明在
 * 服务端跑完了却再也回不到节点上。
 *
 * 现在的做法与前台其它栏目页一致（视频创作页 `loadHistory` 会把非终态任务
 * 重新挂上 poller，图片生成 / 智能修图把任务提到全局 store），只是画布没有
 * 可共享的父级 store，进程内单例也活不过 iframe 销毁，所以登记表落在
 * localStorage（见 `services/videoTaskRegistry.ts`）：
 *
 *   提交拿到 taskId → 登记 → 页面被销毁（轮询中断）
 *   → 回到画布 → 工作流恢复出 loading 节点 → 本 hook 按登记续轮询
 *   → 补回成片 / 失败原因 → 注销登记
 *
 * 只负责「续跑 + 写回节点」，不动提示词、不重发提交请求：任务在服务端已经存在，
 * 重发只会重复计费。
 */

import { useEffect, useRef } from 'react';
import { NodeData, NodeStatus, NodeType } from '../types';
import { ApiError } from '../services/apiClient';
import { waitForVideoTask } from '../services/generationService';
import {
    findPendingVideoTask,
    forgetPendingVideoTask,
    isVideoTaskRunningLocally,
    prunePendingVideoTasks
} from '../services/videoTaskRegistry';
import { buildVideoResultPatch } from '../utils/videoResultPatch';

interface UseGenerationRecoveryOptions {
    nodes: NodeData[];
    updateNode: (id: string, updates: Partial<NodeData>) => void;
}

/** 续跑时允许的重试次数：轮询期间的网络抖动不该让任务被判死。 */
const RECOVERY_MAX_ATTEMPTS = 3;
const RECOVERY_RETRY_DELAY_MS = 3000;

/** 任务已被判定为终态（失败 / 超时 / 任务不存在）时没必要再重试。 */
function isTerminalError(error: unknown): boolean {
    if (error instanceof ApiError) return error.status === 404;
    return (error as { terminal?: boolean } | null)?.terminal === true;
}

function toRecoveryErrorMessage(error: unknown): string {
    if (error instanceof ApiError && error.status === 404) {
        // 后端任务表里已经没有它（服务重启 / 过期清理）：只能重新生成
        return '上次的视频任务已失效，请重新生成。';
    }
    return (error as Error | null)?.message || '上次的视频任务没能恢复，请重新生成。';
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function resumeVideoTask(taskId: string): Promise<string> {
    for (let attempt = 1; ; attempt += 1) {
        try {
            return await waitForVideoTask(taskId);
        } catch (error) {
            if (attempt >= RECOVERY_MAX_ATTEMPTS || isTerminalError(error)) throw error;
            await sleep(RECOVERY_RETRY_DELAY_MS);
        }
    }
}

export const useGenerationRecovery = ({
    nodes,
    updateNode
}: UseGenerationRecoveryOptions) => {
    /** 已经在续跑的节点，避免 nodes 每次变化都重复起一轮轮询 */
    const resumingRef = useRef<Set<string>>(new Set());
    /** 上一次扫描过的 loading 视频节点集合；画布拖拽等热路径不该反复读 localStorage */
    const scannedKeyRef = useRef<string>('');
    /** 当前画布上的节点 id，用于判断续跑结果还能不能落回节点 */
    const nodeIdsRef = useRef<Set<string>>(new Set());
    nodeIdsRef.current = new Set(nodes.map((node) => node.id));

    /*
     * 只关心「还在 loading 的视频节点」。这串 id 变了才需要重新查登记表：
     * 拖节点、改提示词这些高频更新会不停地重建 nodes，但这里必须保持安静。
     */
    const loadingVideoKey = nodes
        .filter((node) => node.type === NodeType.VIDEO && node.status === NodeStatus.LOADING)
        .map((node) => node.id)
        .sort()
        .join('|');

    // 过期登记只在启动时清一次，别放进高频 effect 里
    useEffect(() => {
        prunePendingVideoTasks();
    }, []);

    useEffect(() => {
        if (scannedKeyRef.current === loadingVideoKey) return;
        scannedKeyRef.current = loadingVideoKey;
        if (!loadingVideoKey) return;

        nodes.forEach((node) => {
            if (node.type !== NodeType.VIDEO || node.status !== NodeStatus.LOADING) return;

            /*
             * 本轮页面自己发起的生成已经有轮询在跑（画布常驻后这两条路径会同时在世），
             * 别再对同一个 taskId 起第二条轮询。
             */
            if (isVideoTaskRunningLocally(node.id)) return;

            const pending = findPendingVideoTask(node.id);
            if (!pending) return;
            if (resumingRef.current.has(node.id)) return;

            resumingRef.current.add(node.id);

            void (async () => {
                let settled = false;
                try {
                    const rawUrl = await resumeVideoTask(pending.taskId);
                    const resultPatch = await buildVideoResultPatch(rawUrl);
                    /*
                     * 等待期间用户可能切去了另一张画布：节点已经不在当前 nodes 里，
                     * 这时候写回是无效的。保留登记，等下次打开那张画布再补一次。
                     */
                    if (nodeIdsRef.current.has(node.id)) {
                        updateNode(node.id, {
                            status: NodeStatus.SUCCESS,
                            ...resultPatch,
                            errorMessage: undefined,
                            generationStartTime: undefined
                        });
                        settled = true;
                    }
                } catch (error) {
                    if (nodeIdsRef.current.has(node.id)) {
                        updateNode(node.id, {
                            status: NodeStatus.ERROR,
                            errorMessage: toRecoveryErrorMessage(error),
                            generationStartTime: undefined
                        });
                    }
                    // 失败 / 失效是终态，登记留着只会在下次打开时再报一次同样的错
                    settled = true;
                } finally {
                    if (settled) forgetPendingVideoTask(node.id);
                    resumingRef.current.delete(node.id);
                }
            })();
        });
    }, [loadingVideoKey, nodes, updateNode]);
};
