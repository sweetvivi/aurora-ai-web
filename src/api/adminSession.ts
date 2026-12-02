/** 管理端会话凭据。后端当前只有单密钥鉴权，因此不保存前端自造 token。 */

export const ADMIN_API_KEY_STORAGE = 'boundary_admin_api_key'

/** 旧版本使用的前端伪令牌；保留键名仅用于清理历史数据。 */
export const LEGACY_ADMIN_TOKEN_KEY = 'boundary_admin_token'

function readStorage(storage: Storage, key: string): string {
  try {
    return storage.getItem(key) || ''
  } catch {
    return ''
  }
}

function writeStorage(storage: Storage, key: string, value: string) {
  try {
    if (value) storage.setItem(key, value)
    else storage.removeItem(key)
  } catch {
    /* 隐私模式下存储可能不可写 */
  }
}

/** 清理旧版伪造令牌，避免升级后继续被误认为有效会话。 */
export function clearLegacyAdminToken() {
  try {
    localStorage.removeItem(LEGACY_ADMIN_TOKEN_KEY)
  } catch {
    /* ignore */
  }
}

/**
 * 读取管理密钥。
 *
 * 优先使用当前标签页会话；旧版持久化密钥仅在首次读取时迁移到 sessionStorage，
 * 随后由路由守卫请求后端验证。管理密钥不允许从构建环境变量自动读取，
 * 否则未输入密钥也能建立管理会话。
 */
export function getAdminApiKey(): string {
  const current = readStorage(sessionStorage, ADMIN_API_KEY_STORAGE).trim()
  if (current) return current

  const legacy = readStorage(localStorage, ADMIN_API_KEY_STORAGE).trim()
  if (legacy) {
    writeStorage(sessionStorage, ADMIN_API_KEY_STORAGE, legacy)
    writeStorage(localStorage, ADMIN_API_KEY_STORAGE, '')
    return legacy
  }

  return ''
}

/** 保存管理密钥；传空串表示清除。 */
export function setAdminApiKey(value: string) {
  writeStorage(sessionStorage, ADMIN_API_KEY_STORAGE, String(value || '').trim())
}

/** 退出管理端并清除新旧会话数据。 */
export function clearAdminSession() {
  writeStorage(sessionStorage, ADMIN_API_KEY_STORAGE, '')
  writeStorage(localStorage, ADMIN_API_KEY_STORAGE, '')
  clearLegacyAdminToken()
}
