import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { INFLIGHT_MAX_WAIT_MS, forgetInflight, readInflight, rememberInflight } from './paintingJob'

/**
 * 「刷新后接回上次生成」的快照口径。
 *
 * 背景：创建绘画任务是一个同步长请求，刷新会把浏览器这端断开，服务端却仍在生成并落库。
 * 于是刷新后不能重发请求（会二次扣费），只能靠快照认出「哪个会话 / 哪些新图」属于这次任务。
 *
 * 这个 spec 守的是快照本身的健壮性：写入能读回、坏数据要自清、过期要丢弃、
 * 没有判定线索的（既没会话也没有基线图片）不许恢复 —— 否则页面会挂一个永远填不满的骨架。
 */

const KEY = 'painting:inflight'

/** vitest 跑在 node 环境（见 vitest.config.ts），没有 sessionStorage，按 smartEditTask.spec 的做法注入 */
function installMemorySessionStorage() {
  const map = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => void map.delete(key),
    setItem: (key: string, value: string) => void map.set(key, String(value)),
  })
}

describe('paintingJob inflight 快照', () => {
  beforeEach(() => {
    installMemorySessionStorage()
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('写入后能原样读回', () => {
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 42,
      startedAt: Date.now(),
      pendingCount: 2,
      prompt: '一只在月光下打盹的橘猫',
      knownFileIds: [7, 8],
    })

    const info = readInflight('user-1')
    expect(info).not.toBeNull()
    expect(info?.conversationId).toBe(42)
    expect(info?.pendingCount).toBe(2)
    expect(info?.prompt).toBe('一只在月光下打盹的橘猫')
    expect(info?.knownFileIds).toEqual([7, 8])
  })

  it('成功后清理，之后不再恢复', () => {
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 42,
      startedAt: Date.now(),
      pendingCount: 1,
      prompt: 'x',
      knownFileIds: [],
    })
    forgetInflight()

    expect(readInflight('user-1')).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('超过最长等待时间就丢弃并自清', () => {
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 42,
      startedAt: Date.now() - INFLIGHT_MAX_WAIT_MS - 1000,
      pendingCount: 1,
      prompt: 'x',
      knownFileIds: [],
    })

    expect(readInflight('user-1')).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('坏数据不会留在存储里', () => {
    sessionStorage.setItem(KEY, '{ 这不是 json')
    expect(readInflight()).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })

  it('没有会话、也没有基线图片时仍然可以恢复', () => {
    /*
     * 这种情况真实存在：刚进页面（列表还没加载出来）就点生成，或者参考图重绘时作品列表本来是空的。
     * 判据退回「提交之后出现的图」——由页面按 startedAt 做时间过滤，快照本身不该拒绝恢复，
     * 否则这一段就变成「刷新即丢」的老毛病。
     */
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 0,
      startedAt: Date.now(),
      pendingCount: 1,
      prompt: 'x',
      knownFileIds: [],
    })

    const info = readInflight('user-1')
    expect(info).not.toBeNull()
    expect(info?.conversationId).toBe(0)
    expect(info?.knownFileIds).toEqual([])
  })

  it('参考图重绘（无会话）只靠基线图片也能恢复', () => {
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 0,
      startedAt: Date.now(),
      pendingCount: 1,
      prompt: 'x',
      knownFileIds: [101, 102],
    })

    const info = readInflight('user-1')
    expect(info?.conversationId).toBe(0)
    expect(info?.knownFileIds).toEqual([101, 102])
  })

  it('张数被夹在 1–4，避免异常快照把骨架铺满整屏', () => {
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 42,
      startedAt: Date.now(),
      pendingCount: 99,
      prompt: 'x',
      knownFileIds: [],
    })
    expect(readInflight('user-1')?.pendingCount).toBe(4)

    rememberInflight({
      ownerId: 'user-1',
      conversationId: 42,
      startedAt: Date.now(),
      pendingCount: 0,
      prompt: 'x',
      knownFileIds: [],
    })
    expect(readInflight('user-1')?.pendingCount).toBe(1)
  })

  it('拒绝并清除其他账号的任务快照', () => {
    rememberInflight({
      ownerId: 'user-1',
      conversationId: 42,
      startedAt: Date.now(),
      pendingCount: 1,
      prompt: 'x',
      knownFileIds: [],
    })

    expect(readInflight('user-2')).toBeNull()
    expect(sessionStorage.getItem(KEY)).toBeNull()
  })
})
