/**
 * videoTaskRegistry.ts
 *
 * 画布视频任务登记表 —— 让「正在跑的视频任务」活过 iframe 销毁。
 *
 * 问题：视频生成是「先提交拿 taskId，再每 3 秒轮询任务状态」的分钟级异步流程
 * （见 `generationService.ts`）。画布是独立子站，用户一旦切到前台别的页面，
 * `TwitCanvaView.vue` 卸载、iframe 连同 React 状态一起销毁：轮询断开，
 * `updateNode` 再也回不来。回到画布时 `normalizeLoadedWorkflowNodes` 看到
 * 一个 `loading` 节点但没有结果，就把它标成「上次生成未完成，请重新生成」——
 * 用户看到的就是「任务凭空消失、视频也没了」，而后端其实还在跑。
 *
 * 前台其它栏目页（图片生成 / 智能修图）解决同一个问题的方式是把「正在跑的那一轮」
 * 提到组件生命周期之外（全局 Pinia 单例）。画布这边没有可共享的父级 store，
 * 进程内单例也活不过 iframe 销毁，所以把登记表落到 localStorage：
 *
 *   - 提交成功拿到 taskId 后立刻登记（此时还没开始轮询，切页也不会丢句柄）；
 *   - 回到画布时按 nodeId 查登记，接着轮询同一个 taskId 把结果补回节点；
 *   - 任务终态（成功 / 失败 / 超时）或节点重开新一轮时注销。
 *
 * 只做登记 / 注销 / 查询三件事，不碰节点状态，也不发请求。
 */

import { canvasOwnerId } from '../utils/canvasOwner';

const STORAGE_PREFIX = 'twitcanva_pending_video_tasks';

/**
 * 登记的有效期。
 *
 * 后端轮询上限是 10 分钟（`generationService.VIDEO_TASK_POLL_TIMEOUT_MS`），
 * 留一倍余量：用户切走十几分钟再回来，任务多半还在跑；再久就当过期，
 * 免得几天后打开画布还在轮询一个早结束的任务。
 */
export const PENDING_VIDEO_TASK_TTL_MS = 20 * 60 * 1000;

export interface PendingVideoTask {
  /** 画布节点 id，回到画布后按它把结果补回同一个节点 */
  nodeId: string;
  /** 后端异步任务 id，用来 `GET /tasks/{taskId}` 续轮询 */
  taskId: string;
  /** 提交时刻（毫秒），用于过期清理 */
  startedAt: number;
  /** 提交时的提示词，仅在排查时看，不参与逻辑 */
  prompt?: string;
}

/** nodeId -> 登记项 */
type PendingVideoTaskMap = Record<string, PendingVideoTask>;

function storageKey(): string {
  return `${STORAGE_PREFIX}:${canvasOwnerId()}`;
}

function readMap(): PendingVideoTaskMap {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as PendingVideoTaskMap;
  } catch {
    /* localStorage 不可用（隐私模式 / 配额满）时退化为「不登记」，画布仍能正常用 */
    return {};
  }
}

function writeMap(map: PendingVideoTaskMap): void {
  try {
    const key = storageKey();
    const entries = Object.values(map);
    if (entries.length === 0) {
      localStorage.removeItem(key);
      return;
    }
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    /* 写不进去就算了：最坏情况是切页后不能自动续跑，不影响当前这一轮 */
  }
}

function isExpired(task: PendingVideoTask, now: number): boolean {
  if (!task.nodeId || !task.taskId || !Number.isFinite(task.startedAt)) return true;
  return now - task.startedAt > PENDING_VIDEO_TASK_TTL_MS;
}

/**
 * 登记一个已提交的任务。
 *
 * 同一个节点再次生成时覆盖旧登记 —— 旧的 taskId 已经没用了，
 * 保留它只会让续跑轮询到一个被放弃的任务。
 */
export function rememberPendingVideoTask(task: {
  nodeId: string;
  taskId: string;
  prompt?: string;
  startedAt?: number;
}): void {
  const map = readMap();
  map[task.nodeId] = {
    nodeId: task.nodeId,
    taskId: task.taskId,
    startedAt: task.startedAt ?? Date.now(),
    prompt: task.prompt,
  };
  writeMap(map);
}

/** 注销某个节点的登记（任务结束、节点重开新一轮、或判定为无法恢复）。 */
export function forgetPendingVideoTask(nodeId: string): void {
  const map = readMap();
  if (!(nodeId in map)) return;
  delete map[nodeId];
  writeMap(map);
}

/**
 * 查某个节点是否有正在跑的任务；过期项顺手清掉。
 *
 * 返回 null 表示「没有可续跑的任务」，调用方按普通中断处理即可。
 */
export function findPendingVideoTask(nodeId: string, now = Date.now()): PendingVideoTask | null {
  const map = readMap();
  const task = map[nodeId];
  if (!task) return null;
  if (isExpired(task, now)) {
    delete map[nodeId];
    writeMap(map);
    return null;
  }
  return task;
}

/** 是否存在可续跑的登记（工作流恢复时用它决定 loading 节点要不要保留）。 */
export function hasPendingVideoTask(nodeId: string, now = Date.now()): boolean {
  return findPendingVideoTask(nodeId, now) !== null;
}

/** 清掉全部过期登记，避免 localStorage 越积越多。 */
export function prunePendingVideoTasks(now = Date.now()): void {
  const map = readMap();
  let changed = false;
  Object.keys(map).forEach((nodeId) => {
    const task = map[nodeId];
    if (!task || isExpired(task, now)) {
      delete map[nodeId];
      changed = true;
    }
  });
  if (changed) writeMap(map);
}

/*
 * 以下是「本轮页面里正在跑」的内存标记，**不落盘**。
 *
 * 为什么要有：画布常驻之后，正常生成和续跑会共存于同一个页面。`useGeneration`
 * 已经把轮询跑起来了，续跑钩子不该再对同一个节点发起第二条轮询（每条都是每 3 秒
 * 一次的任务查询）。而刷新之后这些循环本身已经没了，标记也必须为空，续跑才能接手 ——
 * 所以它是内存态而不是 localStorage。
 */
const runningInThisPage = new Set<string>();

export function markVideoTaskRunningLocally(nodeId: string): void {
  runningInThisPage.add(nodeId);
}

export function clearVideoTaskRunningLocally(nodeId: string): void {
  runningInThisPage.delete(nodeId);
}

export function isVideoTaskRunningLocally(nodeId: string): boolean {
  return runningInThisPage.has(nodeId);
}
