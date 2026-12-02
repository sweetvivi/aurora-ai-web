<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessageBox } from 'element-plus'
import {
  deleteAgentConversation,
  listAgentCategories,
  listAgentConversations,
  listAgents,
  type Agent,
  type AgentConversation,
} from '@/api/agent'
import { useMessage } from '@/composables/useMessage'
import { useAuthStore } from '@/stores/auth'
import { toUserMessage } from '@/utils/backendError'
import AppTopBar from '@/components/layout/AppTopBar.vue'

const router = useRouter()
const message = useMessage()
const auth = useAuthStore()
const categoryId = ref<number>()
const agents = ref<Agent[]>([])
const conversations = ref<AgentConversation[]>([])
const keyword = ref('')
const page = ref(0)
const pageSize = 20
const total = ref(0)
const loading = ref(true)
const deletingId = ref<number | null>(null)

const pageCount = computed(() => Math.max(1, Math.ceil(total.value / pageSize)))
let searchTimer: ReturnType<typeof setTimeout> | undefined
let requestSequence = 0

function displayDate(value: string) {
  if (!value) return '时间未知'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '时间未知'
  return new Intl.DateTimeFormat('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function agentFor(item: AgentConversation) {
  return agents.value.find((agent) => agent.id === item.agentId)
}

function openConversation(item: AgentConversation) {
  const agent = agentFor(item)
  if (!agent) {
    message.warning('这个教育智能体已不可用，暂时无法继续该对话')
    return
  }
  void router.push({
    name: 'AiEducationAgentChat',
    params: { agentId: agent.sn || String(agent.id) },
    query: { conversation: String(item.id) },
  })
}

async function loadPage(nextPage = page.value) {
  if (categoryId.value == null) return
  const sequence = ++requestSequence
  loading.value = true
  try {
    const result = await listAgentConversations(
      undefined,
      nextPage,
      pageSize,
      categoryId.value,
      keyword.value,
    )
    if (sequence !== requestSequence) return
    page.value = nextPage
    total.value = result.total
    conversations.value = result.items
  } catch (error) {
    if (sequence !== requestSequence) return
    message.error(toUserMessage(error, 'load'))
  } finally {
    if (sequence === requestSequence) loading.value = false
  }
}

async function removeConversation(item: AgentConversation) {
  try {
    await ElMessageBox.confirm(
      `删除“${item.title || '未命名对话'}”？删除后无法恢复。`,
      '删除历史记录',
      {
        type: 'warning',
        confirmButtonText: '删除',
        cancelButtonText: '取消',
      },
    )
  } catch {
    return
  }

  deletingId.value = item.id
  try {
    await deleteAgentConversation(item.id)
    if (conversations.value.length === 1 && page.value > 0) {
      await loadPage(page.value - 1)
    } else {
      conversations.value = conversations.value.filter((entry) => entry.id !== item.id)
      total.value = Math.max(0, total.value - 1)
    }
    message.success('历史记录已删除')
  } catch (error) {
    message.error(toUserMessage(error, 'delete'))
  } finally {
    deletingId.value = null
  }
}

async function initialize() {
  await auth.ensurePublicSession()
  if (!auth.isLoggedIn) {
    void router.replace({ name: 'Login', query: { redirect: router.currentRoute.value.fullPath } })
    return
  }

  try {
    const categories = await listAgentCategories()
    categoryId.value = categories.find((item) => item.key === 'ai-education')?.id
    if (categoryId.value == null) throw new Error('AI 教育分类尚未配置')
    const agentPage = await listAgents({
      categoryId: categoryId.value,
      page: 0,
      size: 100,
      sort: 'score',
    })
    agents.value = agentPage.items
    await loadPage(0)
  } catch (error) {
    message.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

watch(keyword, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => void loadPage(0), 250)
})

onMounted(() => void initialize())
onBeforeUnmount(() => {
  if (searchTimer) clearTimeout(searchTimer)
  requestSequence += 1
})
</script>

<template>
  <div class="education-history-page">
    <AppTopBar
      :show-history-entry="true"
      :history-active="true"
      @history="router.push({ name: 'AiEducationHistory' })"
    />

    <main class="education-history-main">
      <div class="education-history-heading">
        <button class="education-history-back" type="button" @click="router.push('/ai-education')">
          <i class="ri-arrow-left-line"></i> 返回 AI 教育
        </button>
        <div>
          <span class="education-history-eyebrow"
            ><i class="ri-graduation-cap-line"></i> AI 教育工作台</span
          >
          <h1>历史记录</h1>
          <p>查看并继续你的教育对话。此处仅显示 AI 教育智能体的会话。</p>
        </div>
        <label class="education-history-search">
          <i class="ri-search-line"></i>
          <input v-model="keyword" type="search" placeholder="搜索对话或智能体" />
        </label>
      </div>

      <section class="education-history-list" aria-label="AI 教育历史记录">
        <div v-if="loading" class="education-history-state">
          <i class="ri-loader-4-line education-history-spinner"></i>
          <span>正在加载历史记录…</span>
        </div>
        <div
          v-else-if="!conversations.length"
          class="education-history-state education-history-empty"
        >
          <i class="ri-chat-history-line"></i>
          <strong>{{ keyword ? '没有找到匹配的对话' : '还没有 AI 教育对话' }}</strong>
          <span>{{
            keyword ? '试试其他关键词。' : '开始使用教育智能体后，对话会显示在这里。'
          }}</span>
          <button type="button" @click="router.push('/ai-education')">浏览教育智能体</button>
        </div>
        <template v-else>
          <article v-for="item in conversations" :key="item.id" class="education-history-item">
            <button
              class="education-history-item-main"
              type="button"
              @click="openConversation(item)"
            >
              <span class="education-history-agent-icon"
                ><i class="ri-graduation-cap-line"></i
              ></span>
              <span class="education-history-item-content">
                <strong>{{ item.title || '未命名对话' }}</strong>
                <span class="education-history-meta">
                  <span>{{ agentFor(item)?.name || '教育智能体' }}</span>
                  <i></i>
                  <span>{{ item.messageCount }} 条消息</span>
                  <i></i>
                  <span>{{ displayDate(item.lastMessageAt || item.updatedAt) }}</span>
                </span>
              </span>
              <i class="ri-arrow-right-s-line education-history-open-icon"></i>
            </button>
            <button
              class="education-history-delete"
              type="button"
              :disabled="deletingId === item.id"
              title="删除历史记录"
              aria-label="删除历史记录"
              @click="removeConversation(item)"
            >
              <i
                :class="
                  deletingId === item.id
                    ? 'ri-loader-4-line education-history-spinner'
                    : 'ri-delete-bin-line'
                "
              ></i>
            </button>
          </article>

          <div v-if="pageCount > 1" class="education-history-pagination">
            <button type="button" :disabled="page <= 0" @click="loadPage(page - 1)">上一页</button>
            <span>{{ page + 1 }} / {{ pageCount }}</span>
            <button type="button" :disabled="page + 1 >= pageCount" @click="loadPage(page + 1)">
              下一页
            </button>
          </div>
        </template>
      </section>
    </main>
  </div>
</template>

<style scoped>
.education-history-page {
  min-height: 100%;
  background: #f8fafc;
  color: #1e293b;
}

.education-history-main {
  width: min(100% - 40px, 1050px);
  margin: 0 auto;
  padding: 32px 0 64px;
}

.education-history-heading {
  display: grid;
  grid-template-columns: 1fr auto;
  align-items: end;
  gap: 20px;
  margin-bottom: 22px;
  padding: 0 0 22px;
}

.education-history-back {
  grid-column: 1 / -1;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  justify-self: start;
  margin-bottom: 2px;
  padding: 0;
  border: 0;
  background: transparent;
  color: #64748b;
  font-size: 12px;
  cursor: pointer;
}

.education-history-back:hover {
  color: #2563eb;
}

.education-history-eyebrow {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #2563eb;
  font-size: 12px;
  font-weight: 600;
}

.education-history-heading h1 {
  margin: 8px 0 5px;
  font-size: 28px;
  font-weight: 700;
}

.education-history-heading p {
  margin: 0;
  color: #64748b;
  font-size: 13px;
}

.education-history-search {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 250px;
  height: 38px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #fff;
  color: #94a3b8;
}

.education-history-search input {
  width: 100%;
  border: 0;
  outline: 0;
  color: #334155;
  font-size: 12px;
}

.education-history-list {
  overflow: hidden;
  border: 1px solid #e8edf4;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 8px 24px rgb(15 23 42 / 3%);
}

.education-history-item {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 78px;
  padding: 10px 18px;
  border-bottom: 1px solid #f1f5f9;
}

.education-history-item:last-of-type {
  border-bottom: 0;
}

.education-history-item-main {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 13px;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.education-history-agent-icon {
  display: grid;
  flex: 0 0 40px;
  width: 40px;
  height: 40px;
  place-items: center;
  border-radius: 11px;
  background: #eff6ff;
  color: #3478f6;
  font-size: 19px;
}

.education-history-item-content {
  display: grid;
  flex: 1;
  gap: 6px;
  min-width: 0;
}

.education-history-item-content > strong {
  overflow: hidden;
  color: #1e293b;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.education-history-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #94a3b8;
  font-size: 11px;
}

.education-history-meta i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: #cbd5e1;
}

.education-history-open-icon {
  color: #cbd5e1;
  font-size: 18px;
}

.education-history-item-main:hover .education-history-open-icon {
  color: #3478f6;
}

.education-history-delete {
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}

.education-history-delete:hover:not(:disabled) {
  background: #fff1f2;
  color: #e11d48;
}

.education-history-delete:disabled {
  cursor: wait;
}

.education-history-state {
  display: flex;
  min-height: 260px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: #94a3b8;
  font-size: 13px;
}

.education-history-empty > i {
  color: #cbd5e1;
  font-size: 40px;
}

.education-history-empty > strong {
  color: #475569;
  font-size: 15px;
}

.education-history-empty > button {
  margin-top: 5px;
  padding: 8px 14px;
  border: 0;
  border-radius: 7px;
  background: #3478f6;
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

.education-history-pagination {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 16px;
  padding: 16px;
  border-top: 1px solid #f1f5f9;
  color: #64748b;
  font-size: 12px;
}

.education-history-pagination button {
  padding: 6px 10px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #475569;
  font-size: 12px;
  cursor: pointer;
}

.education-history-pagination button:disabled {
  color: #cbd5e1;
  cursor: not-allowed;
}

.education-history-spinner {
  animation: education-history-spin 1s linear infinite;
}

@keyframes education-history-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 640px) {
  .education-history-main {
    width: min(100% - 24px, 1050px);
    padding-top: 28px;
  }

  .education-history-heading {
    grid-template-columns: 1fr;
    align-items: stretch;
    gap: 14px;
  }

  .education-history-search {
    width: 100%;
  }

  .education-history-item {
    padding: 10px 12px;
  }

  .education-history-meta {
    flex-wrap: wrap;
    gap: 5px;
    font-size: 10px;
  }
}
</style>
