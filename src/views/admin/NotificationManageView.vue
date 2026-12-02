<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  createAdminNotification,
  deleteAdminNotification,
  fetchAdminNotifications,
  updateAdminNotification,
  updateAdminNotificationStatus,
  type AdminNotification,
  type AdminNotificationRequest,
  type AdminNotificationStatus,
} from '@/api/notificationAdmin'
import type { NotificationPriority } from '@/api/notification'
import { fetchAdminSites, type AdminSite } from '@/api/modelAdmin'
import { toUserMessage } from '@/utils/backendError'

type StatusFilter = 'all' | AdminNotificationStatus
type SiteFilter = 'all' | 'global' | string

const rows = ref<AdminNotification[]>([])
const sites = ref<AdminSite[]>([])
const loading = ref(false)
const loadError = ref('')
const dialogVisible = ref(false)
const editing = ref<AdminNotification | null>(null)
const submitting = ref(false)

const query = reactive({
  keyword: '',
  status: 'all' as StatusFilter,
  site: 'all' as SiteFilter,
})

const form = reactive({
  title: '',
  content: '',
  priority: 'NORMAL' as NotificationPriority,
  status: 'DRAFT' as AdminNotificationStatus,
  site: 'global',
})

const filteredRows = computed(() => {
  const keyword = query.keyword.trim().toLowerCase()
  return rows.value.filter((item) => {
    const matchStatus = query.status === 'all' || item.status === query.status
    const matchSite =
      query.site === 'all' ||
      (query.site === 'global' && item.siteId == null) ||
      (query.site !== 'global' && item.siteId === Number(query.site))
    const matchKeyword =
      !keyword ||
      item.title.toLowerCase().includes(keyword) ||
      item.content.toLowerCase().includes(keyword)
    return matchStatus && matchSite && matchKeyword
  })
})

const siteNames = computed(() => {
  const map = new Map<number, string>()
  for (const site of sites.value) {
    map.set(site.id, site.displayName || site.siteKey || `站点 #${site.id}`)
  }
  return map
})

const publishedCount = computed(
  () => rows.value.filter((item) => item.status === 'PUBLISHED').length,
)
const draftCount = computed(() => rows.value.filter((item) => item.status === 'DRAFT').length)
const highPriorityCount = computed(
  () => rows.value.filter((item) => item.priority === 'HIGH').length,
)

function siteLabel(siteId: number | null) {
  if (siteId == null) return '全部站点'
  return siteNames.value.get(siteId) || `站点 #${siteId}`
}

function formatTime(value: string | null) {
  if (!value) return '—'
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return value.replace('T', ' ').slice(0, 16)
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
    .format(timestamp)
    .replaceAll('/', '-')
}

function statusMeta(status: AdminNotificationStatus): {
  label: string
  type: 'success' | 'info'
} {
  return status === 'PUBLISHED'
    ? { label: '已发布', type: 'success' }
    : { label: '草稿', type: 'info' }
}

async function loadSites() {
  try {
    sites.value = await fetchAdminSites()
  } catch {
    sites.value = []
  }
}

async function loadNotifications() {
  loading.value = true
  loadError.value = ''
  try {
    rows.value = await fetchAdminNotifications()
  } catch (cause) {
    loadError.value = toUserMessage(cause, 'load')
  } finally {
    loading.value = false
  }
}

async function refresh() {
  await Promise.all([loadNotifications(), loadSites()])
}

function openCreate() {
  editing.value = null
  Object.assign(form, {
    title: '',
    content: '',
    priority: 'NORMAL',
    status: 'DRAFT',
    site: 'global',
  })
  dialogVisible.value = true
}

function openEdit(row: AdminNotification) {
  editing.value = row
  Object.assign(form, {
    title: row.title,
    content: row.content,
    priority: row.priority || 'NORMAL',
    status: row.status,
    site: row.siteId == null ? 'global' : String(row.siteId),
  })
  dialogVisible.value = true
}

function buildPayload(): AdminNotificationRequest {
  return {
    title: form.title.trim(),
    content: form.content.trim(),
    priority: form.priority,
    status: form.status,
    siteId: form.site === 'global' ? null : Number(form.site),
  }
}

async function submit() {
  if (submitting.value) return
  const payload = buildPayload()
  if (!payload.title) {
    ElMessage.warning('请填写通知标题')
    return
  }
  if (!payload.content) {
    ElMessage.warning('请填写通知正文')
    return
  }
  if (payload.siteId != null && !Number.isFinite(payload.siteId)) {
    ElMessage.warning('请选择有效的目标站点')
    return
  }

  submitting.value = true
  try {
    if (editing.value) {
      await updateAdminNotification(editing.value.id, payload)
      ElMessage.success('通知已保存')
    } else {
      await createAdminNotification(payload)
      ElMessage.success(payload.status === 'PUBLISHED' ? '通知已发布' : '草稿已保存')
    }
    dialogVisible.value = false
    await loadNotifications()
  } catch (cause) {
    ElMessage.error(toUserMessage(cause, 'save'))
  } finally {
    submitting.value = false
  }
}

async function toggleStatus(row: AdminNotification) {
  const next: AdminNotificationStatus = row.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED'
  if (next === 'DRAFT') {
    try {
      await ElMessageBox.confirm(
        `撤回「${row.title}」后，前台用户将不再看到这条通知。确认撤回？`,
        '撤回通知',
        {
          type: 'warning',
          confirmButtonText: '确认撤回',
          cancelButtonText: '取消',
        },
      )
    } catch {
      return
    }
  }

  try {
    const updated = await updateAdminNotificationStatus(row.id, next)
    const index = rows.value.findIndex((item) => item.id === row.id)
    if (index >= 0) rows.value[index] = updated
    ElMessage.success(next === 'PUBLISHED' ? '通知已发布' : '通知已撤回')
  } catch (cause) {
    ElMessage.error(toUserMessage(cause, 'save'))
  }
}

function remove(row: AdminNotification) {
  ElMessageBox.confirm(
    `确认删除「${row.title}」？删除后无法恢复，用户已读记录也会失效。`,
    '删除通知',
    {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    },
  )
    .then(async () => {
      try {
        await deleteAdminNotification(row.id)
        rows.value = rows.value.filter((item) => item.id !== row.id)
        ElMessage.success('通知已删除')
      } catch (cause) {
        ElMessage.error(toUserMessage(cause, 'delete'))
      }
    })
    .catch(() => undefined)
}

onMounted(refresh)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>消息通知</h1>
        <p>发布站内公告并选择目标站点，前台用户可在 Topbar 铃铛中查看并管理已读状态。</p>
      </div>
      <code>/api/admin/v1/notifications</code>
    </header>

    <div class="notification-overview">
      <div>
        <span>全部通知</span>
        <strong>{{ rows.length }}</strong>
      </div>
      <div>
        <span>已发布</span>
        <strong>{{ publishedCount }}</strong>
      </div>
      <div>
        <span>草稿</span>
        <strong>{{ draftCount }}</strong>
      </div>
      <div>
        <span>弹窗通知</span>
        <strong>{{ highPriorityCount }}</strong>
      </div>
    </div>

    <el-alert
      v-if="loadError"
      class="admin-alert"
      type="error"
      :closable="false"
      show-icon
      title="通知接口不可用"
    >
      <template #default>
        <div class="alert-content">
          <span>{{ loadError }}</span>
          <el-button link type="primary" @click="refresh">重新加载</el-button>
        </div>
      </template>
    </el-alert>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          class="admin-toolbar__search"
          placeholder="搜索标题 / 正文"
          clearable
        />
        <el-select v-model="query.status" class="admin-toolbar__filter">
          <el-option label="全部状态" value="all" />
          <el-option label="已发布" value="PUBLISHED" />
          <el-option label="草稿" value="DRAFT" />
        </el-select>
        <el-select v-model="query.site" class="admin-toolbar__filter">
          <el-option label="全部站点" value="all" />
          <el-option label="全局通知" value="global" />
          <el-option
            v-for="site in sites"
            :key="site.id"
            :label="site.displayName || site.siteKey"
            :value="String(site.id)"
          />
        </el-select>
        <span class="admin-toolbar__spacer" />
        <el-button :loading="loading" @click="refresh">刷新</el-button>
        <el-button type="primary" @click="openCreate">新建通知</el-button>
      </div>

      <div class="admin-table-wrap">
        <el-table v-loading="loading" :data="filteredRows" stripe>
          <el-table-column prop="id" label="ID" width="66" />
          <el-table-column label="通知" min-width="280">
            <template #default="{ row }">
              <div class="notification-cell">
                <strong>{{ row.title }}</strong>
                <span>{{ row.content }}</span>
              </div>
            </template>
          </el-table-column>
          <el-table-column label="目标站点" width="150" show-overflow-tooltip>
            <template #default="{ row }">{{ siteLabel(row.siteId) }}</template>
          </el-table-column>
          <el-table-column label="级别" width="104">
            <template #default="{ row }">
              <el-tag
                size="small"
                :type="row.priority === 'HIGH' ? 'danger' : 'info'"
                :effect="row.priority === 'HIGH' ? 'dark' : 'plain'"
              >
                {{ row.priority === 'HIGH' ? '高优先级' : '普通' }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="88">
            <template #default="{ row }">
              <el-tag size="small" :type="statusMeta(row.status).type">
                {{ statusMeta(row.status).label }}
              </el-tag>
            </template>
          </el-table-column>
          <el-table-column label="发布时间" width="148">
            <template #default="{ row }">{{ formatTime(row.publishedAt) }}</template>
          </el-table-column>
          <el-table-column label="更新时间" width="148">
            <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="176" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
              <el-button
                link
                :type="row.status === 'PUBLISHED' ? 'warning' : 'success'"
                @click="toggleStatus(row)"
              >
                {{ row.status === 'PUBLISHED' ? '撤回' : '发布' }}
              </el-button>
              <el-button link type="danger" @click="remove(row)">删除</el-button>
            </template>
          </el-table-column>
          <template #empty>
            <el-empty description="暂无通知，点击右上角「新建通知」开始发布" />
          </template>
        </el-table>
      </div>

      <p class="table-foot">
        全局通知会展示给所有站点；指定站点通知只对该站点账号可见。草稿不会出现在前台。
      </p>
    </el-card>

    <el-dialog
      v-model="dialogVisible"
      :title="editing ? '编辑通知' : '新建通知'"
      width="min(680px, calc(100vw - 24px))"
      top="7vh"
      destroy-on-close
    >
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="通知标题">
          <el-input
            v-model="form.title"
            maxlength="120"
            show-word-limit
            placeholder="例如：系统维护通知"
          />
        </el-form-item>
        <el-form-item label="通知正文">
          <el-input
            v-model="form.content"
            type="textarea"
            :rows="8"
            maxlength="10000"
            show-word-limit
            resize="vertical"
            placeholder="填写要展示给用户的完整通知内容"
          />
        </el-form-item>
        <div class="form-grid">
          <el-form-item label="目标站点">
            <el-select v-model="form.site" style="width: 100%">
              <el-option label="全部站点（全局）" value="global" />
              <el-option
                v-for="site in sites"
                :key="site.id"
                :label="`${site.displayName || site.siteKey} (#${site.id})`"
                :value="String(site.id)"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="保存状态">
            <el-select v-model="form.status" style="width: 100%">
              <el-option label="保存为草稿" value="DRAFT" />
              <el-option label="立即发布" value="PUBLISHED" />
            </el-select>
          </el-form-item>
          <el-form-item label="通知级别">
            <el-select v-model="form.priority" style="width: 100%">
              <el-option label="普通通知" value="NORMAL" />
              <el-option label="高优先级弹窗" value="HIGH" />
            </el-select>
          </el-form-item>
        </div>
        <p v-if="form.priority === 'HIGH'" class="priority-form-hint">
          发布后，未读用户进入前台时会收到弹窗提醒，确认前无法关闭。
        </p>
      </el-form>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submit">
          {{ form.status === 'PUBLISHED' ? '保存并发布' : '保存草稿' }}
        </el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.admin-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 14px;
}

.admin-page__head h1 {
  color: #1f2937;
  font-size: 18px;
  font-weight: 700;
}

.admin-page__head p {
  max-width: 720px;
  margin-top: 3px;
  color: #94a3b8;
  font-size: 12.5px;
  line-height: 1.6;
}

.admin-page__head code {
  flex: none;
  padding: 5px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #64748b;
  font-size: 11.5px;
}

.notification-overview {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
  max-width: 620px;
  margin-bottom: 14px;
}

.notification-overview > div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 13px;
  border: 1px solid #e6eaf0;
  border-radius: 7px;
  background: #fff;
}

.notification-overview span {
  color: #8a94a3;
  font-size: 11.5px;
}

.notification-overview strong {
  color: #334155;
  font-size: 17px;
  font-weight: 700;
}

.admin-alert {
  margin-bottom: 14px;
}

.alert-content {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__search {
  width: 240px;
}

.admin-toolbar__filter {
  width: 150px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.admin-table-wrap {
  overflow-x: auto;
}

.admin-table-wrap :deep(.el-table) {
  min-width: 1180px;
}

.notification-cell {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 3px;
}

.notification-cell strong {
  overflow: hidden;
  color: #334155;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.notification-cell span {
  overflow: hidden;
  color: #8a94a3;
  font-size: 12px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-foot {
  margin-top: 12px;
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(148, 163, 184, 0.1);
  color: #64748b;
  font-size: 12px;
  line-height: 1.6;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 0 14px;
}

.priority-form-hint {
  margin: -3px 0 8px;
  padding: 8px 10px;
  border: 1px solid #fed7aa;
  border-radius: 6px;
  background: #fff7ed;
  color: #9a3412;
  font-size: 12px;
  line-height: 1.55;
}

@media (max-width: 720px) {
  .admin-page {
    padding: 14px;
  }

  .admin-page__head {
    flex-direction: column;
    gap: 8px;
  }

  .notification-overview {
    max-width: none;
  }

  .notification-overview > div {
    padding: 9px 10px;
  }

  .admin-toolbar__search,
  .admin-toolbar__filter {
    width: 100%;
  }

  .admin-toolbar__spacer {
    display: none;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
