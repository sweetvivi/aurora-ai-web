import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'

/**
 * 功能级登录校验。
 *
 * 页面可以匿名浏览；只有发送、生成、上传、保存、兑换等主动操作才调用此门禁。
 */
export function useLoginGate() {
  const auth = useAuthStore()
  const route = useRoute()
  const router = useRouter()

  function requireLogin(): boolean {
    if (auth.isLoggedIn) return true
    void router.push({
      path: '/login',
      query: { redirect: route.fullPath },
    })
    return false
  }

  return { requireLogin }
}
