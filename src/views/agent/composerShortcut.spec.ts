import { describe, expect, it } from 'vitest'
import { isSendShortcut } from './composerShortcut'

describe('agent composer shortcut', () => {
  const event = { key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13 }
  it('sends on Enter', () => expect(isSendShortcut(event)).toBe(true))
  it('preserves Shift+Enter and non-Enter keys', () => {
    expect(isSendShortcut({ ...event, shiftKey: true })).toBe(false)
    expect(isSendShortcut({ ...event, key: 'a' })).toBe(false)
  })
  it('does not send when confirming IME candidates', () => {
    expect(isSendShortcut({ ...event, isComposing: true })).toBe(false)
    expect(isSendShortcut({ ...event, keyCode: 229 })).toBe(false)
  })
})
