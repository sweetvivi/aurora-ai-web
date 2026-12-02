<script setup lang="ts">
/**
 * 运行日志（管理端）
 * ==================
 *
 * 一个页面看两件事：
 *   - 访问日志：一次 HTTP 请求一行。回答「谁在什么时候调了哪个接口、结果如何、慢在哪」；
 *   - 审计日志：一次写操作一行。回答「谁把哪个对象从什么改成了什么」。
 *
 * 两者用 `traceId` 串联：从审计记录点「查看该请求」直接跳到访问日志里那一条，
 * 这是排查里最常用的一步（先发现余额被改，再问那次请求还干了什么）。
 *
 * 交互约定：
 *   - 顶部时间范围是**唯一**的时间源，概览卡片、两张表都用它，避免「卡片是今天、表格是 7 天」；
 *   - 列表返回的正文是截断的，点详情再拉全文；
 *   - 自动刷新 15 秒，只刷概览和当前 Tab，切走页面时清掉定时器。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import {
  fetchAuditLogDetail,
  fetchAuditLogs,
  fetchLogOverview,
  fetchRequestLogDetail,
  fetchRequestLogs,
  type AdminAuditLog,
  type AdminLogOverview,
  type AdminRequestLog,
} from '@/api/logAdmin'
import { toUserMessage } from '@/utils/backendError'

type TagType = 'success' | 'warning' | 'danger' | 'info' | 'primary'
type RangeKey = '1h' | '24h' | '7d' | 'custom'
type TabKey = 'requests' | 'audits'

const PAGE_SIZE = 20

const activeTab = ref<TabKey>('requests')
const range = ref<RangeKey>('24h')
const customRange = ref<[string, string] | null>(null)
const autoRefresh = ref(false)
const refreshing = ref(false)

const overview = ref<AdminLogOverview | null>(null)
const overviewLoading = ref(false)

const requestQuery = reactive({
  keyword: '',
  level: 'all',
  outcome: 'all',
  method: 'all',
  status: 'all',
  page: 1,
  pageSize: PAGE_SIZE,
})
const requestList = ref<AdminRequestLog[]>([])
const requestTotal = ref(0)
const requestLoading = ref(false)

const auditQuery = reactive({
  keyword: '',
  action: '',
  target: '',
  outcome: 'all',
  page: 1,
  pageSize: PAGE_SIZE,
})
const auditList = ref<AdminAuditLog[]>([])
const auditTotal = ref(0)
const auditLoading = ref(false)

const drawerVisible = ref(false)
const drawerKind = ref<TabKey>('requests')
const drawerLoading = ref(false)
const requestDetail = ref<AdminRequestLog | null>(null)
const auditDetail = ref<AdminAuditLog | null>(null)

/* --------------------------- 文案与格式 --------------------------- */

const OUTCOME_LABELS: Record<string, string> = {
  SUCCESS: '成功',
  CLIENT_ERROR: '调用错误',
  SERVER_ERROR: '服务端错误',
  UPSTREAM_ERROR: '上游异常',
}

const ACTOR_LABELS: Record<string, string> = {
  ADMIN_KEY: '管理密钥',
  USER: '用户',
  SYSTEM: '系统',
}

/**
 * 访问日志的「身份」列。
 *
 * 后端已经按 user_id 现查了用户名，所以优先显示用户名：只给数字 id 时，排查得先跳去用户管理
 * 搜一遍 id 才知道是谁。id 仍然保留为副行，方便和用户管理页、上游 New API 对照。
 *
 * user_id 为空有两种完全不同的原因，不能都叫「匿名」：
 * - /api/admin/** 走的是 X-Admin-Key 鉴权，本来就没有登录用户，审计 Tab 把这类操作记成
 *   ADMIN_KEY / 「管理密钥」；
 * - 其余为空的是真的未登录访客。
 * 一律显示「匿名」，同一个管理操作在访问日志里看着像匿名用户、在审计里是管理密钥，
 * 排查时会误判成「管理端操作丢了身份」。
 */
function isAdminKeyRequest(row: { route: string | null; uri?: string | null }) {
  const path = row.route || row.uri || ''
  return path === '/api/admin' || path.startsWith('/api/admin/')
}

/** 后端查不到用户名 = 该账号已注销，此时只能拿 id 说话。 */
function isDeletedActor(row: { userId: number | null; username?: string | null }) {
  return row.userId != null && !row.username
}

function actorLabel(row: {
  userId: number | null
  username?: string | null
  route: string | null
  uri?: string | null
}) {
  if (row.username) return row.username
  if (row.userId != null) return `#${row.userId}`
  return isAdminKeyRequest(row) ? '管理密钥' : '匿名'
}

/** 详情抽屉里空间够，把用户名和 id 一起写出来。 */
function actorDetailLabel(row: {
  userId: number | null
  username?: string | null
  route: string | null
  uri?: string | null
}) {
  if (row.username) return `${row.username}（#${row.userId}）`
  if (row.userId != null) return `#${row.userId}（账号已注销）`
  return isAdminKeyRequest(row) ? '管理密钥（无登录用户）' : '匿名'
}

/** 审计「操作人」：USER 类型能查到名字就带上名字，其余类型（管理密钥、系统任务）保持原样。 */
function auditActorLabel(row: {
  actorType: string
  actorId: string | null
  actorUsername?: string | null
}) {
  const label = ACTOR_LABELS[row.actorType] ?? row.actorType
  if (row.actorUsername) return `${row.actorUsername}（${label} #${row.actorId}）`
  return row.actorId ? `${label}（${row.actorId}）` : label
}

function outcomeLabel(value: string) {
  return OUTCOME_LABELS[value] ?? value
}

function outcomeTag(value: string): TagType {
  if (value === 'SUCCESS') return 'success'
  if (value === 'UPSTREAM_ERROR') return 'danger'
  if (value === 'SERVER_ERROR') return 'danger'
  return 'warning'
}

function levelTag(level: string): TagType {
  if (level === 'ERROR') return 'danger'
  if (level === 'WARN') return 'warning'
  return 'primary'
}

/** 2xx 成功、3xx 跳转、4xx 调用错误、5xx 服务端问题 */
function statusTag(status: number): TagType {
  if (status >= 500) return 'danger'
  if (status >= 400) return 'warning'
  if (status >= 300) return 'info'
  return 'success'
}

function formatTime(value?: string | null) {
  if (!value) return '—'
  return value.replace('T', ' ').slice(0, 19)
}

function formatDuration(ms?: number | null) {
  if (ms == null) return '—'
  if (ms < 1000) return `${ms} ms`
  return `${(ms / 1000).toFixed(2)} s`
}

function dash(value?: string | number | null) {
  if (value === null || value === undefined || value === '') return '—'
  return String(value)
}

/** 后端可能存的是「格式可疑的原文」，解析失败就原样展示，不能因为一条脏数据让详情空掉。 */
function prettyJson(raw?: string | null) {
  if (!raw) return ''
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

function shortRoute(route?: string | null) {
  if (!route) return '(未匹配路由)'
  return route.replace(/^\/api\/(?:admin\/)?v1/, '')
}

/* --------------------------- 时间窗口 --------------------------- */

/** 用本地时区的 `YYYY-MM-DDTHH:mm:ss`：后端按 LocalDateTime 解析，不能传 UTC 的 Z 串。 */
function toLocalIso(date: Date) {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
    + `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function currentWindow(): { from: string; to: string } {
  if (range.value === 'custom' && customRange.value?.[0] && customRange.value?.[1]) {
    return { from: customRange.value[0], to: customRange.value[1] }
  }
  const hours = range.value === '1h' ? 1 : range.value === '7d' ? 24 * 7 : 24
  const to = new Date()
  return { from: toLocalIso(new Date(to.getTime() - hours * 3600 * 1000)), to: toLocalIso(to) }
}

const windowLabel = computed(() => {
  const { from, to } = currentWindow()
  return `${from.replace('T', ' ')} ~ ${to.slice(11)}`
})

/* --------------------------- 数据加载 --------------------------- */

async function loadOverview() {
  overviewLoading.value = true
  try {
    const { from, to } = currentWindow()
    overview.value = await fetchLogOverview({ from, to })
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    overviewLoading.value = false
  }
}

async function loadRequests() {
  requestLoading.value = true
  try {
    const { from, to } = currentWindow()
    const res = await fetchRequestLogs({
      keyword: requestQuery.keyword,
      level: requestQuery.level === 'all' ? undefined : requestQuery.level,
      outcome: requestQuery.outcome === 'all' ? undefined : requestQuery.outcome,
      method: requestQuery.method === 'all' ? undefined : requestQuery.method,
      status: requestQuery.status === 'all' ? undefined : requestQuery.status,
      from,
      to,
      page: requestQuery.page,
      pageSize: requestQuery.pageSize,
    })
    requestList.value = res.list
    requestTotal.value = res.total
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    requestLoading.value = false
  }
}

async function loadAudits() {
  auditLoading.value = true
  try {
    const { from, to } = currentWindow()
    const res = await fetchAuditLogs({
      keyword: auditQuery.keyword,
      action: auditQuery.action,
      target: auditQuery.target,
      outcome: auditQuery.outcome === 'all' ? undefined : auditQuery.outcome,
      from,
      to,
      page: auditQuery.page,
      pageSize: auditQuery.pageSize,
    })
    auditList.value = res.list
    auditTotal.value = res.total
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    auditLoading.value = false
  }
}

async function reload() {
  refreshing.value = true
  try {
    await Promise.all([loadOverview(), activeTab.value === 'requests' ? loadRequests() : loadAudits()])
  } finally {
    refreshing.value = false
  }
}

function onRangeChange() {
  requestQuery.page = 1
  auditQuery.page = 1
  void loadOverview()
  void (activeTab.value === 'requests' ? loadRequests() : loadAudits())
}

function resetRequestFilters() {
  requestQuery.keyword = ''
  requestQuery.level = 'all'
  requestQuery.outcome = 'all'
  requestQuery.method = 'all'
  requestQuery.status = 'all'
  requestQuery.page = 1
  void loadRequests()
}

function resetAuditFilters() {
  auditQuery.keyword = ''
  auditQuery.action = ''
  auditQuery.target = ''
  auditQuery.outcome = 'all'
  auditQuery.page = 1
  void loadAudits()
}

/** 从审计记录跳到那次请求的全部访问日志；用 trace_id 精确串起来。 */
function focusTrace(traceId?: string | null) {
  if (!traceId) return
  drawerVisible.value = false
  activeTab.value = 'requests'
  requestQuery.keyword = traceId
  requestQuery.page = 1
  void loadRequests()
}

/* --------------------------- 详情抽屉 --------------------------- */

async function openRequestDetail(row: AdminRequestLog) {
  drawerKind.value = 'requests'
  drawerVisible.value = true
  requestDetail.value = row
  auditDetail.value = null
  drawerLoading.value = true
  try {
    requestDetail.value = await fetchRequestLogDetail(row.id)
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    drawerLoading.value = false
  }
}

async function openAuditDetail(row: AdminAuditLog) {
  drawerKind.value = 'audits'
  drawerVisible.value = true
  auditDetail.value = row
  requestDetail.value = null
  drawerLoading.value = true
  try {
    auditDetail.value = await fetchAuditLogDetail(row.id)
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    drawerLoading.value = false
  }
}

const drawerTitle = computed(() =>
  drawerKind.value === 'requests' ? '访问日志详情' : '审计日志详情',
)

/** 审计的 changed_json 拍平成表格行：路径 / 改前 / 改后。 */
const changedRows = computed(() => {
  const raw = auditDetail.value?.changedJson
  if (!raw) return [] as Array<{ path: string; before: string; after: string }>
  try {
    const parsed = JSON.parse(raw) as Record<string, { from?: unknown; to?: unknown }>
    return Object.entries(parsed).map(([path, diff]) => ({
      path,
      before: stringifyValue(diff?.from),
      after: stringifyValue(diff?.to),
    }))
  } catch {
    // 列表里这条 JSON 是被截断的，详情还没回来时先不展示差异表，比显示半截 JSON 更好。
    return [] as Array<{ path: string; before: string; after: string }>
  }
})

function stringifyValue(value: unknown) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string') return value
  return JSON.stringify(value)
}

/** 列表里的「变更摘要」：JSON 被截断时退化成原文前缀，不抛错。 */
function changedSummary(row: AdminAuditLog) {
  const raw = row.changedJson
  if (!raw) return '—'
  try {
    const parsed = JSON.parse(raw) as Record<string, { from?: unknown; to?: unknown }>
    const entries = Object.entries(parsed)
    const first = entries[0]
    if (!first) return '无字段变化'
    const head = `${first[0]}: ${stringifyValue(first[1]?.from)} → ${stringifyValue(first[1]?.to)}`
    return entries.length > 1 ? `${head} 等 ${entries.length} 项` : head
  } catch {
    return raw
  }
}

/* --------------------------- 图表（纯 CSS 条形） --------------------------- */

function barWidth(value: number, max: number) {
  if (!max || max <= 0) return '0%'
  return `${Math.max(3, Math.round((value / max) * 100))}%`
}

const topRouteMax = computed(() =>
  Math.max(0, ...(overview.value?.topRoutes ?? []).map((item) => item.count)),
)
const slowRouteMax = computed(() =>
  Math.max(0, ...(overview.value?.slowRoutes ?? []).map((item) => item.avgMs)),
)
const errorCodeMax = computed(() =>
  Math.max(0, ...(overview.value?.errorCodes ?? []).map((item) => item.count)),
)
const auditActionMax = computed(() =>
  Math.max(0, ...(overview.value?.audits.actions ?? []).map((item) => item.count)),
)

/* --------------------------- 自动刷新 --------------------------- */

let refreshTimer: number | null = null

function stopAutoRefresh() {
  if (refreshTimer !== null) {
    window.clearInterval(refreshTimer)
    refreshTimer = null
  }
}

watch(autoRefresh, (enabled) => {
  stopAutoRefresh()
  if (!enabled) return
  refreshTimer = window.setInterval(() => {
    // 抽屉打开时不动：正在看某一条的全文，列表在背后跳动会让人以为看错了。
    if (drawerVisible.value) return
    void loadOverview()
    void (activeTab.value === 'requests' ? loadRequests() : loadAudits())
  }, 15000)
})

onMounted(() => {
  void loadOverview()
  void loadRequests()
  void loadAudits()
})

onBeforeUnmount(stopAutoRefresh)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div class="admin-page__title">
        <h1>运行日志</h1>
        <p>接口访问与关键数据变更记录，用 trace 串起同一次请求的全部细节 · 访问日志保留 7 天</p>
      </div>
      <div class="admin-page__actions">
        <el-radio-group v-model="range" size="small" @change="onRangeChange">
          <el-radio-button value="1h">近 1 小时</el-radio-button>
          <el-radio-button value="24h">近 24 小时</el-radio-button>
          <el-radio-button value="7d">近 7 天</el-radio-button>
          <el-radio-button value="custom">自定义</el-radio-button>
        </el-radio-group>
        <el-date-picker
          v-if="range === 'custom'"
          v-model="customRange"
          type="datetimerange"
          size="small"
          unlink-panels
          value-format="YYYY-MM-DDTHH:mm:ss"
          start-placeholder="开始时间"
          end-placeholder="结束时间"
          class="admin-page__range"
          @change="onRangeChange"
        />
        <el-switch v-model="autoRefresh" size="small" active-text="自动刷新" />
        <el-button size="small" type="primary" plain :loading="refreshing" @click="reload">
          刷新
        </el-button>
      </div>
    </header>

    <!-- 概览：四个数字 + 四张分布条。窗口与下方表格一致，数字才对得上。 -->
    <section v-loading="overviewLoading" class="stat-grid">
      <div class="stat-card stat-card--blue">
        <span class="stat-card__label">请求总数</span>
        <strong class="stat-card__value">{{ overview?.requests.total ?? '—' }}</strong>
        <span class="stat-card__hint">{{ windowLabel }}</span>
      </div>
      <div class="stat-card" :class="(overview?.requests.errorRate ?? 0) >= 5 ? 'stat-card--rose' : 'stat-card--green'">
        <span class="stat-card__label">错误率</span>
        <strong class="stat-card__value">{{ overview ? `${overview.requests.errorRate}%` : '—' }}</strong>
        <span class="stat-card__hint">
          4xx {{ overview?.requests.clientErrors ?? 0 }} · 5xx {{ overview?.requests.serverErrors ?? 0 }}
        </span>
      </div>
      <div class="stat-card stat-card--amber">
        <span class="stat-card__label">平均耗时</span>
        <strong class="stat-card__value">{{ overview ? formatDuration(overview.requests.avgMs) : '—' }}</strong>
        <span class="stat-card__hint">最慢 {{ overview ? formatDuration(overview.requests.maxMs) : '—' }}</span>
      </div>
      <div class="stat-card stat-card--teal">
        <span class="stat-card__label">数据变更</span>
        <strong class="stat-card__value">{{ overview?.audits.total ?? '—' }}</strong>
        <span class="stat-card__hint">失败 {{ overview?.audits.failures ?? 0 }} 次</span>
      </div>
    </section>

    <section class="chart-grid">
      <el-card shadow="never" class="chart-card">
        <template #header>
          <div class="chart-card__head">
            <span>调用量 Top 接口</span>
            <em>按请求次数</em>
          </div>
        </template>
        <div v-if="overview?.topRoutes.length" class="bar-list">
          <div v-for="item in overview.topRoutes" :key="item.route" class="bar-row">
            <span class="bar-row__label" :title="item.route">{{ shortRoute(item.route) }}</span>
            <span class="bar-row__track">
              <span class="bar-row__fill" :style="{ width: barWidth(item.count, topRouteMax) }" />
            </span>
            <span class="bar-row__value">{{ item.count }}</span>
          </div>
        </div>
        <el-empty v-else description="窗口内暂无请求" :image-size="54" />
      </el-card>

      <el-card shadow="never" class="chart-card">
        <template #header>
          <div class="chart-card__head">
            <span>最慢接口</span>
            <em>平均耗时，≥3 次调用</em>
          </div>
        </template>
        <div v-if="overview?.slowRoutes.length" class="bar-list">
          <div v-for="item in overview.slowRoutes" :key="item.route" class="bar-row">
            <span class="bar-row__label" :title="`${item.route} · ${item.count} 次 · ${item.errors} 错误`">
              {{ shortRoute(item.route) }}
            </span>
            <span class="bar-row__track">
              <span
                class="bar-row__fill bar-row__fill--amber"
                :style="{ width: barWidth(item.avgMs, slowRouteMax) }"
              />
            </span>
            <span class="bar-row__value">{{ item.avgMs }}ms</span>
          </div>
        </div>
        <el-empty v-else description="样本不足" :image-size="54" />
      </el-card>

      <el-card shadow="never" class="chart-card">
        <template #header>
          <div class="chart-card__head">
            <span>错误码分布</span>
            <em>返回给前端的具体错误</em>
          </div>
        </template>
        <div v-if="overview?.errorCodes.length" class="bar-list">
          <div v-for="item in overview.errorCodes" :key="item.key" class="bar-row">
            <span class="bar-row__label">{{ item.key }}</span>
            <span class="bar-row__track">
              <span
                class="bar-row__fill bar-row__fill--rose"
                :style="{ width: barWidth(item.count, errorCodeMax) }"
              />
            </span>
            <span class="bar-row__value">{{ item.count }}</span>
          </div>
        </div>
        <el-empty v-else description="窗口内没有错误" :image-size="54" />
      </el-card>

      <el-card shadow="never" class="chart-card">
        <template #header>
          <div class="chart-card__head">
            <span>审计动作分布</span>
            <em>谁改了什么</em>
          </div>
        </template>
        <div v-if="overview?.audits.actions.length" class="bar-list">
          <div v-for="item in overview.audits.actions" :key="item.key" class="bar-row">
            <span class="bar-row__label" :title="item.key">{{ item.key }}</span>
            <span class="bar-row__track">
              <span
                class="bar-row__fill bar-row__fill--teal"
                :style="{ width: barWidth(item.count, auditActionMax) }"
              />
            </span>
            <span class="bar-row__value">{{ item.count }}</span>
          </div>
        </div>
        <el-empty v-else description="窗口内没有变更" :image-size="54" />
      </el-card>
    </section>

    <el-card shadow="never" class="admin-card">
      <el-tabs v-model="activeTab">
        <el-tab-pane label="访问日志" name="requests">
          <div class="admin-toolbar">
            <el-input
              v-model="requestQuery.keyword"
              placeholder="搜索接口 / 路由 / traceId / 用户名 / 错误信息"
              clearable
              class="admin-toolbar__search"
              @keyup.enter="requestQuery.page = 1; loadRequests()"
              @clear="resetRequestFilters"
            />
            <el-select v-model="requestQuery.level" class="admin-toolbar__select" @change="requestQuery.page = 1; loadRequests()">
              <el-option label="全部级别" value="all" />
              <el-option label="INFO" value="INFO" />
              <el-option label="WARN" value="WARN" />
              <el-option label="ERROR" value="ERROR" />
            </el-select>
            <el-select v-model="requestQuery.status" class="admin-toolbar__select" @change="requestQuery.page = 1; loadRequests()">
              <el-option label="全部状态" value="all" />
              <el-option label="成功（&lt;400）" value="success" />
              <el-option label="调用错误（4xx）" value="client" />
              <el-option label="服务端错误（5xx）" value="server" />
            </el-select>
            <el-select v-model="requestQuery.method" class="admin-toolbar__select" @change="requestQuery.page = 1; loadRequests()">
              <el-option label="全部方法" value="all" />
              <el-option v-for="m in ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']" :key="m" :label="m" :value="m" />
            </el-select>
            <el-select v-model="requestQuery.outcome" class="admin-toolbar__select" @change="requestQuery.page = 1; loadRequests()">
              <el-option label="全部结果" value="all" />
              <el-option label="成功" value="SUCCESS" />
              <el-option label="调用错误" value="CLIENT_ERROR" />
              <el-option label="服务端错误" value="SERVER_ERROR" />
              <el-option label="上游异常" value="UPSTREAM_ERROR" />
            </el-select>
            <el-button type="primary" plain @click="requestQuery.page = 1; loadRequests()">查询</el-button>
            <el-button @click="resetRequestFilters">重置</el-button>
          </div>

          <el-table v-loading="requestLoading" :data="requestList" stripe>
            <el-table-column label="时间" width="168">
              <template #default="{ row }">
                <span class="cell-time">{{ formatTime(row.requestTime) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="方法" width="72">
              <template #default="{ row }">
                <span class="method" :class="`method--${row.httpMethod.toLowerCase()}`">{{ row.httpMethod }}</span>
              </template>
            </el-table-column>
            <el-table-column label="接口" min-width="220">
              <template #default="{ row }">
                <div class="cell-route__route" :title="row.route || row.uri">{{ row.route || '(未匹配)' }}</div>
                <div class="cell-route__uri" :title="row.uri">{{ row.uri }}</div>
              </template>
            </el-table-column>
            <el-table-column label="状态" width="76">
              <template #default="{ row }">
                <el-tag :type="statusTag(row.responseStatus)" size="small">{{ row.responseStatus }}</el-tag>
              </template>
            </el-table-column>
            <el-table-column label="结果" width="132">
              <template #default="{ row }">
                <div class="cell-outcome">
                  <el-tag :type="outcomeTag(row.outcome)" size="small" effect="plain">
                    {{ outcomeLabel(row.outcome) }}
                  </el-tag>
                  <div v-if="row.errorCode" class="cell-sub cell-outcome__code" :title="row.errorCode">
                    {{ row.errorCode }}
                  </div>
                </div>
              </template>
            </el-table-column>
            <el-table-column label="身份" width="130">
              <template #default="{ row }">
                <template v-if="row.username">
                  <span class="cell-name" :title="row.username">{{ row.username }}</span>
                  <div class="cell-sub">#{{ row.userId }}</div>
                </template>
                <el-tooltip
                  v-else-if="row.userId"
                  content="该账号已注销，日志里只剩 user_id"
                  placement="top"
                >
                  <span class="cell-muted">#{{ row.userId }}</span>
                </el-tooltip>
                <el-tooltip
                  v-else
                  :content="isAdminKeyRequest(row) ? '由管理密钥（X-Admin-Key）发起，没有登录用户身份' : '未登录访客'"
                  placement="top"
                >
                  <el-tag v-if="isAdminKeyRequest(row)" size="small" type="info" effect="plain">管理密钥</el-tag>
                  <span v-else class="cell-muted">匿名</span>
                </el-tooltip>
              </template>
            </el-table-column>
            <el-table-column prop="clientIp" label="IP" width="130" />
            <el-table-column label="耗时" width="84">
              <template #default="{ row }">{{ formatDuration(row.durationMs) }}</template>
            </el-table-column>
            <!-- 用 min-width 而不是固定宽度：错误信息大多为空，窄屏时让它先被压缩，
                 宽屏时再吸收剩余空间。接口列有 240 的下限，不会被它挤没。 -->
            <el-table-column prop="errorMessage" label="错误信息" min-width="120" show-overflow-tooltip />
            <el-table-column label="操作" width="72" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="openRequestDetail(row)">详情</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="admin-table__pager">
            <el-pagination
              v-model:current-page="requestQuery.page"
              v-model:page-size="requestQuery.pageSize"
              layout="total, sizes, prev, pager, next"
              :total="requestTotal"
              :page-sizes="[20, 50, 100]"
              @current-change="loadRequests"
              @size-change="requestQuery.page = 1; loadRequests()"
            />
          </div>
        </el-tab-pane>

        <el-tab-pane label="审计日志" name="audits">
          <div class="admin-toolbar">
            <el-input
              v-model="auditQuery.keyword"
              placeholder="搜索动作 / 对象 / 对象ID / 操作人"
              clearable
              class="admin-toolbar__search"
              @keyup.enter="auditQuery.page = 1; loadAudits()"
              @clear="resetAuditFilters"
            />
            <!-- 动作下拉的选项取自概览的「审计动作分布」，省去记 action 名字；allow-create 支持手输历史动作 -->
            <el-select
              v-model="auditQuery.action"
              class="admin-toolbar__input"
              placeholder="动作（全部）"
              filterable
              allow-create
              default-first-option
              clearable
              @change="auditQuery.page = 1; loadAudits()"
            >
              <el-option
                v-for="item in overview?.audits.actions ?? []"
                :key="item.key"
                :label="`${item.key}（${item.count}）`"
                :value="item.key"
              />
            </el-select>
            <el-input
              v-model="auditQuery.target"
              placeholder="对象（如 LLM_MODEL）"
              clearable
              class="admin-toolbar__input"
              @keyup.enter="auditQuery.page = 1; loadAudits()"
            />
            <el-select v-model="auditQuery.outcome" class="admin-toolbar__select" @change="auditQuery.page = 1; loadAudits()">
              <el-option label="全部结果" value="all" />
              <el-option label="成功" value="SUCCESS" />
              <el-option label="失败" value="FAILURE" />
            </el-select>
            <el-button type="primary" plain @click="auditQuery.page = 1; loadAudits()">查询</el-button>
            <el-button @click="resetAuditFilters">重置</el-button>
          </div>

          <el-table v-loading="auditLoading" :data="auditList" stripe>
            <el-table-column label="时间" width="168">
              <template #default="{ row }">
                <span class="cell-time">{{ formatTime(row.occurredAt) }}</span>
              </template>
            </el-table-column>
            <el-table-column label="动作" min-width="190">
              <template #default="{ row }">
                <span class="audit-action">{{ row.action }}</span>
              </template>
            </el-table-column>
            <el-table-column label="对象" min-width="150">
              <template #default="{ row }">
                <span>{{ row.target }}</span>
                <span v-if="row.targetId" class="cell-sub">#{{ row.targetId }}</span>
              </template>
            </el-table-column>
            <el-table-column label="变更内容" min-width="240" show-overflow-tooltip>
              <template #default="{ row }">{{ changedSummary(row) }}</template>
            </el-table-column>
            <el-table-column label="操作人" width="150">
              <template #default="{ row }">
                <template v-if="row.actorUsername">
                  <span class="cell-name" :title="row.actorUsername">{{ row.actorUsername }}</span>
                  <div class="cell-sub">#{{ row.actorId }}</div>
                </template>
                <template v-else>
                  {{ ACTOR_LABELS[row.actorType] ?? row.actorType }}
                  <div v-if="row.actorId" class="cell-sub">{{ row.actorId }}</div>
                </template>
              </template>
            </el-table-column>
            <el-table-column label="结果" width="90">
              <template #default="{ row }">
                <el-tag :type="row.outcome === 'SUCCESS' ? 'success' : 'danger'" size="small" effect="plain">
                  {{ row.outcome === 'SUCCESS' ? '成功' : '失败' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="耗时" width="92">
              <template #default="{ row }">{{ formatDuration(row.durationMs) }}</template>
            </el-table-column>
            <el-table-column label="操作" width="80" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="openAuditDetail(row)">详情</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="admin-table__pager">
            <el-pagination
              v-model:current-page="auditQuery.page"
              v-model:page-size="auditQuery.pageSize"
              layout="total, sizes, prev, pager, next"
              :total="auditTotal"
              :page-sizes="[20, 50, 100]"
              @current-change="loadAudits"
              @size-change="auditQuery.page = 1; loadAudits()"
            />
          </div>
        </el-tab-pane>
      </el-tabs>
    </el-card>

    <el-drawer v-model="drawerVisible" :title="drawerTitle" size="600px" destroy-on-close>
      <div v-loading="drawerLoading" class="detail">
        <!-- 访问日志详情 -->
        <template v-if="drawerKind === 'requests' && requestDetail">
          <div class="detail__head">
            <el-tag :type="statusTag(requestDetail.responseStatus)" size="small">
              {{ requestDetail.responseStatus }}
            </el-tag>
            <el-tag :type="outcomeTag(requestDetail.outcome)" size="small" effect="plain">
              {{ outcomeLabel(requestDetail.outcome) }}
            </el-tag>
            <el-tag :type="levelTag(requestDetail.level)" size="small" effect="plain">
              {{ requestDetail.level }}
            </el-tag>
            <span class="detail__duration">{{ formatDuration(requestDetail.durationMs) }}</span>
          </div>

          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="时间">{{ formatTime(requestDetail.requestTime) }}</el-descriptions-item>
            <el-descriptions-item label="traceId">{{ requestDetail.traceId }}</el-descriptions-item>
            <el-descriptions-item label="方法">{{ requestDetail.httpMethod }}</el-descriptions-item>
            <el-descriptions-item label="状态码">{{ requestDetail.responseStatus }}</el-descriptions-item>
            <el-descriptions-item label="身份">{{ actorDetailLabel(requestDetail) }}</el-descriptions-item>
            <el-descriptions-item label="站点">{{ dash(requestDetail.siteId) }}</el-descriptions-item>
            <el-descriptions-item label="IP">{{ dash(requestDetail.clientIp) }}</el-descriptions-item>
            <el-descriptions-item v-if="requestDetail.browser || requestDetail.os" label="浏览器">
              {{ dash(requestDetail.browser) }} / {{ dash(requestDetail.os) }}
            </el-descriptions-item>
            <el-descriptions-item label="路由" :span="2">{{ dash(requestDetail.route) }}</el-descriptions-item>
            <el-descriptions-item label="真实地址" :span="2">{{ requestDetail.uri }}</el-descriptions-item>
            <el-descriptions-item v-if="requestDetail.queryString" label="查询串" :span="2">
              {{ requestDetail.queryString }}
            </el-descriptions-item>
            <el-descriptions-item v-if="requestDetail.bizType || requestDetail.bizId" label="业务对象" :span="2">
              {{ dash(requestDetail.bizType) }} {{ requestDetail.bizId ? `#${requestDetail.bizId}` : '' }}
            </el-descriptions-item>
            <el-descriptions-item label="User-Agent" :span="2">
              <span class="detail__ua">{{ dash(requestDetail.userAgent) }}</span>
            </el-descriptions-item>
            <el-descriptions-item v-if="requestDetail.errorCode" label="错误码">{{ requestDetail.errorCode }}</el-descriptions-item>
            <el-descriptions-item v-if="requestDetail.errorMessage" label="错误信息" :span="2">
              {{ requestDetail.errorMessage }}
            </el-descriptions-item>
          </el-descriptions>

          <template v-if="requestDetail.requestBody">
            <h4 class="detail__title">请求参数（已脱敏、超长已截断）</h4>
            <pre class="code-block">{{ prettyJson(requestDetail.requestBody) }}</pre>
          </template>
          <template v-if="requestDetail.errorDetails">
            <h4 class="detail__title">错误明细</h4>
            <pre class="code-block">{{ prettyJson(requestDetail.errorDetails) }}</pre>
          </template>
          <template v-if="requestDetail.upstreamJson">
            <h4 class="detail__title">上游调用</h4>
            <pre class="code-block">{{ prettyJson(requestDetail.upstreamJson) }}</pre>
          </template>
        </template>

        <!-- 审计日志详情 -->
        <template v-else-if="drawerKind === 'audits' && auditDetail">
          <div class="detail__head">
            <el-tag :type="auditDetail.outcome === 'SUCCESS' ? 'success' : 'danger'" size="small">
              {{ auditDetail.outcome === 'SUCCESS' ? '成功' : '失败' }}
            </el-tag>
            <span class="detail__action">{{ auditDetail.action }}</span>
            <span class="detail__duration">{{ formatDuration(auditDetail.durationMs) }}</span>
          </div>

          <el-descriptions :column="2" border size="small">
            <el-descriptions-item label="时间">{{ formatTime(auditDetail.occurredAt) }}</el-descriptions-item>
            <el-descriptions-item label="traceId">{{ dash(auditDetail.traceId) }}</el-descriptions-item>
            <el-descriptions-item label="对象">{{ auditDetail.target }}</el-descriptions-item>
            <el-descriptions-item label="对象 ID">{{ dash(auditDetail.targetId) }}</el-descriptions-item>
            <el-descriptions-item label="操作人">
              {{ auditActorLabel(auditDetail) }}
            </el-descriptions-item>
            <el-descriptions-item label="IP">{{ dash(auditDetail.clientIp) }}</el-descriptions-item>
            <el-descriptions-item label="路由" :span="2">{{ dash(auditDetail.route) }}</el-descriptions-item>
            <el-descriptions-item v-if="auditDetail.errorMessage" label="错误信息" :span="2">
              {{ auditDetail.errorMessage }}
            </el-descriptions-item>
          </el-descriptions>

          <div class="detail__link">
            <el-button
              v-if="auditDetail.traceId"
              link
              type="primary"
              @click="focusTrace(auditDetail.traceId)"
            >
              查看这次请求的访问日志 →
            </el-button>
          </div>

          <template v-if="changedRows.length">
            <h4 class="detail__title">变更字段</h4>
            <el-table :data="changedRows" size="small" border>
              <el-table-column prop="path" label="字段" min-width="140" />
              <el-table-column prop="before" label="变更前" min-width="140" show-overflow-tooltip />
              <el-table-column prop="after" label="变更后" min-width="140" show-overflow-tooltip />
            </el-table>
          </template>

          <template v-if="auditDetail.beforeJson">
            <h4 class="detail__title">变更前快照</h4>
            <pre class="code-block">{{ prettyJson(auditDetail.beforeJson) }}</pre>
          </template>
          <template v-if="auditDetail.afterJson">
            <h4 class="detail__title">变更后快照</h4>
            <pre class="code-block">{{ prettyJson(auditDetail.afterJson) }}</pre>
          </template>
          <el-empty
            v-if="!auditDetail.beforeJson && !auditDetail.afterJson && !changedRows.length"
            description="这次操作没有记录字段变化"
            :image-size="54"
          />
        </template>
      </div>
    </el-drawer>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.admin-page__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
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

.admin-page__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.admin-page__range {
  width: 340px;
}

/* ------------------------------ 概览卡片 ------------------------------ */

.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 14px;
  min-height: 96px;
}

.stat-card {
  --card-accent: #2563eb;
  --card-accent-bg: #eff6ff;
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 16px 18px;
  border: 1px solid #e5e7eb;
  border-left: 3px solid var(--card-accent);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 23 42 / 4%);
}

.stat-card--blue {
  --card-accent: #2563eb;
  --card-accent-bg: #eff6ff;
}

.stat-card--green {
  --card-accent: #15803d;
  --card-accent-bg: #f0fdf4;
}

.stat-card--rose {
  --card-accent: #be123c;
  --card-accent-bg: #fff1f2;
}

.stat-card--amber {
  --card-accent: #b45309;
  --card-accent-bg: #fffbeb;
}

.stat-card--teal {
  --card-accent: #0f766e;
  --card-accent-bg: #f0fdfa;
}

.stat-card__label {
  font-size: 13px;
  font-weight: 600;
  color: #475569;
}

.stat-card__value {
  margin-top: 6px;
  font-size: 26px;
  line-height: 1.2;
  font-weight: 700;
  color: #0f172a;
}

.stat-card__hint {
  margin-top: 4px;
  font-size: 12px;
  color: #94a3b8;
}

/* ------------------------------ 分布条 ------------------------------ */

.chart-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  margin-top: 14px;
}

.chart-card :deep(.el-card__header) {
  padding: 11px 16px;
}

.chart-card :deep(.el-card__body) {
  padding: 12px 16px 6px;
}

.chart-card__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  color: #1f2937;
  font-size: 13.5px;
  font-weight: 600;
}

.chart-card__head em {
  color: #94a3b8;
  font-size: 11px;
  font-style: normal;
  font-weight: 400;
}

.bar-list {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.bar-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 12.5px;
}

.bar-row__label {
  flex: none;
  width: 46%;
  overflow: hidden;
  color: #475569;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bar-row__track {
  flex: 1;
  height: 7px;
  border-radius: 999px;
  background: #f1f5f9;
  overflow: hidden;
}

.bar-row__fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #3b82f6, #2563eb);
}

.bar-row__fill--amber {
  background: linear-gradient(90deg, #fbbf24, #d97706);
}

.bar-row__fill--rose {
  background: linear-gradient(90deg, #fb7185, #e11d48);
}

.bar-row__fill--teal {
  background: linear-gradient(90deg, #2dd4bf, #0f766e);
}

.bar-row__value {
  flex: none;
  min-width: 48px;
  color: #334155;
  font-variant-numeric: tabular-nums;
  text-align: right;
}

/* ------------------------------ 表格 ------------------------------ */

.admin-card {
  margin-top: 14px;
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__search {
  width: 280px;
}

.admin-toolbar__input {
  width: 220px;
}

.admin-toolbar__select {
  width: 150px;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.cell-route__route {
  color: #1f2937;
  font-size: 13px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-route__uri {
  color: #94a3b8;
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-sub {
  display: block;
  margin-top: 2px;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.35;
}

/* 用户名用等宽：tmpreg01 与 tmpregO1、log-check 与 log_check 这类差别才看得出来。
   字号跟表格正文一致（13px）：之前 12px 比旁边的「匿名」还小，扫表时反而不像主信息 */
.cell-name {
  display: block;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 14px;
  font-weight: 500;
  color: #1f2937;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 结果列：中文标签在窄列里会被逐字折行，看着像排版坏了；错误码同样只给一行，超出省略 */
.cell-outcome {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  min-width: 0;
}

.cell-outcome :deep(.el-tag) {
  max-width: 100%;
  white-space: nowrap;
}

.cell-outcome__code {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 未登录访客：灰色但不参与「管理密钥」那种标签，避免两种空值看起来像同一件事。
   字号与用户名列对齐，否则同一个单元格里「匿名」比用户名还显眼 */
.cell-muted {
  color: #94a3b8;
  font-size: 14px;
}

/* 19 个字符的时间戳必须单行：换行后整列视觉高度翻倍，扫表格时很碍眼 */
.cell-time {
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.method {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  font-weight: 700;
  color: #475569;
}

.method--get {
  color: #15803d;
}

.method--post {
  color: #2563eb;
}

.method--put,
.method--patch {
  color: #b45309;
}

.method--delete {
  color: #be123c;
}

.audit-action {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12.5px;
  color: #1f2937;
}

/* ------------------------------ 详情抽屉 ------------------------------ */

.detail__head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.detail__duration {
  margin-left: auto;
  color: #64748b;
  font-size: 13px;
  font-variant-numeric: tabular-nums;
}

.detail__action {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 13px;
  font-weight: 600;
  color: #1f2937;
}

.detail__title {
  margin: 18px 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: #334155;
}

.detail__ua {
  word-break: break-all;
}

.detail__link {
  margin-top: 10px;
}

.code-block {
  max-height: 260px;
  margin: 0;
  padding: 10px 12px;
  overflow: auto;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  background: #f8fafc;
  color: #334155;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11.5px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
}

@media (max-width: 1100px) {
  .chart-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 760px) {
  .admin-page {
    padding: 16px;
  }

  .admin-toolbar__search,
  .admin-toolbar__input,
  .admin-toolbar__select,
  .admin-page__range {
    width: 100%;
  }
}
</style>
