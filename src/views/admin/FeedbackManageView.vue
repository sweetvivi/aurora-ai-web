<script setup lang="ts">
/**
 * 管理端 · 意见反馈
 * ==================
 *
 * 前台 `/feedback` 提交的内容在这里集中处理：筛 / 看 / 标记已处理 / 删。
 * 反馈正文是用户原话，**不提供编辑**——改一句就可能把问题描述改造成另一个问题，
 * 需要补充信息时按联系方式去沟通，而不是在后台改字。
 *
 * 状态只有两态（NEW / HANDLED），与后端 `FeedbackService.STATUSES` 对齐；
 * 顶部「待处理」的数字来自后端独立统计，不受当前筛选影响，避免筛到「已处理」后
 * 数字变 0 而误以为没有积压。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import {
  deleteAdminFeedback,
  fetchAdminFeedback,
  updateAdminFeedbackStatus,
  type AdminFeedback,
  type AdminFeedbackStatus,
} from '@/api/feedbackAdmin'
import type { FeedbackCategory } from '@/api/feedback'
import { toUserMessage } from '@/utils/backendError'

const CATEGORY_META: Record<FeedbackCategory, { label: string; type: 'primary' | 'danger' | 'warning' | 'info' | 'success' }> = {
  FEATURE: { label: '功能建议', type: 'primary' },
  BUG: { label: '问题反馈', type: 'danger' },
  BILLING: { label: '付费与余额', type: 'warning' },
  OTHER: { label: '其他', type: 'info' },
}

type StatusFilter = 'all' | AdminFeedbackStatus
type CategoryFilter = 'all' | FeedbackCategory

const query = reactive({
  keyword: '',
  status: 'all' as StatusFilter,
  category: 'all' as CategoryFilter,
  page: 1,
  pageSize: 20,
})

const list = ref<AdminFeedback[]>([])
const total = ref(0)
const pendingCount = ref(0)
const loading = ref(false)
const loadError = ref('')
const actingId = ref<number | null>(null)

const detail = ref<AdminFeedback | null>(null)
const drawerVisible = ref(false)

const statusTabs = computed(() => [
  { value: 'all' as StatusFilter, label: '全部' },
  { value: 'NEW' as StatusFilter, label: `待处理 ${pendingCount.value}` },
  { value: 'HANDLED' as StatusFilter, label: '已处理' },
])

/**
 * 窄屏下操作列不能钉在右侧：表格本身要横向滚动，固定列会把中间的列整块盖住，
 * 只剩「编号 / 操作」两列可读。这里退化成普通列，让它跟着表格一起滚。
 */
const isNarrow = ref(false)
let narrowQuery: MediaQueryList | null = null

function syncNarrow(event?: MediaQueryListEvent) {
  isNarrow.value = event?.matches ?? narrowQuery?.matches ?? false
}

async function fetchList() {
  loading.value = true
  loadError.value = ''
  try {
    const result = await fetchAdminFeedback({
      keyword: query.keyword,
      status: query.status === 'all' ? undefined : query.status,
      category: query.category === 'all' ? undefined : query.category,
      page: query.page,
      pageSize: query.pageSize,
    })
    list.value = result.list
    total.value = result.total
    pendingCount.value = result.pendingCount
    // 删掉最后一页的最后一条时，页码会悬空；退一页重取，避免停在空表格上。
    if (!result.list.length && result.total > 0 && query.page > 1) {
      query.page -= 1
      await fetchList()
    }
  } catch (error) {
    loadError.value = toUserMessage(error, 'load')
  } finally {
    loading.value = false
  }
}

function search() {
  query.page = 1
  void fetchList()
}

function resetFilters() {
  query.keyword = ''
  query.status = 'all'
  query.category = 'all'
  query.page = 1
  void fetchList()
}

function switchStatus(value: StatusFilter) {
  if (query.status === value) return
  query.status = value
  query.page = 1
  void fetchList()
}

function openDetail(row: AdminFeedback) {
  detail.value = row
  drawerVisible.value = true
}

/** 抽屉里的行是列表对象的引用，改状态后要同步回列表里的那一条。 */
function syncRow(updated: AdminFeedback) {
  const index = list.value.findIndex((item) => item.id === updated.id)
  if (index >= 0) list.value[index] = updated
  if (detail.value?.id === updated.id) detail.value = updated
}

async function setStatus(row: AdminFeedback, status: AdminFeedbackStatus) {
  if (actingId.value !== null) return
  actingId.value = row.id
  try {
    const updated = await updateAdminFeedbackStatus(row.id, status)
    syncRow(updated)
    // 待处理数是全库口径，按新旧状态差量调整，避免为了一个数字再跑一次列表请求。
    if (row.status !== status) {
      pendingCount.value = Math.max(
        0,
        pendingCount.value + (status === 'HANDLED' ? -1 : 1),
      )
    }
    ElMessage.success(status === 'HANDLED' ? '已标记为已处理' : '已恢复为待处理')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    actingId.value = null
  }
}

async function remove(row: AdminFeedback) {
  try {
    await ElMessageBox.confirm(`确认删除反馈 #${row.id}？删除后无法恢复。`, '删除反馈', {
      type: 'warning',
      confirmButtonText: '确认删除',
      cancelButtonText: '取消',
    })
  } catch {
    return
  }
  actingId.value = row.id
  try {
    await deleteAdminFeedback(row.id)
    if (row.status === 'NEW') pendingCount.value = Math.max(0, pendingCount.value - 1)
    if (detail.value?.id === row.id) drawerVisible.value = false
    ElMessage.success('已删除')
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
  } finally {
    actingId.value = null
  }
}

async function copyContact(value: string) {
  if (!value) return
  try {
    await navigator.clipboard.writeText(value)
    ElMessage.success('联系方式已复制')
  } catch {
    ElMessage.warning('复制失败，请手动选中复制')
  }
}

function formatTime(value: string) {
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

function categoryMeta(category: FeedbackCategory) {
  return CATEGORY_META[category] ?? { label: category, type: 'info' as const }
}

onMounted(() => {
  narrowQuery = window.matchMedia('(max-width: 1200px)')
  syncNarrow()
  narrowQuery.addEventListener('change', syncNarrow)
  void fetchList()
})

onBeforeUnmount(() => {
  narrowQuery?.removeEventListener('change', syncNarrow)
})
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>意见反馈</h1>
        <p>
          前台「意见反馈」页提交的内容集中在这里，当前待处理 {{ pendingCount }} 条。处理完记得标记状态，下次打开就只剩没看的。
        </p>
      </div>
      <el-button :icon="Refresh" :loading="loading" @click="fetchList">刷新</el-button>
    </header>

    <el-alert
      v-if="loadError"
      class="admin-alert"
      type="error"
      :closable="false"
      show-icon
      title="反馈接口不可用"
    >
      <template #default>
        <div class="alert-content">
          <span>{{ loadError }}</span>
          <el-button link type="primary" @click="fetchList">重新加载</el-button>
        </div>
      </template>
    </el-alert>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-radio-group :model-value="query.status" @change="switchStatus($event as StatusFilter)">
          <el-radio-button v-for="tab in statusTabs" :key="tab.value" :value="tab.value">
            {{ tab.label }}
          </el-radio-button>
        </el-radio-group>
        <el-select v-model="query.category" class="admin-toolbar__filter" @change="search">
          <el-option label="全部类型" value="all" />
          <el-option label="功能建议" value="FEATURE" />
          <el-option label="问题反馈" value="BUG" />
          <el-option label="付费与余额" value="BILLING" />
          <el-option label="其他" value="OTHER" />
        </el-select>
        <el-input
          v-model="query.keyword"
          class="admin-toolbar__search"
          placeholder="搜索内容 / 联系方式 / 用户名 / 编号"
          clearable
          @keyup.enter="search"
          @clear="search"
        />
        <el-button type="primary" plain @click="search">查询</el-button>
        <el-button @click="resetFilters">重置</el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe row-key="id">
        <el-table-column prop="id" label="编号" width="72" />
        <el-table-column label="提交时间" width="160">
          <template #default="{ row }">{{ formatTime(row.createdAt) }}</template>
        </el-table-column>
        <el-table-column label="类型" width="104">
          <template #default="{ row }">
            <el-tag size="small" :type="categoryMeta(row.category).type" effect="plain">
              {{ categoryMeta(row.category).label }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="内容" min-width="220" show-overflow-tooltip>
          <template #default="{ row }">
            <button type="button" class="content-cell" @click="openDetail(row)">
              {{ row.content }}
            </button>
          </template>
        </el-table-column>
        <el-table-column label="联系方式" width="156" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.contact" class="contact-cell" @click="copyContact(row.contact)">
              {{ row.contact }}
            </span>
            <span v-else class="muted">未留</span>
          </template>
        </el-table-column>
        <el-table-column label="用户" width="108" show-overflow-tooltip>
          <template #default="{ row }">
            <span v-if="row.username">{{ row.username }}</span>
            <span v-else-if="row.userId" class="muted">#{{ row.userId }}</span>
            <span v-else class="muted">游客</span>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="88">
          <template #default="{ row }">
            <el-tag size="small" :type="row.status === 'NEW' ? 'warning' : 'success'">
              {{ row.status === 'NEW' ? '待处理' : '已处理' }}
            </el-tag>
          </template>
        </el-table-column>
        <!-- 来源页面只放在详情抽屉里：表格列一多就要横向滚动，反而把内容挤成一条缝 -->
        <el-table-column label="操作" width="216" :fixed="isNarrow ? false : 'right'">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">详情</el-button>
            <el-button
              link
              :type="row.status === 'NEW' ? 'success' : 'info'"
              :loading="actingId === row.id"
              @click="setStatus(row, row.status === 'NEW' ? 'HANDLED' : 'NEW')"
            >
              {{ row.status === 'NEW' ? '标记已处理' : '恢复待处理' }}
            </el-button>
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty :description="query.status === 'NEW' ? '没有待处理的反馈' : '暂无反馈'" />
        </template>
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

    <el-drawer
      v-model="drawerVisible"
      title="反馈详情"
      size="min(520px, calc(100vw - 24px))"
      destroy-on-close
    >
      <template v-if="detail">
        <div class="detail-head">
          <el-tag size="small" :type="categoryMeta(detail.category).type" effect="plain">
            {{ categoryMeta(detail.category).label }}
          </el-tag>
          <el-tag size="small" :type="detail.status === 'NEW' ? 'warning' : 'success'">
            {{ detail.status === 'NEW' ? '待处理' : '已处理' }}
          </el-tag>
          <span class="detail-head__id">#{{ detail.id }}</span>
        </div>

        <div class="detail-content">{{ detail.content }}</div>

        <el-descriptions :column="1" border size="small" class="detail-meta">
          <el-descriptions-item label="提交时间">
            {{ formatTime(detail.createdAt) }}
          </el-descriptions-item>
          <el-descriptions-item label="用户">
            <template v-if="detail.username">
              {{ detail.username }}
              <span class="muted">（#{{ detail.userId }}）</span>
            </template>
            <template v-else-if="detail.userId">
              账号 #{{ detail.userId }}（已无法解析用户名）
            </template>
            <template v-else>游客（未登录提交）</template>
          </el-descriptions-item>
          <el-descriptions-item label="联系方式">
            <template v-if="detail.contact">
              {{ detail.contact }}
              <el-button link type="primary" size="small" @click="copyContact(detail.contact)">
                复制
              </el-button>
            </template>
            <span v-else class="muted">未留</span>
          </el-descriptions-item>
          <el-descriptions-item label="来源页面">
            <code v-if="detail.pageUrl" class="page-cell">{{ detail.pageUrl }}</code>
            <span v-else class="muted">—</span>
          </el-descriptions-item>
        </el-descriptions>

        <div class="detail-actions">
          <el-button
            v-if="detail.status === 'NEW'"
            type="success"
            :loading="actingId === detail.id"
            @click="setStatus(detail, 'HANDLED')"
          >
            标记已处理
          </el-button>
          <el-button
            v-else
            :loading="actingId === detail.id"
            @click="setStatus(detail, 'NEW')"
          >
            恢复待处理
          </el-button>
          <el-button type="danger" plain @click="remove(detail)">删除</el-button>
        </div>
      </template>
    </el-drawer>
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
  width: 280px;
}

.admin-toolbar__filter {
  width: 140px;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.content-cell {
  max-width: 100%;
  display: block;
  overflow: hidden;
  padding: 0;
  border: 0;
  background: transparent;
  color: #334155;
  font: inherit;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.content-cell:hover {
  color: #2563eb;
  text-decoration: underline;
}

.contact-cell {
  color: #2563eb;
  cursor: pointer;
}

.contact-cell:hover {
  text-decoration: underline;
}

.page-cell {
  padding: 1px 5px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #64748b;
  font-size: 11.5px;
}

.muted {
  color: #b6c2d2;
}

/* ── 详情抽屉 ── */
.detail-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.detail-head__id {
  margin-left: auto;
  color: #94a3b8;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.detail-content {
  padding: 14px;
  border: 1px solid #e6eaf0;
  border-radius: 8px;
  background: #f8fafc;
  color: #1f2937;
  font-size: 13px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.detail-meta {
  margin-top: 14px;
}

.detail-actions {
  margin-top: 18px;
  display: flex;
  gap: 10px;
}

@media (max-width: 760px) {
  .admin-page {
    padding: 16px;
  }

  .admin-page__head {
    flex-direction: column;
    gap: 10px;
  }

  .admin-toolbar__search,
  .admin-toolbar__filter {
    width: 100%;
  }
}
</style>
