import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { ChatMessage } from '@/api/smartEditing'
import { useSmartEditTaskStore, type SmartEditTaskInput } from './smartEditTask'

/**
 * 智能修图后台任务的存活口径。
 *
 * 曾经的线上问题：生成中切到别的页面，回来任务「直接消失」——
 * 因为整轮请求挂在页面组件上，组件卸载后 `await` 回来的结果写进了已销毁实例，
 * 也没有落盘，重新挂载只能读到发起前的旧快照。
 *
 * 这个 spec 守三件事：
 *  1. 没有组件参与时任务也能跑完并产出结果（页面切走不掉任务）；
 *  2. 结果落 localStorage，刷新/重进页面能恢复，且换账号不串；
 *  3. 同一时间只跑一轮，重复点击不会开第二个任务。
 */

const mocks = vi.hoisted(() => ({
  retouch: vi.fn(),
  composeImages: vi.fn(),
  streamChat: vi.fn(),
  createImageTask: vi.fn(),
  httpStatusOf: vi.fn(() => null),
}))

vi.mock('@/api/smartEditing', () => ({
  retouch: mocks.retouch,
  composeImages: mocks.composeImages,
}))

vi.mock('@/api/chat', () => ({
  streamChat: mocks.streamChat,
}))

vi.mock('@/api/imageGeneration', () => ({
  createImageTask: mocks.createImageTask,
}))

vi.mock('@/api/backend', () => ({
  API_PREFIX: '/api/v1',
  fetchWithAuth: vi.fn(),
  httpStatusOf: mocks.httpStatusOf,
}))

const storage = new Map<string, string>()

function input(overrides: Partial<SmartEditTaskInput> = {}): SmartEditTaskInput {
  return {
    ownerId: 'u1',
    messages: [
      {
        id: 'msg_u1',
        role: 'user',
        content: '把背景换成海边',
        timestamp: 1,
      },
    ] as ChatMessage[],
    prompt: '把背景换成海边',
    images: [{ url: '/api/v1/files/21/content', attachmentId: 21 }],
    model: 'seedream-4',
    size: '2k',
    chatModel: 'vision-pro',
    textModelKey: 'seedream-4',
    sourceImageId: 'img-1',
    ...overrides,
  }
}

beforeEach(() => {
  storage.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
    removeItem: (key: string) => storage.delete(key),
  })
  setActivePinia(createPinia())
  mocks.retouch.mockReset()
  mocks.composeImages.mockReset()
  mocks.streamChat.mockReset()
  mocks.createImageTask.mockReset()
  mocks.httpStatusOf.mockReset().mockReturnValue(null)
})

describe('智能修图后台任务', () => {
  it('页面切走（组件卸载）后任务仍然跑完，结果可被取走', async () => {
    mocks.streamChat.mockImplementation(
      async ({ onDelta }: { onDelta: (text: string) => void }) => {
        onDelta('分析：人物不变，换背景。\n【生图提示词】海边日落，人物居中站立')
      },
    )
    mocks.retouch.mockResolvedValue({ content: '', images: [{ url: '/api/v1/files/88/content' }] })

    const store = useSmartEditTaskStore()
    expect(store.start(input())).toBe(true)
    // 任务开始时立刻处于「分析」阶段
    expect(store.busy).toBe(true)
    expect(store.phase).toBe('analyze')
    expect(store.startedAt).toBeGreaterThan(0)

    // 这里没有任何组件参与 —— 相当于用户已经切到别的栏目
    await vi.waitFor(() => expect(store.busy).toBe(false))

    const result = store.consume()
    expect(result?.urls).toEqual(['/api/v1/files/88/content'])
    expect(result?.prompt).toBe('海边日落，人物居中站立')
    expect(result?.analysis).toBe('分析：人物不变，换背景。')
    expect(result?.error).toBe('')
    expect(result?.fatal).toBe(false)
    expect(result?.sourceImageId).toBe('img-1')
    expect(store.consume()).toBeNull()
  })

  it('结果落盘，重进页面（store 重建）能恢复；换账号不串', async () => {
    mocks.streamChat.mockResolvedValue(undefined)
    mocks.retouch.mockResolvedValue({ content: '', images: [{ url: '/api/v1/files/99/content' }] })

    const store = useSmartEditTaskStore()
    store.start(input({ chatModel: '' }))
    await vi.waitFor(() => expect(store.busy).toBe(false))
    // 注意：这里不 consume —— 用户还没回到页面，结果应该留在盘上等着被取走

    // 模拟刷新 / 重新进入页面：pinia 与 store 都是新的
    setActivePinia(createPinia())
    const fresh = useSmartEditTaskStore()
    expect(fresh.restore('u1')).toBe(true)
    expect(fresh.result?.urls).toEqual(['/api/v1/files/99/content'])

    // 换账号后不应该看到上一个账号的成图
    setActivePinia(createPinia())
    const other = useSmartEditTaskStore()
    expect(other.restore('u2')).toBe(false)
    expect(other.result).toBeNull()
  })

  it('正在跑的时候重复点发送不会再起一轮', async () => {
    mocks.streamChat.mockImplementation(
      () => new Promise<void>((resolve) => setTimeout(resolve, 10)),
    )
    mocks.retouch.mockResolvedValue({ content: '', images: [{ url: '/api/v1/files/7/content' }] })

    const store = useSmartEditTaskStore()
    expect(store.start(input())).toBe(true)
    expect(store.start(input())).toBe(false)
    expect(mocks.retouch).not.toHaveBeenCalled()

    await vi.waitFor(() => expect(store.busy).toBe(false))
    expect(mocks.retouch).toHaveBeenCalledTimes(1)
  })

  it('切换账号时清空结果并让旧任务结果失效', async () => {
    mocks.streamChat.mockImplementation(
      () => new Promise<void>((resolve) => setTimeout(resolve, 10)),
    )
    mocks.retouch.mockResolvedValue({ content: '', images: [{ url: '/api/v1/files/7/content' }] })

    const store = useSmartEditTaskStore()
    expect(store.start(input())).toBe(true)
    store.clear()

    await new Promise((resolve) => setTimeout(resolve, 25))
    expect(store.busy).toBe(false)
    expect(store.result).toBeNull()
    expect(storage.has('se:task:result:v1')).toBe(false)
  })

  it('没有输入图时退回文生图，出图失败保留错误文案', async () => {
    mocks.createImageTask.mockResolvedValue({
      status: 'failed',
      images: [],
      errorMessage: '内容不合规',
      errorStatus: 400,
    })

    const store = useSmartEditTaskStore()
    store.start(input({ chatModel: '', images: [] }))
    await vi.waitFor(() => expect(store.busy).toBe(false))

    const result = store.consume()
    expect(mocks.createImageTask).toHaveBeenCalledTimes(1)
    expect(result?.urls).toEqual([])
    expect(result?.error).toContain('内容不合规')
    expect(result?.errorStatus).toBe(400)
  })
})
