<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Menu } from 'lucide-vue-next'
import SideNav from '@/components/layout/SideNav.vue'
import NotificationBell from '@/components/layout/NotificationBell.vue'
import { useShellTheme } from '@/composables/useShellTheme'
import { useAppStore } from '@/stores/app'
import { useNavigationVisibility } from '@/composables/useNavigationVisibility'
import { chatHomeLocation } from '@/utils/chatNavigation'
import '@/styles/shell.css'

defineOptions({ name: 'ToolsShell' })

/**
 * 「AI绘画 / 图片生成 / 智能修图 / 智能体」栏目的外壳布局。
 *
 * 左侧使用全站 SideNav（保持全局导航可见、可切换），
 * 右侧渲染当前栏目页面（router-view）。
 * 栏目页面作为子路由渲染，访问路径保持各自独立。
 */
const route = useRoute()
const router = useRouter()
const app = useAppStore()
const { sections: visibleNavSections } = useNavigationVisibility()
/** 与模型对话共用 localStorage 偏好，切模块不丢侧栏浅/深色 */
const { isLight: chatThemeIsLight } = useShellTheme()
const sidenavLogo = computed(() => app.logoUrl('sidenav'))

const siderCollapsed = ref(false)
const siderOpen = ref(false)

const isModel3dShell = computed(() => route.path.startsWith('/3d'))
/**
 * 论文助手页自己负责滚动（表单固定、主区内部滚动），
 * 外壳不能再整体滚动，否则步骤条会跟着内容一起滚走。
 */
const isThesisShell = computed(() => route.path.startsWith('/thesis'))
/** 视频创作：三栏固定高度，内部各自滚动，外壳不能再整体滚 */
const isVideoShell = computed(() => route.path.startsWith('/video-generation'))
const isUserCenterShell = computed(() => route.path.startsWith('/user-center'))
const isNotificationShell = computed(() => route.path.startsWith('/notifications'))
/** 文档处理：整页 iframe（静态站），高度必须由外壳精确约束，不能出现外层滚动条 */
const isDocToolsShell = computed(() => route.path.startsWith('/doc-processing'))
const mobileTitle = computed(() => String(route.meta.title || '').split(' - ')[0] || 'Aurora AI')

/**
 * 与 shell.css / SideNav 的窄屏断点保持一致：从这里开始侧栏变成抽屉，
 * 由顶部 mobile-bar 的菜单按钮打开，页面内容不再给它让位。
 */
const NARROW_QUERY = '(max-width: 900px)'
const narrow = ref(false)
let mql: MediaQueryList | undefined

function syncNarrow(event?: MediaQueryListEvent) {
  narrow.value = event ? event.matches : (mql?.matches ?? false)
  if (!narrow.value) siderOpen.value = false
}

onMounted(() => {
  mql = window.matchMedia(NARROW_QUERY)
  syncNarrow()
  mql.addEventListener('change', syncNarrow)
})

onBeforeUnmount(() => {
  mql?.removeEventListener('change', syncNarrow)
})

/** 当前高亮的能力入口（按路由反推，子路由共用同一入口高亮） */
const activeKey = computed(() => {
  if (route.path.startsWith('/smart-editing')) return 'retouch'
  if (route.path.startsWith('/super-agent')) return 'agent'
  if (route.path.startsWith('/ai-education')) return 'edu'
  if (route.path.startsWith('/painting')) return 'draw'
  if (route.path.startsWith('/image-generation')) return 'imggen'
  if (route.path.startsWith('/video-generation')) return 'video'
  if (route.path.startsWith('/canvas')) return 'canvas'
  if (route.path.startsWith('/e-commerce')) return 'shop'
  if (route.path.startsWith('/free-tools')) return 'free'
  // 文档处理：站点导航「近期热门 → 文档处理」(key=doc)，页面以 iframe 内嵌静态站
  if (route.path.startsWith('/doc-processing')) return 'doc'
  if (isModel3dShell.value) return '3d'
  // 论文助手沿用本外壳（routes.ts 里 /thesis 的注释写明了这一点），子路由共用 'paper' 入口高亮。
  if (route.path.startsWith('/thesis')) return 'paper'
  return ''
})

/**
 * 生图输入栏（ImagePromptDock）Teleport 到 body 且 fixed 定位，
 * 这里把侧栏宽度同步为全局 CSS 变量，供其让位。
 * 窄屏时侧栏是浮层抽屉，不占布局宽度，变量归零。
 */
watchEffect(() => {
  document.documentElement.style.setProperty(
    '--tools-sider-w',
    narrow.value ? '0px' : siderCollapsed.value ? '32px' : '248px',
  )
})

watch(
  () => route.path,
  () => {
    siderOpen.value = false
  },
)

function onNavSelect(payload: { key: string; name: string; page?: boolean; route?: string }) {
  siderOpen.value = false
  if (payload.route) {
    router.push(payload.route)
    return
  }
  // 首页 / 模型对话：回到上次停留的对话（无记忆则空白新对话）
  if (payload.key === 'home' || payload.key === 'chat') {
    router.push(chatHomeLocation())
  }
}
</script>

<template>
  <div class="tools-shell">
    <SideNav
      :sections="visibleNavSections"
      :collapsed="siderCollapsed"
      :open="siderOpen"
      :active-key="activeKey"
      :light="chatThemeIsLight"
      @toggle-collapse="siderCollapsed = !siderCollapsed"
      @navigate="siderOpen = false"
      @select="onNavSelect"
    />
    <button
      v-if="siderOpen"
      class="tools-mask"
      :class="{ show: siderOpen }"
      type="button"
      aria-label="关闭主导航"
      @click="siderOpen = false"
    ></button>

    <main
      class="tools-main"
      :class="{
        'tools-main--model3d': isModel3dShell,
        'tools-main--thesis': isThesisShell,
        'tools-main--video': isVideoShell,
        'tools-main--doc': isDocToolsShell,
        /* 仅个人中心等长短页切换会抖；画布/绘画等全屏页不能全局预留滚动条槽 */
        'tools-main--scroll-gutter': isUserCenterShell || isNotificationShell,
      }"
    >
      <div class="mobile-bar">
        <button class="icon-btn" type="button" aria-label="菜单" @click="siderOpen = true">
          <Menu :size="20" />
        </button>
        <div class="brand">
          <img :src="sidenavLogo" alt="" />
          Aurora AI
        </div>
        <span v-if="isUserCenterShell || isNotificationShell" class="tools-mobile-title">
          {{ mobileTitle }}
        </span>
        <div class="mobile-notification">
          <NotificationBell />
        </div>
      </div>

      <router-view v-slot="{ Component }">
        <KeepAlive :include="['ECommerceView', 'ImageGenerationView']">
          <component :is="Component" />
        </KeepAlive>
      </router-view>
    </main>
  </div>
</template>

<style scoped>
.tools-shell {
  display: flex;
  height: 100vh;
  height: 100dvh;
  background: var(--c-bg);
}

.tools-main {
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
  overflow-y: auto;
}

/*
 * 只在个人中心 / 通知等「子页内容长短不一」的路由预留滚动条槽。
 * 若挂在全部 .tools-main 上，画布、绘画等一屏页也会空出右侧 ~15px，内容被往里挤。
 */
.tools-main--scroll-gutter {
  scrollbar-gutter: stable;
}

.tools-main--model3d {
  background: #000;
}

/* 论文助手：页面内部自己滚动（左表单固定、右侧主区滚动），外壳不再整体滚动 */
.tools-main--thesis {
  overflow: hidden;
}

.tools-main--video {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.tools-main--video :deep(.smart-video-page) {
  flex: 1;
  min-height: 0;
}

/*
 * 文档处理：整页 iframe 自己滚动。
 * 外壳必须精确锁死高度（含窄屏顶部菜单栏占位），否则 iframe 会顶出外层滚动条。
 */
.tools-main--doc {
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.tools-main--doc :deep(.doc-tools) {
  flex: 1;
  min-height: 0;
  height: auto;
}

/*
 * 窄屏菜单栏：跟随页面滚动吸顶。
 * 放在 .tools-main 内部而不是外面，是为了不改动各栏目页「根节点 height:100%」
 * 的既有假设（生图 / 绘画 / 智能体 / 画布都依赖它）。
 */
.mobile-bar {
  position: sticky;
  top: 0;
  z-index: 30;
}

.tools-mask {
  display: none;
}

.mobile-notification {
  margin-left: auto;
}

@media (max-width: 900px) {
  .tools-mask {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 49;
    border: 0;
    background: rgba(15, 23, 42, 0.42);
  }

  .tools-mobile-title {
    min-width: 0;
    margin-left: auto;
    overflow: hidden;
    color: #64748b;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}
</style>
