<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElCard } from 'element-plus'
import { fetchTaskList, type AdminTask } from '@/api/admin'
import { toUserMessage } from '@/utils/backendError'

const query = reactive({ keyword: '', status: 'all', page: 1, pageSize: 10 })
const list = ref<AdminTask[]>([])
const total = ref(0)
const loading = ref(false)

const statusMap: Record<AdminTask['status'], string> = {
  pending: '排队中',
  generating: '生成中',
  success: '成功',
  failed: '失败',
}

async function fetchList() {
  loading.value = true
  try {
    const res = await fetchTaskList({ ...query })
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
  query.status = 'all'
  query.page = 1
  fetchList()
}

onMounted(fetchList)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <h1>生图任务</h1>
      <p>监控图片生成任务执行情况</p>
    </header>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索提示词 / 用户 / 任务号"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="query.page = 1; fetchList()"
          @clear="reset"
        />
        <el-select v-model="query.status" @change="query.page = 1; fetchList()">
          <el-option label="全部状态" value="all" />
          <el-option label="排队中" value="pending" />
          <el-option label="生成中" value="generating" />
          <el-option label="成功" value="success" />
          <el-option label="失败" value="failed" />
        </el-select>
        <el-button type="primary" plain @click="query.page = 1; fetchList()">查询</el-button>
        <el-button @click="reset">重置</el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe>
        <el-table-column prop="id" label="任务ID" min-width="160" />
        <el-table-column prop="username" label="用户" min-width="100" />
        <el-table-column prop="prompt" label="提示词" min-width="220" show-overflow-tooltip />
        <el-table-column prop="model" label="模型" min-width="110" />
        <el-table-column prop="createdAt" label="创建时间" min-width="160" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag
              :type="row.status === 'success' ? 'success' : row.status === 'failed' ? 'danger' : 'warning'"
              size="small"
            >
              {{ statusMap[row.status as AdminTask['status']] }}
            </el-tag>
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
  width: 260px;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}
</style>
