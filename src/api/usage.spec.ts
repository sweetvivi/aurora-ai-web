import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getTokenConsumptionLogs, getTokenUsage } from './usage'
import { clearAuthSession, setAuthSession } from './backend'
import { registerSessionPasswordPrompt } from '@/utils/sessionPasswordPrompt'

/**
 * 余额查询不该弹「确认登录密码」
 * ==========================
 *
 * `/usage/token` 不是纯查询：服务端要先拿到该账号的中继 key，等于走一次开通流程。
 * 后端进程重启后内存里的密码没了，它就答 428 —— 而前端旧行为是无条件弹密码框。
 *
 * 于是用户只要**刷新一下论文页**（侧栏与论文页挂载即拉余额），就会被要求重新输密码，
 * 哪怕他只是想看一眼页面。余额本身只是页面上的一行小字，取不到显示「--」就够了，
 * 拿整个页面的交互去换一个辅助数字，代价和收益不成比例。
 */
const storage = new Map<string, string>()

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  setAuthSession({ accessToken: 'token-demo', refreshToken: 'refresh-demo' })
})

afterEach(() => {
  clearAuthSession()
  registerSessionPasswordPrompt(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('余额查询遇到 428', () => {
  it('静默失败，不弹密码框', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'confirm' }, 428))
    vi.stubGlobal('fetch', fetchMock)

    const prompt = vi.fn(async () => true)
    registerSessionPasswordPrompt(prompt)

    await expect(getTokenUsage()).rejects.toBeTruthy()
    // 关键断言：一次都不能弹。弹了就是「刷新页面冒出一个要密码的框」
    expect(prompt).not.toHaveBeenCalled()
    // 也不该自动重试：重试同样会 428，白白多打一次上游
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('正常返回时字段照旧解析', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          maskedKey: 'sk-***',
          tokenName: 'relay',
          totalAvailable: 100,
          totalAvailableCny: 12.5,
          unlimitedQuota: false,
        }),
      ),
    )
    const usage = await getTokenUsage()
    expect(usage.totalAvailableCny).toBe(12.5)
    expect(usage.unlimitedQuota).toBe(false)
  })
})

/**
 * 退款行必须留在流水里
 * ==================
 *
 * 视频 / 异步任务失败时，上游会把预扣额度退回来，只写一条 `type=6` 的退款日志。
 * 前端旧逻辑要求「每个记录都有模型名」，且后端只查 `type=2`，两边叠加的结果是：
 * 用户看到扣费，看不到退款，账面凭空少一笔。
 */
describe('账户流水日志', () => {
  function logPage(items: unknown[]) {
    return jsonResponse({ page: 1, pageSize: 20, total: items.length, items })
  }

  it('解析退款行并标记为 refund', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        logPage([
          {
            id: 2,
            createdAt: '2026-11-06T09:00:00Z',
            modelName: 'sora-2',
            type: 'refund',
            quota: 90_000,
            amountCny: 0.0123,
            promptTokens: 0,
            completionTokens: 0,
            useTime: 0,
            stream: false,
          },
        ]),
      ),
    )

    const page = await getTokenConsumptionLogs(1, 20)
    expect(page.items).toHaveLength(1)
    expect(page.items[0]?.type).toBe('refund')
    expect(page.items[0]?.modelName).toBe('sora-2')
    expect(page.items[0]?.quota).toBe(90_000)
  })

  it('充值行没有模型名也保留，类型归一为 topup', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        logPage([
          {
            id: 3,
            createdAt: '2026-11-06T09:00:00Z',
            modelName: '',
            type: 'topup',
            quota: 500_000,
            amountCny: 1,
          },
        ]),
      ),
    )

    const page = await getTokenConsumptionLogs(1, 20)
    expect(page.items[0]?.type).toBe('topup')
    expect(page.items[0]?.modelName).toBe('')
  })

  it('缺模型名的扣费行仍然丢弃（脏数据不进账）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        logPage([{ id: 4, createdAt: '2026-11-06T09:00:00Z', modelName: '', type: 'consume' }]),
      ),
    )

    const page = await getTokenConsumptionLogs(1, 20)
    expect(page.items).toHaveLength(0)
  })

  it('未知类型归到 system，不让整页记录消失', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        logPage([
          { id: 5, createdAt: '2026-11-06T09:00:00Z', modelName: 'gpt-5', type: 'brand-new' },
        ]),
      ),
    )

    const page = await getTokenConsumptionLogs(1, 20)
    expect(page.items[0]?.type).toBe('system')
  })
})
