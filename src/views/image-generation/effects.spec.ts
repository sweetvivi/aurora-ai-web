import { describe, expect, it } from 'vitest'
import { buildEffectPrompt, findEffect, IMAGE_EFFECTS } from './effects'

describe('image generation effect prompts', () => {
  it('keeps the user request primary and does not append the effect example', () => {
    const effect = findEffect('hair-transform')!
    const prompt = buildEffectPrompt('换成银白色长直发', [effect])

    expect(prompt).toContain('换成银白色长直发')
    expect(prompt).toContain('用户具体要求（优先遵循）')
    expect(prompt).toContain('发型和发色以用户描述为准')
    expect(prompt).not.toContain(effect.example)
    expect(prompt).not.toContain('深棕')
  })

  it('uses only the generic rule when an edit effect has no custom text', () => {
    const effect = findEffect('hair-transform')!
    const prompt = buildEffectPrompt('  ', [effect])

    expect(prompt).toBe(effect.instruction)
    expect(prompt).not.toContain(effect.example)
  })

  it('does not change plain prompts when no effect is selected', () => {
    expect(buildEffectPrompt('  a red bicycle  ', [])).toBe('a red bicycle')
    expect(buildEffectPrompt('  ', [])).toBe('')
  })

  it('requires an explicit description for AI painting and defines rules for every effect', () => {
    expect(findEffect('ai-paint')?.requiresPrompt).toBe(true)
    expect(findEffect('hair-transform')?.requiresPrompt).not.toBe(true)
    expect(findEffect('hair-transform')?.requiresReference).toBe(true)
    expect(findEffect('ai-paint')?.requiresReference).toBe(false)
    expect(IMAGE_EFFECTS.every((effect) => effect.instruction.trim().length > 0)).toBe(true)
  })
})
