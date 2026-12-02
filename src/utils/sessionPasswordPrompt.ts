/**
 * 「确认会话密码」的全局对话入口。
 *
 * 服务端只在内存里保留当前会话的登录明文密码，用于以用户本人身份登录 New API。
 * 进程重启或内存条目过期后这份口令就没了，但访问令牌仍然有效 —— 此时相关接口返回
 * **428 Precondition Required**，意思是「补一个密码就能继续」，而不是登录失效。
 *
 * 这里把「弹一次密码框」做成可注册的全局能力：
 * - `api/backend.ts` 收到 428 时调用 `confirmSessionPassword()`，成功后自动重试原请求；
 * - `components/SessionPasswordDialog.vue` 在挂载时注册真正的弹窗实现。
 *
 * 多个并发请求同时拿到 428 时共用同一个 Promise，用户只会看到一次弹窗。
 */

type SessionPasswordPromptHandler = () => Promise<boolean>

let handler: SessionPasswordPromptHandler | null = null
let pending: Promise<boolean> | null = null

/** 由弹窗组件调用；传 null 表示卸载（例如路由切到登录页）。 */
export function registerSessionPasswordPrompt(next: SessionPasswordPromptHandler | null) {
  handler = next
}

/**
 * 请求一次密码确认。
 *
 * @returns 用户在弹窗里确认成功为 true；取消、或当前没有可用弹窗为 false
 */
export function confirmSessionPassword(): Promise<boolean> {
  if (!handler) return Promise.resolve(false)
  if (!pending) {
    const current = handler
    pending = Promise.resolve(current()).finally(() => {
      pending = null
    })
  }
  return pending
}
