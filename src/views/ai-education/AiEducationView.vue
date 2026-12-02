<script setup lang="ts">
/**
 * AI 教育工作台。
 *
 * 这是一个独立领域入口，使用 ai-education 目录并提供教育任务所需的专用参数面板。
 * 首页展示图片是站点级配置，与具体智能体记录保持独立。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMessage } from '@/composables/useMessage'
import { useAuthStore } from '@/stores/auth'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import AgentCard from '@/views/agent/components/AgentCard.vue'
import { getAgent, listAgents, listAgentCategories } from '@/api/agent'
import { fetchEducationAppearance } from '@/api/education'
import { toUserMessage } from '@/utils/backendError'
import { toAgentItem, type AgentItem } from '@/views/agent/data'

interface EducationShortcut {
  label: string
  keyword: string
}

const router = useRouter()
const message = useMessage()
const auth = useAuthStore()
const DEFAULT_HERO_IMAGE_URL = '/ai-education/default-assistant.png'

/**
 * 页面微动效总开关（局部光斑 / 入场错峰 / 输入框流光描边）。
 *
 * 三件事共同解决「白底太平、页面没气口」：光只在 hero 区域内发光，动只在首屏与聚焦时
 * 出现，都不碰上传插画的边缘——插画是站点配置的位图，任何铺满全屏的背景都会被它的
 * 直角切断（这也正是Aurora背景下线的原因）。
 *
 * 觉得闪、或想退回最朴素的静态页，把这里改成 false 即可，三处一起停。
 */
const SHOW_EDU_MOTION = true

const shortcuts: EducationShortcut[] = [
  { label: '批改作文', keyword: '作业批改助手' },
  { label: '生成试题', keyword: '试题生成助手' },
  { label: '设计教案', keyword: '教案设计助手' },
  { label: '学情分析', keyword: '学生行为诊断师' },
]
const activeShortcutIndex = ref(0)
let shortcutTimer: ReturnType<typeof setInterval> | undefined

const subcategories = [
  { key: 'all', label: '全部', value: '' },
  { key: 'exam', label: '升学备考', value: '升学备考' },
  { key: 'learning', label: '学习辅导', value: '学习辅导' },
  { key: 'family', label: '家庭教育', value: '家庭教育' },
  { key: 'teacher', label: '教师工具', value: '教师工具' },
  { key: 'quality', label: '素质教育', value: '素质教育' },
  { key: 'language', label: '语言学习', value: '语言学习' },
]

const keyword = ref('')
const draft = ref('')
const activeSubcategory = ref('all')
const expandedSubcategory = ref('all')
const agents = ref<AgentItem[]>([])
const loading = ref(false)
const loadingMore = ref(false)
const failed = ref(false)
const total = ref(0)
const page = ref(0)
const categoryId = ref<number | undefined>()
const configuredHeroImageUrl = ref('')
const catalogCollapsed = ref(false)
const heroImageUrl = computed(() => configuredHeroImageUrl.value || DEFAULT_HERO_IMAGE_URL)
const listRoot = ref<HTMLElement | null>(null)
const sentinel = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
let requestId = 0
let keywordTimer: ReturnType<typeof setTimeout> | undefined

const activeChildClassify = computed(
  () => subcategories.find((item) => item.key === activeSubcategory.value)?.value ?? '',
)

const visibleAgents = computed(() => {
  const query = keyword.value.trim().toLowerCase()
  return agents.value.filter((agent) => {
    const text = `${agent.name} ${agent.desc} ${agent.tags.join(' ')}`.toLowerCase()
    const matchesQuery = !query || text.includes(query)
    const matchesSubcategory =
      !activeChildClassify.value || agent.childCategory === activeChildClassify.value
    return matchesQuery && matchesSubcategory
  })
})

function requireLogin(): boolean {
  if (auth.isLoggedIn) return true
  void router.push({ name: 'Login', query: { redirect: router.currentRoute.value.fullPath } })
  return false
}

async function loadAgents(reset = true) {
  const currentRequest = ++requestId
  if (reset) {
    page.value = 0
    total.value = 0
    agents.value = []
    failed.value = false
    loading.value = true
  } else {
    loadingMore.value = true
  }

  try {
    const result = await listAgents({
      page: reset ? 0 : page.value + 1,
      // AI 教育目录目前只有几十个条目，一次取完比依赖滚动容器触发观察器更稳定。
      size: 60,
      categoryId: categoryId.value,
      childClassify: activeChildClassify.value || undefined,
      keyword: keyword.value.trim() || undefined,
      sort: 'score',
    })
    if (currentRequest !== requestId) return
    const items = result.items.map(toAgentItem)
    agents.value = reset ? items : [...agents.value, ...items]
    page.value = result.page
    total.value = result.total
  } catch (error) {
    if (currentRequest !== requestId) return
    if (reset) failed.value = true
    message.error(toUserMessage(error, 'load'))
  } finally {
    if (currentRequest !== requestId) return
    loading.value = false
    loadingMore.value = false
    await nextTick()
    observeMore()
  }
}

async function loadMore() {
  if (loading.value || loadingMore.value || agents.value.length >= total.value) return
  await loadAgents(false)
}

function observeMore() {
  observer?.disconnect()
  observer = null
  if (!sentinel.value || !listRoot.value || agents.value.length >= total.value) return
  if (typeof IntersectionObserver === 'undefined') return
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void loadMore()
    },
    { root: listRoot.value, rootMargin: '300px 0px', threshold: 0 },
  )
  observer.observe(sentinel.value)
}

function handleScroll(event: Event) {
  const el = event.currentTarget as HTMLElement
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 360) void loadMore()
}

function openAgent(agent: AgentItem) {
  void router.push({ name: 'AiEducationAgentChat', params: { agentId: agent.id } })
}

function openHistory() {
  if (!requireLogin()) return
  void router.push({ name: 'AiEducationHistory' })
}

function selectSubcategory(key: string) {
  activeSubcategory.value = key
  expandedSubcategory.value = key
}

function toggleSubcategory(key: string) {
  if (activeSubcategory.value !== key) {
    selectSubcategory(key)
    return
  }
  expandedSubcategory.value = expandedSubcategory.value === key ? '' : key
}

async function submitTask() {
  const text = draft.value.trim()
  if (!text || !requireLogin()) return
  // 快捷入口不应受当前分类、搜索关键词或首屏分页影响；必要时按稳定 sn 精确读取。
  let target = agents.value.find((agent) => agent.sn === 'education-learning-assistant')
  if (!target) {
    // 曾经这里用 listAgents({ keyword: 'education-learning-assistant' }) 兜底，但后端
    // keyword 只匹配名称/简介/分类，不匹配 sn，那条兜底永远返回空：列表没加载出来时
    // 用户看到的是「暂未配置，请刷新重试」，而刷新并不解决问题。改成按 sn 直取。
    try {
      target = toAgentItem(await getAgent('education-learning-assistant'))
    } catch {
      target = undefined
    }
  }
  if (!target) {
    message.warning('小小学习助手暂时加载不出来，请检查网络后重试')
    return
  }
  void router.push({
    name: 'AiEducationAgentChat',
    params: { agentId: target.id },
    query: { q: text },
  })
}

async function loadAppearance() {
  try {
    const appearance = await fetchEducationAppearance()
    configuredHeroImageUrl.value = appearance.heroImageUrl ?? ''
  } catch {
    // 展示图加载失败不影响教育智能体的核心流程。
    configuredHeroImageUrl.value = ''
  }
}

watch(keyword, () => {
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => void loadAgents(), 260)
})

watch(activeSubcategory, () => void loadAgents())

onMounted(async () => {
  shortcutTimer = setInterval(() => {
    activeShortcutIndex.value = (activeShortcutIndex.value + 1) % shortcuts.length
  }, 1800)
  void loadAppearance()
  await auth.ensurePublicSession()
  try {
    const categories = await listAgentCategories()
    categoryId.value = categories.find((item) => item.key === 'ai-education')?.id
    if (categoryId.value == null) {
      throw new Error('AI 教育分类尚未配置')
    }
    await loadAgents()
  } catch (error) {
    failed.value = true
    message.error(toUserMessage(error, 'load'))
  }
})

onBeforeUnmount(() => {
  observer?.disconnect()
  if (keywordTimer) clearTimeout(keywordTimer)
  if (shortcutTimer) clearInterval(shortcutTimer)
})
</script>

<template>
  <div
    class="relative isolate flex h-full min-h-0 flex-col overflow-hidden bg-white text-[#1e293b]"
    :class="{ 'education-motion': SHOW_EDU_MOTION }"
  >
    <AppTopBar v-model:search="keyword" :show-history-entry="true" @history="openHistory" />

    <main ref="listRoot" class="min-h-0 flex-1 overflow-y-auto" @scroll.passive="handleScroll">
      <div class="education-page-shell min-h-full pb-12">
        <div
          class="education-workspace min-h-full"
          :class="{ 'education-workspace--collapsed': catalogCollapsed }"
        >
          <aside class="education-catalog hidden min-h-0 lg:block">
            <div
              class="education-catalog__panel sticky top-4 max-h-[calc(100vh-96px)] overflow-hidden bg-white"
            >
              <div class="border-b border-slate-100 px-2 py-4">
                <div class="flex items-center gap-2 text-sm font-semibold text-slate-800">
                  <i class="ri-graduation-cap-line text-blue-600"></i>
                  AI 教育平台
                </div>
                <div class="relative mt-3">
                  <i
                    class="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"
                  ></i>
                  <input
                    v-model="keyword"
                    type="search"
                    class="w-full rounded-lg border border-slate-200 py-2 pl-8 pr-3 text-xs outline-none transition focus:border-blue-400"
                    placeholder="搜索教育智能体"
                  />
                </div>
              </div>
              <nav
                class="education-catalog-scroll max-h-[calc(100vh-210px)] overflow-y-auto py-3"
                aria-label="教育主分类"
              >
                <div v-for="item in subcategories" :key="item.key" class="education-menu-group">
                  <button
                    type="button"
                    class="education-menu-trigger"
                    :class="{ 'education-menu-trigger--active': activeSubcategory === item.key }"
                    :aria-expanded="expandedSubcategory === item.key"
                    :aria-controls="`education-menu-${item.key}`"
                    @click="toggleSubcategory(item.key)"
                  >
                    <span class="flex min-w-0 items-center gap-2.5">
                      <i
                        :class="item.key === 'all' ? 'ri-stack-line' : 'ri-book-2-line'"
                        class="text-[15px] text-slate-400"
                      ></i>
                      <span class="truncate">{{ item.label }}</span>
                    </span>
                    <i
                      class="ri-arrow-down-s-line education-menu-trigger__arrow"
                      :class="{
                        'education-menu-trigger__arrow--open': expandedSubcategory === item.key,
                      }"
                    ></i>
                  </button>

                  <Transition name="education-menu">
                    <div
                      v-if="expandedSubcategory === item.key"
                      :id="`education-menu-${item.key}`"
                      class="education-menu-children"
                    >
                      <p v-if="loading && !agents.length" class="education-menu-status">
                        正在加载…
                      </p>
                      <template v-else>
                        <button
                          v-for="agent in visibleAgents"
                          :key="agent.agentId"
                          type="button"
                          class="education-menu-agent"
                          :title="agent.name"
                          @click="openAgent(agent)"
                        >
                          <span class="education-menu-agent__avatar" :class="agent.avatarClass">
                            <img
                              v-if="agent.avatarKind === 'image'"
                              :src="agent.avatar"
                              :alt="agent.name"
                            />
                            <i v-else-if="agent.avatarKind === 'icon'" :class="agent.avatar"></i>
                            <template v-else>{{ agent.avatar }}</template>
                          </span>
                          <span class="truncate">{{ agent.name }}</span>
                        </button>
                      </template>
                      <p v-if="!loading && !visibleAgents.length" class="education-menu-status">
                        暂无匹配智能体
                      </p>
                    </div>
                  </Transition>
                </div>
              </nav>
            </div>
            <button
              type="button"
              class="education-catalog-toggle"
              :aria-label="catalogCollapsed ? '展开 AI 教育侧边栏' : '收起 AI 教育侧边栏'"
              :title="catalogCollapsed ? '展开侧边栏' : '收起侧边栏'"
              :aria-expanded="!catalogCollapsed"
              @click="catalogCollapsed = !catalogCollapsed"
            >
              <i
                :class="catalogCollapsed ? 'ri-arrow-right-s-line' : 'ri-arrow-left-s-line'"
              ></i>
            </button>
          </aside>

          <div class="education-content min-w-0">
            <section class="education-hero relative py-10 text-center">
              <!-- 局部光斑：只在 hero 区域内发光，不铺到插画所在层级，
                   所以不会像满屏背景那样被上传图的直角切断 -->
              <div v-if="SHOW_EDU_MOTION" class="education-glow" aria-hidden="true">
                <span class="education-glow__blob education-glow__blob--blue"></span>
                <span class="education-glow__blob education-glow__blob--violet"></span>
              </div>
              <h1 class="text-4xl font-bold tracking-tight text-slate-800">
                <span class="text-blue-600">AI</span>教育助手
              </h1>
              <p class="mx-auto mt-3 max-w-2xl text-sm leading-6 text-slate-500">
                专为教师与家长打造的智能教育平台，备课、出题、作业批改、学情分析一键完成。
              </p>
              <button
                type="button"
                class="mt-4 inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm text-slate-600 shadow-sm transition hover:border-blue-200 hover:text-blue-600"
                @click="openHistory"
              >
                <i class="ri-history-line"></i>
                历史记录
              </button>
              <div class="education-composer">
                <div class="education-shortcuts">
                  <span
                    v-for="item in shortcuts"
                    :key="item.keyword"
                    class="education-shortcut"
                    :class="{
                      'education-shortcut--active': shortcuts.indexOf(item) === activeShortcutIndex,
                    }"
                  >
                    {{ item.label }}
                  </span>
                </div>

                <div class="education-composer__stage">
                  <img :src="heroImageUrl" alt="AI 教育助手" class="education-hero-image" />
                  <form class="education-prompt-box" @submit.prevent="submitTask">
                    <textarea
                      v-model="draft"
                      rows="5"
                      class="education-prompt-box__input"
                      placeholder="描述你的教学需求，例如：为初二英语期末复习设计一份分层练习题…"
                    ></textarea>
                    <div class="education-prompt-box__footer">
                      <span>输入后由小小学习助手帮你梳理需求</span>
                      <button type="submit">
                        开始使用 <i class="ri-arrow-right-line ml-1"></i>
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </section>

            <nav class="mb-6 flex flex-wrap justify-center gap-2" aria-label="教育子分类">
              <button
                v-for="item in subcategories"
                :key="item.key"
                type="button"
                class="rounded-full px-4 py-2 text-sm transition"
                :class="
                  activeSubcategory === item.key
                    ? 'bg-slate-900 text-white'
                    : 'bg-white text-slate-500 hover:bg-slate-100'
                "
                @click="selectSubcategory(item.key)"
              >
                {{ item.label }}
              </button>
            </nav>

            <div
              v-if="loading && !agents.length"
              class="rounded-xl border border-slate-200 bg-white py-16 text-center text-sm text-slate-400"
            >
              正在加载教育智能体…
            </div>
            <div
              v-else-if="failed && !agents.length"
              class="rounded-xl border border-slate-200 bg-white py-16 text-center text-sm text-slate-500"
            >
              教育智能体暂时不可用，请刷新后重试
            </div>
            <div
              v-else-if="!visibleAgents.length"
              class="rounded-xl border border-slate-200 bg-white py-16 text-center text-sm text-slate-400"
            >
              暂无匹配的教育智能体，换个关键词试试
            </div>
            <div v-else class="education-agent-grid grid gap-4">
              <AgentCard
                v-for="agent in visibleAgents"
                :key="agent.agentId"
                :agent="agent"
                variant="education"
                @open="openAgent"
              />
            </div>

            <div
              v-if="agents.length < total"
              ref="sentinel"
              class="flex min-h-12 items-center justify-center text-sm text-slate-400"
            >
              <span v-if="loadingMore">正在加载更多…</span>
              <span v-else>继续下滑自动加载</span>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.education-page-shell {
  padding-right: 20px;
  padding-left: 4px;
}

.education-workspace {
  display: flex;
  align-items: stretch;
}

.education-catalog {
  position: relative;
  width: 220px;
  flex: 0 0 220px;
  border-right: 1px solid #f1f5f9;
  padding-right: 10px;
  transition:
    width 240ms cubic-bezier(0.2, 0.72, 0.25, 1),
    flex-basis 240ms cubic-bezier(0.2, 0.72, 0.25, 1),
    padding-right 240ms ease,
    border-color 180ms ease;
}

.education-catalog__panel {
  opacity: 1;
  visibility: visible;
  transform: translateX(0);
  transition:
    opacity 160ms ease,
    transform 240ms cubic-bezier(0.2, 0.72, 0.25, 1),
    visibility 0s linear;
}

.education-workspace--collapsed .education-catalog {
  width: 36px;
  flex-basis: 36px;
  border-color: #e2e8f0;
  padding-right: 0;
}

.education-workspace--collapsed .education-catalog__panel {
  visibility: hidden;
  opacity: 0;
  pointer-events: none;
  transform: translateX(-12px);
  transition:
    opacity 140ms ease,
    transform 200ms ease,
    visibility 0s linear 140ms;
}

.education-content {
  flex: 1;
  padding-left: 18px;
  transition: padding-left 240ms cubic-bezier(0.2, 0.72, 0.25, 1);
}

.education-workspace--collapsed .education-content {
  padding-left: 8px;
}

.education-catalog-toggle {
  position: absolute;
  top: 50%;
  right: -1px;
  z-index: 5;
  display: inline-flex;
  width: 28px;
  height: 34px;
  align-items: center;
  justify-content: center;
  border: 1px solid #e2e8f0;
  border-right: 0;
  border-radius: 999px 0 0 999px;
  background: rgba(255, 255, 255, 0.96);
  color: #94a3b8;
  padding: 0;
  box-shadow: -4px 6px 16px rgb(15 23 42 / 7%);
  cursor: pointer;
  transform: translateY(-50%);
  transition:
    color 160ms ease,
    background-color 160ms ease,
    box-shadow 160ms ease;
}

.education-catalog-toggle:hover {
  background: #fff;
  color: #2563eb;
  box-shadow: -4px 8px 20px rgb(37 99 235 / 12%);
}

.education-catalog-toggle:focus-visible {
  outline: 2px solid #60a5fa;
  outline-offset: 2px;
}

.education-shortcut {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #fff;
  padding: 0 20px;
  color: #64748b;
  font-size: 14px;
  box-shadow: 0 1px 2px rgb(15 23 42 / 4%);
  transition:
    border-color 260ms ease,
    background-color 260ms ease,
    color 260ms ease,
    transform 260ms ease,
    box-shadow 260ms ease;
}

.education-composer {
  width: min(100%, 1080px);
  margin: 42px auto 0;
}

.education-shortcuts {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  padding-right: 156px;
}

.education-composer__stage {
  position: relative;
  margin-top: 22px;
}

.education-prompt-box {
  position: relative;
  z-index: 1;
  min-height: 190px;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 18px;
  background: #fff;
  padding: 16px 18px 14px;
  box-shadow: 0 10px 28px rgb(15 23 42 / 7%);
  text-align: left;
}

.education-prompt-box__input {
  position: relative;
  z-index: 1;
  display: block;
  width: 100%;
  min-height: 122px;
  resize: none;
  border: 0;
  outline: 0;
  background: transparent;
  color: #334155;
  font-size: 14px;
  line-height: 1.7;
}

.education-prompt-box__input::placeholder {
  color: #94a3b8;
}

.education-prompt-box__footer {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  color: #94a3b8;
  font-size: 12px;
}

.education-prompt-box__footer button {
  flex: none;
  border: 0;
  border-radius: 999px;
  background: #2563eb;
  padding: 9px 22px;
  color: #fff;
  font-size: 14px;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    transform 0.18s ease;
}

.education-prompt-box__footer button:hover {
  background: #1d4ed8;
  transform: translateY(-1px);
}

.education-shortcut--active {
  border-color: #60a5fa;
  background: #eff6ff;
  color: #2563eb;
  box-shadow: 0 6px 18px rgb(37 99 235 / 12%);
  transform: scale(1.08);
}

.education-hero-image {
  position: absolute;
  right: 22px;
  bottom: calc(100% - 10px);
  z-index: 2;
  width: 150px;
  height: 150px;
  object-fit: contain;
  pointer-events: none;
}

.education-agent-grid {
  grid-template-columns: repeat(auto-fill, minmax(190px, 1fr));
}

.education-menu-group {
  margin-bottom: 4px;
}

.education-menu-trigger {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 10px 12px;
  color: #64748b;
  font-size: 14px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease;
}

.education-menu-trigger:hover {
  background: #f8fafc;
  color: #334155;
}

.education-menu-trigger--active {
  background: #f1f5f9;
  color: #1e293b;
  font-weight: 600;
}

.education-menu-trigger__arrow {
  color: #94a3b8;
  font-size: 13px;
  transition: transform 0.2s ease;
}

.education-menu-trigger__arrow--open {
  transform: rotate(180deg);
}

.education-menu-children {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 5px 0 8px 14px;
}

.education-menu-agent {
  display: flex;
  width: 100%;
  min-width: 0;
  align-items: center;
  gap: 9px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 7px 9px;
  color: #64748b;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.education-menu-agent:hover {
  background: #eff6ff;
  color: #2563eb;
}

.education-menu-agent__avatar {
  display: inline-flex;
  width: 24px;
  height: 24px;
  flex: none;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 6px;
  font-size: 11px;
}

.education-menu-agent__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.education-menu-status {
  margin: 0;
  padding: 9px 10px;
  color: #94a3b8;
  font-size: 11px;
}

.education-menu-enter-active,
.education-menu-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.education-menu-enter-from,
.education-menu-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.education-catalog-scroll {
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.education-catalog-scroll::-webkit-scrollbar {
  display: none;
}

@media (prefers-reduced-motion: reduce) {
  .education-catalog,
  .education-catalog__panel,
  .education-content,
  .education-catalog-toggle,
  .education-menu-trigger__arrow,
  .education-menu-enter-active,
  .education-menu-leave-active {
    transition: none;
  }
}

@media (max-width: 1023px) {
  .education-page-shell {
    padding-right: 20px;
    padding-left: 20px;
  }

  .education-content {
    padding-left: 0;
  }
}

@media (max-width: 900px) {
  .education-composer {
    margin-top: 30px;
  }

  .education-shortcuts {
    padding-right: 0;
  }

  .education-hero-image {
    right: 12px;
    bottom: calc(100% - 4px);
    width: 108px;
    height: 108px;
  }
}

@media (max-width: 640px) {
  .education-composer__stage {
    margin-top: 76px;
  }

  .education-hero-image {
    right: 50%;
    bottom: calc(100% - 10px);
    transform: translateX(50%);
  }

  .education-prompt-box__footer {
    align-items: flex-start;
    flex-direction: column;
  }

  .education-prompt-box__footer button {
    align-self: flex-end;
  }
}

/* ==========================================================================
 * 微动效（SHOW_EDU_MOTION）
 * 1) 局部光斑：只在 hero 区域内发光，不铺到插画层级
 * 2) 入场错峰：hero → 分类 pill → 卡片依次浮起
 * 3) 聚焦流光：输入框获得焦点时沿边框转一圈
 * 三处都带 prefers-reduced-motion 兜底。
 * ========================================================================== */

.education-hero {
  isolation: isolate;
}

/* 光斑层压在最底下，其余内容抬一层，避免把标题吃进去。
 * 右侧渐隐很重要：hero 右上角挂着站点上传的插画（多为白底 PNG），
 * 光晕一旦铺到它后面，白色方块的四条直角就会显形——这也是Aurora背景下线的原因。
 * 让光在 68% 处开始淡出、84% 处彻底消失，插画仍然坐在纯白底上。 */
.education-glow {
  position: absolute;
  inset: -56px -10% 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  mask-image: linear-gradient(to right, #000 0%, #000 68%, transparent 84%);
  -webkit-mask-image: linear-gradient(to right, #000 0%, #000 68%, transparent 84%);
}

.education-motion .education-hero > *:not(.education-glow) {
  position: relative;
  z-index: 1;
}

.education-glow__blob {
  position: absolute;
  border-radius: 50%;
  filter: blur(64px);
  will-change: transform;
}

.education-glow__blob--blue {
  top: -140px;
  left: 50%;
  width: 460px;
  height: 380px;
  margin-left: -300px;
  background: radial-gradient(circle at 50% 50%, rgb(59 130 246 / 26%), transparent 70%);
  animation: edu-blob-drift 22s ease-in-out infinite alternate;
}

.education-glow__blob--violet {
  top: -110px;
  left: 50%;
  width: 380px;
  height: 340px;
  margin-left: 40px;
  background: radial-gradient(circle at 50% 50%, rgb(139 92 246 / 18%), transparent 70%);
  animation: edu-blob-drift 26s ease-in-out infinite alternate-reverse;
}

@keyframes edu-blob-drift {
  from {
    transform: translate3d(-14px, 0, 0) scale(1);
  }
  to {
    transform: translate3d(18px, 10px, 0) scale(1.08);
  }
}

@keyframes edu-rise {
  from {
    opacity: 0;
    transform: translateY(12px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

.education-motion .education-hero > *:not(.education-glow),
.education-motion .education-content > nav,
.education-motion .education-agent-grid {
  animation: edu-rise 0.56s cubic-bezier(0.22, 0.68, 0.32, 1) both;
}

.education-motion .education-hero > *:nth-child(2) {
  animation-delay: 0.05s;
}

.education-motion .education-hero > *:nth-child(3) {
  animation-delay: 0.1s;
}

.education-motion .education-hero > *:nth-child(4) {
  animation-delay: 0.16s;
}

.education-motion .education-hero > *:nth-child(5) {
  animation-delay: 0.22s;
}

.education-motion .education-content > nav {
  animation-delay: 0.26s;
}

.education-motion .education-agent-grid {
  animation-delay: 0.32s;
}

/* 流光描边：conic-gradient 转一圈，只在聚焦时显现 */
@property --edu-ring-angle {
  syntax: '<angle>';
  initial-value: 0deg;
  inherits: false;
}

@keyframes edu-ring-spin {
  to {
    --edu-ring-angle: 360deg;
  }
}

.education-motion .education-prompt-box::after {
  position: absolute;
  z-index: 0;
  inset: 0;
  box-sizing: border-box;
  border: 1.5px solid transparent;
  border-radius: inherit;
  background:
    linear-gradient(#fff, #fff) padding-box,
    conic-gradient(
        from var(--edu-ring-angle),
        transparent 0deg,
        rgb(37 99 235 / 55%) 45deg,
        rgb(139 92 246 / 45%) 95deg,
        transparent 155deg,
        transparent 360deg
      )
      border-box;
  content: '';
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.24s ease;
  animation: edu-ring-spin 3.6s linear infinite;
}

.education-motion .education-prompt-box:focus-within::after {
  opacity: 1;
}

@media (prefers-reduced-motion: reduce) {
  .education-motion .education-hero > *:not(.education-glow),
  .education-motion .education-content > nav,
  .education-motion .education-agent-grid,
  .education-glow__blob {
    animation: none;
  }

  .education-motion .education-prompt-box::after {
    animation: none;
    background:
      linear-gradient(#fff, #fff) padding-box,
      linear-gradient(90deg, rgb(37 99 235 / 45%), rgb(139 92 246 / 45%))
        border-box;
  }
}
</style>
