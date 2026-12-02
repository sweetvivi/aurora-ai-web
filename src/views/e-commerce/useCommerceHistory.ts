import { ref, type Ref } from 'vue'
import { clearCommerceHistory, deleteCommerceHistory, fetchCommerceHistory } from '@/api/eCommerce'

/**
 * 电商工具的本地生成历史。
 *
 * 参考站的历史记录在右栏常驻。后端暂时没有「电商任务」表，先把记录留在
 * 浏览器本地（localStorage），等后端补齐任务接口后换成服务端分页。
 */
export interface CommerceHistoryItem {
  id: string
  /** 工具标识（CommerceTool.value） */
  toolValue: string
  toolLabel: string
  /** 生成时使用的提示词，截断保存，避免撑爆 localStorage */
  prompt: string
  /** 生成结果地址（受保护资源，展示时需经 useProtectedMedia 换 blob） */
  url: string
  at: number
}

const LEGACY_STORAGE_KEY = 'commerce:history'
const MAX_ITEMS = 20
const MAX_PROMPT = 400

function isItem(value: unknown): value is CommerceHistoryItem {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === 'string' &&
    typeof item.toolValue === 'string' &&
    typeof item.toolLabel === 'string' &&
    typeof item.url === 'string' &&
    typeof item.at === 'number'
  )
}

function storageKey(ownerId: string | null) {
  return ownerId ? 'commerce:history:v2:' + encodeURIComponent(ownerId) : ''
}

function read(ownerId: string | null): CommerceHistoryItem[] {
  const key = storageKey(ownerId)
  if (!key) return []
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isItem).slice(0, MAX_ITEMS)
  } catch {
    return []
  }
}

export interface CommerceHistory {
  items: Ref<CommerceHistoryItem[]>
  add: (entry: Omit<CommerceHistoryItem, 'id' | 'at'>, expectedOwnerId?: string | number) => void
  remove: (id: string) => void
  clear: () => void
  loadRemote: () => Promise<void>
  setOwner: (ownerId: string | number | null) => void
}

export function useCommerceHistory(): CommerceHistory {
  const items = ref<CommerceHistoryItem[]>([])
  let ownerId: string | null = null
  let remoteLoaded = false
  let ownerEpoch = 0

  function persist() {
    const key = storageKey(ownerId)
    if (!key) return
    try {
      window.localStorage.setItem(key, JSON.stringify(items.value))
    } catch {
      // 存储被禁用或超出配额时静默降级，不影响生成流程
    }
  }

  function add(entry: Omit<CommerceHistoryItem, 'id' | 'at'>, expectedOwnerId?: string | number) {
    if (!ownerId || (expectedOwnerId != null && String(expectedOwnerId) !== ownerId)) return
    const next: CommerceHistoryItem = {
      ...entry,
      // 在入口统一截断，避免依赖调用方记得处理
      prompt: entry.prompt.slice(0, MAX_PROMPT),
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      at: Date.now(),
    }
    items.value = [next, ...items.value].slice(0, MAX_ITEMS)
    persist()
  }

  function remove(id: string) {
    items.value = items.value.filter((item) => item.id !== id)
    persist()
    if (remoteLoaded && /^\d+$/.test(id)) {
      void deleteCommerceHistory(id).catch(() => undefined)
    }
  }

  function clear() {
    items.value = []
    persist()
    if (remoteLoaded) void clearCommerceHistory().catch(() => undefined)
  }

  async function loadRemote() {
    if (!ownerId) return
    const requestOwner = ownerId
    const requestEpoch = ownerEpoch
    const result = await fetchCommerceHistory(0, MAX_ITEMS)
    if (requestEpoch !== ownerEpoch || requestOwner !== ownerId) return
    remoteLoaded = true
    items.value = (result.items || []).map((item) => ({
      id: String(item.id),
      toolValue: item.toolKey,
      toolLabel: item.toolLabel,
      prompt: (item.prompt || '').slice(0, MAX_PROMPT),
      url: item.url,
      at: new Date(item.createdAt).getTime() || Date.now(),
    }))
    persist()
  }

  function setOwner(nextOwner: string | number | null) {
    const next = nextOwner == null || String(nextOwner).trim() === '' ? null : String(nextOwner)
    if (next === ownerId) return
    ownerEpoch += 1
    ownerId = next
    remoteLoaded = false
    items.value = read(ownerId)
    if (ownerId) void loadRemote().catch(() => undefined)
  }

  try {
    window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  } catch {
    // Old shared records have no owner metadata and must not be assigned to the active account.
  }

  return { items, add, remove, clear, loadRemote, setOwner }
}

/** 「刚刚 / 12 分钟前 / 14:05 / 10-20 14:05」 */
export function formatHistoryTime(at: number): string {
  const diff = Date.now() - at
  if (diff < 60_000) return '刚刚'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`

  const date = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  const sameDay = new Date().toDateString() === date.toDateString()
  if (sameDay) return time
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${time}`
}
