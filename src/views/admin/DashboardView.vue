<script setup lang="ts">
import { computed, onMounted, ref, type Component } from 'vue'
import {
  Coin,
  Connection,
  Cpu,
  MagicStick,
  Monitor,
  Notification,
  Refresh,
  View,
} from '@element-plus/icons-vue'
import {
  fetchDashboardOverview,
  fetchDashboardStats,
  type DashboardOverview,
  type DashboardSourceKey,
  type DashboardStats,
} from '@/api/dashboardAdmin'
import DailyNewUsersChart from './components/DailyNewUsersChart.vue'
import { toUserMessage } from '@/utils/backendError'

type PeriodDays = 7 | 30 | 90

interface DashboardCard {
  key: DashboardSourceKey
  label: string
  value: string
  hint: string
  icon: Component
  tone: 'blue' | 'cyan' | 'amber' | 'green' | 'rose'
}

const SOURCE_LABELS: Record<DashboardSourceKey, string> = {
  providers: '供应商',
  models: '模型',
  agents: '智能体',
  sites: '站点',
  banners: 'Banner',
}

const numberFormatter = new Intl.NumberFormat('zh-CN')
const overview = ref<DashboardOverview | null>(null)
const stats = ref<DashboardStats | null>(null)
const overviewLoading = ref(false)
const statsLoading = ref(false)
const overviewError = ref('')
const statsError = ref('')
const periodDays = ref<PeriodDays>(30)
let latestStatsRequest = 0

function countText(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : numberFormatter.format(value)
}

function activeHint(total: number | null, active: number | null): string {
  if (total === null || active === null) return '接口暂不可用'
  return `启用 ${active} / 共 ${total}`
}

function statsHint(readyHint: string): string {
  if (statsError.value) {
    return stats.value ? '刷新失败，保留上次结果' : '接口暂不可用'
  }
  return stats.value ? readyHint : '正在读取'
}

const cards = computed<DashboardCard[]>(() => {
  const data = overview.value
  return [
    {
      key: 'providers',
      label: '模型供应商',
      value: countText(data?.providers.total),
      hint: data ? activeHint(data.providers.total, data.providers.active) : '正在读取',
      icon: Connection,
      tone: 'blue',
    },
    {
      key: 'models',
      label: '模型',
      value: countText(data?.models.total),
      hint: data ? activeHint(data.models.total, data.models.active) : '正在读取',
      icon: Cpu,
      tone: 'cyan',
    },
    {
      key: 'agents',
      label: '智能体',
      value: countText(data?.agents.total),
      hint: data?.agents.total === null ? '接口暂不可用' : '平台智能体总数',
      icon: MagicStick,
      tone: 'amber',
    },
    {
      key: 'sites',
      label: '站点',
      value: countText(data?.sites.total),
      hint: data ? activeHint(data.sites.total, data.sites.active) : '正在读取',
      icon: Monitor,
      tone: 'green',
    },
    {
      key: 'banners',
      label: '顶部 Banner',
      value: countText(data?.banners.total),
      hint: data ? activeHint(data.banners.total, data.banners.active) : '正在读取',
      icon: Notification,
      tone: 'rose',
    },
  ]
})

const updatedText = computed(() => {
  const timestamps = [overview.value?.updatedAt, stats.value?.generatedAt]
    .map((value) => value ? new Date(value).getTime() : Number.NaN)
    .filter((value) => Number.isFinite(value))
  if (!timestamps.length) return '尚未完成统计'
  return `统计时间 ${new Date(Math.max(...timestamps)).toLocaleString('zh-CN', { hour12: false })}`
})

const errorText = computed(() => {
  const messages = (overview.value?.errors ?? [])
    .map((item) => `${SOURCE_LABELS[item.source]}：${item.message}`)
  if (overviewError.value) messages.unshift(`平台资源：${overviewError.value}`)
  if (statsError.value) messages.unshift(`访问与用户统计：${statsError.value}`)
  return messages.join('；')
})

async function loadOverview() {
  overviewLoading.value = true
  try {
    overview.value = await fetchDashboardOverview()
    overviewError.value = ''
  } catch (error) {
    overviewError.value = toUserMessage(error, 'load')
  } finally {
    overviewLoading.value = false
  }
}

async function loadStats(days: PeriodDays = periodDays.value) {
  const requestId = ++latestStatsRequest
  statsLoading.value = true
  statsError.value = ''
  try {
    const result = await fetchDashboardStats(days)
    if (requestId !== latestStatsRequest) return
    stats.value = result
  } catch (error) {
    if (requestId !== latestStatsRequest) return
    statsError.value = toUserMessage(error, 'load')
  } finally {
    if (requestId === latestStatsRequest) statsLoading.value = false
  }
}

function selectPeriod(days: PeriodDays) {
  if (days === periodDays.value && stats.value && !statsError.value) return
  periodDays.value = days
  void loadStats(days)
}

function refreshAll() {
  void Promise.all([loadOverview(), loadStats()])
}

onMounted(refreshAll)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>数据概览</h1>
        <p>访问、消费、用户增长与平台资源统计</p>
      </div>
      <div class="admin-page__actions">
        <span class="admin-page__updated">{{ updatedText }}</span>
        <el-button
          :icon="Refresh"
          :loading="overviewLoading || statsLoading"
          @click="refreshAll"
        >
          刷新
        </el-button>
      </div>
    </header>

    <el-alert
      v-if="errorText"
      class="admin-page__alert"
      type="warning"
      :closable="false"
      show-icon
      title="部分数据加载失败"
      :description="errorText"
    />

    <section class="primary-grid" aria-label="全站核心指标">
      <article class="stat-card stat-card--teal stat-card--primary">
        <div class="stat-card__top">
          <span class="stat-card__icon" aria-hidden="true">
            <el-icon><View /></el-icon>
          </span>
          <span v-if="statsError" class="stat-card__state">接口异常</span>
        </div>
        <span class="stat-card__value">{{ countText(stats?.totalVisits) }}</span>
        <span class="stat-card__label">网站浏览量</span>
        <span class="stat-card__hint">{{ statsHint('累计前台页面访问') }}</span>
      </article>

      <article class="stat-card stat-card--orange stat-card--primary">
        <div class="stat-card__top">
          <span class="stat-card__icon" aria-hidden="true">
            <el-icon><Coin /></el-icon>
          </span>
          <span v-if="statsError" class="stat-card__state">接口异常</span>
        </div>
        <span class="stat-card__value">{{ countText(stats?.totalTokens) }}</span>
        <span class="stat-card__label">本站总消费 Token</span>
        <span class="stat-card__hint">{{ statsHint('累计全部对话与智能体用量') }}</span>
      </article>
    </section>

    <DailyNewUsersChart
      :daily="stats?.newUsers.daily ?? []"
      :loading="statsLoading"
      :error="statsError"
      :period-days="periodDays"
      @select-period="selectPeriod"
      @retry="loadStats()"
    />

    <section class="resource-section" aria-labelledby="resource-section-title">
      <div class="section-heading">
        <h2 id="resource-section-title">平台资源</h2>
        <span>配置项实时计数</span>
      </div>
    </section>

    <section v-loading="overviewLoading" class="stat-grid">
      <article
        v-for="card in cards"
        :key="card.key"
        class="stat-card"
        :class="`stat-card--${card.tone}`"
      >
        <div class="stat-card__top">
          <span class="stat-card__icon" aria-hidden="true">
            <el-icon><component :is="card.icon" /></el-icon>
          </span>
          <span
            v-if="overview && !overview.sources[card.key].available"
            class="stat-card__state"
          >
            接口异常
          </span>
        </div>
        <span class="stat-card__value">{{ card.value }}</span>
        <span class="stat-card__label">{{ card.label }}</span>
        <span class="stat-card__hint">{{ card.hint }}</span>
      </article>
    </section>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 24px;
}

.admin-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 20px;
}

.admin-page__head h1 {
  font-size: 20px;
  line-height: 1.35;
  font-weight: 700;
  color: #111827;
}

.admin-page__head p {
  margin-top: 4px;
  font-size: 13px;
  color: #64748b;
}

.admin-page__actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex: none;
}

.admin-page__updated {
  font-size: 12px;
  color: #94a3b8;
  white-space: nowrap;
}

.admin-page__alert {
  margin-bottom: 16px;
}

.primary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.resource-section {
  margin-top: 24px;
}

.section-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 12px;
}

.section-heading h2 {
  color: #0f172a;
  font-size: 15px;
  font-weight: 700;
}

.section-heading span {
  color: #94a3b8;
  font-size: 11px;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 14px;
  min-height: 164px;
}

.stat-card {
  --card-accent: #2563eb;
  --card-accent-bg: #eff6ff;
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 18px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgb(15 23 42 / 4%);
}

.stat-card--blue {
  --card-accent: #2563eb;
  --card-accent-bg: #eff6ff;
}

.stat-card--cyan {
  --card-accent: #0891b2;
  --card-accent-bg: #ecfeff;
}

.stat-card--amber {
  --card-accent: #b45309;
  --card-accent-bg: #fffbeb;
}

.stat-card--green {
  --card-accent: #15803d;
  --card-accent-bg: #f0fdf4;
}

.stat-card--rose {
  --card-accent: #be123c;
  --card-accent-bg: #fff1f2;
}

.stat-card--teal {
  --card-accent: #0f766e;
  --card-accent-bg: #f0fdfa;
}

.stat-card--orange {
  --card-accent: #c2410c;
  --card-accent-bg: #fff7ed;
}

.stat-card--primary {
  min-height: 154px;
  padding: 21px 22px;
}

.stat-card--primary .stat-card__value {
  font-size: 34px;
}

.stat-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 32px;
  margin-bottom: 8px;
}

.stat-card__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 8px;
  background: var(--card-accent-bg);
  color: var(--card-accent);
  font-size: 17px;
}

.stat-card__state {
  padding: 2px 7px;
  border-radius: 4px;
  background: #fff7ed;
  color: #c2410c;
  font-size: 11px;
  line-height: 18px;
}

.stat-card__value {
  font-size: 30px;
  line-height: 1.2;
  font-weight: 700;
  color: #0f172a;
  overflow-wrap: anywhere;
}

.stat-card__label {
  margin-top: 7px;
  font-size: 14px;
  font-weight: 600;
  color: #334155;
}

.stat-card__hint {
  margin-top: 3px;
  font-size: 12px;
  color: #94a3b8;
}

@media (max-width: 900px) {
  .admin-page {
    padding: 18px;
  }

  .admin-page__head {
    align-items: stretch;
    flex-direction: column;
  }

  .admin-page__actions {
    justify-content: space-between;
  }

  .stat-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 520px) {
  .admin-page {
    padding: 14px;
  }

  .admin-page__actions {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }

  .admin-page__updated {
    white-space: normal;
  }

  .primary-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .section-heading {
    align-items: flex-start;
    flex-direction: column;
    gap: 3px;
  }

  .stat-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
