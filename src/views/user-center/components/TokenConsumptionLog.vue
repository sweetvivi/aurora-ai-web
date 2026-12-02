<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { AlertCircle, ChevronLeft, ChevronRight } from 'lucide-vue-next'
import {
  getTokenConsumptionLogs,
  type TokenConsumptionLogItem,
  type TokenConsumptionLogType,
} from '@/api/usage'
import { useAccountUsageSummary } from '@/composables/useAccountUsageSummary'
import { quotaMoney, useBalanceCurrency } from '@/composables/useBalanceCurrency'
import { LOG_DIGITS_OPTIONS, resolveRates } from '@/utils/money'
import { toUserMessage } from '@/errors'

const page = ref(1)
const pageSize = ref(20)
const total = ref(0)
const items = ref<TokenConsumptionLogItem[]>([])
const loading = ref(false)
const error = ref('')

let requestSequence = 0

const { snapshot } = useAccountUsageSummary()
const { format: formatMoney, label: currencyLabelText } = useBalanceCurrency()
/** 逐笔扣费的额度单位 / 汇率沿用余额快照里的口径，与后台同一套常量。 */
const rates = computed(() =>
  resolveRates(snapshot.value?.quotaPerUnit, snapshot.value?.usdExchangeRate),
)

const numberFormatter = new Intl.NumberFormat('zh-CN')
const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const totalPages = computed(() => Math.max(1, Math.ceil(total.value / Math.max(1, pageSize.value))))
const canGoPrevious = computed(() => page.value > 1)
const canGoNext = computed(() => page.value < totalPages.value)

function formatNumber(value: number): string {
  return numberFormatter.format(value)
}

/**
 * 逐笔扣费按 **quota** 现算，与后台 `formatLogQuota(log.quota)` 同源同精度。
 *
 * 不用后端给的 `amountCny`：那个值已经被 HALF_UP 到 4 位，再除汇率反推美元会多一层误差，
 * 而这种量级的差值正好落在日志要看的第 5、6 位小数上。
 *
 * 精度也用日志档（4 / 6 位）而不是余额档（2 / 4 位）：一次调用常常只花 `$0.000123`，
 * 用余额口径渲染整列都是 `$0.0001`，看不出哪笔更贵。
 */
function formatAmount(item: TokenConsumptionLogItem): string {
  return formatMoney(quotaMoney(item.quota, rates.value), LOG_DIGITS_OPTIONS)
}

/**
 * 金额按「方向」渲染：退款 / 充值是加号（绿色），扣费维持黑色。
 *
 * 后端给的都是正数，方向只体现在 `type` 上 —— 与 New API 后台同一口径，
 * 不能靠符号猜。运维行（系统 / 报错）没有金额，显示 `—` 而不是「¥0.0000」。
 */
function formatSignedAmount(item: TokenConsumptionLogItem): string {
  if (item.quota <= 0) return '—'
  const amount = formatAmount(item)
  const incoming = item.type === 'refund' || item.type === 'topup'
  return incoming ? `+${amount}` : amount
}

const TYPE_LABELS: Record<TokenConsumptionLogType, string> = {
  consume: '扣费',
  refund: '退款',
  topup: '充值',
  system: '系统',
}

function typeLabel(item: TokenConsumptionLogItem): string {
  return TYPE_LABELS[item.type] ?? '系统'
}

/** 模型列：充值 / 系统行没有模型名，用固定文案占位，避免整行看起来像坏了 */
function modelText(item: TokenConsumptionLogItem): string {
  if (item.modelName) return item.modelName
  if (item.type === 'topup') return '账户充值'
  if (item.type === 'refund') return '失败任务退款'
  return '系统记录'
}

/** 退款 / 充值行没有 Token 概念，显示 0 会让人以为「退了 0 个 Token」 */
function tokensText(value: number, item: TokenConsumptionLogItem): string {
  return item.type === 'consume' ? formatNumber(value) : '—'
}

function durationText(item: TokenConsumptionLogItem): string {
  return item.type === 'consume' ? formatDuration(item.useTime) : '—'
}

function formatDuration(value: number): string {
  return value > 0 ? `${formatNumber(value)} 秒` : '< 1 秒'
}

function formatTime(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '--' : dateFormatter.format(date)
}

function readableError(value: unknown): string {
  const raw = value instanceof Error ? value.message : ''
  if (/being upgraded|retry shortly/i.test(raw)) {
    return '消费日志权限正在同步，请稍后重试'
  }
  const message = toUserMessage(value, 'load')
  if (message === '加载失败' || message === '操作失败，请稍后重试') {
    return '消费日志加载失败，请稍后重试'
  }
  return message
}

async function refresh(targetPage = page.value): Promise<void> {
  const request = ++requestSequence
  loading.value = true
  error.value = ''
  try {
    const result = await getTokenConsumptionLogs(targetPage, pageSize.value)
    if (request !== requestSequence) return
    page.value = result.page
    pageSize.value = result.pageSize
    total.value = result.total
    items.value = result.items
  } catch (loadError) {
    if (request !== requestSequence) return
    error.value = readableError(loadError)
  } finally {
    if (request === requestSequence) loading.value = false
  }
}

function goTo(targetPage: number) {
  if (loading.value || targetPage < 1 || targetPage > totalPages.value) return
  if (targetPage === page.value && items.value.length > 0) return
  void refresh(targetPage)
}

onBeforeUnmount(() => {
  requestSequence += 1
})

defineExpose({ refresh })
</script>

<template>
  <section class="consumption-panel" aria-labelledby="consumption-title">
    <header class="consumption-header">
      <div>
        <h2 id="consumption-title">账户流水</h2>
        <p>逐笔查看扣费、失败任务退款与充值记录；金额前的 + 表示额度回到账户</p>
      </div>
      <span v-if="!loading && !error" class="record-count">共 {{ formatNumber(total) }} 条</span>
    </header>

    <div v-if="error" class="log-state error-state" role="alert">
      <AlertCircle :size="21" aria-hidden="true" />
      <div>
        <strong>消费日志加载失败</strong>
        <span>{{ error }}</span>
      </div>
      <button type="button" @click="refresh()">重新加载</button>
    </div>

    <div v-else-if="loading" class="log-skeleton" aria-label="正在加载消费日志">
      <span v-for="index in 5" :key="index">
        <i></i>
        <i></i>
        <i></i>
        <i></i>
      </span>
    </div>

    <div v-else-if="items.length === 0" class="log-state empty-state">
      <strong>暂无流水记录</strong>
      <span>完成一次模型调用、或任务失败退款后，这里会显示对应的额度变动</span>
    </div>

    <template v-else>
      <div class="log-table-wrap">
        <table class="log-table">
          <thead>
            <tr>
              <th scope="col">请求时间</th>
              <th scope="col">模型</th>
              <th scope="col" class="numeric">输入 Token</th>
              <th scope="col" class="numeric">输出 Token</th>
              <th scope="col" class="numeric">金额（{{ currencyLabelText }}）</th>
              <th scope="col" class="numeric">耗时</th>
              <th scope="col">类型</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in items" :key="item.id" :class="`row-${item.type}`">
              <td class="time-cell">{{ formatTime(item.createdAt) }}</td>
              <td>
                <span class="model-name" :title="modelText(item)">{{ modelText(item) }}</span>
              </td>
              <td class="numeric">{{ tokensText(item.promptTokens, item) }}</td>
              <td class="numeric">{{ tokensText(item.completionTokens, item) }}</td>
              <td class="numeric amount-cell" :class="{ 'is-incoming': item.type === 'refund' }">
                {{ formatSignedAmount(item) }}
              </td>
              <td class="numeric">{{ durationText(item) }}</td>
              <td>
                <span class="type-cell">
                  <span class="type-tag" :class="`is-${item.type}`">{{ typeLabel(item) }}</span>
                  <span v-if="item.type === 'consume'" class="stream-hint">
                    {{ item.stream ? '流式' : '非流式' }}
                  </span>
                </span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div class="mobile-log-list">
        <article
          v-for="item in items"
          :key="item.id"
          class="mobile-log-item"
          :class="`row-${item.type}`"
        >
          <div class="mobile-log-heading">
            <strong :title="modelText(item)">{{ modelText(item) }}</strong>
            <span class="amount-cell" :class="{ 'is-incoming': item.type === 'refund' }">
              {{ formatSignedAmount(item) }}
            </span>
          </div>
          <div class="mobile-log-time">
            <span>{{ formatTime(item.createdAt) }}</span>
            <span class="type-tag" :class="`is-${item.type}`">{{ typeLabel(item) }}</span>
          </div>
          <dl>
            <div>
              <dt>输入</dt>
              <dd>{{ tokensText(item.promptTokens, item) }}</dd>
            </div>
            <div>
              <dt>输出</dt>
              <dd>{{ tokensText(item.completionTokens, item) }}</dd>
            </div>
            <div>
              <dt>耗时</dt>
              <dd>{{ durationText(item) }}</dd>
            </div>
          </dl>
        </article>
      </div>

      <footer class="pagination">
        <span>第 {{ formatNumber(page) }} / {{ formatNumber(totalPages) }} 页</span>
        <div>
          <button
            type="button"
            aria-label="上一页"
            title="上一页"
            :disabled="!canGoPrevious || loading"
            @click="goTo(page - 1)"
          >
            <ChevronLeft :size="16" />
          </button>
          <button
            type="button"
            aria-label="下一页"
            title="下一页"
            :disabled="!canGoNext || loading"
            @click="goTo(page + 1)"
          >
            <ChevronRight :size="16" />
          </button>
        </div>
      </footer>
    </template>
  </section>
</template>

<style scoped>
.consumption-panel {
  min-width: 0;
  padding: 24px;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

.consumption-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.consumption-header h2 {
  margin: 0;
  color: #0f172a;
  font-size: 16px;
  font-weight: 700;
}

.consumption-header p {
  margin: 6px 0 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.5;
}

.record-count {
  flex-shrink: 0;
  color: #94a3b8;
  font-size: 11px;
}

.log-table-wrap {
  margin-top: 20px;
  overflow-x: auto;
  border: 1px solid #edf2f7;
  border-radius: 8px;
}

.log-table {
  width: 100%;
  min-width: 804px;
  border-collapse: collapse;
  table-layout: fixed;
  color: #475569;
  font-size: 11px;
}

.log-table th {
  height: 38px;
  padding: 0 12px;
  border-bottom: 1px solid #e8eef5;
  background: #f8fafc;
  color: #94a3b8;
  font-size: 10px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
}

.log-table td {
  height: 50px;
  padding: 0 12px;
  border-bottom: 1px solid #f1f5f9;
  vertical-align: middle;
}

.log-table tbody tr:last-child td {
  border-bottom: 0;
}

.log-table tbody tr:hover {
  background: #fafcff;
}

.log-table .numeric {
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.log-table th:nth-child(1) {
  width: 158px;
}

.log-table th:nth-child(2) {
  width: 170px;
}

.log-table th:nth-child(3),
.log-table th:nth-child(4) {
  width: 96px;
}

.log-table th:nth-child(5) {
  width: 92px;
}

.log-table th:nth-child(6) {
  width: 80px;
}

/* 类型列要放下「扣费 + 流式」两个短语，给足宽度免得折行 */
.log-table th:nth-child(7) {
  width: 112px;
}

.time-cell {
  color: #64748b;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.model-name {
  display: block;
  overflow: hidden;
  color: #1e293b;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.amount-cell {
  color: #0f172a;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* 退回账户的额度用绿色：与扣费用同一列时，方向要一眼能分辨 */
.amount-cell.is-incoming {
  color: #059669;
}

.type-cell {
  display: flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.type-tag {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  height: 22px;
  padding: 0 7px;
  border-radius: 5px;
  background: #f1f5f9;
  color: #64748b;
  font-size: 10px;
  white-space: nowrap;
}

.type-tag.is-consume {
  background: #f1f5f9;
  color: #475569;
}

.type-tag.is-refund {
  background: #ecfdf5;
  color: #047857;
}

.type-tag.is-topup {
  background: #eff6ff;
  color: #2563eb;
}

.type-tag.is-system {
  background: #f8fafc;
  color: #94a3b8;
}

.stream-hint {
  flex-shrink: 0;
  color: #94a3b8;
  font-size: 10px;
  white-space: nowrap;
}

/* 退款行整行给一点点底色，长列表里也能被扫到 */
.log-table tbody tr.row-refund {
  background: #fbfefc;
}

.log-table tbody tr.row-refund:hover {
  background: #f4fdf8;
}

.mobile-log-list {
  display: none;
}

.pagination {
  min-height: 42px;
  padding-top: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  color: #94a3b8;
  font-size: 11px;
}

.pagination > div {
  display: flex;
  gap: 6px;
}

.pagination button {
  width: 30px;
  height: 30px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #dbe5f1;
  border-radius: 6px;
  background: #ffffff;
  color: #475569;
  cursor: pointer;
}

.pagination button:hover:not(:disabled) {
  border-color: #bfdbfe;
  background: #f8fbff;
  color: #2563eb;
}

.pagination button:disabled {
  background: #f8fafc;
  color: #cbd5e1;
  cursor: default;
}

.log-state {
  min-height: 184px;
  margin-top: 20px;
  padding: 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px dashed #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  color: #94a3b8;
  font-size: 11px;
  text-align: center;
}

.log-state strong {
  color: #475569;
  font-size: 13px;
}

.error-state {
  color: #dc2626;
}

.error-state > div {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.error-state button {
  height: 30px;
  margin-top: 5px;
  padding: 0 12px;
  border: 1px solid #fecaca;
  border-radius: 6px;
  background: #ffffff;
  color: #b91c1c;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.log-skeleton {
  margin-top: 20px;
  overflow: hidden;
  border: 1px solid #edf2f7;
  border-radius: 8px;
}

.log-skeleton > span {
  min-height: 50px;
  padding: 0 12px;
  display: grid;
  grid-template-columns: 1.6fr 1.2fr 0.8fr 0.8fr;
  align-items: center;
  gap: 24px;
  border-bottom: 1px solid #f1f5f9;
}

.log-skeleton > span:last-child {
  border-bottom: 0;
}

.log-skeleton i {
  height: 9px;
  border-radius: 4px;
  background: linear-gradient(90deg, #f1f5f9, #e2e8f0, #f1f5f9);
  animation: log-pulse 1.35s ease-in-out infinite alternate;
}

@keyframes log-pulse {
  from {
    opacity: 0.55;
  }
  to {
    opacity: 1;
  }
}

@media (max-width: 720px) {
  .consumption-panel {
    padding: 18px 16px;
  }

  .consumption-header {
    align-items: center;
  }

  .log-table-wrap {
    display: none;
  }

  .mobile-log-list {
    margin-top: 16px;
    display: flex;
    flex-direction: column;
    gap: 9px;
  }

  .mobile-log-item {
    min-width: 0;
    padding: 13px;
    border: 1px solid #edf2f7;
    border-radius: 8px;
    background: #fbfdff;
  }

  .mobile-log-item.row-refund {
    border-color: #d1fae5;
    background: #f6fefb;
  }

  .mobile-log-heading {
    min-width: 0;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }

  .mobile-log-heading strong {
    min-width: 0;
    overflow: hidden;
    color: #1e293b;
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .mobile-log-heading .amount-cell {
    flex-shrink: 0;
    font-size: 12px;
  }

  .mobile-log-time {
    margin-top: 7px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    color: #94a3b8;
    font-size: 10px;
  }

  .mobile-log-item dl {
    margin: 12px 0 0;
    padding-top: 10px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
    border-top: 1px solid #edf2f7;
  }

  .mobile-log-item dl > div {
    min-width: 0;
  }

  .mobile-log-item dt {
    color: #94a3b8;
    font-size: 10px;
  }

  .mobile-log-item dd {
    margin: 4px 0 0;
    overflow-wrap: anywhere;
    color: #475569;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }

  .pagination {
    min-height: 38px;
    padding-top: 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .log-skeleton i {
    animation: none;
  }
}
</style>
