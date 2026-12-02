<script setup lang="ts">
/**
 * 文档处理（路由 `/doc-processing`）
 * ==================================
 *
 * 页面本体是独立的静态站点，产物放在 `public/doc-tools/`
 * （`index.html` + `styles.css` + `app.js`，零依赖），这里用 iframe 嵌入。
 *
 * 与「论文助手」一致：顶栏使用全站统一的 `AppTopBar`
 * （搜索 + 通知 / 帮助 / 设置 / 账号 → 个人中心），不再自绘一层壳。
 *
 * 登录态：子站跑在 iframe 里，自己拿不到 pinia。外壳把当前账号
 * 通过 `postMessage` 推给子站（登录 / 退出 / 换账号都会重推），
 * 子站只负责展示与门禁；需要登录时回抛 `need-login`，由这里统一
 * 跳 `/login` 并把本页作为回跳地址，登录完成原地返回。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { useAuthStore } from '@/stores/auth'
import { confirmSessionPassword } from '@/utils/sessionPasswordPrompt'

const DOC_TOOLS_URL = '/doc-tools/index.html'

/** 与 `public/doc-tools/app.js` 里约定的消息来源标识，两边必须一致 */
const SHELL_SOURCE = 'aurora-shell'
const PAGE_SOURCE = 'doc-tools'

const router = useRouter()
const auth = useAuthStore()
const frame = ref<HTMLIFrameElement | null>(null)
const headerQuery = ref('')

/** 往子站发消息：同源 + 固定 origin，避免消息被别的窗口接收 */
function post(type: string, payload: Record<string, unknown> = {}) {
  const target = frame.value?.contentWindow
  if (!target) return
  target.postMessage({ source: SHELL_SOURCE, type, ...payload }, window.location.origin)
}

/** 把当前登录态推给子站；未登录时 `user` 为 null，子站据此显示登录引导 */
function syncAuth() {
  const user = auth.user
  const loggedIn = auth.isLoggedIn && !!user
  post('auth', {
    loggedIn,
    user: loggedIn
      ? {
          id: user!.id,
          username: user!.username,
          nickname: user!.nickname,
          avatarUrl: user!.avatarUrl || '',
        }
      : null,
  })
}

function onMessage(event: MessageEvent) {
  if (event.origin !== window.location.origin) return
  const data = event.data as { source?: string; type?: string } | null
  if (!data || data.source !== PAGE_SOURCE) return

  switch (data.type) {
    // 子站脚本就绪：把登录态补发一次（首帧 postMessage 可能早于其监听注册）
    case 'ready':
      syncAuth()
      break
    // 页面内的上传 / 示例 / 工具都需要账号，未登录时回到统一登录页
    case 'need-login':
      void router.push({ path: '/login', query: { redirect: '/doc-processing' } })
      break
    case 'open-user-center':
      void router.push('/user-center')
      break
    /*
     * 子站拿到 428：以用户本人身份登录 New API 时缺登录明文密码（后端重启后内存里没有）。
     * 用全站统一的密码弹窗补一次，确认结果回给子站，由它重试原请求。
     */
    case 'need-password':
      void confirmSessionPassword().then((ok) => post('password', { ok }))
      break
    default:
      break
  }
}

/** 登录态变化（登录 / 退出 / 切换账号 / 资料更新）即时同步给子站 */
watch(
  () => [auth.isLoggedIn, auth.user?.id, auth.user?.nickname, auth.user?.avatarUrl],
  () => syncAuth(),
)

onMounted(() => {
  window.addEventListener('message', onMessage)
  syncAuth()
})

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage)
})
</script>

<template>
  <div class="doc-tools">
    <h1 class="sr-only">文档处理 - PDF / Word / Excel / TXT 在线处理</h1>

    <!-- 顶栏：与论文助手同一套（搜索 / 通知 / 帮助 / 设置 / 账号 → 个人中心） -->
    <AppTopBar v-model:search="headerQuery" />

    <div class="doc-tools__body">
      <iframe
        ref="frame"
        class="doc-tools__frame"
        :src="DOC_TOOLS_URL"
        title="文档处理"
        loading="eager"
        allow="clipboard-write; fullscreen"
        @load="syncAuth"
      ></iframe>
    </div>
  </div>
</template>

<style scoped>
/* 顶栏固定高度，下面才是整页 iframe；高度必须精确锁死，否则 iframe 会顶出外层滚动条 */
.doc-tools {
  display: flex;
  width: 100%;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  background: #f8fafc;
}

.doc-tools__body {
  flex: 1;
  min-height: 0;
}

.doc-tools__frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}
</style>
