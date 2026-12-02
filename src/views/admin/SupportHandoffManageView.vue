<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  deleteSupportHandoff,
  fetchSupportHandoffs,
  updateSupportHandoffStatus,
  type SupportHandoffItem,
  type SupportHandoffStatus,
} from '@/api/supportAdmin'
import { toUserMessage } from '@/utils/backendError'

type StatusFilter = 'all' | SupportHandoffStatus

const loading = ref(false)
const list = ref<SupportHandoffItem[]>([])
const total = ref(0)
const pendingCount = ref(0)
const query = reactive({
  keyword: '',
  status: 'all' as StatusFilter,
  page: 1,
  pageSize: 20,
})

const drawer = ref(false)
const detail = ref<SupportHandoffItem | null>(null)
const actingId = ref<number | null>(null)

const statusTabs = computed(() => [
  { value: 'all' as StatusFilter, label: '全部' },
  { value: 'NEW' as StatusFilter, label: `待处理 ${pendingCount.value}` },
  { value: 'HANDLED' as StatusFilter, label: '已处理' },
])

onMounted(() => {
  void fetchList()
})

async function fetchList() {
  loading.value = true
  try {
    const result = await fetchSupportHandoffs({
      keyword: query.keyword,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
    })
    list.value = result.list
    total.value = result.total
    pendingCount.value = result.pendingCount
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

function search() {
  query.page = 1
  void fetchList()
}

function openDetail(row: SupportHandoffItem) {
  detail.value = row
  drawer.value = true
}

async function setStatus(row: SupportHandoffItem, status: SupportHandoffStatus) {
  actingId.value = row.id
  try {
    const updated = await updateSupportHandoffStatus(row.id, status)
    const idx = list.value.findIndex((item) => item.id === row.id)
    if (idx >= 0) list.value[idx] = updated
    if (detail.value?.id === row.id) detail.value = updated
    await fetchList()
    ElMessage.success(status === 'HANDLED' ? '已标记处理' : '已恢复为待处理')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    actingId.value = null
  }
}

async function remove(row: SupportHandoffItem) {
  try {
    await ElMessageBox.confirm(`删除转人工工单 #${row.id}？`, '确认', { type: 'warning' })
  } catch {
    return
  }
  actingId.value = row.id
  try {
    await deleteSupportHandoff(row.id)
    if (detail.value?.id === row.id) {
      drawer.value = false
      detail.value = null
    }
    ElMessage.success('已删除')
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
  } finally {
    actingId.value = null
  }
}
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h1>转人工工单（历史）</h1>
        <p class="page-sub">旧留言工单只读归档；新接待请使用「人工客服」收件箱。</p>
      </div>
      <el-button @click="fetchList">刷新</el-button>
    </header>

    <div class="toolbar">
      <el-radio-group v-model="query.status" @change="search">
        <el-radio-button v-for="tab in statusTabs" :key="tab.value" :value="tab.value">
          {{ tab.label }}
        </el-radio-button>
      </el-radio-group>
      <el-input
        v-model="query.keyword"
        clearable
        placeholder="搜内容 / 联系方式 / ID"
        style="max-width: 280px"
        @keyup.enter="search"
      />
      <el-button type="primary" @click="search">搜索</el-button>
    </div>

    <el-table v-loading="loading" :data="list" class="table">
      <el-table-column prop="id" label="工单" width="90" />
      <el-table-column label="用户" min-width="140">
        <template #default="{ row }">
          <div>{{ row.username || '游客' }}</div>
          <div v-if="row.userId" class="muted">uid {{ row.userId }}</div>
        </template>
      </el-table-column>
      <el-table-column prop="content" label="说明" min-width="220" show-overflow-tooltip />
      <el-table-column prop="contact" label="联系方式" min-width="120">
        <template #default="{ row }">{{ row.contact || '—' }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === 'NEW' ? 'warning' : 'success'" size="small">
            {{ row.status === 'NEW' ? '待处理' : '已处理' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="createdAt" label="提交时间" min-width="170" />
      <el-table-column label="操作" width="220" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">查看</el-button>
          <el-button
            v-if="row.status === 'NEW'"
            link
            type="success"
            :loading="actingId === row.id"
            @click="setStatus(row, 'HANDLED')"
          >
            标已处理
          </el-button>
          <el-button
            v-else
            link
            :loading="actingId === row.id"
            @click="setStatus(row, 'NEW')"
          >
            重开
          </el-button>
          <el-button link type="danger" :loading="actingId === row.id" @click="remove(row)">
            删除
          </el-button>
        </template>
      </el-table-column>
    </el-table>

    <div class="pager">
      <el-pagination
        v-model:current-page="query.page"
        v-model:page-size="query.pageSize"
        layout="total, prev, pager, next"
        :total="total"
        @current-change="fetchList"
      />
    </div>

    <el-drawer
      v-model="drawer"
      size="480px"
      :title="detail ? `转人工工单 #${detail.id}` : '工单详情'"
    >
      <template v-if="detail">
        <dl class="detail">
          <div>
            <dt>用户</dt>
            <dd>{{ detail.username || '游客' }}{{ detail.userId ? `（uid ${detail.userId}）` : '' }}</dd>
          </div>
          <div>
            <dt>联系方式</dt>
            <dd>{{ detail.contact || '—' }}</dd>
          </div>
          <div>
            <dt>页面</dt>
            <dd class="break">{{ detail.pageUrl || '—' }}</dd>
          </div>
          <div>
            <dt>关联会话</dt>
            <dd>{{ detail.agentConversationId ?? '—' }}</dd>
          </div>
          <div>
            <dt>状态</dt>
            <dd>{{ detail.status === 'NEW' ? '待处理' : '已处理' }}</dd>
          </div>
          <div>
            <dt>提交时间</dt>
            <dd>{{ detail.createdAt }}</dd>
          </div>
          <div>
            <dt>说明</dt>
            <dd class="pre">{{ detail.content }}</dd>
          </div>
          <div v-if="detail.transcriptSnapshot">
            <dt>对话摘要</dt>
            <dd class="pre transcript">{{ detail.transcriptSnapshot }}</dd>
          </div>
        </dl>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.page {
  padding: 20px 24px 40px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 16px;
}

.page-header h1 {
  margin: 0 0 6px;
  font-size: 22px;
}

.page-header p {
  margin: 0;
  color: #64748b;
}

.toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 12px;
  align-items: center;
}

.table {
  background: #fff;
}

.pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.muted {
  color: #94a3b8;
  font-size: 12px;
}

.detail {
  margin: 0;
  display: grid;
  gap: 14px;
}

.detail dt {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 4px;
}

.detail dd {
  margin: 0;
  line-height: 1.5;
  color: #0f172a;
}

.break {
  word-break: break-all;
}

.pre {
  white-space: pre-wrap;
  word-break: break-word;
}

.transcript {
  padding: 12px;
  border-radius: 10px;
  background: #f8fafc;
  max-height: 360px;
  overflow: auto;
  font-size: 13px;
}
</style>
