import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearLegacyFormDrafts,
  FORM_DRAFT_PREFIX,
  formDraftKey,
  readFormDraft,
  saveFormDraft,
} from './formDraft'

function memoryStorage() {
  const store = new Map<string, string>()
  return {
    get length() {
      return store.size
    },
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
    key: (index: number) => [...store.keys()][index] ?? null,
    clear: () => void store.clear(),
    store,
  }
}

describe('智能体表单草稿', () => {
  let storage: ReturnType<typeof memoryStorage>

  beforeEach(() => {
    storage = memoryStorage()
    vi.stubGlobal('localStorage', storage)
  })

  afterEach(() => vi.unstubAllGlobals())

  it('按智能体隔离：不同 key 互不覆盖', () => {
    saveFormDraft(formDraftKey('config:lesson-assistant', 1), { grade: '初中' })
    saveFormDraft(formDraftKey('config:quiz-assistant', 1), { grade: '高中' })

    expect(readFormDraft(formDraftKey('config:lesson-assistant', 1), ['grade'])).toEqual({
      grade: '初中',
    })
    expect(readFormDraft(formDraftKey('config:quiz-assistant', 1), ['grade'])).toEqual({
      grade: '高中',
    })
  })

  it('只回填当前表单还存在的字段，后台删掉的字段不返回', () => {
    saveFormDraft(formDraftKey('education:lesson', 1), { grade: '初中', removed: '旧字段' })

    expect(readFormDraft(formDraftKey('education:lesson', 1), ['grade', 'subject'])).toEqual({
      grade: '初中',
    })
  })

  it('只存标量：文件对象与数组不会进 localStorage', () => {
    saveFormDraft(formDraftKey('config:lesson-assistant', 1), {
      grade: '初中',
      cover: { name: 'a.png' },
      attachments: [1, 2],
    })

    expect(readFormDraft(formDraftKey('config:lesson-assistant', 1), ['grade', 'cover', 'attachments'])).toEqual({
      grade: '初中',
    })
  })

  it('用户主动清空的字段会被记住，而不是回落默认值', () => {
    saveFormDraft(formDraftKey('education:quiz', 1), { grade: '' })

    expect(readFormDraft(formDraftKey('education:quiz', 1), ['grade'])).toEqual({ grade: '' })
  })

  it('坏 JSON 或版本不符时当作没有草稿，不抛错', () => {
    storage.store.set(formDraftKey('education:lesson', 1), '{oops')
    expect(readFormDraft(formDraftKey('education:lesson', 1), ['grade'])).toEqual({})

    storage.store.set(
      formDraftKey('education:lesson', 1),
      JSON.stringify({ version: 999, values: { grade: '初中' } }),
    )
    expect(readFormDraft(formDraftKey('education:lesson', 1), ['grade'])).toEqual({})
  })

  it('存储不可用（隐私模式）时读写都静默失败', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied')
      },
      setItem: () => {
        throw new Error('quota')
      },
      removeItem: () => {
        throw new Error('denied')
      },
    })

    expect(() => saveFormDraft(formDraftKey('education:lesson', 1), { grade: '初中' })).not.toThrow()
    expect(readFormDraft(formDraftKey('education:lesson', 1), ['grade'])).toEqual({})
  })

  it('没有 key 或没有可存字段时不写存储', () => {
    expect(formDraftKey('   ')).toBe('')
    saveFormDraft('', { grade: '初中' })
    expect(storage.store.size).toBe(0)
  })

  it('草稿键带统一前缀，便于一次性清理', () => {
    expect(formDraftKey('education:lesson', 7)).toBe(FORM_DRAFT_PREFIX + ':7:education:lesson')
    expect(formDraftKey('education:lesson')).toBe('')
  })

  it('同一个智能体的草稿按用户隔离', () => {
    saveFormDraft(formDraftKey('education:behavior', 1), { observation: 'account one' })
    saveFormDraft(formDraftKey('education:behavior', 2), { observation: 'account two' })

    expect(readFormDraft(formDraftKey('education:behavior', 1), ['observation'])).toEqual({
      observation: 'account one',
    })
    expect(readFormDraft(formDraftKey('education:behavior', 2), ['observation'])).toEqual({
      observation: 'account two',
    })
  })

  it('清理 ownerless v1 草稿但保留 v2 用户草稿', () => {
    storage.store.set('agent:form-draft:v1:education:lesson', 'legacy')
    storage.store.set(formDraftKey('education:lesson', 1), 'scoped')

    clearLegacyFormDrafts()

    expect(storage.store.has('agent:form-draft:v1:education:lesson')).toBe(false)
    expect(storage.store.get(formDraftKey('education:lesson', 1))).toBe('scoped')
  })
})
