import { describe, expect, it } from 'vitest'
import { dedupeWorkItems, normalizeWorkUrl, workItemKey } from './workItemKey'

/**
 * 作品去重的身份口径。
 *
 * 背景：同一张图会先以「前端乐观条目」出现，再从 `/files/works` 以服务端条目回来。
 * 两边 `createdAt` 不是同一个字符串（`Instant` 带 Z 走 UTC，`LocalDateTime` 是本地无 Z，
 * 乐观条目则是前端自己 `toISOString()` / 拼出来的），拿时间当身份必然漏判，
 * 表现就是「生成完列表里两张一样的图，切个模块回来又变一张」。
 */

const serverItem = {
  fileId: 4321,
  url: 'http://127.0.0.1:8080/api/v1/files/4321/content',
  createdAt: '2026-11-06T10:52:31.123',
}

describe('normalizeWorkUrl', () => {
  it('去掉查询串、锚点与末尾斜杠', () => {
    expect(normalizeWorkUrl(' https://cdn.test/a.png?t=1699#top ')).toBe('https://cdn.test/a.png')
    expect(normalizeWorkUrl('https://cdn.test/a.png///')).toBe('https://cdn.test/a.png')
  })

  it('空值返回空串', () => {
    expect(normalizeWorkUrl('')).toBe('')
    expect(normalizeWorkUrl(undefined as unknown as string)).toBe('')
  })
})

describe('workItemKey', () => {
  it('同一附件 ID 不同时间字符串仍是同一个 key', () => {
    const fromInstant = { ...serverItem, createdAt: '2026-11-06T02:52:31.123Z' }
    const fromLocal = { ...serverItem, createdAt: '2026-11-06T10:52:31.123' }
    const fromClientIso = { ...serverItem, createdAt: new Date().toISOString() }

    expect(workItemKey(fromInstant)).toBe('file:4321')
    expect(workItemKey(fromLocal)).toBe('file:4321')
    expect(workItemKey(fromClientIso)).toBe('file:4321')
  })

  it('没有附件 ID 时按归一化地址认，忽略破缓存参数', () => {
    const a = { fileId: null, url: 'https://upstream.test/x.png?sign=abc', createdAt: '1' }
    const b = { fileId: null, url: 'https://upstream.test/x.png', createdAt: '2' }
    expect(workItemKey(a)).toBe('url:https://upstream.test/x.png')
    expect(workItemKey(a)).toBe(workItemKey(b))
  })

  it('不同附件互不相同', () => {
    expect(workItemKey(serverItem)).not.toBe(workItemKey({ ...serverItem, fileId: 4322 }))
  })

  it('既无 ID 也无地址时退回时间兜底，不抛错', () => {
    expect(workItemKey({ fileId: null, url: '', createdAt: '2026-11-06 10:00:00' })).toBe(
      'time:2026-11-06 10:00:00',
    )
  })
})

describe('dedupeWorkItems', () => {
  const gallery = [serverItem]

  it('服务端条目已经收录时，乐观条目被丢弃（时间不同也算同一张）', () => {
    const optimistic = {
      fileId: 4321,
      url: 'http://127.0.0.1:8080/api/v1/files/4321/content',
      createdAt: '2026-11-06T02:52:31.123Z',
    }
    expect(dedupeWorkItems(gallery, [optimistic])).toEqual([])
  })

  it('参考图重绘路径（conversationId 为 0、前端自造时间）同样能对上', () => {
    const repaint = {
      fileId: 4321,
      url: '/api/v1/files/4321/content',
      conversationId: 0,
      assetType: 'edit_result',
      createdAt: new Date().toISOString(),
    }
    expect(dedupeWorkItems(gallery, [repaint])).toEqual([])
  })

  it('新图保留，且同一批里的重复只留一条', () => {
    const fresh = { fileId: 9999, url: 'http://127.0.0.1:8080/api/v1/files/9999/content' }
    const result = dedupeWorkItems(gallery, [
      { ...fresh, createdAt: '2026-11-06T11:00:00' },
      { ...fresh, createdAt: '2026-11-06T03:00:00Z' },
    ])
    expect(result).toHaveLength(1)
    expect(result[0]?.createdAt).toBe('2026-11-06T11:00:00')
  })

  it('保持 incoming 的原始顺序', () => {
    const incoming = [
      { fileId: 3, url: '/f/3', createdAt: 'c' },
      { fileId: 1, url: '/f/1', createdAt: 'a' },
      { fileId: 2, url: '/f/2', createdAt: 'b' },
    ]
    expect(dedupeWorkItems([], incoming).map((item) => item.fileId)).toEqual([3, 1, 2])
  })

  it('空列表两端都不报错', () => {
    expect(dedupeWorkItems([], [])).toEqual([])
    expect(dedupeWorkItems(gallery, [])).toEqual([])
  })
})
