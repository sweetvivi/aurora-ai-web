import { describe, expect, it } from 'vitest'
import { resolveChatModelKey } from './modelSelection'

const models = [{ modelKey: 'model-a' }, { modelKey: 'model-b' }]

describe('resolveChatModelKey', () => {
  it('keeps an available saved model', () => {
    expect(resolveChatModelKey(models, 'model-b')).toBe('model-b')
    expect(resolveChatModelKey(models, ' model-b ')).toBe('model-b')
  })

  it('falls back to the first model when no saved selection is available', () => {
    expect(resolveChatModelKey(models)).toBe('model-a')
    expect(resolveChatModelKey(models, 'removed-model')).toBe('model-a')
  })

  it('returns empty only when the catalog has no models', () => {
    expect(resolveChatModelKey([], 'removed-model')).toBe('')
  })
})
