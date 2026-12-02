/**
 * AI 画布本地存储
 * ================
 *
 * 参考站的画布是「本地优先」的：
 *
 * - 工作流用 localStorage 存，键名 `twitcanva_workflows__{uid}`（此处保持同名，
 *   便于从原站迁移数据）；
 * - 图片 / 视频素材以 Blob 形式放 IndexedDB，localStorage 只存索引；
 * - 灵感画板的会话与消息同样落在本地。
 *
 * 后端补齐 `docs/aiCanvasApi.md` 里的接口后，`src/api/aiCanvas.ts` 会优先走服务端，
 * 这里的实现退化为「离线兜底 + 未登录时的本机草稿」。
 */

import type {
  CanvasAsset,
  CanvasAssetCategory,
  CanvasChatMessage,
  CanvasChatSession,
  CanvasWorkflow,
  CanvasWorkflowSummary,
} from './types'

/* ------------------------------------------------------------------ *
 * 一、localStorage：工作流
 * ------------------------------------------------------------------ */

const WORKFLOW_KEY_PREFIX = 'twitcanva_workflows'
const CHAT_KEY_PREFIX = 'twitcanva_chat'

/** uid 里可能有邮箱等特殊字符，按参考站的规则转义成合法键名片段 */
function sanitizeUid(uid: string): string {
  return uid.replace(/[^a-zA-Z0-9_-]/g, (char) => `_${char.charCodeAt(0).toString(16)}`)
}

let currentUid = 'guest'

/** 由画布页在拿到本地用户信息后调用；未登录时用 guest */
export function setStorageUid(uid: string | number | null | undefined): void {
  const text = uid == null ? '' : String(uid)
  currentUid = sanitizeUid(text) || 'guest'
}

export function workflowStorageKey(): string {
  return `${WORKFLOW_KEY_PREFIX}__${currentUid}`
}

function readWorkflowRecords(): CanvasWorkflow[] {
  try {
    const raw = localStorage.getItem(workflowStorageKey())
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as CanvasWorkflow[]) : []
  } catch {
    return []
  }
}

function writeWorkflowRecords(records: CanvasWorkflow[]): void {
  localStorage.setItem(workflowStorageKey(), JSON.stringify(records))
}

/** 工作流列表（按更新时间倒序） */
export function listWorkflowRecords(): CanvasWorkflowSummary[] {
  return readWorkflowRecords()
    .map((record) => ({
      id: record.id,
      title: record.title || '未命名画布',
      createdAt: record.createdAt || '',
      updatedAt: record.updatedAt || '',
      nodeCount: record.nodes?.length ?? 0,
      coverKey: record.coverKey,
    }))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function readWorkflowRecord(id: string): CanvasWorkflow | null {
  const record = readWorkflowRecords().find((item) => item.id === id)
  return record ? { ...record, nodes: record.nodes ?? [], groups: record.groups ?? [] } : null
}

/** 新建或覆盖保存，返回工作流 ID */
export function saveWorkflowRecord(workflow: CanvasWorkflow): string {
  const records = readWorkflowRecords()
  const now = new Date().toISOString()
  const index = records.findIndex((item) => item.id === workflow.id)
  if (index >= 0) {
    const previous = records[index]
    records[index] = {
      ...(previous ?? workflow),
      ...workflow,
      createdAt: previous?.createdAt || workflow.createdAt || now,
      updatedAt: now,
    }
  } else {
    records.push({ ...workflow, createdAt: workflow.createdAt || now, updatedAt: now })
  }
  writeWorkflowRecords(records)
  return workflow.id
}

export function deleteWorkflowRecord(id: string): void {
  writeWorkflowRecords(readWorkflowRecords().filter((item) => item.id !== id))
}

export function renameWorkflowRecord(id: string, title: string): void {
  const records = readWorkflowRecords()
  const target = records.find((item) => item.id === id)
  if (!target) return
  target.title = title
  target.updatedAt = new Date().toISOString()
  writeWorkflowRecords(records)
}

export function setWorkflowCoverRecord(id: string, coverKey: string): void {
  const records = readWorkflowRecords()
  const target = records.find((item) => item.id === id)
  if (!target) return
  target.coverKey = coverKey
  target.updatedAt = new Date().toISOString()
  writeWorkflowRecords(records)
}

/* ------------------------------------------------------------------ *
 * 二、IndexedDB：素材（图片 / 视频 / 音频 Blob）
 * ------------------------------------------------------------------ */

const DB_NAME = 'twitcanva_assets'
const DB_VERSION = 1
const ASSET_STORE = 'assets'

/** 存在 IndexedDB 里的一条素材记录 */
interface StoredAsset extends Omit<CanvasAsset, 'url'> {
  blob: Blob
}

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('当前浏览器不支持 IndexedDB'))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(ASSET_STORE)) {
        db.createObjectStore(ASSET_STORE, { keyPath: 'key' })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('打开素材库失败'))
  })
  return dbPromise
}

function assetKey(): string {
  const suffix =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  return `asset-${suffix}`
}

/** 视频类素材超过这个体积就不再写入 IndexedDB（参考站提示 200MB 上限） */
export const ASSET_SIZE_LIMIT = 200 * 1024 * 1024

/**
 * 写入一份素材 Blob。
 * 超过体积上限时仍然返回 key，但不会真的落库（页面用 object URL 展示当前会话）。
 */
export async function putAssetBlob(
  blob: Blob,
  meta: {
    name: string
    category: CanvasAssetCategory
    type: CanvasAsset['type']
    prompt?: string
    model?: string
    key?: string
  },
): Promise<string> {
  const key = meta.key || assetKey()
  if (blob.size > ASSET_SIZE_LIMIT) return key
  const record: StoredAsset = {
    key,
    name: meta.name,
    category: meta.category,
    type: meta.type,
    prompt: meta.prompt,
    model: meta.model,
    createdAt: new Date().toISOString(),
    blob,
  }
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(ASSET_STORE, 'readwrite')
    tx.objectStore(ASSET_STORE).put(record)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('素材写入失败'))
  })
  return key
}

export async function getAssetBlob(key: string): Promise<Blob | null> {
  if (!key || key.startsWith('sample-')) return null
  try {
    const db = await openDb()
    return await new Promise<Blob | null>((resolve) => {
      const tx = db.transaction(ASSET_STORE, 'readonly')
      const request = tx.objectStore(ASSET_STORE).get(key)
      request.onsuccess = () => {
        const record = request.result as StoredAsset | undefined
        resolve(record?.blob ?? null)
      }
      request.onerror = () => resolve(null)
    })
  } catch {
    return null
  }
}

/** 素材库列表：元数据 + 本次会话可用的 object URL */
export async function listAssets(): Promise<CanvasAsset[]> {
  let records: StoredAsset[] = []
  try {
    const db = await openDb()
    records = await new Promise<StoredAsset[]>((resolve) => {
      const tx = db.transaction(ASSET_STORE, 'readonly')
      const request = tx.objectStore(ASSET_STORE).getAll()
      request.onsuccess = () => resolve((request.result as StoredAsset[]) ?? [])
      request.onerror = () => resolve([])
    })
  } catch {
    return []
  }
  return records
    .map(({ blob, ...meta }) => ({
      ...meta,
      url: URL.createObjectURL(blob),
    }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function deleteAsset(key: string): Promise<void> {
  try {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(ASSET_STORE, 'readwrite')
      tx.objectStore(ASSET_STORE).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error('素材删除失败'))
    })
  } catch {
    /* 删除失败不阻塞界面 */
  }
}

/* ------------------------------------------------------------------ *
 * 三、灵感画板会话（本地兜底）
 * ------------------------------------------------------------------ */

interface ChatStore {
  sessions: CanvasChatSession[]
  messages: Record<string, CanvasChatMessage[]>
}

function chatStorageKey(): string {
  return `${CHAT_KEY_PREFIX}__${currentUid}`
}

function readChatStore(): ChatStore {
  try {
    const raw = localStorage.getItem(chatStorageKey())
    if (!raw) return { sessions: [], messages: {} }
    const parsed = JSON.parse(raw) as Partial<ChatStore>
    return {
      sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      messages: parsed.messages && typeof parsed.messages === 'object' ? parsed.messages : {},
    }
  } catch {
    return { sessions: [], messages: {} }
  }
}

function writeChatStore(store: ChatStore): void {
  localStorage.setItem(chatStorageKey(), JSON.stringify(store))
}

export function listLocalChatSessions(): CanvasChatSession[] {
  return readChatStore().sessions.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export function readLocalChatMessages(sessionId: string): CanvasChatMessage[] {
  return readChatStore().messages[sessionId] ?? []
}

export function createLocalChatSession(): CanvasChatSession {
  const store = readChatStore()
  const now = new Date().toISOString()
  const session: CanvasChatSession = {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: '新对话',
    createdAt: now,
    updatedAt: now,
    messageCount: 0,
  }
  store.sessions.push(session)
  writeChatStore(store)
  return session
}

export function appendLocalChatMessage(message: CanvasChatMessage): void {
  const store = readChatStore()
  const list = store.messages[message.sessionId] ?? []
  list.push(message)
  store.messages[message.sessionId] = list
  const session = store.sessions.find((item) => item.id === message.sessionId)
  if (session) {
    session.messageCount = list.length
    session.updatedAt = message.createdAt
    if (session.title === '新对话' && message.role === 'user') {
      session.title = message.content.slice(0, 18) || '新对话'
    }
  }
  writeChatStore(store)
}

export function deleteLocalChatSession(sessionId: string): void {
  const store = readChatStore()
  store.sessions = store.sessions.filter((item) => item.id !== sessionId)
  delete store.messages[sessionId]
  writeChatStore(store)
}
