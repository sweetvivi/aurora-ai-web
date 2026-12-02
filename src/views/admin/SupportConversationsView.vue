<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  fetchSupportConversationMessages,
  fetchSupportConversations,
  type SupportConversationMessage,
  type SupportConversationSummary,
} from '@/api/supportAdmin'
import { toUserMessage } from '@/utils/backendError'

const loading = ref(false)
const list = ref<SupportConversationSummary[]>([])
const total = ref(0)
const query = reactive({
  keyword: '',
  page: 1,
  pageSize: 10,
})

const drawer = ref(false)
const detailLoading = ref(false)
const current = ref<SupportConversationSummary | null>(null)
const messages = ref<SupportConversationMessage[]>([])

onMounted(() => {
  void fetchList()
})

async function fetchList() {
  loading.value = true
  try {
    const result = await fetchSupportConversations({
      keyword: query.keyword,
      page: query.page,
      pageSize: query.pageSize,
    })
    list.value = result.list
    total.value = result.total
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

async function openDetail(row: SupportConversationSummary) {
  current.value = row
  drawer.value = true
  detailLoading.value = true
  try {
    messages.value = await fetchSupportConversationMessages(row.id)
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    detailLoading.value = false
  }
}
</script>

<template>
  <div class="page">
    <header class="page-header">
      <div>
        <h1>客服会话</h1>
        <p>查看所有用户与客服机器人的对话记录。</p>
      </div>
    </header>

    <div class="toolbar">
      <el-input
        v-model="query.keyword"
        clearable
        placeholder="搜用户名 / 会话标题 / ID"
        style="max-width: 320px"
        @keyup.enter="search"
      />
      <el-button type="primary" @click="search">搜索</el-button>
      <el-button @click="fetchList">刷新</el-button>
    </div>

    <el-table v-loading="loading" :data="list" class="table">
      <el-table-column prop="id" label="会话 ID" width="100" />
      <el-table-column label="用户" min-width="160">
        <template #default="{ row }">
          <div>{{ row.username || '—' }}</div>
          <div class="muted">uid {{ row.userId }}</div>
        </template>
      </el-table-column>
      <el-table-column prop="title" label="标题" min-width="180" />
      <el-table-column prop="messageCount" label="消息数" width="90" />
      <el-table-column prop="updatedAt" label="更新时间" min-width="170" />
      <el-table-column label="操作" width="100" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openDetail(row)">查看</el-button>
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

    <el-drawer v-model="drawer" size="420px" :title="current ? `会话 #${current.id}` : '会话详情'">
      <div v-loading="detailLoading" class="thread">
        <div v-for="msg in messages" :key="msg.id" class="msg" :class="msg.role">
          <div class="role">{{ msg.role }}</div>
          <div class="content">{{ msg.content }}</div>
        </div>
        <div v-if="!messages.length && !detailLoading" class="muted">暂无消息</div>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.page {
  padding: 20px 24px 40px;
}

.page-header h1 {
  margin: 0 0 6px;
  font-size: 22px;
}

.page-header p {
  margin: 0 0 16px;
  color: #64748b;
}

.toolbar {
  display: flex;
  gap: 10px;
  margin-bottom: 12px;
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

.thread {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 200px;
}

.msg {
  padding: 10px 12px;
  border-radius: 10px;
  background: #f8fafc;
}

.msg.user {
  background: #ecfdf5;
}

.role {
  font-size: 12px;
  color: #64748b;
  margin-bottom: 4px;
  text-transform: uppercase;
}

.content {
  white-space: pre-wrap;
  word-break: break-word;
  line-height: 1.5;
}
</style>
