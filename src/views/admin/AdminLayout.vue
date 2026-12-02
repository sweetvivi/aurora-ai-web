<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Bell,
  ChatDotRound,
  ChatLineSquare,
  Connection,
  Cpu,
  Expand,
  Fold,
  MagicStick,
  Monitor,
  Odometer,
  Picture,
  Postcard,
  PictureFilled,
  Service,
  SwitchButton,
  Tickets,
  User,
} from '@element-plus/icons-vue'
import { clearAdminSession } from '@/api/admin'

const router = useRouter()
const route = useRoute()
const isCollapsed = ref(false)
const isMobileNav = ref(false)
let mobileNavQuery: MediaQueryList | null = null

interface SubMenu {
  key: string
  label: string
  route: string
}

interface MenuGroup {
  key: string
  label: string
  icon: Component
  route?: string
  children?: SubMenu[]
}

const menus: MenuGroup[] = [
  { key: 'dashboard', label: '数据概览', icon: Odometer, route: '/admin' },
  { key: 'users', label: '用户管理', icon: User, route: '/admin/users' },
  { key: 'navigation', label: '前台页面', icon: Monitor, route: '/admin/navigation' },
  { key: 'branding', label: '站点 Logo', icon: PictureFilled, route: '/admin/branding' },
  {
    key: 'providers',
    label: '供应商管理',
    icon: Connection,
    children: [
      { key: 'providers-language', label: '语言模型供应商', route: '/admin/providers/language' },
      { key: 'providers-image', label: '绘画模型供应商', route: '/admin/providers/image' },
      { key: 'providers-video', label: '视频模型供应商', route: '/admin/providers/video' },
      { key: 'providers-audio', label: '语音模型供应商', route: '/admin/providers/audio' },
    ],
  },
  {
    key: 'models',
    label: '模型管理',
    icon: Cpu,
    children: [
      { key: 'models-list', label: '模型列表', route: '/admin/models' },
      { key: 'models-brands', label: '模型厂商', route: '/admin/model-brands' },
      { key: 'models-fallbacks', label: '模型降级', route: '/admin/model-fallbacks' },
      { key: 'module-chat-models', label: '模块默认模型', route: '/admin/module-chat-models' },
    ],
  },
  {
    /*
     * 「智能体」这条线不是只有一个列表页：超级智能体、AI 教育、电商工具、绘画工具
     * 管的是同一条业务（智能体能干什么），只是分成了不同的数据面。放在一个折叠组里，
     * 侧栏少占 3 行，也让人一眼看出它们是一类东西。
     */
    key: 'agent-platform',
    label: '智能体管理',
    icon: MagicStick,
    children: [
      { key: 'agents', label: '超级智能体', route: '/admin/agents' },
      { key: 'education-agents', label: 'AI 教育', route: '/admin/education-agents' },
      { key: 'commerce', label: '电商工具', route: '/admin/commerce' },
      { key: 'painting-tools', label: '绘画工具', route: '/admin/painting-tools' },
    ],
  },
  { key: 'banners', label: '顶部 Banner', icon: Postcard, route: '/admin/banners' },
  { key: 'notifications', label: '消息通知', icon: Bell, route: '/admin/notifications' },
  {
    /* 前台「意见反馈」的收件箱：与消息通知分开，一个是发出去的内容，一个是收进来的。 */
    key: 'feedback',
    label: '意见反馈',
    icon: ChatLineSquare,
    route: '/admin/feedback',
  },
  {
    key: 'support',
    label: '站内客服',
    icon: Service,
    children: [
      { key: 'support-config', label: '客服机器人', route: '/admin/support' },
      { key: 'support-knowledge', label: '知识库', route: '/admin/support/knowledge' },
      { key: 'support-live', label: '人工客服', route: '/admin/support/live' },
      { key: 'support-conversations', label: '客服会话', route: '/admin/support/conversations' },
      { key: 'support-handoffs', label: '转人工工单（历史）', route: '/admin/support/handoffs' },
    ],
  },
  { key: 'conversations', label: '对话管理', icon: ChatDotRound, route: '/admin/conversations' },
  { key: 'tasks', label: '生图任务', icon: Picture, route: '/admin/tasks' },
  {
    /*
     * 运维入口：访问日志 + 审计日志。放最后一行——它是排查时才进的页面，
     * 不该跟前台运营动线抢位置，但也不能藏进折叠组（出事时第一反应要能找到）。
     */
    key: 'logs',
    label: '运行日志',
    icon: Tickets,
    route: '/admin/logs',
  },
]

/** 当前命中的菜单 key（含二级项）；未命中时回落到数据概览 */
const activeKey = computed(() => {
  const path = route.path
  for (const menu of menus) {
    if (menu.route === path) return menu.key
    const hit = menu.children?.find((child) => child.route === path)
    if (hit) return hit.key
  }
  return 'dashboard'
})

/** 当前命中的二级项所属分组，用于自动展开 */
const activeGroupKey = computed(
  () => menus.find((menu) => menu.children?.some((child) => child.route === route.path))?.key ?? '',
)

const expandedKeys = ref<string[]>(activeGroupKey.value ? [activeGroupKey.value] : [])

watch(activeGroupKey, (key) => {
  if (key && !expandedKeys.value.includes(key)) expandedKeys.value = [...expandedKeys.value, key]
})

function isExpanded(key: string) {
  return expandedKeys.value.includes(key)
}

function toggleGroup(key: string) {
  expandedKeys.value = isExpanded(key)
    ? expandedKeys.value.filter((item) => item !== key)
    : [...expandedKeys.value, key]
}

function go(path: string) {
  router.push(path)
}

/** 展开态点击分组 → 折叠/展开；收起态点击分组 → 直接进入第一个子栏位 */
function openGroupOrFirst(menu: MenuGroup) {
  if (!isCollapsed.value && !isMobileNav.value) {
    toggleGroup(menu.key)
    return
  }
  const first = menu.children?.[0]
  if (first) go(first.route)
}

function logout() {
  clearAdminSession()
  router.replace('/admin/login')
}

function syncMobileNav(event?: MediaQueryListEvent) {
  isMobileNav.value = event?.matches ?? mobileNavQuery?.matches ?? false
}

onMounted(() => {
  mobileNavQuery = window.matchMedia('(max-width: 760px)')
  syncMobileNav()
  mobileNavQuery.addEventListener('change', syncMobileNav)
})

onBeforeUnmount(() => {
  mobileNavQuery?.removeEventListener('change', syncMobileNav)
})
</script>

<template>
  <div class="admin-shell">
    <aside class="admin-sider" :class="{ 'is-collapsed': isCollapsed }">
      <div class="admin-sider__brand">{{ isCollapsed ? 'A' : 'Aurora AI 管理端' }}</div>
      <nav class="admin-sider__nav">
        <template v-for="menu in menus" :key="menu.key">
          <!-- 有子栏位的分组：可展开 -->
          <template v-if="menu.children">
            <button
              type="button"
              class="admin-sider__item"
              :class="{ 'is-active': activeGroupKey === menu.key && (isCollapsed || isMobileNav) }"
              :title="menu.label"
              @click="openGroupOrFirst(menu)"
            >
              <el-icon><component :is="menu.icon" /></el-icon>
              <span v-if="!isCollapsed" class="admin-sider__label">{{ menu.label }}</span>
              <span
                v-if="!isCollapsed"
                class="admin-sider__caret"
                :class="{ 'is-open': isExpanded(menu.key) }"
              >
                ▾
              </span>
            </button>
            <div v-if="!isCollapsed && isExpanded(menu.key)" class="admin-sider__subnav">
              <button
                v-for="child in menu.children"
                :key="child.key"
                type="button"
                class="admin-sider__subitem"
                :class="{ 'is-active': activeKey === child.key }"
                @click="go(child.route)"
              >
                <span class="admin-sider__dot" />
                <span>{{ child.label }}</span>
              </button>
            </div>
          </template>

          <!-- 普通单项 -->
          <button
            v-else
            type="button"
            class="admin-sider__item"
            :class="{ 'is-active': activeKey === menu.key }"
            :title="menu.label"
            @click="go(menu.route as string)"
          >
            <el-icon><component :is="menu.icon" /></el-icon>
            <span v-if="!isCollapsed">{{ menu.label }}</span>
          </button>
        </template>
      </nav>
      <button type="button" class="admin-sider__collapse" @click="isCollapsed = !isCollapsed">
        <el-icon><component :is="isCollapsed ? Expand : Fold" /></el-icon>
        <span v-if="!isCollapsed">收起侧边栏</span>
      </button>
      <button type="button" class="admin-sider__logout" @click="logout">
        <el-icon><SwitchButton /></el-icon>
        <span v-if="!isCollapsed">退出登录</span>
      </button>
    </aside>

    <main class="admin-main">
      <router-view />
    </main>
  </div>
</template>

<style scoped>
.admin-shell {
  display: flex;
  height: 100vh;
  background: #f5f7fa;
}

.admin-sider {
  display: flex;
  flex-direction: column;
  width: 208px;
  background: #101828;
  color: #cbd5e1;
  transition: width 0.2s ease;
}

.admin-sider.is-collapsed {
  width: 64px;
}

.admin-sider__brand {
  height: 60px;
  display: flex;
  align-items: center;
  padding: 0 20px;
  white-space: nowrap;
  overflow: hidden;
  color: #fff;
  font-weight: 700;
  font-size: 15px;
}

.admin-sider__nav {
  flex: 1;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  overflow-y: auto;
}

.admin-sider__item,
.admin-sider__logout,
.admin-sider__collapse {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 10px 14px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #cbd5e1;
  font-size: 14px;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-align: left;
}

.admin-sider__label {
  flex: 1;
}

.admin-sider__caret {
  font-size: 12px;
  transition: transform 0.18s ease;
}

.admin-sider__caret.is-open {
  transform: rotate(180deg);
}

.admin-sider__item:hover,
.admin-sider__logout:hover,
.admin-sider__collapse:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}

.admin-sider__item.is-active {
  background: #2563eb;
  color: #fff;
}

.admin-sider__subnav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 2px 0 6px 0;
}

.admin-sider__subitem {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px 14px 8px 30px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: #94a3b8;
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  white-space: nowrap;
}

.admin-sider__subitem:hover {
  background: rgba(255, 255, 255, 0.08);
  color: #fff;
}

.admin-sider__subitem.is-active {
  background: rgba(37, 99, 235, 0.22);
  color: #fff;
}

.admin-sider__dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.7;
  flex: none;
}

.admin-sider__subitem.is-active .admin-sider__dot {
  opacity: 1;
}

.admin-sider__collapse {
  margin: 8px 8px 0;
  color: #64748b;
  font-size: 13px;
}

.admin-sider__logout {
  margin: 4px 8px 8px;
  color: #94a3b8;
}

.admin-main {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
}

@media (max-width: 760px) {
  .admin-shell {
    height: 100dvh;
    flex-direction: column;
  }

  .admin-sider {
    order: 2;
    width: 100%;
    height: 64px;
    flex: none;
    border-top: 1px solid rgba(255, 255, 255, 0.08);
  }

  .admin-sider__brand,
  .admin-sider__collapse,
  .admin-sider__logout,
  .admin-sider__subnav,
  .admin-sider__caret {
    display: none;
  }

  .admin-sider__nav {
    flex-direction: row;
    gap: 2px;
    padding: 4px;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
  }

  .admin-sider__nav::-webkit-scrollbar {
    display: none;
  }

  .admin-sider__item {
    width: 60px;
    min-width: 60px;
    height: 56px;
    padding: 5px 2px;
    flex-direction: column;
    justify-content: center;
    gap: 3px;
    border-radius: 7px;
    font-size: 10px;
    text-align: center;
  }

  .admin-sider__label {
    width: 100%;
    overflow: hidden;
    font-size: 10px;
    line-height: 1.2;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .admin-main {
    order: 1;
    width: 100%;
    flex: 1;
    overflow-y: auto;
  }
}
</style>
