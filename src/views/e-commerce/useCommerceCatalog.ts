import { ref, shallowRef, type Ref } from 'vue'
import { fetchCommerceCatalog } from '@/api/commerce'
import { toUserMessage } from '@/utils/backendError'
import type { CommerceCategory, CommerceTool } from './data'

/**
 * 电商工具目录的**唯一数据入口**。
 *
 * 工具清单由后端下发（`GET /api/v1/commerce/catalog`），前端不再持有副本。
 * 页面只关心 `categories` / `loading` / `error` 三个状态，数据来源变化时
 * 不需要改页面。
 */
export interface CommerceCatalog {
  categories: Ref<CommerceCategory[]>
  loading: Ref<boolean>
  error: Ref<string>
  /** 重新拉取目录（页面每次进入时调用，数据量很小） */
  reload: () => Promise<void>
  /** 按 value 找工具 */
  findTool: (value: string) => CommerceTool | undefined
}

export function useCommerceCatalog(): CommerceCatalog {
  const categories = shallowRef<CommerceCategory[]>([])
  const loading = ref(false)
  const error = ref('')

  async function reload() {
    loading.value = true
    error.value = ''
    try {
      categories.value = await fetchCommerceCatalog()
    } catch (err) {
      error.value = toUserMessage(err, 'load')
      categories.value = []
    } finally {
      loading.value = false
    }
  }

  function findTool(value: string) {
    for (const group of categories.value) {
      const hit = group.items.find((item) => item.value === value)
      if (hit) return hit
    }
    return undefined
  }

  return { categories, loading, error, reload, findTool }
}
