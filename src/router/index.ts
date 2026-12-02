import { createRouter, createWebHistory } from 'vue-router'
import routes from './routes'
import { useAuthStore } from '@/stores/auth'
import { verifyAdminSession } from '@/api/admin'
import { ADMIN_UNAUTHORIZED_EVENT } from '@/api/adminHttp'
import { recordSiteVisit } from '@/api/analytics'
import { applyRouteSeo } from './seo'
import { doneProgress, startProgress } from '@/utils/nprogress'

const LAZY_LOAD_RECOVERY_KEY = 'boundary_lazy_load_recovery'

function isDynamicImportFailure(error: unknown) {
  if (!(error instanceof Error)) return false
  return /failed to fetch dynamically imported module|error loading dynamically imported module|importing a module script failed|chunkloaderror/i.test(
    error.message,
  )
}

/**
 * A deployment can replace hashed chunks while an old document is still open.
 * Reloading once picks up the matching entry and avoids trapping users behind
 * an otherwise successful login or navigation.
 */
function recoverFromDynamicImportFailure(error: unknown, to?: { fullPath: string }) {
  if (!isDynamicImportFailure(error)) return

  const target =
    to?.fullPath || `${window.location.pathname}${window.location.search}${window.location.hash}`
  try {
    if (sessionStorage.getItem(LAZY_LOAD_RECOVERY_KEY) === target) return
    sessionStorage.setItem(LAZY_LOAD_RECOVERY_KEY, target)
  } catch {
    /* Storage may be unavailable in privacy-restricted browsers. */
  }
  window.location.replace(target)
}

// 曾经这里手写过一段补丁，在 Windows + Edge 下拦截 `history.replaceState`：
// vue-router 5.2.0 会同时监听 `pagehide` 和 `visibilitychange`，两处都去写
// `replaceState(scroll)`，在 Edge 上表现为「点最小化窗口立刻弹回」。
// 5.3.0 起官方删掉了 `visibilitychange` 上的监听（只剩 `pagehide`），
// 所以补丁已移除。**不要因为看到 Edge 行为异常就把补丁加回来**——
// 先确认 vue-router 版本是否 >= 5.3.0，再看是不是别的东西在抢焦点。

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

let adminAuthRedirectPending = false

window.addEventListener(ADMIN_UNAUTHORIZED_EVENT, () => {
  const current = router.currentRoute.value
  const isAdminPage = current.matched.some((record) => record.meta.admin)
  if (!isAdminPage || current.path === '/admin/login' || adminAuthRedirectPending) return

  adminAuthRedirectPending = true
  void router
    .replace({
      path: '/admin/login',
      query: {
        redirect: current.fullPath,
        reason: 'auth',
      },
    })
    .finally(() => {
      adminAuthRedirectPending = false
    })
})

router.onError((error) => {
  doneProgress()
  recoverFromDynamicImportFailure(error)
})

router.beforeEach(async (to) => {
  startProgress()
  /*
   * 后台管理端：与前台登录态分离。
   * 本地只保存管理密钥，每次路由进入都请求后端确认，不能仅凭本地值放行。
   */
  if (to.matched.some((record) => record.meta.admin)) {
    if (to.path === '/admin/login') {
      return (await verifyAdminSession()) ? { path: '/admin' } : true
    }
    if (await verifyAdminSession()) return true
    return {
      path: '/admin/login',
      query: { redirect: to.fullPath },
    }
  }

  /*
   * 前台页面允许匿名浏览。
   * 登录校验下沉到实际功能入口，避免用户仅切换页面就被送回登录页。
   */
  const auth = useAuthStore()
  if (!auth.bootstrapped) await auth.ensurePublicSession()
  if ((to.path === '/login' || to.path === '/register') && auth.isLoggedIn) return '/'
  return true
})

router.afterEach((to) => {
  doneProgress()
  try {
    if (sessionStorage.getItem(LAZY_LOAD_RECOVERY_KEY) === to.fullPath) {
      sessionStorage.removeItem(LAZY_LOAD_RECOVERY_KEY)
    }
  } catch {
    /* Storage may be unavailable in privacy-restricted browsers. */
  }
  applyRouteSeo(to)

  if (!to.matched.some((record) => record.meta.admin)) {
    void recordSiteVisit(to.fullPath).catch(() => {
      /* Analytics failures must never affect navigation. */
    })
  }
})

export default router
