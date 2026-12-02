import { API_PREFIX, fetchWithAuth, getToken } from '@/api/backend'
import { resolveMediaUrl } from '@/utils/mediaUrl'

const blobTasks = new Map<string, Promise<Blob>>()
const displayTasks = new Map<string, Promise<string>>()
const objectUrls = new Map<string, string>()
let cacheVersion = 0

function parseMediaUrl(value: string): URL | null {
  const source = resolveMediaUrl(value)
  if (!source) return null
  try {
    return new URL(source, window.location.origin)
  } catch {
    return null
  }
}

function isLocalBackend(parsed: URL): boolean {
  return ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname)
}

/** 跨域临时 CDN（如 imgen.x.ai）没有 CORS，浏览器直拉会失败，需走服务端代理。 */
function shouldTryImageProxy(source: string): boolean {
  const parsed = parseMediaUrl(source)
  if (!parsed || !/^https?:$/.test(parsed.protocol)) return false
  if (parsed.origin === window.location.origin || isLocalBackend(parsed)) return false
  return true
}

async function fetchViaImageProxy(source: string): Promise<Blob> {
  if (!getToken()) throw new Error('登录已失效，请重新登录')
  const parsed = parseMediaUrl(source)
  if (!parsed) throw new Error('无效的图片地址')
  const response = await fetchWithAuth(
    `${API_PREFIX}/ai-canvas/image-proxy?url=${encodeURIComponent(parsed.href)}`,
    { headers: { Accept: 'image/*,*/*' }, cache: 'no-store' },
  )
  if (!response.ok) {
    throw new Error(`图片代理加载失败（HTTP ${response.status}）`)
  }
  return response.blob()
}

/**
 * 统一成用于缓存和请求的地址。历史数据里指向 localhost:8080 的附件地址
 * 改走当前站点路径，生产环境才能继续使用同源代理。
 */
export function protectedMediaKey(value: string): string {
  const parsed = parseMediaUrl(value)
  if (!parsed) return resolveMediaUrl(value)
  if (parsed.origin === window.location.origin || isLocalBackend(parsed)) {
    return `${parsed.pathname}${parsed.search}`
  }
  return parsed.href
}

function protectedFileId(value: string): string {
  const parsed = parseMediaUrl(value)
  if (!parsed) return ''
  return parsed.pathname.match(/\/files\/(\d+)\/content\/?$/i)?.[1] || ''
}

/** 平台附件内容接口要求 Bearer 登录态，不能直接交给 img/video 标签加载。 */
export function isProtectedMediaUrl(value: string): boolean {
  return Boolean(protectedFileId(value))
}

async function fetchProtectedBlob(value: string): Promise<Blob> {
  if (!getToken()) throw new Error('登录已失效，请重新登录')

  const target = protectedMediaKey(value)
  if (!protectedFileId(target)) throw new Error('无效的平台附件地址')

  const response = await fetchWithAuth(target, {
    headers: { Accept: '*/*' },
    cache: 'no-store',
  })
  if (!response.ok) {
    throw new Error(`附件加载失败（HTTP ${response.status}）`)
  }
  return response.blob()
}

/** 取回图片/视频二进制；受保护附件复用鉴权缓存。 */
export async function fetchMediaBlob(value: string): Promise<Blob> {
  const source = resolveMediaUrl(value)
  if (!source) throw new Error('无效的资源地址')

  if (source.startsWith('blob:') || source.startsWith('data:')) {
    const response = await fetch(source)
    if (!response.ok) throw new Error(`资源加载失败（HTTP ${response.status}）`)
    return response.blob()
  }

  if (!isProtectedMediaUrl(source)) {
    // 跨域临时 CDN（imgen.x.ai 等）没有 CORS：浏览器直连必失败，别先打一枪再兜底
    if (shouldTryImageProxy(source)) {
      return fetchViaImageProxy(source)
    }
    const response = await fetch(source, { cache: 'no-store' })
    if (!response.ok) throw new Error(`资源加载失败（HTTP ${response.status}）`)
    return response.blob()
  }

  const key = protectedMediaKey(source)
  let task = blobTasks.get(key)
  if (!task) {
    task = fetchProtectedBlob(source).catch((error) => {
      if (blobTasks.get(key) === task) blobTasks.delete(key)
      throw error
    })
    blobTasks.set(key, task)
  }
  return task
}

/** 把受保护附件转成可在模板中使用的 blob URL，并复用同一份二进制。 */
export async function loadMediaDisplayUrl(value: string): Promise<string> {
  const source = resolveMediaUrl(value)
  if (!isProtectedMediaUrl(source)) return source

  const key = protectedMediaKey(source)
  const cached = objectUrls.get(key)
  if (cached) return cached

  let task = displayTasks.get(key)
  if (!task) {
    const startedAtVersion = cacheVersion
    task = fetchMediaBlob(source)
      .then((blob) => {
        if (startedAtVersion !== cacheVersion) throw new Error('附件缓存已刷新')
        const existing = objectUrls.get(key)
        if (existing) return existing
        const objectUrl = URL.createObjectURL(blob)
        objectUrls.set(key, objectUrl)
        return objectUrl
      })
      .catch((error) => {
        if (displayTasks.get(key) === task) displayTasks.delete(key)
        throw error
      })
    displayTasks.set(key, task)
  }
  return task
}

export function clearProtectedMediaCache() {
  cacheVersion += 1
  for (const objectUrl of objectUrls.values()) URL.revokeObjectURL(objectUrl)
  objectUrls.clear()
  displayTasks.clear()
  blobTasks.clear()
}

/**
 * 统一本地下载：先拉成 Blob，再用 blob: + download。
 * 跨域地址上直接挂 a[download] 会被浏览器忽略，表现成新窗口打开图片。
 */
export async function downloadMediaFile(value: string, filename: string) {
  const source = resolveMediaUrl(value)
  if (!source) throw new Error('无效的下载地址')

  let blob: Blob
  if (source.startsWith('blob:') || source.startsWith('data:')) {
    const response = await fetch(source)
    if (!response.ok) throw new Error(`资源加载失败（HTTP ${response.status}）`)
    blob = await response.blob()
  } else {
    blob = await fetchMediaBlob(source)
  }

  const objectUrl = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = objectUrl
  link.download = filename || 'download'
  link.rel = 'noopener noreferrer'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
}
