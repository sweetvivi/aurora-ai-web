<script setup lang="ts">
import { computed, ref } from 'vue'
import { AlertCircle } from 'lucide-vue-next'
import type { TokenUsageHistory, UsagePeriodDays } from '@/api/usage'

const props = defineProps<{
  history: TokenUsageHistory | null
  loading: boolean
  error: string
  periodDays: UsagePeriodDays
}>()

const emit = defineEmits<{
  selectPeriod: [days: UsagePeriodDays]
  retry: []
}>()

const periods: Array<{ days: UsagePeriodDays; label: string }> = [
  { days: 7, label: '近 7 天' },
  { days: 30, label: '近 30 天' },
  { days: 90, label: '近 90 天' },
]

const hoveredIndex = ref<number | null>(null)

const numberFormatter = new Intl.NumberFormat('zh-CN')
const compactFormatter = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

const daily = computed(() => props.history?.daily ?? [])
const maxUsage = computed(() =>
  daily.value.reduce((maximum, item) => Math.max(maximum, item.totalTokens), 0),
)
const chartMax = computed(() => niceMaximum(maxUsage.value))
const hasUsage = computed(() => maxUsage.value > 0)
const axisTicks = computed(() =>
  [1, 0.75, 0.5, 0.25, 0].map((ratio) => ({
    ratio,
    value: chartMax.value * ratio,
  })),
)
const chartMinWidth = computed(() => {
  const count = Math.max(daily.value.length, 7)
  return Math.max(560, count * (count > 30 ? 11 : 22))
})
const activeItem = computed(() =>
  hoveredIndex.value === null ? null : daily.value[hoveredIndex.value] ?? null,
)

function niceMaximum(value: number): number {
  if (value <= 0) return 1
  const exponent = 10 ** Math.floor(Math.log10(value))
  const fraction = value / exponent
  const niceFraction = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10
  return niceFraction * exponent
}

function formatNumber(value?: number): string {
  return typeof value === 'number' ? numberFormatter.format(value) : '--'
}

function formatAxis(value: number): string {
  return compactFormatter.format(value)
}

function formatShortDate(value: string): string {
  return value.slice(5).replace('-', '/')
}

function formatFullDate(value: string): string {
  return value.replaceAll('-', '.')
}

function shouldShowLabel(index: number): boolean {
  if (daily.value.length <= 7) return true
  const interval = daily.value.length <= 30 ? 5 : 15
  return index % interval === 0 || index === daily.value.length - 1
}

function stackStyle(total: number) {
  if (total <= 0) return { height: '0%' }
  return { height: `${Math.max(2, (total / chartMax.value) * 100)}%` }
}

function segmentStyle(value: number, total: number) {
  if (total <= 0) return { height: '0%' }
  return { height: `${Math.max(0, (value / total) * 100)}%` }
}

function tooltipEdgeClass(index: number) {
  return {
    'edge-start': index < 2,
    'edge-end': index >= daily.value.length - 2,
  }
}

function showTooltip(index: number) {
  hoveredIndex.value = index
}

function hideTooltip(index: number) {
  if (hoveredIndex.value === index) hoveredIndex.value = null
}
</script>

<template>
  <section class="usage-panel">
    <header class="usage-header">
      <div>
        <h2>Token 用量</h2>
        <p>按自然日汇总对话与智能体用量</p>
      </div>
      <div class="period-switch" role="tablist" aria-label="选择用量统计周期">
        <button
          v-for="period in periods"
          :key="period.days"
          type="button"
          role="tab"
          :aria-selected="periodDays === period.days"
          :class="{ active: periodDays === period.days }"
          @click="emit('selectPeriod', period.days)"
        >
          {{ period.label }}
        </button>
      </div>
    </header>

    <div class="usage-overview">
      <div class="overview-total">
        <span>本周期总用量</span>
        <strong>{{ formatNumber(history?.totalTokens) }}</strong>
        <small>Token</small>
      </div>
      <div class="series-summary">
        <span class="series-item">
          <i class="legend-dot prompt"></i>
          输入 {{ formatNumber(history?.totalPromptTokens) }}
        </span>
        <span class="series-item">
          <i class="legend-dot completion"></i>
          输出 {{ formatNumber(history?.totalCompletionTokens) }}
        </span>
      </div>
    </div>

    <div v-if="error" class="chart-state error-state">
      <AlertCircle :size="22" aria-hidden="true" />
      <div>
        <strong>用量明细加载失败</strong>
        <span>{{ error }}</span>
      </div>
      <button type="button" @click="emit('retry')">重新加载</button>
    </div>

    <div v-else-if="loading" class="chart-skeleton" aria-label="正在加载用量明细">
      <div class="skeleton-y-axis"></div>
      <div class="skeleton-bars">
        <span v-for="index in 18" :key="index" :style="{ height: `${20 + (index % 6) * 11}%` }"></span>
      </div>
    </div>

    <div v-else class="chart-layout">
      <div class="y-axis" aria-hidden="true">
        <span v-for="tick in axisTicks" :key="tick.ratio">{{ formatAxis(tick.value) }}</span>
      </div>
      <div class="chart-scroll">
        <div class="chart-plot" :style="{ minWidth: hasUsage ? `${chartMinWidth}px` : '0px' }">
          <div class="grid-lines" aria-hidden="true">
            <span v-for="tick in axisTicks" :key="tick.ratio"></span>
          </div>
          <div v-if="hasUsage" class="bars">
            <button
              v-for="(item, index) in daily"
              :key="item.date"
              type="button"
              class="bar-column"
              :aria-label="`${formatFullDate(item.date)}，输入 ${formatNumber(item.promptTokens)}，输出 ${formatNumber(item.completionTokens)} Token`"
              @mouseenter="showTooltip(index)"
              @mouseleave="hideTooltip(index)"
              @focus="showTooltip(index)"
              @blur="hideTooltip(index)"
            >
              <span
                v-if="activeItem?.date === item.date"
                class="bar-tooltip"
                :class="tooltipEdgeClass(index)"
              >
                <strong>{{ formatFullDate(item.date) }}</strong>
                <span><i class="legend-dot prompt"></i>输入 <b>{{ formatNumber(item.promptTokens) }}</b></span>
                <span><i class="legend-dot completion"></i>输出 <b>{{ formatNumber(item.completionTokens) }}</b></span>
                <span class="tooltip-total">合计 <b>{{ formatNumber(item.totalTokens) }}</b></span>
              </span>
              <span class="bar-stack" :style="stackStyle(item.totalTokens)">
                <span
                  class="bar-segment completion"
                  :style="segmentStyle(item.completionTokens, item.totalTokens)"
                ></span>
                <span
                  class="bar-segment prompt"
                  :style="segmentStyle(item.promptTokens, item.totalTokens)"
                ></span>
              </span>
              <span v-show="shouldShowLabel(index)" class="x-label">
                {{ formatShortDate(item.date) }}
              </span>
            </button>
          </div>
          <div v-if="!hasUsage" class="empty-chart">
            <strong>所选周期暂无 Token 用量</strong>
            <span>产生对话用量后，这里会按天显示</span>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.usage-panel {
  min-width: 0;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  padding: 24px;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

.usage-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.usage-header h2 {
  margin: 0;
  color: #0f172a;
  font-size: 16px;
  font-weight: 700;
}

.usage-header p {
  margin: 6px 0 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.5;
}

.period-switch {
  display: inline-flex;
  flex-shrink: 0;
  gap: 2px;
  padding: 3px;
  background: #f1f5f9;
  border-radius: 8px;
}

.period-switch button {
  min-width: 72px;
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background-color 0.18s, color 0.18s, box-shadow 0.18s;
}

.period-switch button:hover {
  color: #1e293b;
}

.period-switch button.active {
  background: #ffffff;
  color: #1d4ed8;
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.1);
}

.usage-overview {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 24px;
  margin-top: 24px;
  padding-bottom: 20px;
  border-bottom: 1px solid #f1f5f9;
}

.overview-total {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
}

.overview-total > span {
  margin-right: 8px;
  color: #64748b;
  font-size: 12px;
}

.overview-total strong {
  color: #0f172a;
  font-size: 28px;
  font-weight: 700;
  line-height: 1;
  overflow-wrap: anywhere;
}

.overview-total small {
  color: #94a3b8;
  font-size: 11px;
}

.series-summary {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 16px;
}

.series-item {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}

.legend-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 2px;
}

.legend-dot.prompt {
  background: #3b82f6;
}

.legend-dot.completion {
  background: #93c5fd;
}

.chart-layout {
  display: flex;
  min-width: 0;
  margin-top: 20px;
}

.y-axis {
  width: 52px;
  height: 284px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 0 10px 28px 0;
  box-sizing: border-box;
  color: #94a3b8;
  font-size: 10px;
  text-align: right;
}

.chart-scroll {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
}

.chart-plot {
  position: relative;
  height: 284px;
  box-sizing: border-box;
}

.grid-lines {
  position: absolute;
  inset: 0 0 28px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  pointer-events: none;
}

.grid-lines span {
  display: block;
  border-top: 1px dashed #e8eef5;
}

.bars {
  position: absolute;
  inset: 0 0 28px;
  display: grid;
  grid-template-columns: repeat(v-bind('daily.length || 7'), minmax(0, 1fr));
  gap: v-bind('daily.length > 30 ? "2px" : "6px"');
  align-items: end;
}

.bar-column {
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  cursor: crosshair;
}

.bar-column:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 3px;
  border-radius: 4px;
}

.bar-stack {
  width: min(22px, 68%);
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  overflow: hidden;
  border-radius: 3px 3px 1px 1px;
  transition: opacity 0.16s;
}

.bar-column:hover .bar-stack,
.bar-column:focus-visible .bar-stack {
  opacity: 0.82;
}

.bar-segment {
  display: block;
  width: 100%;
  flex-shrink: 0;
}

.bar-segment.prompt {
  background: #3b82f6;
}

.bar-segment.completion {
  background: #93c5fd;
}

.x-label {
  position: absolute;
  top: calc(100% + 9px);
  left: 50%;
  color: #94a3b8;
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
  transform: translateX(-50%);
}

.bar-tooltip {
  position: absolute;
  z-index: 4;
  top: 2px;
  left: 50%;
  width: 148px;
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.98);
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.12);
  color: #64748b;
  font-size: 11px;
  text-align: left;
  transform: translateX(-50%);
  pointer-events: none;
}

.bar-tooltip.edge-start {
  left: 0;
  transform: none;
}

.bar-tooltip.edge-end {
  right: 0;
  left: auto;
  transform: none;
}

.bar-tooltip > strong {
  color: #334155;
  font-size: 12px;
}

.bar-tooltip > span {
  display: flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.bar-tooltip b {
  margin-left: auto;
  color: #1e293b;
  font-variant-numeric: tabular-nums;
}

.bar-tooltip .tooltip-total {
  padding-top: 7px;
  border-top: 1px solid #f1f5f9;
}

.empty-chart {
  position: absolute;
  z-index: 2;
  inset: 20px 0 36px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  color: #94a3b8;
  font-size: 11px;
  pointer-events: none;
}

.empty-chart strong {
  color: #64748b;
  font-size: 13px;
}

.chart-state {
  min-height: 230px;
  margin-top: 20px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  border: 1px dashed #e2e8f0;
  border-radius: 10px;
  background: #f8fafc;
}

.error-state {
  color: #dc2626;
}

.error-state > div {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  text-align: center;
}

.error-state strong {
  color: #334155;
  font-size: 13px;
}

.error-state span {
  max-width: 420px;
  color: #94a3b8;
  font-size: 12px;
}

.error-state button {
  height: 32px;
  padding: 0 14px;
  border: 1px solid #dbe5f1;
  border-radius: 7px;
  background: #ffffff;
  color: #2563eb;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.chart-skeleton {
  height: 284px;
  margin-top: 20px;
  display: flex;
  gap: 16px;
  padding-bottom: 28px;
  box-sizing: border-box;
}

.skeleton-y-axis {
  width: 40px;
  flex-shrink: 0;
  background: linear-gradient(90deg, #f8fafc, #eef2f7, #f8fafc);
  border-radius: 4px;
}

.skeleton-bars {
  flex: 1;
  display: flex;
  align-items: flex-end;
  gap: 10px;
}

.skeleton-bars span {
  flex: 1;
  min-width: 5px;
  border-radius: 4px 4px 0 0;
  background: linear-gradient(180deg, #e2e8f0, #f1f5f9);
  animation: skeleton-pulse 1.35s ease-in-out infinite alternate;
}

@keyframes skeleton-pulse {
  from {
    opacity: 0.5;
  }
  to {
    opacity: 1;
  }
}

@media (max-width: 720px) {
  .usage-panel {
    padding: 18px 16px;
  }

  .usage-header,
  .usage-overview {
    align-items: stretch;
    flex-direction: column;
  }

  .period-switch {
    width: 100%;
  }

  .period-switch button {
    flex: 1;
    min-width: 0;
  }

  .usage-overview {
    gap: 14px;
  }

  .series-summary {
    justify-content: flex-start;
  }

  .overview-total {
    flex-wrap: wrap;
  }

  .overview-total > span {
    width: 100%;
    margin-right: 0;
  }

  .chart-skeleton {
    height: 240px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .bar-stack,
  .period-switch button {
    transition: none;
  }

  .skeleton-bars span {
    animation: none;
  }
}
</style>
