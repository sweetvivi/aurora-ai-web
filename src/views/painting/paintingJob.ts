import { reactive } from 'vue'
import type { PaintingGalleryItem } from '@/api/painting'

/**
 * 绘画页「正在生成」的跨页状态。
 *
 * <p>为什么会丢：绘画页是栏目子路由（`/painting` 挂在 ToolsShell 下），切到其它栏目时
 * `PaintingView` 会被卸载，`submitting` 与 `results` 都挂在组件实例上，于是
 *
 * - 生成中切页：回来既没有骨架也没有结果，要等生成完、服务端有了记录才看得见；
 * - 生成完刚好在别的页面：回来的 `loadGallery` 早于完成时间点，新图同样不出现。
 *
 * <p>把「忙不忙 / 要出几张 / 组件不在时先攒下来的结果」提到模块级单例后，组件卸载不影响
 * 生成过程本身（请求在闭包里继续跑），回到页面时能立刻恢复骨架，并把攒下的结果补进列表。
 *
 * <p><b>刷新是另一回事</b>：模块级单例也存在内存里，F5 之后一样清零；而「创建绘画任务」是
 * 一个同步长请求（`POST /images/generations` 一直挂到出图才返回），刷新会把浏览器这一端
 * 直接断开。服务端不受影响、仍会生成并落库，所以缺的只是前端「还认得这个任务」——
 * 见下面的 sessionStorage 快照：刷新后凭它恢复骨架并轮询结果。
 *
 * <p>注意：真正的作品列表仍然以服务端为准（`/files?source=painting`），这里只补「还没被
 * 服务端列表拿到」的那一小段窗口，避免出现两份数据源。
 */
export const paintingJob = reactive({
  ownerId: null as string | null,
  pendingOwnerId: null as string | null,
  runId: 0,
  /** 是否正在生成（模板里的按钮禁用、骨架都读它） */
  busy: false,
  /** 本次要出几张图，用来铺对应数量的骨架 */
  pendingCount: 1,
  /** 组件不在页面里时先攒着的结果，回到页面时一次性领走 */
  pending: [] as PaintingGalleryItem[],
  /** 本次开始的时间戳，出问题时便于对照日志 */
  startedAt: 0,
})

export function setPaintingJobOwner(ownerId: number | string | null | undefined) {
  const next = ownerId == null || String(ownerId).trim() === '' ? null : String(ownerId)
  if (paintingJob.ownerId === next) return
  paintingJob.ownerId = next
  paintingJob.runId += 1
  paintingJob.busy = false
  paintingJob.pending = []
  paintingJob.pendingOwnerId = null
  paintingJob.pendingCount = 1
  paintingJob.startedAt = 0
  forgetInflight()
}

/** 刷新后要能认回的那次生成：会话 id 是唯一能把「新出现的图」对上的线索 */
export interface PaintingInflight {
  ownerId: string
  /**
   * 文生图那次请求建出来的会话 id。
   * 参考图重绘走的是画布接口、不建会话，这里是 0 —— 那种情况退回按「新出现的 fileId」判定。
   */
  conversationId: number
  startedAt: number
  pendingCount: number
  prompt: string
  /** 提交那一刻已经在列表里的 fileId：没有会话可对时，靠它认出「本次新出的」 */
  knownFileIds: number[]
}

const STORAGE_KEY = 'painting:inflight'

/**
 * 刷新后最多还认多久。
 *
 * <p>没有服务端任务查询接口，只能按时间兜底：一张 4K 图最慢也就一两分钟，6 分钟足够覆盖
 * 排队 + 重试；再长的等待让用户干盯着骨架，不如明确告诉他「去历史记录看」。
 */
export const INFLIGHT_MAX_WAIT_MS = 6 * 60 * 1000

/** 记下这次生成，供刷新后恢复。会话 id 一拿到就要记，不能等出图再记（那时已经来不及）。 */
export function rememberInflight(info: PaintingInflight) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(info))
  } catch {
    // 隐私模式 / 存储被禁用：退回「刷新即丢」的旧行为，不该影响生成本身
  }
}

export function forgetInflight() {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* 同上 */
  }
}

/**
 * 读取刷新前的任务快照。
 *
 * <p>用 sessionStorage 而不是 localStorage：刷新要保留，关标签页就该忘掉，
 * 否则隔天打开会对着一个早就不存在的任务转圈。
 */
export function readInflight(ownerId?: number | string | null): PaintingInflight | null {
  let raw: string | null = null
  try {
    raw = sessionStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
  if (!raw) return null

  let parsed: Partial<PaintingInflight> | null = null
  try {
    parsed = JSON.parse(raw) as Partial<PaintingInflight>
  } catch {
    forgetInflight()
    return null
  }

  const conversationId = Number(parsed?.conversationId)
  const startedAt = Number(parsed?.startedAt)
  const expectedOwner = ownerId == null ? null : String(ownerId)
  if (!expectedOwner || parsed?.ownerId !== expectedOwner) {
    forgetInflight()
    return null
  }
  if (!Number.isFinite(conversationId) || !Number.isFinite(startedAt)) {
    forgetInflight()
    return null
  }
  const knownFileIds = Array.isArray(parsed?.knownFileIds)
    ? parsed.knownFileIds.map(Number).filter((id) => Number.isFinite(id) && id > 0)
    : []
  // 超时的快照直接丢掉：再等下去只会让用户对着永久骨架
  if (Date.now() - startedAt > INFLIGHT_MAX_WAIT_MS) {
    forgetInflight()
    return null
  }

  return {
    conversationId: conversationId > 0 ? conversationId : 0,
    ownerId: expectedOwner,
    startedAt,
    pendingCount: Math.min(Math.max(Number(parsed?.pendingCount) || 1, 1), 4),
    prompt: typeof parsed?.prompt === 'string' ? parsed.prompt : '',
    knownFileIds,
  }
}
