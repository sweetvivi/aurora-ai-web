export interface ChatModelOption {
  modelKey: string
}

/**
 * 对话页必须始终选中一个可用模型：保留有效选择，否则回退到目录中的第一个。
 */
export function resolveChatModelKey(
  models: readonly ChatModelOption[],
  preferred?: string | null,
): string {
  const key = preferred?.trim() || ''
  if (key && models.some((model) => model.modelKey.trim() === key)) return key

  for (const model of models) {
    const fallback = model.modelKey.trim()
    if (fallback) return fallback
  }
  return ''
}
