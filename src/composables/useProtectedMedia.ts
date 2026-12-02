import { reactive } from 'vue'
import {
  isProtectedMediaUrl,
  loadMediaDisplayUrl,
  protectedMediaKey,
} from '@/utils/protectedMedia'
import { resolveMediaUrl } from '@/utils/mediaUrl'

/**
 * 页面级受保护媒体展示地址。模块缓存负责复用二进制，页面映射负责触发模板更新。
 */
export function useProtectedMedia() {
  const displayUrls = reactive(new Map<string, string>())
  const pending = new Set<string>()

  function displayUrl(value: string): string {
    const source = resolveMediaUrl(value)
    if (!isProtectedMediaUrl(source)) return source
    return displayUrls.get(protectedMediaKey(source)) || ''
  }

  async function load(value: string): Promise<string> {
    const source = resolveMediaUrl(value)
    if (!source) return ''
    if (!isProtectedMediaUrl(source)) return source

    const key = protectedMediaKey(source)
    const cached = displayUrls.get(key)
    if (cached) return cached
    if (pending.has(key)) return ''

    pending.add(key)
    try {
      const loaded = await loadMediaDisplayUrl(source)
      displayUrls.set(key, loaded)
      return loaded
    } catch {
      return ''
    } finally {
      pending.delete(key)
    }
  }

  async function loadMany(values: string[]) {
    const unique = [...new Set(values.map(resolveMediaUrl).filter(Boolean))]
    await Promise.all(unique.map((value) => load(value)))
  }

  return { displayUrl, load, loadMany }
}
