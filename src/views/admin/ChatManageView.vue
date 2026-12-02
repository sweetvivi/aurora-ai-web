<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, ElCard } from 'element-plus'
import { deleteConversation, fetchConversationList, type AdminConversation } from '@/api/admin'
import { toUserMessage } from '@/utils/backendError'

const query = reactive({ keyword: '', page: 1, pageSize: 10 })
const list = ref<AdminConversation[]>([])
const total = ref(0)
const loading = ref(false)

async function fetchList() {
  loading.value = true
  try {
    const res = await fetchConversationList({ ...query })
    list.value = res.list
    total.value = res.total
  } catch (e) {
    ElMessage.error(toUserMessage(e, 'load'))
  } finally {
    loading.value = false
  }
}

function reset() {
  query.keyword = ''
  query.page = 1
  fetchList()
}

async function remove(row: AdminConversation) {
  try {
    await ElMessageBox.confirm(`确认删除会话「${row.title}」？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    })
    await deleteConversation(row.id)
    ElMessage.success('删除成功')
    fetchList()
  } catch (error) {
    if (error === 'cancel' || error === 'close') return
    ElMessage.error(toUserMessage(error, 'delete'))
  }
}

onMounted(fetchList)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <h1>对话管理</h1>
      <p>查看用户的 AI 会话记录</p>
    </header>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索标题或用户名"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="query.page = 1; fetchList()"
          @clear="reset"
        />
        <el-button type="primary" plain @click="query.page = 1; fetchList()">查询</el-button>
        <el-button @click="reset">重置</el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe>
        <el-table-column prop="id" label="会话ID" width="90" />
        <el-table-column prop="username" label="用户" min-width="100" />
        <el-table-column prop="title" label="会话标题" min-width="200" show-overflow-tooltip />
        <el-table-column prop="modelId" label="模型" min-width="120" />
        <el-table-column prop="messageCount" label="消息数" width="90" />
        <el-table-column prop="createdAt" label="创建时间" min-width="160" />
        <el-table-column label="状态" width="90">
          <template #default="{ row }">
            <el-tag :type="row.status === 'active' ? 'success' : 'info'" size="small">
              {{ row.status === 'active' ? '进行中' : '已归档' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="90" fixed="right">
          <template #default="{ row }">
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>

      <div class="admin-table__pager">
        <el-pagination
          v-model:current-page="query.page"
          layout="total, prev, pager, next"
          :total="total"
          :page-size="query.pageSize"
          @current-change="fetchList"
        />
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.admin-page__head {
  margin-bottom: 16px;
}

.admin-page__head h1 {
  font-size: 18px;
  font-weight: 700;
  color: #1f2937;
}

.admin-page__head p {
  margin-top: 2px;
  font-size: 12.5px;
  color: #94a3b8;
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__search {
  width: 240px;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}
</style>
