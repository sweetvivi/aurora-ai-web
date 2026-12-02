import { reactive } from 'vue'

export type JobStatus = 'running' | 'done' | 'error' | 'stopped'

export interface GenerationJob {
  sessionId: number
  assistantMsgId: number
  abortCtrl: AbortController
  kind: 'chat' | 'image'
  status: JobStatus
}

export type SessionBadge = 'generating' | 'failed' | 'unread'

/**
 * 模块级单例：对话页不在 KeepAlive 里，切路由会卸载组件。
 * 任务表若挂在组件实例上，卸载即丢；生成中的请求也会被 onUnmounted 的 stopAll 掐掉。
 * 提到模块后，同标签页切走再回来仍能续上「生成中」角标与收尾。
 */
const jobs = reactive(new Map<number, GenerationJob>())
const unreadDone = reactive(new Set<number>())
const failedIds = reactive(new Set<number>())

function getJob(sessionId: number) {
  return jobs.get(sessionId)
}

/**
 * 该 job 是否仍是这个会话当前登记的任务。
 *
 * <p>用 AbortController 实例做身份令牌：reactive Map 的 get 返回的是代理对象，
 * 直接比较代理与原始 job 必然不等，而 AbortController 不是响应式可包装对象，实例恒等。</p>
 */
function isCurrentJob(job: GenerationJob | null | undefined) {
  if (!job) return false
  return jobs.get(job.sessionId)?.abortCtrl === job.abortCtrl
}

function isRunning(sessionId: number | null | undefined) {
  if (sessionId == null) return false
  return jobs.get(sessionId)?.status === 'running'
}

function startJob(sessionId: number, assistantMsgId: number, kind: 'chat' | 'image') {
  const prev = jobs.get(sessionId)
  if (prev?.status === 'running') {
    prev.abortCtrl.abort()
  }
  const abortCtrl = new AbortController()
  const job: GenerationJob = {
    sessionId,
    assistantMsgId,
    abortCtrl,
    kind,
    status: 'running',
  }
  jobs.set(sessionId, job)
  failedIds.delete(sessionId)
  unreadDone.delete(sessionId)
  return job
}

/**
 * 停止运行中的任务。
 *
 * <p>传了 {@code job} 时只停自己那一轮：旧流的收尾不能顺手掐掉
 * 「停止后立刻重新生成」刚建的新任务。</p>
 *
 * @returns 是否确实中止了运行中的任务
 */
function stopJob(sessionId: number, job?: GenerationJob) {
  const current = jobs.get(sessionId)
  if (!current || current.status !== 'running') return false
  if (job && current.abortCtrl !== job.abortCtrl) return false
  current.abortCtrl.abort()
  current.status = 'stopped'
  jobs.delete(sessionId)
  return true
}

/**
 * 结束一路生成任务。
 *
 * <p>{@code opts.job} 是调用方自己那一轮的句柄。旧流被 abort 后仍会走 catch 收尾，
 * 不校验身份就会把「停止后立刻重新生成」刚建的新任务删掉——表现为 streaming 变 false、
 * 停止按钮消失、还能重复发送。传了 job 而它不是当前任务时，本次收尾整体忽略。</p>
 *
 * @returns 是否确实结束了自己的任务
 */
function finishJob(
  sessionId: number,
  status: 'done' | 'error' | 'stopped',
  opts?: { markUnread?: boolean; job?: GenerationJob },
) {
  if (opts?.job && !isCurrentJob(opts.job)) return false
  const current = jobs.get(sessionId)
  if (current) current.status = status
  jobs.delete(sessionId)
  if (status === 'error') failedIds.add(sessionId)
  else failedIds.delete(sessionId)
  if (status === 'done' && opts?.markUnread) unreadDone.add(sessionId)
  return true
}

function clearUnread(sessionId: number) {
  unreadDone.delete(sessionId)
}

function clearFailed(sessionId: number) {
  failedIds.delete(sessionId)
}

function sessionBadge(sessionId: number): SessionBadge | null {
  if (jobs.get(sessionId)?.status === 'running') return 'generating'
  if (failedIds.has(sessionId)) return 'failed'
  if (unreadDone.has(sessionId)) return 'unread'
  return null
}

/** 侧栏用：sessionId → badge */
function badgeMap(): Record<number, SessionBadge> {
  const out: Record<number, SessionBadge> = {}
  for (const [id, job] of jobs) {
    if (job.status === 'running') out[id] = 'generating'
  }
  for (const id of failedIds) {
    if (!out[id]) out[id] = 'failed'
  }
  for (const id of unreadDone) {
    if (!out[id]) out[id] = 'unread'
  }
  return out
}

function stopAll() {
  for (const [, job] of jobs) {
    if (job.status === 'running') job.abortCtrl.abort()
  }
  jobs.clear()
  unreadDone.clear()
  failedIds.clear()
}

/**
 * 只 abort 信号、不改任务表。
 * 刷新/关页用：让进行中的 stream 走 AbortError 收尾，由 catch 决定是否 finishJob。
 */
function abortRunningJobs() {
  for (const [, job] of jobs) {
    if (job.status === 'running') job.abortCtrl.abort()
  }
}

/** 按会话管理生成任务；多次调用共享同一模块级表（切路由后仍在） */
export function useGenerationJobs() {
  return {
    jobs,
    getJob,
    isRunning,
    startJob,
    stopJob,
    finishJob,
    clearUnread,
    clearFailed,
    sessionBadge,
    badgeMap,
    stopAll,
    abortRunningJobs,
  }
}
