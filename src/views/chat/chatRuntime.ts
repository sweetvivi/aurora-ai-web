import { effectScope, reactive, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { useGenerationJobs } from './composables/useGenerationJobs'
import type { ChatMessage } from './data'

/**
 * 对话页跨路由运行时状态。
 *
 * <p>对话是顶层路由、不进 KeepAlive：切到绘画等栏目会卸载 `index.vue`。
 * 消息缓存与「当前是否正看着某会话」若挂在组件实例上，生成中切走再回来会丢占位/结果，
 * 后台收尾也会误判「仍在看」而不打未读。提到模块级后，同标签页切路由不影响进行中的生成。
 *
 * <p>刷新浏览器仍会清零（与绘画页 inflight 恢复是另一回事）；本文件只解决切路由。
 */

export const messageBags = reactive(new Map<number, ChatMessage[]>())

export const historyPageMeta = reactive(
  new Map<number, { prevCursor: number | null; hasOlder: boolean; loading: boolean }>(),
)

/** 本地临时消息 id；正数一律视为服务端 id */
let msgId = 0

export function nextLocalMessageId(): number {
  msgId += 1
  return -msgId
}

/**
 * 页面是否挂载、用户当前打开的会话。
 * 后台任务用它判断 viewingThis，不能读已卸载实例上的 currentSessionId。
 */
export const chatView = reactive({
  alive: false,
  sessionId: null as number | null,
})

export function setChatViewAlive(alive: boolean) {
  chatView.alive = alive
}

export function setChatViewSessionId(sessionId: number | null) {
  chatView.sessionId = sessionId
}

/** 用户是否正在对话页且看着该会话（切走 / 看别的会话都算 false） */
export function isViewingSession(sessionId: number) {
  return chatView.alive && chatView.sessionId === sessionId
}

export function bagOf(sessionId: number): ChatMessage[] {
  if (!messageBags.has(sessionId)) messageBags.set(sessionId, [])
  return messageBags.get(sessionId)!
}

export function findInBag(sessionId: number, id: number) {
  return bagOf(sessionId).find((m) => m.id === id)
}

/** 登出等场景：清掉跨页缓存，避免下一账号看到上一账号的气泡 */
export function resetChatRuntime() {
  messageBags.clear()
  historyPageMeta.clear()
  chatView.alive = false
  chatView.sessionId = null
  msgId = 0
}

/**
 * 脱离组件作用域监听登录态：对话页已切走时登出，也要停任务并清缓存。
 * 用 detached effectScope，避免随 index.vue 卸载而停掉。
 */
let authBridgeStarted = false
export function ensureChatAuthBridge() {
  if (authBridgeStarted) return
  authBridgeStarted = true
  const scope = effectScope(true)
  scope.run(() => {
    const auth = useAuthStore()
    watch(
      () => auth.isLoggedIn,
      (ok) => {
        if (ok) return
        useGenerationJobs().stopAll()
        resetChatRuntime()
      },
    )
  })
}
