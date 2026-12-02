<script setup lang="ts">
/**
 * 超级智能体子页面
 * =================
 *
 * 与绘画页（PaintingView）同样的接入方式：
 * - 顶栏复用全站统一组件 `AppTopBar`（对话专属控件已下沉到对话页工具栏；
 *   保留右上角的升级会员 / 通知 / 帮助 / 设置 / 账号 / 历史），左侧插槽放本页的
 *   「下载客户端 + 全局搜索框」；
 * - 顶栏整页全宽并置顶，页面主体自成一个滚动容器；
 * - 重复度高的区块全部组件化：入口大卡、工具条、分类导航、智能体卡片。
 *
 * 数据来自后端 `modules/agent`（见 `@/api/agent`），公开目录支持匿名浏览：
 * - 官方智能体 = 公开已发布智能体（分页）；
 * - 我创建的 = `mine=true`；
 * - 我收藏的 = `favorite=true`。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import { useAuthStore } from '@/stores/auth'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { useShellTheme } from '@/composables/useShellTheme'
// 深色主题：公共层（原子类）+ 本页自带 class 的覆盖
import '@/assets/css/page-dark.css'
import './agent-dark.css'
import AgentEntryCard from './components/AgentEntryCard.vue'
import AgentResumeCard from './components/AgentResumeCard.vue'
import AgentToolbar from './components/AgentToolbar.vue'
import AgentCategoryNav from './components/AgentCategoryNav.vue'
import AgentCard from './components/AgentCard.vue'
import AgentCreateButton from './components/AgentCreateButton.vue'
import {
  getAgentConversation,
  listAgents,
  listAgentCategories,
  setAgentFavorite,
  listAgentConversations,
} from '@/api/agent'
import {
  clearLastAgentChat,
  readLastAgentChat,
  storeLastAgentChat,
  storeLastAgentConversationId,
  type LastAgentChat,
} from '@/utils/agentNavigation'
import { httpStatusOf } from '@/api/backend'
import type { AgentConversation } from '@/api/agent'
import {
  agentTabs,
  hotSearches,
  toAgentItem,
  toCategoryNav,
  type AgentCategory,
  type AgentItem,
} from './data'

const message = useMessage()
const auth = useAuthStore()

/**
 * 深色主题（极夜）
 * ================
 * 开关在顶栏右上角（AppTopBar 内建，全站共用一个 localStorage 状态）；
 * 这里是纯读端：深色时给根节点挂 `page-dark`，
 * 公共图层见 assets/css/page-dark.css，本页 scoped 类与子组件的覆盖见 ./agent-dark.css。
 */
const { isDark } = useShellTheme()
const router = useRouter()
const { requireLogin } = useLoginGate()
const heroTitle = '超级智能体，创建你的 APP 或助手'
const heroTitleChars = Array.from(heroTitle)

/* ---------------------------- 列表状态 ---------------------------- */

const keyword = ref('')
const activeCategory = ref('all')
const activeTab = ref('official')

const categories = ref<AgentCategory[]>([])
const educationDomainCategoryId = ref<number>()
const agents = ref<AgentItem[]>([])
const loading = ref(false)
const loadingMore = ref(false)
const loadMoreFailed = ref(false)
const failed = ref(false)
const agentTotal = ref(0)
const currentPage = ref(0)
const AGENT_PAGE_SIZE = 24
let listRequestId = 0
const listScrollRef = ref<HTMLElement | null>(null)
const loadMoreSentinel = ref<HTMLElement | null>(null)
let loadMoreObserver: IntersectionObserver | null = null

/** 当前分类的后端 ID（「全部」没有 ID） */
const activeCategoryId = computed(
  () => categories.value.find((category) => category.key === activeCategory.value)?.id,
)

/** 当前 Tab → 列表查询条件 */
const tabQuery = computed(() => {
  if (activeTab.value === 'mine')
    return { mine: true as const, favorite: undefined, sort: 'latest' }
  if (activeTab.value === 'fav') return { mine: undefined, favorite: true as const, sort: 'latest' }
  return { mine: undefined, favorite: undefined, sort: 'score' }
})

async function loadAgents() {
  const requestId = ++listRequestId
  currentPage.value = 0
  agentTotal.value = 0
  loadingMore.value = false
  loadMoreFailed.value = false
  const privateTab = activeTab.value === 'mine' || activeTab.value === 'fav'
  if (!auth.isLoggedIn && privateTab) {
    agents.value = []
    loading.value = false
    failed.value = false
    return
  }
  loading.value = true
  failed.value = false
  try {
    const result = await listAgents({
      page: 0,
      size: AGENT_PAGE_SIZE,
      categoryId: activeCategoryId.value,
      excludeCategoryId: activeTab.value === 'mine' ? undefined : educationDomainCategoryId.value,
      keyword: keyword.value.trim() || undefined,
      mine: tabQuery.value.mine,
      favorite: tabQuery.value.favorite,
      sort: tabQuery.value.sort,
    })
    if (requestId !== listRequestId) return
    agents.value = result.items.map(toAgentItem)
    currentPage.value = result.page
    agentTotal.value = result.total
  } catch {
    if (requestId !== listRequestId) return
    failed.value = true
    agents.value = []
  } finally {
    if (requestId === listRequestId) loading.value = false
  }
}

async function loadMoreAgents() {
  if (loading.value || loadingMore.value || agents.value.length >= agentTotal.value) return
  const requestId = listRequestId
  loadingMore.value = true
  loadMoreFailed.value = false
  try {
    const result = await listAgents({
      page: currentPage.value + 1,
      size: AGENT_PAGE_SIZE,
      categoryId: activeCategoryId.value,
      excludeCategoryId: activeTab.value === 'mine' ? undefined : educationDomainCategoryId.value,
      keyword: keyword.value.trim() || undefined,
      mine: tabQuery.value.mine,
      favorite: tabQuery.value.favorite,
      sort: tabQuery.value.sort,
    })
    if (requestId !== listRequestId) return
    agents.value = [...agents.value, ...result.items.map(toAgentItem)]
    currentPage.value = result.page
    agentTotal.value = result.total
  } catch (error) {
    if (requestId === listRequestId) {
      loadMoreFailed.value = true
      message.error(toUserMessage(error, 'load'))
    }
  } finally {
    if (requestId === listRequestId) loadingMore.value = false
  }
}

function disconnectLoadMoreObserver() {
  loadMoreObserver?.disconnect()
  loadMoreObserver = null
}

function observeLoadMoreSentinel() {
  disconnectLoadMoreObserver()
  const sentinel = loadMoreSentinel.value
  const root = listScrollRef.value
  if (!sentinel || !root) return
  if (!agents.value.length || agents.value.length >= agentTotal.value) return

  // 首屏内容不足一屏时不会产生滚动事件，直接继续补一页，避免用户看到“卡住”。
  if (root.scrollHeight - root.clientHeight <= 360) {
    void loadMoreAgents()
    return
  }
  if (typeof IntersectionObserver === 'undefined') return

  loadMoreObserver = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMoreAgents()
    },
    { root, rootMargin: '240px 0px', threshold: 0 },
  )
  loadMoreObserver.observe(sentinel)
}

/**
 * IntersectionObserver 在某些嵌套滚动/浏览器缩放场景下不会及时回调，
 * 所以滚动容器本身再保留一个接近底部的兜底触发。
 */
function handleListScroll(event: Event) {
  const el = event.currentTarget as HTMLElement | null
  if (!el || el.scrollHeight - el.scrollTop - el.clientHeight > 360) return
  void loadMoreAgents()
}

async function loadCategories() {
  try {
    const result = await listAgentCategories()
    educationDomainCategoryId.value = result.find((item) => item.key === 'ai-education')?.id
    categories.value = toCategoryNav(result.filter((item) => item.key !== 'ai-education'))
    if (!categories.value.some((item) => item.key === activeCategory.value)) {
      activeCategory.value = 'all'
    }
  } catch {
    educationDomainCategoryId.value = undefined
    categories.value = toCategoryNav([])
  }
}

const emptyText = computed(() => {
  if (!auth.bootstrapped) return '正在确认登录状态…'
  if (loading.value) return '正在加载智能体…'
  if (!auth.isLoggedIn && (activeTab.value === 'mine' || activeTab.value === 'fav')) {
    return '登录后查看你的专属智能体'
  }
  if (failed.value) return '智能体接口暂时不可用，请稍后重试'
  if (activeTab.value === 'mine') return '你还没有创建智能体'
  if (activeTab.value === 'fav') return '还没有收藏任何智能体'
  return '没有匹配的智能体，换个关键词试试'
})

/**
 * 首次加载时用卡片形状的骨架占位。
 * 登录态确认（ensurePublicSession）也算在「加载中」里—— 否则那段时间会先闪
 * 一下「正在确认登录状态…」的空态文案，再切回骨架，节奏是断的。
 * 切分类/切 Tab 时旧列表还留着（loadAgents 只在成功后才整体替换），
 * 这时不铺骨架，否则内容区会先塌下去再长回来。
 */
const showSkeletons = computed(
  () => (loading.value || !auth.bootstrapped) && !agents.value.length,
)

/** 「我创建的」空态：与工具条右侧复用同一个创建按钮 */
const showCreateEmpty = computed(
  () =>
    auth.isLoggedIn &&
    activeTab.value === 'mine' &&
    !loading.value &&
    !failed.value &&
    !agents.value.length,
)

interface AgentShortcut {
  label: string
  keyword: string
}

/**
 * 每个领域都可以有自己的快捷入口。入口只负责把意图带入当前目录搜索，
 * 不复制智能体主键；运营在后台改名或下架后，目录仍然以真实数据为准。
 */
const CATEGORY_SHORTCUTS: Record<string, AgentShortcut[]> = {
  'super-ai-education': [
    { label: '批改作业', keyword: '作业批改助手' },
    { label: '生成试题', keyword: '试题生成助手' },
    { label: '设计教案', keyword: '教案设计助手' },
    { label: '学情分析', keyword: '学生行为诊断师' },
  ],
  'ai-commerce': [
    { label: '商品换背景', keyword: '一键商品换背景' },
    { label: '商品换装', keyword: '一键商品换装' },
    { label: '商品抠图', keyword: '电商产品抠图大师' },
    { label: '生成商品主图', keyword: '商品主图' },
  ],
  'graphics-image-processing': [
    { label: '解读图片', keyword: '图像内容解读助手' },
    { label: '解读图表', keyword: '图表解读助手' },
    { label: '视觉创意', keyword: '视觉创意策划助手' },
    { label: '图片编辑方案', keyword: '图片编辑方案助手' },
  ],
  programming: [
    { label: '生成代码', keyword: '代码' },
    { label: '代码审查', keyword: '代码审查' },
    { label: '排查报错', keyword: '报错' },
    { label: '写技术文档', keyword: '技术文档' },
  ],
  'cloud-devops': [
    { label: '部署方案', keyword: '部署' },
    { label: '排查日志', keyword: '日志' },
    { label: 'Docker 配置', keyword: 'Docker' },
    { label: '监控告警', keyword: '监控' },
  ],
  'data-ai': [
    { label: '数据分析', keyword: '数据分析' },
    { label: 'SQL 助手', keyword: 'SQL' },
    { label: '图表解读', keyword: '图表' },
    { label: '生成报告', keyword: '报告' },
  ],
  'business-product': [
    { label: '产品需求', keyword: '产品需求' },
    { label: '市场分析', keyword: '市场分析' },
    { label: '营销文案', keyword: '营销' },
    { label: '会议纪要', keyword: '会议纪要' },
  ],
  'security-quality': [
    { label: '安全审查', keyword: '安全' },
    { label: '测试用例', keyword: '测试' },
    { label: '漏洞分析', keyword: '漏洞' },
    { label: '质量检查', keyword: '质量' },
  ],
  'mobile-game': [
    { label: '游戏策划', keyword: '游戏策划' },
    { label: '关卡设计', keyword: '关卡' },
    { label: '移动端开发', keyword: '移动端' },
    { label: '角色设定', keyword: '角色' },
  ],
  'chinese-agents': [
    { label: '中文写作', keyword: '写作' },
    { label: '翻译润色', keyword: '翻译' },
    { label: '文案优化', keyword: '文案' },
    { label: '总结提炼', keyword: '总结' },
  ],
}

const activeShortcuts = computed(() => {
  const configured = CATEGORY_SHORTCUTS[activeCategory.value]
  if (configured) return configured
  if (activeCategory.value === 'all') {
    return [
      { label: '写作助手', keyword: '写作' },
      { label: '代码助手', keyword: '代码' },
      { label: '数据分析', keyword: '数据分析' },
      { label: '图像处理', keyword: '图像' },
    ]
  }
  const categoryName = categories.value.find((item) => item.key === activeCategory.value)?.name
  return categoryName
    ? [
        { label: `${categoryName}助手`, keyword: categoryName },
        { label: '方案生成', keyword: `${categoryName} 方案` },
        { label: '内容优化', keyword: `${categoryName} 优化` },
        { label: '问题分析', keyword: `${categoryName} 分析` },
      ]
    : []
})

function useCategoryShortcut(searchText: string) {
  activeTab.value = 'official'
  keyword.value = searchText.trim()
}

/* ---------------------------- 交互 ---------------------------- */

function openAgent(agent: AgentItem) {
  void router.push({ name: 'SuperAgentChat', params: { agentId: agent.id } })
}

async function toggleFavorite(agent: AgentItem) {
  if (!requireLogin()) return
  const next = !agent.favorite
  try {
    const result = await setAgentFavorite(agent.agentId, next)
    agent.favorite = result.favorite
    agent.favoriteCount = result.favoriteCount
    message.success(result.favorite ? '已收藏' : '已取消收藏')
    // 「我收藏的」Tab 下取消收藏后需要把该卡片移出列表
    if (activeTab.value === 'fav' && !result.favorite) {
      agents.value = agents.value.filter((item) => item.agentId !== agent.agentId)
    }
  } catch (error) {
    message.error(toUserFacingError(error, '收藏操作失败'))
  }
}

function createAgent() {
  if (!requireLogin()) return
  void router.push({ name: 'SuperAgentCreate' })
}

/* ---------------------------- 历史记录 ---------------------------- */

const historyOpen = ref(false)
const historyLoading = ref(false)
const historyItems = ref<AgentConversation[]>([])

async function openHistory() {
  if (!requireLogin()) return
  historyOpen.value = true
  if (historyLoading.value) return
  historyLoading.value = true
  try {
    // 不传 agentId：拿的是这个用户全部智能体会话，正好对上「继续最近与智能体的对话」
    const result = await listAgentConversations(undefined, 0, 20)
    historyItems.value = result.items
  } catch {
    historyItems.value = []
  } finally {
    historyLoading.value = false
  }
}

function openConversation(item: AgentConversation) {
  if (!item.agentId) return
  // 会话只存 agentId；能在当前列表里找到 sn 就用 sn（聊天接口首选），否则用数字 ID
  const known = agents.value.find((agent) => agent.agentId === item.agentId)
  historyOpen.value = false
  void router.push({
    name: 'SuperAgentChat',
    params: { agentId: known?.id || String(item.agentId) },
    query: { conversation: String(item.id) },
  })
}

function shortTime(text: string): string {
  const date = new Date(text)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/* ---------------------------- 继续上次对话 ---------------------------- */

const resumeChat = ref<LastAgentChat | null>(null)
/** 本机没有记忆时要问一次服务端，这段时间显示骨架，免得先闪「空态」再跳成会话 */
const resumeLoading = ref(true)

function agentOf(agentId: number) {
  return agents.value.find((agent) => agent.agentId === agentId)
}

/**
 * 顶部「继续对话」卡的数据。
 *
 * <p>先看本机记忆（它还记得上次是哪个角色、什么时候），没有再去问服务端最近一条 ——
 * 换浏览器、换设备的人本机是空的，但服务端有历史，不该被当成新用户。</p>
 */
async function loadResumeCard() {
  resumeLoading.value = true
  const userId = auth.user?.id
  if (!userId) {
    resumeChat.value = null
    resumeLoading.value = false
    return
  }

  const remembered = readLastAgentChat(userId)
  if (remembered) {
    // 本机记的那条要确认还在：只有 404 才算真没了，网络抖动不该让记忆丢失
    try {
      const conversation = await getAgentConversation(remembered.conversationId)
      resumeChat.value = { ...remembered, title: conversation.title?.trim() || remembered.title }
      resumeLoading.value = false
      return
    } catch (error) {
      if (httpStatusOf(error) !== 404) {
        resumeChat.value = remembered
        resumeLoading.value = false
        return
      }
      clearLastAgentChat(userId)
    }
  }

  try {
    const result = await listAgentConversations(undefined, 0, 1)
    const latest = result.items[0]
    if (!latest || !latest.agentId) {
      resumeChat.value = null
      return
    }
    const record: LastAgentChat = {
      userId,
      agentId: latest.agentId,
      // 列表里能找到就用 sn（地址看着正常），找不到用数字 id —— 后端两者都认
      agentRef: agentOf(latest.agentId)?.id || String(latest.agentId),
      agentName: agentOf(latest.agentId)?.name || '智能体',
      conversationId: latest.id,
      title: latest.title?.trim() || '未命名对话',
      at: latest.lastMessageAt || latest.updatedAt || '',
    }
    // 顺手补记忆：下次不必再问服务端，也记住了「上次是哪个角色」
    storeLastAgentChat(record)
    storeLastAgentConversationId(userId, latest.agentId, latest.id)
    resumeChat.value = record
  } catch {
    resumeChat.value = null
  } finally {
    resumeLoading.value = false
  }
}

function continueLastChat() {
  const record = resumeChat.value
  if (!record) return
  void router.push({
    name: 'SuperAgentChat',
    params: { agentId: record.agentRef },
    query: { conversation: String(record.conversationId) },
  })
}

/** 第一次使用：直接去超级智能体开第一段对话（它是带工具、真能干活的入口） */
function startFirstChat() {
  if (!requireLogin()) return
  void router.push({ name: 'SuperAgentChat', params: { agentId: 'super-agent' } })
}

/* ---------------------------- 数据加载 ---------------------------- */

let keywordTimer: ReturnType<typeof setTimeout> | undefined

watch([activeTab, activeCategory], () => {
  // 「我创建的」不展示分类导航，切过去时把分类筛选归零，避免带入上一次的条件
  if (activeTab.value === 'mine' && activeCategory.value !== 'all') {
    activeCategory.value = 'all'
    return
  }
  void loadAgents()
})

watch(keyword, () => {
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => {
    void loadAgents()
  }, 300)
})

watch(
  () => [
    agents.value.length,
    agentTotal.value,
    loading.value,
    activeTab.value,
    activeCategory.value,
  ],
  async () => {
    await nextTick()
    observeLoadMoreSentinel()
  },
)

onMounted(async () => {
  try {
    await auth.ensurePublicSession()
    // “全部”列表需要先拿到独立 AI 教育分类 ID，才能在服务端分页时排除它。
    await loadCategories()
    await loadAgents()
  } finally {
    // 即使列表接口失败也要把「继续对话」卡从骨架态里放出来，否则它会一直转
    await loadResumeCard()
  }
})

onBeforeUnmount(disconnectLoadMoreObserver)
</script>

<template>
  <div
    class="agent-page flex flex-col h-full min-h-0 overflow-hidden bg-[#f8fafc] text-[#1e293b] text-[14px] antialiased font-sans select-none"
    :class="{ 'page-dark': isDark }"
  >
    <!-- ============ 顶栏：全站统一实现，搜索框即列表筛选词 ============ -->
    <AppTopBar v-model:search="keyword" />

    <!-- ============ 主内容区（淡青色微弱渐变背景） ============ -->
    <main
      ref="listScrollRef"
      class="agent-content flex-1 overflow-y-auto bg-gradient-to-b from-[#eefbf5]/60 via-[#f8fafc] to-[#f8fafc] pb-10"
      @scroll.passive="handleListScroll"
    >
      <div class="max-w-[1560px] mx-auto px-7">
        <!-- ================= 标题区 ================= -->
        <div class="relative pt-7 pb-6 text-center">
          <button class="hero-history" type="button" @click="openHistory">
            <i class="ri-history-line" aria-hidden="true"></i>
            <span>历史记录</span>
          </button>
          <h1
            class="agent-hero-wave agent-hero-wave--finite mb-2 text-[32px] font-bold tracking-tight text-[#00b96b]"
            :aria-label="heroTitle"
          >
            <span
              v-for="(char, index) in heroTitleChars"
              :key="`${char}-${index}`"
              class="agent-hero-wave__char"
              :style="{ '--char-index': index }"
              aria-hidden="true"
              >{{ char === ' ' ? '\u00a0' : char }}</span
            >
          </h1>
          <p class="text-sm text-gray-500">
            探索各领域的专业智能体，或通过自定义提示词与模型创建你的专属助手。
          </p>
        </div>

        <!-- ================= 顶层双卡片入口：创建 / 继续 ================= -->
        <div
          class="grid grid-cols-1 gap-5 mb-6 md:grid-cols-[minmax(0,1.25fr)_minmax(360px,0.75fr)]"
        >
          <AgentEntryCard
            title="创建智能体"
            desc="适用于轻量灵活、自然语言驱动的场景"
            :features="['自定义提示词', '多模型选择']"
            cta-label="立即创建"
            @cta="createAgent"
          />
          <!-- 原「创建多智能体蜂群」占位（未上线）换成真正可用的入口 -->
          <AgentResumeCard
            :loading="resumeLoading"
            :chat="resumeChat"
            :time-text="resumeChat ? shortTime(resumeChat.at) : ''"
            @continue="continueLastChat"
            @start="startFirstChat"
          />
        </div>

        <!-- ================= 导航栏 + 搜索 + 热门搜索 ================= -->
        <AgentToolbar
          v-model:tab="activeTab"
          v-model:keyword="keyword"
          :tabs="agentTabs"
          :hot="hotSearches"
          :show-create="auth.isLoggedIn && activeTab === 'mine'"
          @create="createAgent"
        />

        <section
          v-if="activeShortcuts.length && activeTab === 'official'"
          class="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-emerald-100 bg-white px-4 py-3"
        >
          <span class="mr-1 text-sm font-medium text-slate-700">快捷入口</span>
          <button
            v-for="item in activeShortcuts"
            :key="item.keyword"
            type="button"
            class="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-sm text-emerald-700 transition hover:border-emerald-300 hover:bg-emerald-100"
            @click="useCategoryShortcut(item.keyword)"
          >
            {{ item.label }}
          </button>
        </section>

        <!-- ================= 主体两栏布局（分类导航 + 卡片网格） ================= -->
        <div class="flex items-start space-x-6">
          <AgentCategoryNav
            v-if="activeTab !== 'mine'"
            :categories="categories"
            :active="activeCategory"
            @select="activeCategory = $event"
          />

          <!-- 右侧卡片网格矩阵（4 列布局）；TransitionGroup 负责切分类/搜索时的重排 -->
          <TransitionGroup
            v-if="agents.length"
            appear
            tag="div"
            name="agent-list"
            class="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <AgentCard
              v-for="(agent, index) in agents"
              :key="agent.agentId"
              :agent="agent"
              :style="{ '--agent-index': Math.min(index, 11) }"
              @open="openAgent"
              @favorite="toggleFavorite"
            />
          </TransitionGroup>

          <!--
            骨架与空态单独一个容器：不进 TransitionGroup 是为了避开 leave 占位——
            否则数据回来时骨架还占着 8 个格子，卡片只能从后面开始，等骨架淡出再整体前移一格。
          -->
          <div v-else class="flex-1 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <!-- 首次加载：卡片形状的骨架，避免内容区先塌下去再长回来 -->
            <div
              v-for="n in showSkeletons ? 8 : 0"
              :key="`agent-skeleton-${n}`"
              class="agent-skeleton"
              :style="{ '--skeleton-index': n - 1 }"
              aria-hidden="true"
            >
              <div class="agent-skeleton__top">
                <span class="agent-skeleton__avatar"></span>
                <span class="agent-skeleton__title"></span>
              </div>
              <span class="agent-skeleton__meta"></span>
              <span class="agent-skeleton__line"></span>
              <span class="agent-skeleton__line agent-skeleton__line--short"></span>
              <div class="agent-skeleton__tags">
                <span class="agent-skeleton__tag"></span>
                <span class="agent-skeleton__tag"></span>
              </div>
            </div>

            <!-- 空态 / 出错 -->
            <div
              v-if="!showSkeletons"
              class="col-span-full bg-white rounded-xl border border-gray-100 py-16 text-center text-sm text-gray-400"
            >
              <p class="app-loading-label" :class="{ 'justify-center': loading }">
                <span
                  v-if="loading"
                  class="app-loading-spinner app-loading-spinner--small"
                  aria-hidden="true"
                ></span>
                {{ emptyText }}
              </p>
              <div v-if="showCreateEmpty" class="mt-5 flex justify-center">
                <AgentCreateButton @click="createAgent" />
              </div>
            </div>
          </div>
        </div>
        <div
          v-if="agents.length && agents.length < agentTotal"
          ref="loadMoreSentinel"
          class="mt-7 flex min-h-10 items-center justify-center text-sm text-gray-400"
          aria-live="polite"
        >
          <span v-if="loadingMore" class="flex items-center gap-2">
            <span class="app-loading-spinner app-loading-spinner--small" aria-hidden="true"></span>
            正在加载更多…
          </span>
          <button
            v-else-if="loadMoreFailed"
            type="button"
            class="rounded-full border border-gray-200 bg-white px-5 py-2 text-sm text-gray-600 transition hover:border-[#00b96b] hover:text-[#00b96b]"
            @click="loadMoreAgents"
          >
            加载失败，点击重试
          </button>
          <span v-else>继续下滑自动加载</span>
        </div>
      </div>
    </main>

    <!-- ================= 历史记录抽屉（继续最近与智能体的对话） ================= -->
    <Teleport to="body">
      <!--
        抽屉是 Teleport 到 body 的，深色标记必须挂在它自己的包装层上：
        根节点上的 page-dark 在这里够不着（没有 .agent-page 祖先）。
      -->
      <div
        v-if="historyOpen"
        class="history-mask"
        :class="{ 'page-dark': isDark }"
        @click.self="historyOpen = false"
      >
        <aside class="history-panel" role="dialog" aria-modal="true" aria-label="历史记录">
          <header class="history-head">
            <div>
              <strong>历史记录</strong>
              <p>继续最近与智能体的对话</p>
            </div>
            <button
              type="button"
              class="history-close"
              aria-label="关闭"
              @click="historyOpen = false"
            >
              <i class="ri-close-line" aria-hidden="true"></i>
            </button>
          </header>

          <div class="history-body">
            <p v-if="historyLoading" class="history-empty">正在加载…</p>
            <template v-else>
              <button
                v-for="item in historyItems"
                :key="item.id"
                type="button"
                class="history-item"
                @click="openConversation(item)"
              >
                <strong>{{ item.title || '未命名对话' }}</strong>
                <span>{{ item.messageCount }} 条消息 · {{ shortTime(item.lastMessageAt) }}</span>
              </button>
              <p v-if="!historyItems.length" class="history-empty">
                还没有对话记录，选择一个智能体开始对话吧
              </p>
            </template>
          </div>
        </aside>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* 隐藏本页所有滚动条（不影响滚动能力） */
.agent-page,
.agent-page * {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.agent-page ::-webkit-scrollbar {
  width: 0;
  height: 0;
  display: none;
}

/* card-hover 用在子组件（AgentCard / AgentEntryCard）里，需要 :deep 穿透 scoped */
.agent-page :deep(.card-hover) {
  transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}
.agent-page :deep(.card-hover:hover) {
  transform: translateY(-2px);
  box-shadow: 0 10px 20px -3px rgba(0, 0, 0, 0.05);
  border-color: #cbd5e1;
}

/* ============ 列表重排：切分类 / 搜索时的进出与位移 ============
 *
 * 切分类时后端返回的是另一批 agentId，v-for 的 key 全变，
 * TransitionGroup 会同时做三件事：旧卡淡出、新卡淡入、保留下来的卡做 FLIP 位移。
 * 去掉 TransitionGroup 就退回「整片瞬间替换」，视觉上像闪了一下。
 */
.agent-list-enter-active {
  /* 错峰 26ms/张，最多算到第 12 张 —— 再多就会让人等最后一张 */
  transition:
    opacity 0.28s ease,
    transform 0.34s cubic-bezier(0.4, 0, 0.2, 1);
  transition-delay: calc(var(--agent-index, 0) * 26ms);
}

.agent-list-leave-active {
  /* 淡出要比进入快得多，否则离场的卡会一直压着后面的卡不让它们归位 */
  transition: opacity 0.16s ease;
}

.agent-list-enter-from {
  opacity: 0;
  transform: translateY(10px) scale(0.985);
}

.agent-list-leave-to {
  opacity: 0;
}

.agent-list-move {
  transition: transform 0.34s cubic-bezier(0.4, 0, 0.2, 1);
}

/* ============ 首次加载骨架 ============ */
.agent-skeleton {
  display: flex;
  min-height: 188px;
  flex-direction: column;
  border: 1px solid #eef1f5;
  border-radius: 12px;
  background: #fff;
  padding: 20px;
}

.agent-skeleton__top {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 14px;
}

.agent-skeleton__avatar {
  width: 40px;
  height: 40px;
  flex: 0 0 auto;
  border-radius: 8px;
}

.agent-skeleton__title {
  width: 58%;
  height: 13px;
  border-radius: 5px;
}

.agent-skeleton__meta {
  width: 42%;
  height: 9px;
  margin-bottom: 13px;
  border-radius: 4px;
}

.agent-skeleton__line {
  width: 100%;
  height: 9px;
  margin-bottom: 7px;
  border-radius: 4px;
}

.agent-skeleton__line--short {
  width: 64%;
}

.agent-skeleton__tags {
  display: flex;
  gap: 6px;
  margin-top: auto;
  padding-top: 12px;
}

.agent-skeleton__tag {
  width: 54px;
  height: 19px;
  border-radius: 4px;
}

.agent-skeleton__avatar,
.agent-skeleton__title,
.agent-skeleton__meta,
.agent-skeleton__line,
.agent-skeleton__tag {
  background: linear-gradient(90deg, #f2f5f9 25%, #e7eef6 37%, #f2f5f9 63%);
  background-size: 400% 100%;
  animation: agent-skeleton-shimmer 1.5s ease-in-out infinite;
  animation-delay: calc(var(--skeleton-index, 0) * 70ms);
}

@keyframes agent-skeleton-shimmer {
  from {
    background-position: 100% 50%;
  }

  to {
    background-position: 0 50%;
  }
}

.agent-hero-wave {
  line-height: 1.35;
  white-space: nowrap;
}

.agent-hero-wave__char {
  display: inline-block;
  transform-origin: 50% 100%;
  animation: agent-title-wave 3.4s ease-in-out 2;
  animation-delay: calc(var(--char-index) * 58ms);
  will-change: transform;
}

/* 字符按索引错峰，整句约 8 秒内播完两轮后停住。 */
.agent-hero-wave--finite .agent-hero-wave__char {
  animation-delay: calc(var(--char-index) * 58ms);
  animation-fill-mode: both;
}

@keyframes agent-title-wave {
  0%,
  25%,
  100% {
    transform: translateY(0);
  }

  8% {
    transform: translateY(-7px);
  }

  14% {
    transform: translateY(1px);
  }

  18% {
    transform: translateY(0);
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-hero-wave__char {
    animation: none;
  }

  .agent-list-enter-active,
  .agent-list-leave-active,
  .agent-list-move {
    transition-duration: 0.01ms;
    transition-delay: 0s;
  }

  .agent-skeleton__avatar,
  .agent-skeleton__title,
  .agent-skeleton__meta,
  .agent-skeleton__line,
  .agent-skeleton__tag {
    animation: none;
  }
}

/* ============ 标题区右上角的「历史记录」入口 ============ */
.hero-history {
  display: inline-flex;
  position: absolute;
  top: 26px;
  right: 0;
  align-items: center;
  gap: 5px;
  padding: 6px 12px;
  border: 1px solid #e5e9f0;
  border-radius: 999px;
  background: #fff;
  color: #64748b;
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.hero-history:hover {
  border-color: #00b96b;
  color: #00b96b;
}

/* ============ 历史记录抽屉 ============ */
.history-mask {
  display: flex;
  position: fixed;
  z-index: 2000;
  inset: 0;
  justify-content: flex-end;
  background: rgba(15, 23, 42, 0.35);
}

.history-panel {
  display: flex;
  width: 380px;
  max-width: 92vw;
  height: 100%;
  flex-direction: column;
  background: #fff;
  box-shadow: -8px 0 24px rgba(15, 23, 42, 0.08);
}

.history-head {
  display: flex;
  flex: 0 0 auto;
  align-items: flex-start;
  justify-content: space-between;
  padding: 18px 18px 14px;
  border-bottom: 1px solid #f1f5f9;
}

.history-head strong {
  color: #0f172a;
  font-size: 15px;
  font-weight: 600;
}

.history-head p {
  margin: 4px 0 0;
  color: #94a3b8;
  font-size: 12px;
}

.history-close {
  display: inline-flex;
  width: 26px;
  height: 26px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  background: #f5f7fa;
  color: #64748b;
  font-size: 14px;
  cursor: pointer;
}

.history-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 10px 12px 16px;
}

.history-item {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease;
}

.history-item:hover {
  background: #f5f9f7;
}

.history-item strong {
  overflow: hidden;
  color: #1e293b;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.history-item span {
  color: #a3aebf;
  font-size: 11px;
}

.history-empty {
  padding: 24px 8px;
  color: #a3aebf;
  font-size: 12px;
  text-align: center;
}
</style>
