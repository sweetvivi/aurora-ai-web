/**
 * 表单 schema 的解析与轻校验
 * ==========================
 *
 * 前台工作台与后台编辑器用的是同一份 schema（`commerce_tools.form_schema`）。
 * 后台允许直接编辑 JSON，所以在提交前必须挡住「少一个逗号」「uploads 写成字符串」
 * 这类会让工作台白屏的错误 —— 这里不追求完整 JSON Schema 校验，只保证结构可用。
 *
 * 刻意不依赖 `@/api/*`：纯函数，能在 node 环境下直接跑单测。
 */

import type { CommerceFormSchema } from './data'

export interface SchemaParseResult {
  ok: boolean
  value?: CommerceFormSchema
  error?: string
}

/** 允许的控件类型，必须与前台渲染分支、后端 form 白名单保持同一套认知 */
const FIELD_TYPES = ['chips', 'select', 'text', 'textarea']

export function parseCommerceSchema(text: string): SchemaParseResult {
  const trimmed = text.trim()
  if (!trimmed) return { ok: true, value: undefined }

  let raw: unknown
  try {
    raw = JSON.parse(trimmed)
  } catch (error) {
    return {
      ok: false,
      error: `JSON 语法错误：${error instanceof Error ? error.message : '无法解析'}`,
    }
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'schema 必须是一个 JSON 对象，例如 { "uploads": [...] }' }
  }

  const schema = raw as Record<string, unknown>

  for (const key of ['uploads', 'fields', 'gallery'] as const) {
    if (schema[key] != null && !Array.isArray(schema[key])) {
      return { ok: false, error: `${key} 必须是数组` }
    }
  }
  for (const key of ['guide', 'credits'] as const) {
    if (schema[key] != null && (typeof schema[key] !== 'object' || Array.isArray(schema[key]))) {
      return { ok: false, error: `${key} 必须是对象` }
    }
  }

  if (schema.uploads) {
    for (const [index, slot] of (schema.uploads as unknown[]).entries()) {
      if (!isPlainObject(slot)) {
        return { ok: false, error: `uploads[${index}] 必须是对象` }
      }
      if (typeof slot.key !== 'string' || typeof slot.label !== 'string') {
        return { ok: false, error: `uploads[${index}] 需要 key 与 label 两个字符串字段` }
      }
    }
  }

  if (schema.fields) {
    for (const [index, field] of (schema.fields as unknown[]).entries()) {
      if (!isPlainObject(field)) {
        return { ok: false, error: `fields[${index}] 必须是对象` }
      }
      if (typeof field.key !== 'string' || typeof field.label !== 'string') {
        return { ok: false, error: `fields[${index}] 需要 key 与 label 两个字符串字段` }
      }
      if (typeof field.type !== 'string' || !FIELD_TYPES.includes(field.type)) {
        return {
          ok: false,
          error: `fields[${index}].type 只能是 ${FIELD_TYPES.join(' / ')}`,
        }
      }
      if (field.options != null && !Array.isArray(field.options)) {
        return { ok: false, error: `fields[${index}].options 必须是数组` }
      }
    }
  }

  if (schema.gallery) {
    for (const [index, item] of (schema.gallery as unknown[]).entries()) {
      if (!isPlainObject(item)) {
        return { ok: false, error: `gallery[${index}] 必须是对象` }
      }
      if (item.url != null && typeof item.url !== 'string') {
        return { ok: false, error: `gallery[${index}].url 必须是字符串` }
      }
    }
  }

  return { ok: true, value: schema as CommerceFormSchema }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
