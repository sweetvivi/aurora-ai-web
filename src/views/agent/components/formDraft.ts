/**
 * 智能体表单草稿：把左侧面板已填的配置存进 localStorage。
 *
 * <p>要解决的是「生成失败后表单被清空」：失败时 `handleAgentModelFailure` 会把
 * `agent.value` 换成新对象，`agentPanelConfig` 这个 computed 随之返回新引用，
 * `AgentConfigPanel` 里 `watch(() => props.config)` 就误判成「换了表单」并整体重置。
 * 这里给面板一份按智能体隔离的草稿，重建时能把同名字段填回去。</p>
 *
 * <p>只存标量值：上传控件是 `File`，序列化不了也不该进 localStorage，
 * 恢复后由界面提示用户重新选择。</p>
 */

export const FORM_DRAFT_PREFIX = 'agent:form-draft:v2'
export const LEGACY_FORM_DRAFT_PREFIX = 'agent:form-draft:v1:'

const DRAFT_VERSION = 1

export type FormDraftValues = Record<string, string | number | boolean | null>

interface StoredDraft {
  version: number
  savedAt: number
  values: FormDraftValues
}

export function formDraftKey(scope: string, ownerId?: number | string | null): string {
  const normalized = scope.trim()
  const owner = String(ownerId ?? '').trim()
  return normalized && owner
    ? FORM_DRAFT_PREFIX + ':' + encodeURIComponent(owner) + ':' + normalized
    : ''
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    // 隐私模式 / 禁用存储时访问 localStorage 本身就可能抛错
    return null
  }
}

function isScalar(value: unknown): value is string | number | boolean | null {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
}

/**
 * 读取草稿，只保留当前表单真实存在的字段。
 *
 * <p>字段白名单必须由调用方传入：后台改过表单结构后，旧草稿里可能留着已删除的键，
 * 直接回填会让界面拿到不认识的字段。</p>
 */
export function readFormDraft(key: string, allowedKeys: readonly string[]): FormDraftValues {
  if (!key || !allowedKeys.length) return {}
  const store = storage()
  if (!store) return {}
  try {
    const raw = store.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Partial<StoredDraft> | null
    if (!parsed || parsed.version !== DRAFT_VERSION || !parsed.values) return {}
    const result: FormDraftValues = {}
    for (const fieldKey of allowedKeys) {
      const value = parsed.values[fieldKey]
      if (isScalar(value)) result[fieldKey] = value
    }
    return result
  } catch {
    // 手改坏了的 JSON 不该把整个对话页拖挂，当作没有草稿
    return {}
  }
}

/** 写入草稿；值都是标量，空字符串也存，这样用户主动清空也能被记住。 */
export function saveFormDraft(key: string, values: Record<string, unknown>): void {
  if (!key) return
  const store = storage()
  if (!store) return
  const kept: FormDraftValues = {}
  for (const [fieldKey, value] of Object.entries(values)) {
    if (isScalar(value)) kept[fieldKey] = value
  }
  const payload: StoredDraft = { version: DRAFT_VERSION, savedAt: Date.now(), values: kept }
  try {
    store.setItem(key, JSON.stringify(payload))
  } catch {
    // 配额满或被禁用时放弃保存，不影响正常填写
  }
}

export function clearFormDraft(key: string): void {
  if (!key) return
  const store = storage()
  if (!store) return
  try {
    store.removeItem(key)
  } catch {
    // 忽略：清不掉草稿不影响主流程
  }
}

/** Remove ownerless drafts from before account scoping; keep every v2 user bucket. */
export function clearLegacyFormDrafts(): void {
  const store = storage()
  if (!store) return
  try {
    for (let index = store.length - 1; index >= 0; index -= 1) {
      const key = store.key(index)
      if (key?.startsWith(LEGACY_FORM_DRAFT_PREFIX)) store.removeItem(key)
    }
  } catch {
    // Storage may be unavailable or read-only.
  }
}
