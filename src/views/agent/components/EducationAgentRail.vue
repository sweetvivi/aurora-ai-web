<script setup lang="ts">
/**
 * AI 教育工作台内的智能体导航。
 * 只读取统一 agents 目录，不复制教育智能体数据；点击后由父级决定路由和会话行为。
 */
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { listAgentCategories, listAgents } from '@/api/agent'
import { toAgentItem, type AgentItem } from '../data'

const props = defineProps<{
  currentId: string
}>()
const router = useRouter()

const emit = defineEmits<{
  select: [agent: AgentItem]
}>()

const search = ref('')
const agents = ref<AgentItem[]>([])
const loading = ref(true)

const filteredAgents = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return agents.value
  return agents.value.filter((agent) =>
    `${agent.name} ${agent.desc} ${agent.tags.join(' ')}`.toLowerCase().includes(query),
  )
})

onMounted(async () => {
  try {
    const categories = await listAgentCategories()
    const categoryId = categories.find((item) => item.key === 'ai-education')?.id
    if (categoryId == null) return
    const result = await listAgents({ categoryId, page: 0, size: 60, sort: 'score' })
    agents.value = result.items.map(toAgentItem)
  } finally {
    loading.value = false
  }
})
</script>

<template>
  <aside class="education-agent-rail" aria-label="AI 教育智能体">
    <div class="education-agent-rail-head">
      <strong><i class="ri-graduation-cap-line"></i> AI 教育平台</strong>
      <div class="education-agent-rail-head-actions">
        <span>教育智能体</span>
        <button type="button" @click="router.push({ name: 'AiEducationHistory' })">
          <i class="ri-history-line"></i> 历史记录
        </button>
      </div>
    </div>

    <label class="education-agent-rail-search">
      <i class="ri-search-line"></i>
      <input v-model="search" type="search" placeholder="搜索教育工具…" />
    </label>

    <div class="education-agent-rail-list">
      <button
        v-for="agent in filteredAgents"
        :key="agent.agentId"
        type="button"
        class="education-agent-rail-item"
        :class="{ active: agent.id === props.currentId }"
        @click="emit('select', agent)"
      >
        <span class="education-agent-rail-icon">
          <img v-if="agent.avatarKind === 'image'" :src="agent.avatar" :alt="agent.name" />
          <template v-else>{{ agent.avatar }}</template>
        </span>
        <span class="education-agent-rail-name">{{ agent.name }}</span>
      </button>
      <p v-if="loading" class="education-agent-rail-empty">正在加载…</p>
      <p v-else-if="!filteredAgents.length" class="education-agent-rail-empty">暂无匹配智能体</p>
    </div>
  </aside>
</template>

<style scoped>
.education-agent-rail {
  display: flex;
  flex: 0 0 236px;
  flex-direction: column;
  min-width: 0;
  padding: 12px;
  overflow: hidden;
  border-right: 1px solid #edf2f0;
  background: #fff;
}

.education-agent-rail-head {
  display: grid;
  gap: 4px;
  margin-bottom: 12px;
}

.education-agent-rail-head strong {
  color: #1e293b;
  font-size: 13px;
}

.education-agent-rail-head strong i {
  margin-right: 5px;
  color: #2b77f5;
}

.education-agent-rail-head span {
  color: #94a3b8;
  font-size: 11px;
}

.education-agent-rail-head-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.education-agent-rail-head-actions button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 7px;
  border: 1px solid #e5edf7;
  border-radius: 6px;
  background: #fff;
  color: #64748b;
  font-size: 10px;
  cursor: pointer;
}

.education-agent-rail-head-actions button:hover {
  border-color: #bfdbfe;
  color: #2b77f5;
}

.education-agent-rail-search {
  position: relative;
  display: flex;
  align-items: center;
  margin-bottom: 10px;
}

.education-agent-rail-search i {
  position: absolute;
  left: 9px;
  color: #94a3b8;
  pointer-events: none;
}

.education-agent-rail-search input {
  width: 100%;
  height: 30px;
  padding: 0 8px 0 27px;
  border: 1px solid #f1f5f9;
  border-radius: 6px;
  outline: 0;
  background: #f8fafc;
  color: #334155;
  font-size: 11px;
}

.education-agent-rail-list {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

.education-agent-rail-list::-webkit-scrollbar {
  display: none;
}

.education-agent-rail-item {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 8px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #475569;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.education-agent-rail-item:hover {
  background: #f8fafc;
}

.education-agent-rail-item.active {
  background: #eef5fe;
  color: #2b77f5;
  font-weight: 600;
}

.education-agent-rail-icon {
  display: inline-flex;
  flex: 0 0 25px;
  align-items: center;
  justify-content: center;
  width: 25px;
  height: 25px;
  overflow: hidden;
  border-radius: 5px;
  background: #f1f5f9;
  color: #2b77f5;
  font-size: 12px;
}

.education-agent-rail-icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.education-agent-rail-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.education-agent-rail-empty {
  padding: 28px 8px;
  color: #94a3b8;
  font-size: 11px;
  text-align: center;
}
</style>
