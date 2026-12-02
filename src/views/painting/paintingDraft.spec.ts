import { beforeEach, describe, expect, it, vi } from 'vitest'
import { paintingDraft, setPaintingDraftOwner } from './paintingDraft'

beforeEach(() => {
  paintingDraft.ownerId = null
  paintingDraft.prompt = ''
  paintingDraft.references = []
  paintingDraft.modelKey = ''
  paintingDraft.ratioIndex = 0
  paintingDraft.count = 1
  vi.stubGlobal('URL', { revokeObjectURL: vi.fn() })
})

describe('painting draft ownership', () => {
  it('retains anonymous text and generation settings on login, clearing only reference previews', () => {
    paintingDraft.prompt = 'anonymous text'
    paintingDraft.modelKey = 'gpt-image-2'
    paintingDraft.ratioIndex = 1
    paintingDraft.count = 3
    paintingDraft.references = [{ id: '1', file: {} as File, previewUrl: 'blob:one', fileName: 'one', uploaded: null }]
    setPaintingDraftOwner(1)
    expect(paintingDraft.ownerId).toBe('1')
    expect(paintingDraft.prompt).toBe('anonymous text')
    // 参数必须跟着过登录：否则出现的症状是「选了 3 张只出 1 张」「21:9 变默认比例」
    expect(paintingDraft.modelKey).toBe('gpt-image-2')
    expect(paintingDraft.ratioIndex).toBe(1)
    expect(paintingDraft.count).toBe(3)
    expect(paintingDraft.references).toEqual([])
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:one')
  })
  it('clears generation settings on logout so they never leak to the next account', () => {
    setPaintingDraftOwner(1)
    paintingDraft.modelKey = 'gpt-image-2'
    paintingDraft.ratioIndex = 1
    paintingDraft.count = 3
    setPaintingDraftOwner(null)
    expect(paintingDraft.modelKey).toBe('')
    expect(paintingDraft.ratioIndex).toBe(0)
    expect(paintingDraft.count).toBe(1)
  })
  it('clears text on logout and does not carry it to the next user', () => {
    setPaintingDraftOwner(1)
    paintingDraft.prompt = 'private text'
    setPaintingDraftOwner(null)
    expect(paintingDraft.prompt).toBe('')
    setPaintingDraftOwner(2)
    expect(paintingDraft.prompt).toBe('')
  })
  it('clears text and settings on a direct account switch', () => {
    setPaintingDraftOwner(1)
    paintingDraft.prompt = 'private text'
    paintingDraft.modelKey = 'gpt-image-2'
    paintingDraft.ratioIndex = 1
    paintingDraft.count = 3
    setPaintingDraftOwner(2)
    expect(paintingDraft.prompt).toBe('')
    expect(paintingDraft.modelKey).toBe('')
    expect(paintingDraft.ratioIndex).toBe(0)
    expect(paintingDraft.count).toBe(1)
  })
})
