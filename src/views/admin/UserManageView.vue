<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox, ElCard } from 'element-plus'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import {
  createUser,
  deleteUser,
  fetchUserList,
  updateUserStatus,
  type AdminUser,
} from '@/api/admin'

const query = reactive({ keyword: '', status: 'all', page: 1, pageSize: 10 })
const list = ref<AdminUser[]>([])
const total = ref(0)
const loading = ref(false)
const dialogVisible = ref(false)
const submitting = ref(false)
const form = reactive({ username: '', nickname: '', remark: '' })

async function fetchList() {
  loading.value = true
  try {
    const res = await fetchUserList({ ...query })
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

async function toggleStatus(row: AdminUser) {
  const next = row.status === 'active' ? 'disabled' : 'active'
  try {
    await updateUserStatus(row.id, next)
    row.status = next
    ElMessage.success(next === 'active' ? '已启用' : '已停用')
  } catch (e) {
    ElMessage.error(toUserFacingError(e, '操作失败'))
  }
}

async function remove(row: AdminUser) {
  try {
    await ElMessageBox.confirm(`确认删除用户「${row.nickname || row.username}」？`, '删除确认', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    })
    // 后端会把「本地删了、New API 那边没删掉」当作成功返回，只是带一句提示：
    // 这种情况需要运维去上游手动确认，不能只说一句「删除成功」就完事。
    const res = await deleteUser(row.id)
    if (res.warning) {
      ElMessage.warning(res.warning)
    } else {
      ElMessage.success('删除成功')
    }
    fetchList()
  } catch (error) {
    if (error === 'cancel' || error === 'close') return
    ElMessage.error(toUserMessage(error, 'delete'))
  }
}

async function submitCreate() {
  if (submitting.value) return
  if (form.username.trim().length < 3) {
    ElMessage.warning('用户名至少 3 个字符')
    return
  }
  submitting.value = true
  try {
    await createUser({ ...form })
    ElMessage.success('新增用户成功')
    dialogVisible.value = false
    form.username = ''
    form.nickname = ''
    form.remark = ''
    query.page = 1
    fetchList()
  } catch (e) {
    ElMessage.error(toUserFacingError(e, '新增失败'))
  } finally {
    submitting.value = false
  }
}

onMounted(fetchList)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <h1>用户管理</h1>
      <p>维护前台注册账号状态</p>
    </header>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索用户名或昵称"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="query.page = 1; fetchList()"
          @clear="reset"
        />
        <el-select v-model="query.status" @change="query.page = 1; fetchList()">
          <el-option label="全部状态" value="all" />
          <el-option label="已启用" value="active" />
          <el-option label="已停用" value="disabled" />
        </el-select>
        <el-button type="primary" plain @click="query.page = 1; fetchList()">查询</el-button>
        <el-button @click="reset">重置</el-button>
        <span class="admin-toolbar__spacer" />
        <el-button type="primary" @click="dialogVisible = true">新增用户</el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe>
        <el-table-column prop="id" label="ID" width="80" />
        <el-table-column prop="username" label="用户名" min-width="120" />
        <el-table-column prop="nickname" label="昵称" min-width="120" />
        <el-table-column prop="createdAt" label="注册时间" min-width="160" />
        <el-table-column label="状态" width="100">
          <template #default="{ row }">
            <el-tag :type="row.status === 'active' ? 'success' : 'info'" size="small">
              {{ row.status === 'active' ? '启用' : '停用' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="remark" label="备注" min-width="120" show-overflow-tooltip />
        <el-table-column label="操作" width="180" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="toggleStatus(row)">
              {{ row.status === 'active' ? '停用' : '启用' }}
            </el-button>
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

    <el-dialog v-model="dialogVisible" title="新增用户" width="440px">
      <el-form label-position="top" @submit.prevent="submitCreate">
        <el-form-item label="用户名">
          <el-input v-model="form.username" placeholder="至少 3 个字符" />
        </el-form-item>
        <el-form-item label="昵称（可选）">
          <el-input v-model="form.nickname" placeholder="展示名称" />
        </el-form-item>
        <el-form-item label="备注（可选）">
          <el-input v-model="form.remark" type="textarea" :rows="2" placeholder="内部备注" />
        </el-form-item>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submitCreate">确认新增</el-button>
      </template>
    </el-dialog>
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

.admin-toolbar__spacer {
  flex: 1;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}
</style>
