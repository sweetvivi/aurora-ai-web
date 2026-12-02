/**
 * 电商工具的**类型与兜底常量**
 * ==========================
 *
 * 工具清单已经不在这里了：目录由后端 `GET /api/v1/commerce/catalog` 按分类下发
 * （见 `@/api/commerce`），前端只负责渲染。这个文件保留纯粹的两类东西：
 *
 * 1. 与后端响应对齐的类型（`CommerceTool` / `CommerceCategory` / `UploadRole` …）；
 * 2. 上传角色的兜底规则 —— 工具没有自带 `uploadLabels` 时，按 `form` 推导需要
 *    哪几个上传槽，文案取 `ROLE_LABELS`。
 *
 * - `form`         决定参数面板形态（背景替换 / 图案替换 / 展台 / 通用替换 / 修图 / 试穿）
 * - `uploadLabels` 指定该工具需要用户上传哪些角色；缺失时按 `FORM_UPLOAD_ROLES` 兜底
 * - `prompt`       提交给图像接口的提示词模板
 */

export type CommerceForm =
  'background' | 'pattern' | 'placeholder' | 'replace' | 'retouch' | 'try-on'

export type UploadRole = 'background' | 'clothing' | 'model' | 'pattern' | 'product' | 'replacement'

export interface UploadMeta {
  label: string
  description: string
}

/* ==========================================================================
 * 表单 schema（后端 commerce_tools.form_schema，按工具下发）
 * ========================================================================== */

/** 一个上传槽位。key 任意，仅用于在同一工具内区分 */
export interface CommerceUploadSlot {
  key: string
  label: string
  required?: boolean
  /** 槽位下的说明，如格式与大小限制 */
  hint?: string
}

/** 一个表单控件。目前五种：多选/单选胶囊、下拉、单行文本、多行文本 */
export interface CommerceFieldSchema {
  key: string
  type: 'chips' | 'select' | 'text' | 'textarea'
  label: string
  required?: boolean
  /** 仅 chips 有效：true 多选，false 单选 */
  multiple?: boolean
  options?: string[]
  placeholder?: string
  hint?: string
}

/** 右栏说明：简介 + 步骤 + 技巧，纯展示，不参与生成 */
export interface CommerceGuide {
  intro?: string
  steps?: string[]
  tips?: string[]
}

export interface CommerceGalleryItem {
  url?: string
  title?: string
  caption?: string
}

export interface CommerceFormSchema {
  uploads?: CommerceUploadSlot[]
  fields?: CommerceFieldSchema[]
  guide?: CommerceGuide
  gallery?: CommerceGalleryItem[]
  credits?: { perImage?: number; note?: string }
}

export interface CommerceTool {
  /** 稳定标识，同时作为接口里的 toolKey */
  value: string
  label: string
  description: string
  /** 提示词模板 */
  prompt: string
  form: CommerceForm
  /** 图标：`ri-xxx-line` 走 remixicon，否则按单字渲染 */
  glyph: string
  /** 自定义图标图片；非空时优先于 glyph 显示 */
  iconUrl?: string | null
  /** 主题色，用于卡片强调 */
  accent: string
  retouchModes?: string[]
  uploadLabels?: Partial<Record<UploadRole, UploadMeta>>
  /** 工具自己的表单定义；缺失时按 form 推导上传槽（旧行为） */
  schema?: CommerceFormSchema
}

export interface CommerceCategory {
  label: string
  items: CommerceTool[]
}

/** 判断后台 schema 字段是否已经填写；chips 既支持单选也支持多选。 */
export function isCommerceFieldValueFilled(
  field: CommerceFieldSchema,
  value: string | string[] | undefined,
): boolean {
  if (Array.isArray(value)) return value.length > 0
  return typeof value === 'string' && value.trim().length > 0
}

/** 返回当前工具仍缺少的必填字段，供按钮禁用提示和提交前校验共用。 */
export function missingRequiredCommerceFields(
  fields: CommerceFieldSchema[],
  values: Record<string, string | string[]>,
): string[] {
  return fields
    .filter((field) => field.required && !isCommerceFieldValueFilled(field, values[field.key]))
    .map((field) => field.label)
}

/** 各表单形态默认需要上传的角色 */
export const FORM_UPLOAD_ROLES: Record<CommerceForm, UploadRole[]> = {
  background: ['product', 'background'],
  pattern: ['product', 'pattern'],
  placeholder: ['product', 'replacement'],
  replace: ['product', 'replacement'],
  retouch: ['product'],
  'try-on': ['clothing', 'model'],
}

/** 角色缺省文案，供没有 uploadLabels 的工具兜底 */
export const ROLE_LABELS: Record<UploadRole, UploadMeta> = {
  product: { label: '上传商品图', description: '主体商品，建议白底或干净背景' },
  background: { label: '上传背景图', description: '期望的商品所处环境' },
  pattern: { label: '上传图案图', description: '期望贴合的图案、花型或纹理' },
  replacement: { label: '上传替换素材', description: '需要替换进去的元素' },
  clothing: { label: '上传服装图', description: '包含服装主体的图片' },
  model: { label: '上传模特图', description: '目标模特的面部或全身参考' },
}
