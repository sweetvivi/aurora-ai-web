import { shallowRef } from 'vue'
import { isReloginRequiredError, RELOGIN_REQUIRED_MESSAGE } from '@/utils/backendError'
import { describeError, ErrorKind } from '@/errors'
import {
  getTokenUsage,
  getTokenUsageHistory,
  type TokenUsageHistory,
  type TokenUsageSnapshot,
} from '@/api/usage'

const SUCCESS_CACHE_MS = 60_000
const FAILURE_CACHE_MS = 8_000

const snapshot = shallowRef<TokenUsageSnapshot | null>(null)
const history = shallowRef<TokenUsageHistory | null>(null)
const loading = shallowRef(false)
const snapshotError = shallowRef('')
const historyError = shallowRef('')

let activeAccountKey = ''
let activeRequestKey = ''
let inFlight: Promise<void> | null = null
let requestSequence = 0
let lastLoadedAt = 0
let lastLoadSucceeded = false

function readableUsageError(value: unknown, fallback: string): string {
  if (!(value instanceof Error) || !value.message) return fallback
  const message = value.message
  // 断网交给统一归因层，措辞只维护一处。
  const network = describeError(value)
  if (network.kind === ErrorKind.NETWORK) {
    return network.message
  }
  // 登录态有效但后端没有本会话的凭证（进程重启 / New API 侧改过密码）：
  // 只能靠重新登录补回，重试永远不会成功，必须排在 503 归类之前。
  if (isReloginRequiredError(value)) {
    return RELOGIN_REQUIRED_MESSAGE
  }
  if (/account relay token is being provisioned|retry shortly|HTTP 503/i.test(message)) {
    return '余额服务正在同步，请稍后重试'
  }
  if (/NEW_API_ONBOARDING_SECRET|required for user billing|onboarding/i.test(message)) {
    return '余额服务暂未配置，请联系管理员'
  }
  return /[\u3400-\u9fff]/.test(message) ? message : fallback
}

function resetSummary(accountKey = '') {
  requestSequence += 1
  activeAccountKey = accountKey
  activeRequestKey = ''
  inFlight = null
  lastLoadedAt = 0
  lastLoadSucceeded = false
  snapshot.value = null
  history.value = null
  loading.value = false
  snapshotError.value = ''
  historyError.value = ''
}

async function load(accountKey: string | number | undefined, force = false) {
  const nextKey = String(accountKey ?? '').trim()
  if (!nextKey) {
    if (activeAccountKey || snapshot.value || history.value || snapshotError.value) {
      resetSummary()
    }
    snapshotError.value = '登录后可查看余额与用量'
    return
  }

  if (nextKey !== activeAccountKey) resetSummary(nextKey)

  const cacheDuration = lastLoadSucceeded ? SUCCESS_CACHE_MS : FAILURE_CACHE_MS
  if (!force && lastLoadedAt > 0 && Date.now() - lastLoadedAt < cacheDuration) return
  if (inFlight && activeRequestKey === nextKey) return inFlight

  const sequence = ++requestSequence
  activeRequestKey = nextKey
  loading.value = true
  snapshotError.value = ''
  historyError.value = ''

  const request = Promise.allSettled([getTokenUsage({ force }), getTokenUsageHistory(7)])
    .then(([snapshotResult, historyResult]) => {
      if (sequence !== requestSequence || activeAccountKey !== nextKey) return

      if (snapshotResult.status === 'fulfilled') {
        snapshot.value = snapshotResult.value
      } else {
        snapshot.value = null
        snapshotError.value = readableUsageError(
          snapshotResult.reason,
          '余额信息暂不可用，请稍后重试',
        )
      }

      if (historyResult.status === 'fulfilled') {
        history.value = historyResult.value
      } else {
        history.value = null
        historyError.value = readableUsageError(
          historyResult.reason,
          'Token 用量暂不可用，请稍后重试',
        )
      }

      lastLoadSucceeded =
        snapshotResult.status === 'fulfilled' || historyResult.status === 'fulfilled'
      lastLoadedAt = Date.now()
    })
    .finally(() => {
      if (sequence === requestSequence) {
        loading.value = false
        activeRequestKey = ''
        inFlight = null
      }
    })

  inFlight = request
  return request
}

export function useAccountUsageSummary() {
  return {
    snapshot,
    history,
    loading,
    snapshotError,
    historyError,
    load,
  }
}
