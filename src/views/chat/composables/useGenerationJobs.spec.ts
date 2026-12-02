import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationJobs } from './useGenerationJobs'

/**
 * 回归：旧流的收尾不能按 sessionId 无条件删任务。
 *
 * <p>「停止后立刻重新生成」时旧任务的 catch(AbortError) 微/宏任务会晚于新任务入表才执行，
 * 若 finishJob / stopJob 不校验 job 身份，就会把新任务从 Map 里删掉——界面表现为
 * streaming 变 false、停止按钮消失，用户还能再发一次。</p>
 */
describe('useGenerationJobs 任务身份校验', () => {
  beforeEach(() => {
    useGenerationJobs().stopAll()
  })

  it('两次调用共享同一任务表（切路由后仍能续上）', () => {
    const a = useGenerationJobs()
    const b = useGenerationJobs()
    const job = a.startJob(10, 1000, 'image')
    expect(b.getJob(10)?.abortCtrl).toBe(job.abortCtrl)
    expect(b.isRunning(10)).toBe(true)
  })

  it('停止后立刻重新生成，旧流的收尾不会删掉新任务', () => {
    const { startJob, stopJob, finishJob, getJob, isRunning } = useGenerationJobs()
    const oldJob = startJob(1, 100, 'chat')

    expect(stopJob(1, oldJob)).toBe(true)
    const newJob = startJob(1, 101, 'chat')

    // 旧流的 catch 此时才跑到收尾
    expect(finishJob(1, 'stopped', { job: oldJob })).toBe(false)
    expect(getJob(1)?.assistantMsgId).toBe(101)
    expect(getJob(1)?.abortCtrl).toBe(newJob.abortCtrl)
    expect(isRunning(1)).toBe(true)
  })

  it('旧任务也停不掉新任务', () => {
    const { startJob, stopJob, getJob } = useGenerationJobs()
    const oldJob = startJob(2, 200, 'chat')
    stopJob(2, oldJob)
    const newJob = startJob(2, 201, 'chat')

    expect(stopJob(2, oldJob)).toBe(false)
    expect(getJob(2)?.abortCtrl).toBe(newJob.abortCtrl)
    expect(newJob.abortCtrl.signal.aborted).toBe(false)
  })

  it('自己那一轮的收尾照常生效', () => {
    const { startJob, finishJob, getJob, sessionBadge } = useGenerationJobs()
    const job = startJob(3, 300, 'chat')

    expect(finishJob(3, 'done', { markUnread: true, job })).toBe(true)
    expect(getJob(3)).toBeUndefined()
    expect(sessionBadge(3)).toBe('unread')
  })

  it('不传 job 的老调用方仍按 sessionId 收尾', () => {
    const { startJob, finishJob, getJob } = useGenerationJobs()
    startJob(4, 400, 'image')

    expect(finishJob(4, 'error')).toBe(true)
    expect(getJob(4)).toBeUndefined()
  })

  it('abortRunningJobs 只发 abort、不删任务表', () => {
    const { startJob, abortRunningJobs, getJob, isRunning } = useGenerationJobs()
    const job = startJob(5, 500, 'chat')
    abortRunningJobs()
    expect(job.abortCtrl.signal.aborted).toBe(true)
    expect(getJob(5)?.abortCtrl).toBe(job.abortCtrl)
    expect(isRunning(5)).toBe(true)
  })
})
