export const LEGACY_SMART_EDIT_STORAGE_KEYS = [
  'se:chat:messages:v1',
  'se:canvas:images:v1',
  'se:chat:refs:v1',
] as const

export interface SmartEditStorageKeys {
  messages: string
  images: string
  refs: string
}

/**
 * Smart-editing drafts are private user state. Never use one shared key: a browser can
 * be used by multiple accounts, and the old global keys could leak the previous user's
 * messages and protected attachment URLs into the next session.
 */
export function smartEditStorageKeys(ownerId: number | string | null | undefined): SmartEditStorageKeys | null {
  const normalized = String(ownerId ?? '').trim()
  if (!normalized) return null
  const suffix = encodeURIComponent(normalized)
  return {
    messages: 'se:chat:messages:v2:' + suffix,
    images: 'se:canvas:images:v2:' + suffix,
    refs: 'se:chat:refs:v2:' + suffix,
  }
}

export function clearLegacySmartEditStorage(storage: Storage = localStorage) {
  for (const key of LEGACY_SMART_EDIT_STORAGE_KEYS) storage.removeItem(key)
}

export function clearSmartEditStorage(keys: SmartEditStorageKeys | null, storage: Storage = localStorage) {
  if (!keys) return
  storage.removeItem(keys.messages)
  storage.removeItem(keys.images)
  storage.removeItem(keys.refs)
}
