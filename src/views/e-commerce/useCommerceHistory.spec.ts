import { beforeEach, describe, expect, it, vi } from 'vitest'
import { formatHistoryTime, useCommerceHistory } from './useCommerceHistory'

/** 最小 localStorage 替身，node 环境没有 window */
const store = new Map<string, string>()

beforeEach(() => {
  store.clear()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    },
  })
})

function entry(toolValue: string) {
  return {
    toolValue,
    toolLabel: toolValue.toUpperCase(),
    prompt: `prompt-${toolValue}`,
    url: `/api/v1/files/${toolValue}/content`,
  }
}

describe('生成历史', () => {
  it('新增后按时间倒序排在最前', () => {
    const history = useCommerceHistory()
    history.setOwner(1)
    history.add(entry('a'))
    history.add(entry('b'))

    expect(history.items.value.map((item) => item.toolValue)).toEqual(['b', 'a'])
  })

  it('写入后新的实例能读回（持久化生效）', () => {
    const first = useCommerceHistory()
    first.setOwner(1)
    first.add(entry('a'))

    const reopened = useCommerceHistory()
    reopened.setOwner(1)
    expect(reopened.items.value).toHaveLength(1)
    expect(reopened.items.value[0]?.toolValue).toBe('a')
  })

  it('最多保留 20 条，超出时丢最旧的', () => {
    const history = useCommerceHistory()
    history.setOwner(1)
    for (let index = 0; index < 25; index += 1) {
      history.add(entry(`t${index}`))
    }

    expect(history.items.value).toHaveLength(20)
    expect(history.items.value[0]?.toolValue).toBe('t24')
    expect(history.items.value.at(-1)?.toolValue).toBe('t5')
  })

  it('可以删除单条，也可以清空', () => {
    const history = useCommerceHistory()
    history.setOwner(1)
    history.add(entry('a'))
    history.add(entry('b'))

    history.remove(history.items.value[0]!.id)
    expect(history.items.value.map((item) => item.toolValue)).toEqual(['a'])

    history.clear()
    expect(history.items.value).toEqual([])
    expect(store.get('commerce:history:v2:1')).toBe('[]')
  })

  it('存储内容损坏时退化为空列表，不抛错', () => {
    store.set('commerce:history:v2:1', '{ not json')

    const history = useCommerceHistory()
    history.setOwner(1)
    expect(history.items.value).toEqual([])
  })

  it('过滤掉字段不完整的记录', () => {
    store.set(
      'commerce:history:v2:1',
      JSON.stringify([
        { id: '1', toolValue: 'a' },
        { id: '2', toolValue: 'b', toolLabel: 'B', url: '/u', at: 1 },
      ]),
    )

    const history = useCommerceHistory()
    history.setOwner(1)
    const items = history.items.value
    expect(items).toHaveLength(1)
    expect(items[0]?.id).toBe('2')
  })

  it('提示词超长时截断保存', () => {
    const history = useCommerceHistory()
    history.setOwner(1)
    history.add({ ...entry('a'), prompt: 'x'.repeat(1000) })

    expect(store.get('commerce:history:v2:1')).toBeTruthy()
    const saved = JSON.parse(store.get('commerce:history:v2:1') as string)
    expect(saved[0].prompt.length).toBe(400)
  })

  it('不同账号之间不共享本地历史，匿名状态不读取历史', () => {
    const first = useCommerceHistory()
    first.setOwner(1)
    first.add(entry('account-a'))

    const anonymous = useCommerceHistory()
    expect(anonymous.items.value).toEqual([])
    anonymous.setOwner(null)
    expect(anonymous.items.value).toEqual([])

    const second = useCommerceHistory()
    second.setOwner(2)
    expect(second.items.value).toEqual([])
    second.add(entry('account-b'))

    const reopenedFirst = useCommerceHistory()
    reopenedFirst.setOwner(1)
    expect(reopenedFirst.items.value.map((item) => item.toolValue)).toEqual(['account-a'])
  })

  it('旧的无 owner 历史会丢弃而不迁移到当前账号', () => {
    store.set('commerce:history', JSON.stringify([entry('legacy')]))
    const history = useCommerceHistory()
    history.setOwner(1)
    expect(history.items.value).toEqual([])
    expect(store.has('commerce:history')).toBe(false)
  })
})

describe('formatHistoryTime', () => {
  it('按时间距离返回不同粒度的文案', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 9, 21, 17, 0, 0))

    expect(formatHistoryTime(Date.now() - 30_000)).toBe('刚刚')
    expect(formatHistoryTime(Date.now() - 25 * 60_000)).toBe('25 分钟前')
    expect(formatHistoryTime(new Date(2026, 9, 21, 9, 5).getTime())).toBe('09:05')
    expect(formatHistoryTime(new Date(2026, 9, 19, 9, 5).getTime())).toBe('10-19 09:05')

    vi.useRealTimers()
  })
})
