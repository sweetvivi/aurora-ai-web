/**
 * 页面侧错误 toast（避开与全局「去充值」叠弹）
 *
 * 余额不足由接口层 `notifyIfInsufficientBalance` → `App.vue` 统一展示。
 * 直接用 `ElMessage` 的页面请走本工具，不要再对同一错误弹一次普通 toast。
 *
 * 刻意不放进 `balanceNotice.ts`：那边不能引 Element Plus（测试环境 / 初始化环）。
 */
import { ElMessage } from 'element-plus'
import { toUserMessage, type ErrorSceneType } from '@/errors'
import { isInsufficientBalanceError, toUserFacingError } from '@/utils/backendError'

/** 余额不足时静默（全局已提示）；其余按 scene 翻译后 error toast */
export function showErrorUnlessInsufficientBalance(
  raw: unknown,
  scene?: ErrorSceneType,
): void {
  if (isInsufficientBalanceError(raw)) return
  ElMessage.error(toUserMessage(raw, scene))
}

/** 同上，保留旧版 `toUserFacingError(raw, fallback)` 调用形态 */
export function showFacingErrorUnlessInsufficientBalance(
  raw: unknown,
  fallback: string,
): void {
  if (isInsufficientBalanceError(raw)) return
  ElMessage.error(toUserFacingError(raw, fallback))
}
