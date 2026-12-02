<script setup lang="ts">
/**
 * 全站顶栏（唯一实现）
 * =====================
 *
 * 所有页面的顶部栏都走这一个组件，页面不再各自写外壳 div / 自绘搜索框。
 *
 * 两种形态（`variant`）：
 * - `page`（默认）：56px 高、纯白底、底部 1px 细线、吸顶（sticky）。
 *   「图片生成 / 绘画 / 智能修图 / 论文助手 / AI 教育 / 个人中心 / 消息通知」等业务页用它。
 * - `chat`：不画任何底色与分割线，位置与底色交给对话模块的 `.chat-theme` 决定
 *   （浅色主题下是绝对定位 + 毛玻璃，极夜主题下透明）。
 *
 * 三段结构：[leading 插槽][搜索框] …… [主题切换][actions 插槽][会员][通知][帮助][设置][账号]
 *
 * 搜索框内建全局工具检索（`GlobalSearchBox`）：输入即匹配左侧栏入口，
 * 结果点击 / 回车直达对应页面；页面若需要「输入即筛选」本地内容，
 * 继续用 `v-model:search` 取关键词即可，两者互不干扰。
 *
 * 注意：根节点同时带 `topbar` 与 `app-topbar` 两个类。
 * `topbar` 是对话模块 `new-chat.css` 里的历史类名（极夜/浅色主题覆盖都挂在它上面），
 * 保留它是为了不重写那套主题样式；`app-topbar` 才是本组件的样式入口。
 */
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import AccountHoverCard from './AccountHoverCard.vue'
import GlobalSearchBox from './GlobalSearchBox.vue'
import NotificationBell from './NotificationBell.vue'
import { useLoginGate } from '@/composables/useLoginGate'
import { useShellTheme } from '@/composables/useShellTheme'
import { useAuthStore } from '@/stores/auth'

const props = withDefaults(
  defineProps<{
    /** `page` = 业务页白底顶栏；`chat` = 对话模块（底色/定位交给主题） */
    variant?: 'page' | 'chat'
    /** 是否渲染搜索框 */
    showSearch?: boolean
    searchPlaceholder?: string
    /** 右侧整块（会员 / 通知 / 帮助 / 设置 / 账号） */
    showTopRight?: boolean
    showNotification?: boolean
    showHelp?: boolean
    showSettings?: boolean
    /** 主题切换（极夜 / 浅色）：全站统一放在右侧簇最前，默认开启 */
    showThemeToggle?: boolean
    /** 「升级会员」：会员体系未上线，默认关闭 */
    showVipEntry?: boolean
    showAccount?: boolean
    /** 账号区「历史」悬浮入口：仅对话 / AI 教育需要 */
    showHistoryEntry?: boolean
    historyActive?: boolean
    /** 账号展示名；不传则取当前登录账号 */
    userName?: string
    /** 点击账号头像跳转的目标路由 */
    accountTo?: string
    /** 点击「设置」跳转的目标路由 */
    settingsTo?: string
  }>(),
  {
    variant: 'page',
    showSearch: true,
    searchPlaceholder: '搜索工具，支持拼音 (Ctrl+K)',
    showTopRight: true,
    showNotification: true,
    /**
     * 「帮助」图标：全局隐藏。
     * 帮助中心尚未提供，按钮点下去没有任何反馈（`help` 事件全站无监听），
     * 留在右上角只会让人以为坏了。功能做出来后把默认值改回 true 即可，
     * 只想在个别页面开放就单独传 `:show-help="true"`。
     */
    showHelp: false,
    showSettings: true,
    showThemeToggle: true,
    showVipEntry: false,
    showAccount: true,
    showHistoryEntry: false,
    historyActive: false,
    userName: '',
    accountTo: '/user-center',
    settingsTo: '/user-center/settings',
  },
)

/** 搜索关键词（`v-model:search`） */
const search = defineModel<string>('search', { default: '' })

const emit = defineEmits<{
  /** 搜索框回车 */
  search: []
  logout: []
  history: []
  help: []
  settings: []
}>()

const auth = useAuthStore()
const router = useRouter()
const { requireLogin } = useLoginGate()
const accountCardOpen = ref(false)

/**
 * 主题切换（极夜 / 浅色）
 * 以前只有对话页自己在 #actions 插槽里塞一个，其它页面没有，位置也不统一。
 * 现在由顶栏内建，所有用 AppTopBar 的模块都在右侧簇的第一个位置拿到同一个按钮。
 */
const { isLight, toggleTheme } = useShellTheme()
const themeToggleTitle = computed(() => (isLight.value ? '切换极夜主题' : '切换浅色主题'))

/** 未登录先登录；已登录进入个人中心 */
function openAccount() {
  if (!requireLogin()) return
  if (props.accountTo) void router.push(props.accountTo)
}

/** 悬停卡退出：先清会话，再通知页面做额外清理（如停止对话流）。 */
async function handleLogout() {
  accountCardOpen.value = false
  await auth.logout()
  emit('logout')
  if (router.currentRoute.value.path !== '/') {
    await router.replace('/')
  }
}

/** 账号名一律取真实登录态，不在组件里写死「游客」 */
const displayName = computed(
  () => props.userName || auth.user?.nickname || auth.user?.username || '未登录',
)

function onSearchEnter() {
  emit('search')
}

/** 设置：默认进个人中心的「其他设置」，页面可通过 settingsTo 改目标 */
function openSettings() {
  emit('settings')
  if (props.settingsTo) void router.push(props.settingsTo)
}
</script>

<template>
  <header
    class="topbar app-topbar"
    :class="[`app-topbar--${variant}`, { 'app-topbar--page-dark': variant === 'page' && !isLight }]"
  >
    <!-- 页面自定义的左侧前置动作（如对话页「展开对话记录」） -->
    <slot name="leading" />

    <GlobalSearchBox
      v-if="showSearch"
      v-model="search"
      :placeholder="searchPlaceholder"
      @search="onSearchEnter"
    />

    <div v-if="showTopRight" class="app-topbar__right">
      <!-- 主题切换：全站同一个位置（通知/帮助/设置/账号之前的第一个图标） -->
      <button
        v-if="showThemeToggle"
        class="app-topbar__theme"
        type="button"
        :title="themeToggleTitle"
        :aria-label="themeToggleTitle"
        :aria-pressed="isLight"
        @click="toggleTheme"
      >
        <i :class="isLight ? 'ri-moon-line' : 'ri-sun-line'" aria-hidden="true" />
      </button>
      <!-- 页面自定义操作（如对话页其它工具），插在通知/账号前 -->
      <slot name="actions" />
      <span v-if="showVipEntry" class="vip-pill"><i class="ri-vip-crown-line"></i>升级会员</span>
      <NotificationBell v-if="showNotification" />
      <button v-if="showHelp" class="icon-btn" type="button" title="帮助" @click="emit('help')">
        <i class="ri-question-line"></i>
      </button>
      <button v-if="showSettings" class="icon-btn" type="button" title="设置" @click="openSettings">
        <i class="ri-settings-3-line"></i>
      </button>
      <div
        v-if="showAccount"
        class="user-cluster"
        :class="{ 'account-card-open': accountCardOpen }"
      >
        <AccountHoverCard
          v-model:open="accountCardOpen"
          :display-name="displayName"
          :username="auth.user?.username"
          :avatar-url="auth.user?.avatarUrl"
          :account-id="auth.user?.id"
          @open-account="openAccount"
          @logout="handleLogout"
        />
        <button
          v-if="showHistoryEntry"
          class="history-entry"
          type="button"
          title="历史记录"
          :class="{ active: historyActive }"
          @click="emit('history')"
        >
          <i class="ri-history-line"></i>
          <span>历史</span>
        </button>
      </div>
    </div>

    <!-- 页面自定义内容（最右，一般不用） -->
    <slot name="right" />
  </header>
</template>

<style scoped>
/* ── 骨架（两种形态共用） ───────────────────────── */
.app-topbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
  min-width: 0;
}

/*
 * 业务页形态：白底 + 细线 + 吸顶。
 *
 * 这里顺带把对话模块那几个全局类（.icon-btn / .user-entry / .vip-pill）依赖的
 * 语义变量补齐成浅色页面的一套值 —— 否则它们在非 .chat-theme 容器里取不到
 * --ink-2 / --hover，颜色会退化成继承色，各页看起来深浅不一。
 */
.app-topbar--page {
  --ink: #0f172a;
  --ink-2: #475569;
  --ink-3: #94a3b8;
  --line: #eef0f4;
  --hover: #f1f5f9;
  --blue: #2563eb;
  --blue-hover: #1d4ed8;
  /* 账号区「历史」悬浮胶囊的底色（对话模块里由 .chat-theme 提供） */
  --history-entry-bg: #f0fdfa;

  height: 56px;
  padding: 0 24px;
  background: var(--topbar-bg, #fff);
  border-bottom: 1px solid var(--line);
  position: sticky;
  top: 0;
  z-index: 50;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease;
}

/*
 * 业务页顶栏的深色态（极夜）
 * ==========================
 * 主题切换按钮按下后，顶栏要跟着一起变，不能只有侧栏变深、顶栏还是白的。
 * 这里直接把上面那组语义变量整体换成深色值，子元素（搜索框 / 图标按钮 / 通知面板 /
 * 账号悬浮卡）读的都是同一批变量，所以一次替换就全跟着变，不用逐个组件改。
 *
 * 底色取 `--sider-bg`（侧栏深色底 #131825），让顶栏和侧栏连成一块，不像两个色块拼接。
 * 面板类变量（--panel-*）也一并给出：搜索下拉、通知面板、账号悬浮卡都在顶栏内部，
 * 否则它们会在深色顶栏上弹出一块白色面板。
 */
.app-topbar--page-dark {
  --ink: #e8eef8;
  --ink-2: rgba(255, 255, 255, 0.62);
  --ink-3: rgba(255, 255, 255, 0.42);
  --line: rgba(255, 255, 255, 0.09);
  --hover: rgba(255, 255, 255, 0.07);
  --blue: #60a5fa;
  --blue-hover: #93c5fd;
  --surface: rgba(255, 255, 255, 0.05);
  --surface-solid: #171d2b;
  --panel-bg: #171d2b;
  --panel-border: rgba(255, 255, 255, 0.1);
  --panel-shadow: 0 18px 44px rgb(0 0 0 / 0.55);
  --main-bg: #131825;
  --history-entry-bg: rgba(45, 212, 191, 0.12);
  /* 搜索框（GlobalSearchBox 读这几个变量，浅色值由它自己兜底） */
  --gsearch-bg: rgba(255, 255, 255, 0.06);
  --gsearch-bg-focus: rgba(255, 255, 255, 0.1);
  --gsearch-ink: #e2e8f0;
  --gsearch-placeholder: rgba(255, 255, 255, 0.42);
  --gsearch-icon: rgba(255, 255, 255, 0.42);
  --gsearch-focus-border: rgba(96, 165, 250, 0.55);
  --gsearch-focus-ring: rgb(96 165 250 / 0.18);
  --gsearch-kbd-bg: rgba(255, 255, 255, 0.06);
  --gsearch-kbd-border: rgba(255, 255, 255, 0.12);

  background: var(--sider-bg, #131825);
}

/*
 * 图标按钮在深色顶栏上要换色：shell.css 里 .icon-btn 是写死的 #5c6370 +
 * 黑色 4.5% 悬停底，深色底上会糊成一片。
 * 顶栏内自己渲染的帮助 / 设置按钮直接命中；通知铃铛在子组件里，用 :deep 穿透。
 */
.app-topbar--page-dark .icon-btn,
.app-topbar--page-dark :deep(.icon-btn) {
  color: rgba(255, 255, 255, 0.62);
}

.app-topbar--page-dark .icon-btn:hover,
.app-topbar--page-dark :deep(.icon-btn:hover) {
  background: rgba(255, 255, 255, 0.07);
  color: #fff;
}

/* 账号区的昵称文字 */
.app-topbar--page-dark :deep(.user-entry .uname) {
  color: rgba(255, 255, 255, 0.68);
}

.app-topbar--page-dark :deep(.user-entry:hover) {
  background: rgba(255, 255, 255, 0.07);
}

/* ── 右侧簇 ──────────────────────────────────── */
.app-topbar__right {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  flex-shrink: 0;
}

.user-cluster.account-card-open .history-entry {
  opacity: 0;
  pointer-events: none;
}

/*
 * 主题切换
 * 两种形态都取当前容器里已有的语义变量：
 * - 业务页（.app-topbar--page）上面已经补齐了 --ink-2 / --line / --hover / --blue；
 * - 对话页（.app-topbar--chat）由 .chat-theme 提供 --surface / --line / --neon 等。
 * 取不到时给浅色兜底值，避免颜色退化成继承色。
 */
.app-topbar__theme {
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  border-radius: 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 17px;
  color: var(--ink-2, #475569);
  background: var(--surface, #fff);
  border: 1px solid var(--line, #eef0f4);
  cursor: pointer;
  transition:
    color 0.15s,
    background 0.15s,
    border-color 0.15s;
}

.app-topbar__theme:hover {
  color: var(--neon, var(--blue, #2563eb));
  background: var(--hover, #f1f5f9);
  border-color: color-mix(in srgb, var(--neon, var(--blue, #2563eb)) 35%, transparent);
}

.app-topbar__theme:focus-visible {
  outline: 2px solid var(--blue, #2563eb);
  outline-offset: 2px;
}

.history-entry {
  transition: opacity 0.12s ease;
}

/*
 * 窄屏：业务页顶栏整体收起。
 * 与对话模块既有断点一致（new-chat.css: @media 900px 下 .topbar 隐藏），
 * 此时由 ToolsShell 的 mobile-bar 负责菜单与通知，避免出现两条顶栏。
 */
@media (max-width: 900px) {
  .app-topbar--page {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .history-entry {
    transition: none;
  }
}
</style>
