<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { BALANCE_INSUFFICIENT_EVENT } from '@/utils/balanceNotice'
import { canvasFrameSlot } from '@/views/ai-canvas/canvasFrameSlot'

/**
 * AI 画布常驻宿主
 * ==============
 *
 * 为什么不让 iframe 待在 `/canvas` 路由里：画布是 iframe 子站，路由一离开，
 * `TwitCanvaView` 卸载、iframe 被浏览器整个销毁（文档重建）。而画布里的视频
 * 生成是「提交拿 taskId → 每 3 秒轮询」的分钟级异步任务，页面一没，轮询就断，
 * 用户切走再回来只会看到一个「上次生成未完成」的节点 —— 成片在服务端跑完了，
 * 却再也回不到画布上。
 *
 * `<KeepAlive>` 也解决不了：它只是把 DOM 挪进隐藏容器，iframe 一旦离开文档
 * 同样会重建。唯一可靠的办法是让 iframe 永远不离开文档 —— 所以它挂在 App.vue
 * 上（跨路由不销毁），用 `position: fixed` 覆盖到画布路由留出的占位上：
 *
 *   - 占位由 `TwitCanvaView` 渲染并注册到 `canvasFrameSlot`；
 *   - 本组件按占位的 `getBoundingClientRect()` 同步位置，侧栏折叠 / 窗口缩放 /
 *     移动端顶部栏高度变化都能跟上（ResizeObserver + rAF 节流）；
 *   - 不在画布路由时用 `visibility: hidden` 藏起来，而不是 `display: none`：
 *     iframe 尺寸保持不变，子站不会因为视口突然变成 0 而重排，切回来也不会闪一下。
 *
 * 代价是画布子站（约 2MB）在本次会话里常驻内存，且后台轮询不会停 —— 这正是我们要的。
 * 注意：**不要把它改回路由内渲染**，那样等于回到「切页丢任务」的老问题。
 */

const TWITCANVA_URL = '/twitcanva/index.html'
const LOGIN_REQUIRED_MESSAGE = 'boundary:login-required'
/** 画布子站余额不足时发来的消息（与 `twitcanva/src/services/apiClient.ts` 对应） */
const INSUFFICIENT_BALANCE_MESSAGE = 'boundary:insufficient-balance'
const REFRESH_MODEL_CATALOG_MESSAGE = 'boundary:refresh-model-catalog'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()

const frame = ref<HTMLIFrameElement | null>(null)
/**
 * 子站首帧就绪后再淡入。
 * iframe 的加载是白屏 → 整页出现的硬切，外面套一层 420ms 淡入，
 * 和「页面入场」用的是同一条曲线。背景色与子站同色，所以未就绪时看到的是黑底而不是白闪。
 */
const ready = ref(false)
/** 只有画布路由在场时才显示；否则保持挂载但隐藏 */
const active = computed(() => route.name === 'AiCanvas')
/** 访问过画布才创建 iframe，没进过画布的用户不该白下载 2MB 子站 */
const created = ref(false)
/** 覆盖在占位上的矩形（视口坐标），由 `syncRect` 维护 */
const rect = ref({ left: 0, top: 0, width: 0, height: 0 })

/**
 * 当前账号标识。
 *
 * iframe 常驻意味着它会跨登录态存活：退出登录 / 换账号后，画布内存里还是上一个
 * 账号的节点，而子站每次请求都读 localStorage 里的新令牌 —— 两份状态对不上，
 * 自动保存还可能把 A 的画布写进 B 的工作流。所以账号一变就把整块 iframe 换掉，
 * 让子站重新按新账号初始化（工作流恢复、任务登记表都按账号分键）。
 */
const accountKey = computed(() =>
  auth.isLoggedIn ? `user:${auth.user?.id ?? auth.user?.username ?? ''}` : 'anonymous',
)

let resizeObserver: ResizeObserver | null = null
let rafId = 0

function syncRect() {
  const el = canvasFrameSlot.value
  if (!el) return
  const { left, top, width, height } = el.getBoundingClientRect()
  const next = rect.value
  /* 逐帧写同一个值会触发无意义的重渲染，比较后再说 */
  if (
    next.left === left
    && next.top === top
    && next.width === width
    && next.height === height
  ) {
    return
  }
  rect.value = { left, top, width, height }
}

/** 一帧内只同步一次：侧栏折叠动画、滚动都会连续触发 */
function scheduleSync() {
  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    syncRect()
  })
}

function observeSlot(el: HTMLElement | null) {
  resizeObserver?.disconnect()
  resizeObserver = null
  if (!el) return
  resizeObserver = new ResizeObserver(scheduleSync)
  resizeObserver.observe(el)
}

function bindViewportListeners(bind: boolean) {
  if (bind) {
    window.addEventListener('resize', scheduleSync)
    /* 捕获阶段监听滚动：滚动的是 `.tools-main` 这类内部容器，不冒泡到 window */
    window.addEventListener('scroll', scheduleSync, true)
    return
  }
  window.removeEventListener('resize', scheduleSync)
  window.removeEventListener('scroll', scheduleSync, true)
}

watch(
  [active, canvasFrameSlot],
  ([isActive, el]) => {
    if (isActive && el) {
      created.value = true
      /*
       * 占位刚挂载时还没完成布局，等一帧再量；之后靠 ResizeObserver 维持。
       */
      void nextTick(() => {
        scheduleSync()
        if (ready.value) {
          frame.value?.contentWindow?.postMessage(
            { type: REFRESH_MODEL_CATALOG_MESSAGE },
            window.location.origin,
          )
        }
      })
      observeSlot(el)
      bindViewportListeners(true)
      scheduleSync()
      return
    }
    observeSlot(null)
    bindViewportListeners(false)
    /*
     * 隐藏前把焦点从 iframe 里挪出来：被 visibility 藏起来的 iframe 仍可能持有焦点，
     * 用户在别的页面打字 / 按快捷键会被画布吃掉。以前路由销毁 iframe 时不会遇到这个问题。
     */
    frame.value?.blur()
  },
  { immediate: true, flush: 'post' },
)

/*
 * 账号变了就整块换掉 iframe（正常换号会先跳登录页，此时画布已不是当前路由，
 * 这里只把 `created` 收回，等下次进画布再建）。
 */
watch(accountKey, () => {
  if (!created.value) return
  created.value = false
  void nextTick(() => {
    if (active.value) created.value = true
  })
})

function handleCanvasMessage(event: MessageEvent) {
  if (event.origin !== window.location.origin) return
  if (event.source !== frame.value?.contentWindow) return

  /*
   * 子站在余额不足时只会拿到一句错误文案，它自己弹不出带「去充值」的提示。
   * 这里把消息转成前台统一的余额事件，由 App.vue 渲染提示。
   */
  if (event.data?.type === INSUFFICIENT_BALANCE_MESSAGE) {
    window.dispatchEvent(new CustomEvent(BALANCE_INSUFFICIENT_EVENT))
    return
  }

  if (event.data?.type !== LOGIN_REQUIRED_MESSAGE) return

  /*
   * 子站只在缺少令牌或写请求返回 401 时发消息。这里统一清理状态，
   * 这样缓存中的失效会话不会让登录页守卫误以为用户仍然已登录。
   */
  void auth.logout().then(() => {
    void router.push({
      path: '/login',
      query: { redirect: route.fullPath },
    })
  })
}

onMounted(() => {
  window.addEventListener('message', handleCanvasMessage)
})

onBeforeUnmount(() => {
  window.removeEventListener('message', handleCanvasMessage)
  bindViewportListeners(false)
  observeSlot(null)
  if (rafId) cancelAnimationFrame(rafId)
})
</script>

<template>
  <div
    v-if="created && rect.width > 0 && rect.height > 0"
    class="canvas-frame"
    :class="{ 'canvas-frame--hidden': !active }"
    :style="{
      left: `${rect.left}px`,
      top: `${rect.top}px`,
      width: `${rect.width}px`,
      height: `${rect.height}px`,
    }"
    :aria-hidden="active ? undefined : 'true'"
  >
    <iframe
      ref="frame"
      class="canvas-frame__body"
      :class="{ 'is-ready': ready }"
      :src="TWITCANVA_URL"
      title="AI 画布"
      loading="eager"
      allow="clipboard-write; fullscreen"
      @load="ready = true"
    ></iframe>
  </div>
</template>

<style scoped>
.canvas-frame {
  position: fixed;
  z-index: 1;
  overflow: hidden;
  background: #050505;
  /*
   * 切走时只隐藏、不销毁：`display: none` 会让 iframe 视口变成 0，
   * 子站里的画布 / three.js 会按 0 尺寸重排，切回来闪一下才恢复。
   */
}

.canvas-frame--hidden {
  visibility: hidden;
  pointer-events: none;
}

.canvas-frame__body {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
  opacity: 0;
  transition: opacity var(--motion-d-slow) var(--motion-ease-out);
}

.canvas-frame__body.is-ready {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .canvas-frame__body {
    transition: none;
  }
}
</style>
