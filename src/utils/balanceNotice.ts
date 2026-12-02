/**
 * 余额不足的全局提示通道
 * ======================
 *
 * 站内所有消耗额度的调用（对话、生图、视频、论文、修图、画布……）分散在十几个页面，
 * 各自 catch 后给的是「调用失败」「生成失败」这类兜底文案 —— 用户看不出原因是没钱，
 * 只会反复重试。
 *
 * 所以提示不放在页面里，而是由**接口层统一触发**：
 *   - `requestJson` 抛错前（普通 JSON 调用）
 *   - `fetchWithAuth` 拿到 402 时（SSE / 上传）
 *   - 各流式接口解析出 `message.failed` / `failure` 时
 * 这些位置覆盖了全部会扣费的调用，页面不需要逐个改。
 *
 * 本模块刻意不 import Element Plus 与 router：
 * 1. `api/backend.spec.ts` 在 node 环境跑，引入 UI 库会连带 DOM 依赖；
 * 2. `api/backend.ts` → 本模块，若再静态引 router → stores/auth → api/auth → api/backend，
 *    会形成初始化环。
 *
 * 因此这里只派发一个事件，由 `App.vue`（唯一必然挂载的宿主）监听并渲染提示与「去充值」。
 *
 * 页面 catch 不要再对余额不足弹普通 toast：`useMessage` 与 `utils/errorToast` 已拦截。
 */
import { isInsufficientBalanceError } from './backendError'

/** 余额不足事件名（App.vue 监听） */
export const BALANCE_INSUFFICIENT_EVENT = 'boundary-balance-insufficient'

/**
 * 提示冷却时间。
 *
 * 余额见底时往往不是一个请求失败：对话流、余额同步、附件上传可能同时报 402。
 * 没有冷却会连弹三四个提示，把用户刚看到的内容顶掉。
 */
const NOTICE_COOLDOWN_MS = 4000

let lastNotifiedAt = 0

/** 触发一次余额不足提示（自动去重，重复调用无副作用） */
export function notifyInsufficientBalance(): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return
  const now = Date.now()
  if (now - lastNotifiedAt < NOTICE_COOLDOWN_MS) return
  lastNotifiedAt = now
  window.dispatchEvent(new CustomEvent(BALANCE_INSUFFICIENT_EVENT))
}

/**
 * 判断错误是否余额不足，命中则提示。
 *
 * @returns 是否命中（调用方据此决定要不要继续走原来的错误文案）
 */
export function notifyIfInsufficientBalance(detail: unknown): boolean {
  if (!isInsufficientBalanceError(detail)) return false
  notifyInsufficientBalance()
  return true
}
