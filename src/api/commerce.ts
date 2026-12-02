/**
 * 电商工具接口层
 * ==============
 *
 * - `fetchCommerceCatalog()` 拉取工具目录（后端按分类分好组，含提示词与表单形态）
 * - 生成链路见 `./eCommerce` 的 `streamComposeTool()`（模型润色 → 工具调用出图）
 */
import { requestJson } from './backend'
import type { CommerceCategory, CommerceTool } from '@/views/e-commerce/data'

interface CommerceCatalogBody {
  categories?: CommerceCategory[]
}

/**
 * 工具目录。
 *
 * `scene` 决定读哪一套：`commerce`（默认）是电商工具，`painting` 是绘画页的图片创作工具库。
 * 两者共用后端一张表，靠 scene 分开——所以这个参数不是可选的礼貌，漏了就会拿到另一套数据。
 *
 * 后端已按 `sort_order` 排好序并分好组，这里的顺序即页面展示顺序。
 */
export async function fetchCommerceCatalog(
  scene: 'commerce' | 'painting' = 'commerce',
): Promise<CommerceCategory[]> {
  const query = scene === 'commerce' ? '' : `?scene=${encodeURIComponent(scene)}`
  const body = await requestJson<CommerceCatalogBody>(`/commerce/catalog${query}`, {
    auth: false,
    redirectOnUnauthorized: false,
  })
  return Array.isArray(body.categories) ? body.categories : []
}

/**
 * 单个工具。
 *
 * 智能体的「表单形态」只需要自己被引用的那一个，不必为了它把 56 个工具连同 schema
 * 一起拉下来。返回结构与目录里的一项完全一致。
 */
export async function fetchCommerceTool(toolKey: string): Promise<CommerceTool> {
  return requestJson<CommerceTool>(`/commerce/tools/${encodeURIComponent(toolKey)}`, {
    auth: false,
    redirectOnUnauthorized: false,
  })
}
