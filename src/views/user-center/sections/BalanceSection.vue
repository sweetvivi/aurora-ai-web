<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  Gift,
  KeyRound,
  Lock,
  RefreshCw,
  Wallet,
} from 'lucide-vue-next'
import {
  getTokenUsage,
  getTokenUsageHistory,
  type TokenUsageHistory,
  type TokenUsageSnapshot,
  type UsagePeriodDays,
} from '@/api/usage'
import { redeemUserCode, type UserRedemptionResult } from '@/api/redemption'
import { httpStatusOf, SESSION_PASSWORD_REQUIRED_STATUS } from '@/api/backend'
import { useAccountUsageSummary } from '@/composables/useAccountUsageSummary'
import { quotaMoney, usageMoney, useBalanceCurrency } from '@/composables/useBalanceCurrency'
import { useLoginGate } from '@/composables/useLoginGate'
import { currencyLabel, resolveRates, type MoneyCurrency } from '@/utils/money'
import { isReloginRequiredError, RELOGIN_REQUIRED_MESSAGE } from '@/utils/backendError'
import { toUserMessage } from '@/errors'
import { useAuthStore } from '@/stores/auth'
import TokenConsumptionLog from '../components/TokenConsumptionLog.vue'
import TokenUsageChart from '../components/TokenUsageChart.vue'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const { requireLogin } = useLoginGate()
const { load: loadSharedUsage } = useAccountUsageSummary()
const {
  currency: balanceCurrency,
  setCurrency: setBalanceCurrency,
  format: formatMoney,
} = useBalanceCurrency()
const redemptionPanel = ref<HTMLElement | null>(null)
const usage = ref<TokenUsageSnapshot | null>(null)
const history = ref<TokenUsageHistory | null>(null)
const consumptionLogRef = ref<InstanceType<typeof TokenConsumptionLog> | null>(null)
const usageLoading = ref(true)
const historyLoading = ref(true)
const refreshing = ref(false)
const usageError = ref('')
const historyError = ref('')
const periodDays = ref<UsagePeriodDays>(7)
const redemptionCode = ref('')
const redeeming = ref(false)
const redemptionError = ref('')
const redemptionResult = ref<UserRedemptionResult | null>(null)
/** 后端本会话已不持有登录密码（进程重启 / 内存条目过期），需要用户补交一次。 */
const needsPassword = ref(false)
const redeemPassword = ref('')
const passwordError = ref('')
const confirmingPassword = ref(false)
const passwordInput = ref<HTMLInputElement | null>(null)

let usageRequest = 0
let historyRequest = 0

const numberFormatter = new Intl.NumberFormat('zh-CN')

/**
 * 余额的三个金额，美元由 quota 现算、人民币取后端已算好的数。
 * 币种切换只是换渲染，不动请求，也不动这两个口径里的任何一个。
 */
const money = computed(() => usageMoney(usage.value))
/** 快照还没回来时用后端默认换算常量，档位文案也能先按同一口径渲染。 */
const rates = computed(() => money.value?.rates ?? resolveRates(null, null))
const balanceCurrencyLabel = computed(() => currencyLabel(balanceCurrency.value))

/**
 * 币种切换的两个选项。
 *
 * 人民币标注汇率来源，是为了回答「为什么这里比后台的美元数大」——
 * 后台永远是美元账本，这里只是换了个汇率口径看他。
 */
const currencyOptions = computed<Array<{ value: MoneyCurrency; label: string; title: string }>>(
  () => [
    {
      value: 'USD',
      label: '美元',
      title: `与 New API 后台一致：quota ÷ ${numberFormatter.format(rates.value.quotaPerUnit)}`,
    },
    {
      value: 'CNY',
      label: '人民币',
      title: `按 1 USD = ${rates.value.usdExchangeRate} CNY 折算`,
    },
  ],
)

const remainingPercent = computed(() => {
  if (!usage.value || usage.value.totalGranted <= 0) return 0
  return Math.min(100, Math.max(0, (usage.value.totalAvailable / usage.value.totalGranted) * 100))
})

const lastSyncedText = computed(() => {
  if (!usage.value?.lastSyncedAt) return '尚未同步'
  const date = new Date(usage.value.lastSyncedAt)
  if (Number.isNaN(date.getTime())) return usage.value.lastSyncedAt
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
})

function formatNumber(value?: number): string {
  return typeof value === 'number' ? numberFormatter.format(value) : '--'
}

/** 到账金额优先用 quota 还原双口径（quota 才是账本真身），后端的人民币值只作兜底。 */
function formatRedemptionAmount(result: UserRedemptionResult): string {
  return formatMoney(quotaMoney(result.quota, rates.value, result.amountCny))
}

function readableError(value: unknown, fallback: string): string {
  /*
   * 登录态还在、但后端内存里的会话口令没了（进程重启）或 New API 侧改过密码。
   * 这类错误重试永远不会成功，只能靠重新登录补回凭证，必须排在通用归类之前，
   * 否则会被当成「稍后重试」让用户反复点按钮。
   */
  if (isReloginRequiredError(value)) {
    return RELOGIN_REQUIRED_MESSAGE
  }
  const raw = value instanceof Error ? value.message : ''
  if (/account relay token is being provisioned|retry shortly/i.test(raw)) {
    return '余额服务正在同步，请稍后重试'
  }
  if (/NEW_API_ONBOARDING_SECRET|required for user billing/i.test(raw)) {
    return '余额服务暂未配置，请联系管理员'
  }
  const message = toUserMessage(value, 'load')
  if (message === '加载失败' || message === '操作失败，请稍后重试') return fallback
  return message
}

/** 错误是「必须重新登录」时，页面上直接给出重新登录入口，省掉手动退出再登录。 */
const needsRelogin = ref(false)

async function relogin() {
  await auth.logout()
  void router.push({ path: '/login', query: { redirect: route.fullPath } })
}

async function loadUsage() {
  if (!requireLogin()) return
  const request = ++usageRequest
  usageLoading.value = true
  usageError.value = ''
  try {
    const snapshot = await getTokenUsage()
    if (request === usageRequest) usage.value = snapshot
  } catch (error) {
    if (request === usageRequest) {
      usage.value = null
      usageError.value = readableError(error, '余额信息加载失败，请稍后重试')
    }
  } finally {
    if (request === usageRequest) usageLoading.value = false
  }
}

async function loadHistory(days: UsagePeriodDays) {
  if (!requireLogin()) return
  const request = ++historyRequest
  historyLoading.value = true
  historyError.value = ''
  try {
    const result = await getTokenUsageHistory(days)
    if (request === historyRequest) history.value = result
  } catch (error) {
    if (request === historyRequest) {
      historyError.value = readableError(error, '用量明细加载失败，请稍后重试')
    }
  } finally {
    if (request === historyRequest) historyLoading.value = false
  }
}

async function refreshAll() {
  if (!requireLogin()) return
  refreshing.value = true
  try {
    await Promise.all([
      loadUsage(),
      loadHistory(periodDays.value),
      consumptionLogRef.value?.refresh() ?? Promise.resolve(),
      // 侧栏共用同一份快照：这里不刷，就会出现「页面已是最新、侧栏还停在旧值」
      loadSharedUsage(auth.user?.id, true),
    ])
  } finally {
    refreshing.value = false
  }
}

/** 密码错/超长时后端返回 400 + 固定英文，这里按文案收口，避免整句英文透出。 */
function isWrongPasswordError(error: unknown): boolean {
  if (httpStatusOf(error) !== 400) return false
  const message = error instanceof Error ? error.message : ''
  return /password is incorrect|password length is invalid/i.test(message)
}

function isPasswordRequired(error: unknown): boolean {
  return httpStatusOf(error) === SESSION_PASSWORD_REQUIRED_STATUS
}

function resetPasswordPrompt() {
  needsPassword.value = false
  redeemPassword.value = ''
  passwordError.value = ''
}

async function refreshAfterRedemption() {
  await Promise.all([
    loadUsage(),
    loadHistory(periodDays.value),
    consumptionLogRef.value?.refresh() ?? Promise.resolve(),
    loadSharedUsage(auth.user?.id, true),
  ])
}

async function submitRedemption() {
  if (redeeming.value || confirmingPassword.value) return
  if (!requireLogin()) return
  const code = redemptionCode.value.trim()
  if (code.length < 8) {
    redemptionError.value = '请输入有效的兑换码'
    return
  }
  if (code.length > 128) {
    redemptionError.value = '兑换码长度不能超过 128 个字符'
    return
  }

  redeeming.value = true
  redemptionError.value = ''
  redemptionResult.value = null
  needsRelogin.value = false
  try {
    redemptionResult.value = await redeemUserCode(code)
    redemptionCode.value = ''
    resetPasswordPrompt()
    await refreshAfterRedemption()
  } catch (error) {
    /*
     * 428 = 服务端本会话没有这个用户的明文密码（后端进程重启后内存被清空）。
     * 登录态本身是好的，补一次密码就能继续，所以不当作错误，直接就地要密码。
     */
    if (isPasswordRequired(error)) {
      needsPassword.value = true
      passwordError.value = ''
      redemptionError.value = ''
      void nextTick(() => passwordInput.value?.focus())
      return
    }
    needsRelogin.value = isReloginRequiredError(error)
    redemptionError.value = readableError(error, '兑换失败，请稍后重试')
  } finally {
    redeeming.value = false
  }
}

async function confirmPasswordAndRedeem() {
  if (confirmingPassword.value || redeeming.value) return
  if (!requireLogin()) return
  const code = redemptionCode.value.trim()
  if (!redeemPassword.value) {
    passwordError.value = '请输入登录密码'
    return
  }

  confirmingPassword.value = true
  passwordError.value = ''
  redemptionError.value = ''
  try {
    redemptionResult.value = await redeemUserCode(code, redeemPassword.value)
    redemptionCode.value = ''
    resetPasswordPrompt()
    await refreshAfterRedemption()
  } catch (error) {
    if (isPasswordRequired(error)) {
      passwordError.value = '密码没有生效，请重新输入登录密码'
      return
    }
    if (isWrongPasswordError(error)) {
      passwordError.value = '登录密码不正确'
      return
    }
    // 密码没问题，是兑换码本身被拒：收起密码面板，回到常规错误提示。
    resetPasswordPrompt()
    needsRelogin.value = isReloginRequiredError(error)
    redemptionError.value = readableError(error, '兑换失败，请稍后重试')
  } finally {
    confirmingPassword.value = false
  }
}

function selectPeriod(days: UsagePeriodDays) {
  if (!requireLogin()) return
  if (periodDays.value === days && history.value) return
  periodDays.value = days
  void loadHistory(days)
}

function scrollToRedemption() {
  if (route.hash !== '#redemption') return
  void nextTick(() => {
    redemptionPanel.value?.scrollIntoView({
      behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      block: 'center',
    })
  })
}

watch(() => route.hash, scrollToRedemption)

onMounted(() => {
  if (!auth.isLoggedIn) {
    usageLoading.value = false
    historyLoading.value = false
    scrollToRedemption()
    return
  }
  void refreshAll()
  scrollToRedemption()
})

onBeforeUnmount(() => {
  usageRequest += 1
  historyRequest += 1
})
</script>

<template>
  <main class="main-content">
    <div class="page-heading">
      <div>
        <h1>余额</h1>
        <p>查看账户余额和 Token 用量明细，余额可按美元 / 人民币切换</p>
      </div>
      <button
        type="button"
        class="refresh-button"
        :disabled="refreshing || usageLoading"
        @click="refreshAll"
      >
        <RefreshCw :size="15" :class="{ spinning: refreshing || usageLoading }" />
        {{ refreshing || usageLoading ? '同步中' : '刷新' }}
      </button>
    </div>

    <div v-if="usageError" class="page-alert" role="alert">
      <AlertCircle :size="17" aria-hidden="true" />
      <span>{{ usageError }}</span>
      <button type="button" @click="loadUsage">重试</button>
    </div>

    <section class="summary-grid" aria-label="账户余额概览">
      <article class="summary-card balance-card">
        <div class="card-heading">
          <span class="card-icon balance"><Wallet :size="17" /></span>
          <span>{{ balanceCurrencyLabel }}余额</span>
          <div class="currency-switch" role="group" aria-label="余额显示币种">
            <button
              v-for="option in currencyOptions"
              :key="option.value"
              type="button"
              class="currency-switch__option"
              :class="{ 'is-active': balanceCurrency === option.value }"
              :aria-pressed="balanceCurrency === option.value"
              :title="option.title"
              @click="setBalanceCurrency(option.value)"
            >
              {{ option.label }}
            </button>
          </div>
        </div>
        <div class="balance-value">
          <strong>{{ usageLoading ? '--' : formatMoney(money?.available) }}</strong>
        </div>
        <div class="balance-progress" aria-hidden="true">
          <span :style="{ width: `${remainingPercent}%` }"></span>
        </div>
        <div class="card-foot">
          <span>账户总额 {{ formatMoney(money?.granted) }}</span>
          <span>{{ remainingPercent.toFixed(0) }}% 可用</span>
        </div>
      </article>

      <article class="summary-card">
        <div class="card-heading">
          <span class="card-icon usage"><Activity :size="17" /></span>
          <span>本周期 Token 用量</span>
        </div>
        <div class="metric-value">
          <strong>{{ historyLoading ? '--' : formatNumber(history?.totalTokens) }}</strong>
          <span>Token</span>
        </div>
        <div class="metric-detail">
          <span>输入 {{ formatNumber(history?.totalPromptTokens) }}</span>
          <span>输出 {{ formatNumber(history?.totalCompletionTokens) }}</span>
        </div>
      </article>

      <article class="summary-card">
        <div class="card-heading">
          <span class="card-icon used"><RefreshCw :size="16" /></span>
          <span>累计 Token 用量</span>
        </div>
        <div class="metric-value">
          <strong>{{ usageLoading ? '--' : formatNumber(usage?.totalUsed) }}</strong>
          <span>Token</span>
        </div>
        <div class="sync-state">
          <span class="status-dot"></span>
          最近同步 {{ lastSyncedText }}
        </div>
      </article>
    </section>

    <section
      id="redemption"
      ref="redemptionPanel"
      class="redemption-panel"
      aria-labelledby="redemption-title"
    >
      <div class="redemption-intro">
        <span class="redemption-icon"><Gift :size="19" aria-hidden="true" /></span>
        <div>
          <h2 id="redemption-title">兑换码充值</h2>
          <p>输入管理员生成的兑换码，额度将直接充入当前账户。</p>
        </div>
      </div>

      <div class="redemption-form">
        <label class="redemption-input">
          <KeyRound :size="16" aria-hidden="true" />
          <input
            v-model="redemptionCode"
            type="text"
            inputmode="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            maxlength="128"
            placeholder="输入兑换码"
            :disabled="redeeming"
            @keyup.enter="submitRedemption"
          />
        </label>
        <button
          type="button"
          class="redeem-button"
          :disabled="redeeming || redemptionCode.trim().length < 8"
          @click="submitRedemption"
        >
          {{ redeeming ? '兑换中' : '立即兑换' }}
        </button>
      </div>

      <div v-if="needsPassword" class="password-prompt">
        <p class="password-prompt__head">
          <Lock :size="15" aria-hidden="true" />
          <span>兑换需要确认一次登录密码</span>
        </p>
        <p class="password-prompt__hint">
          服务重启后服务器不再持有本会话的密码，确认一次即可继续兑换。密码只用于本次会话，不会保存。
        </p>
        <div class="password-prompt__row">
          <input
            ref="passwordInput"
            v-model="redeemPassword"
            type="password"
            autocomplete="current-password"
            placeholder="当前账号的登录密码"
            maxlength="128"
            :disabled="confirmingPassword"
            @keyup.enter="confirmPasswordAndRedeem"
          />
          <button
            type="button"
            class="redeem-button"
            :disabled="confirmingPassword || !redeemPassword"
            @click="confirmPasswordAndRedeem"
          >
            {{ confirmingPassword ? '验证中' : '确认并兑换' }}
          </button>
        </div>
        <p v-if="passwordError" class="password-prompt__error" role="alert">{{ passwordError }}</p>
      </div>

      <div v-if="redemptionError" class="redemption-message is-error" role="alert">
        <AlertCircle :size="16" aria-hidden="true" />
        <span>{{ redemptionError }}</span>
        <button v-if="needsRelogin" type="button" class="relogin-button" @click="relogin">
          退出并重新登录
        </button>
      </div>

      <div v-if="redemptionResult" class="redemption-message is-success" role="status">
        <CheckCircle2 :size="17" aria-hidden="true" />
        <span>
          兑换成功，{{ redemptionResult.maskedCode }} 已到账
          <strong>{{ formatRedemptionAmount(redemptionResult) }}</strong>
          （{{ formatNumber(redemptionResult.quota) }} quota）
        </span>
      </div>
    </section>

    <TokenUsageChart
      :history="history"
      :loading="historyLoading"
      :error="historyError"
      :period-days="periodDays"
      @select-period="selectPeriod"
      @retry="loadHistory(periodDays)"
    />

    <TokenConsumptionLog ref="consumptionLogRef" />
  </main>
</template>

<style scoped>
.main-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.page-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}

.page-heading h1 {
  margin: 0;
  color: #0f172a;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
}

.page-heading p {
  margin: 7px 0 0;
  color: #94a3b8;
  font-size: 12px;
}

.refresh-button {
  height: 34px;
  flex-shrink: 0;
  padding: 0 13px;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  background: #ffffff;
  color: #475569;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 0.18s,
    color 0.18s,
    background-color 0.18s;
}

.refresh-button:hover:not(:disabled) {
  border-color: #bfdbfe;
  background: #f8fbff;
  color: #1d4ed8;
}

.refresh-button:disabled {
  color: #94a3b8;
  cursor: default;
}

.spinning {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.page-alert {
  min-height: 40px;
  padding: 8px 12px;
  display: flex;
  align-items: center;
  gap: 9px;
  border: 1px solid #fecaca;
  border-radius: 8px;
  background: #fff7f7;
  color: #b91c1c;
  font-size: 12px;
}

.page-alert span {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.page-alert button {
  flex-shrink: 0;
  padding: 3px 7px;
  border: 0;
  background: transparent;
  color: #b91c1c;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.summary-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.summary-card {
  min-width: 0;
  min-height: 148px;
  padding: 20px;
  display: flex;
  flex-direction: column;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

.balance-card {
  border-color: #dbeafe;
  background: linear-gradient(135deg, #ffffff 0%, #f8fbff 100%);
}

.card-heading {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #64748b;
  font-size: 12px;
  font-weight: 500;
}

.card-icon {
  width: 30px;
  height: 30px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
}

.card-icon.balance {
  background: #dbeafe;
  color: #2563eb;
}

.card-icon.usage {
  background: #eff6ff;
  color: #3b82f6;
}

.card-icon.used {
  background: #f1f5f9;
  color: #64748b;
}

/* 币种切换：挂在余额卡片标题行右端，两个等宽小胶囊，选中态用余额卡的蓝色主色 */
.currency-switch {
  margin-left: auto;
  padding: 2px;
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 2px;
  border: 1px solid #dbe5f1;
  border-radius: 999px;
  background: #f1f5f9;
}

.currency-switch__option {
  min-width: 42px;
  padding: 3px 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    color 0.18s ease,
    box-shadow 0.18s ease;
}

.currency-switch__option:hover:not(.is-active) {
  color: #1d4ed8;
}

.currency-switch__option.is-active {
  background: #ffffff;
  color: #1d4ed8;
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
}

.currency-switch__option:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 1px;
}

.balance-value,
.metric-value {
  min-width: 0;
  margin-top: 18px;
  display: flex;
  align-items: baseline;
  gap: 7px;
}

.balance-value strong,
.metric-value strong {
  min-width: 0;
  color: #0f172a;
  font-size: clamp(24px, 2.2vw, 32px);
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0;
  overflow-wrap: anywhere;
}

.balance-value span,
.metric-value span {
  flex-shrink: 0;
  color: #94a3b8;
  font-size: 11px;
}

.balance-progress {
  height: 5px;
  margin-top: 18px;
  overflow: hidden;
  border-radius: 999px;
  background: #e2e8f0;
}

.balance-progress span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, #2563eb, #60a5fa);
  transition: width 0.35s ease;
}

.card-foot,
.metric-detail,
.sync-state {
  margin-top: auto;
  padding-top: 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: #94a3b8;
  font-size: 10px;
}

.metric-detail {
  flex-wrap: wrap;
  justify-content: flex-start;
  gap: 8px 14px;
}

.sync-state {
  justify-content: flex-start;
}

.status-dot {
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 50%;
  background: #22c55e;
  box-shadow: 0 0 0 3px #dcfce7;
}

.redemption-panel {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  gap: 15px;
  border: 1px solid #dbe5f1;
  border-radius: 12px;
  background: #ffffff;
}

.redemption-intro {
  display: flex;
  align-items: center;
  gap: 12px;
}

.redemption-icon {
  width: 38px;
  height: 38px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: #fff7ed;
  color: #c2410c;
}

.redemption-intro h2 {
  margin: 0;
  color: #0f172a;
  font-size: 15px;
  font-weight: 700;
}

.redemption-intro p {
  margin: 3px 0 0;
  color: #94a3b8;
  font-size: 11px;
}

.redemption-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
}

.redemption-input {
  height: 40px;
  min-width: 0;
  padding: 0 12px;
  display: flex;
  align-items: center;
  gap: 9px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  background: #ffffff;
  color: #94a3b8;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.redemption-input:focus-within {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.08);
}

.redemption-input input {
  width: 100%;
  min-width: 0;
  border: 0;
  outline: 0;
  background: transparent;
  color: #0f172a;
  font: inherit;
  font-size: 13px;
}

.redemption-input input::placeholder {
  color: #94a3b8;
}

.redeem-button {
  min-width: 96px;
  height: 40px;
  padding: 0 16px;
  border: 1px solid #2563eb;
  border-radius: 8px;
  background: #2563eb;
  color: #ffffff;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease;
}

.redeem-button:hover:not(:disabled) {
  border-color: #1d4ed8;
  background: #1d4ed8;
}

.redeem-button:disabled {
  border-color: #cbd5e1;
  background: #cbd5e1;
  cursor: default;
}

.redemption-message {
  min-height: 36px;
  padding: 8px 10px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.55;
}

.redemption-message svg {
  flex: none;
  margin-top: 1px;
}

.redemption-message.is-error {
  background: #fff7f7;
  color: #b91c1c;
}

.redemption-message.is-success {
  background: #f0fdf4;
  color: #15803d;
}

.relogin-button {
  flex: none;
  margin-left: auto;
  align-self: center;
  padding: 3px 9px;
  border: 1px solid #f3b4b4;
  border-radius: 6px;
  background: #ffffff;
  color: #b91c1c;
  font: inherit;
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}

.relogin-button:hover {
  border-color: #e28b8b;
  background: #fef2f2;
}

.password-prompt {
  padding: 12px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  background: #f8fafc;
}

.password-prompt__head {
  margin: 0;
  display: flex;
  align-items: center;
  gap: 7px;
  color: #0f172a;
  font-size: 12px;
  font-weight: 600;
}

.password-prompt__hint {
  margin: 6px 0 10px;
  color: #64748b;
  font-size: 11px;
  line-height: 1.6;
}

.password-prompt__row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 10px;
}

.password-prompt__row input {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  background: #ffffff;
  color: #0f172a;
  font: inherit;
  font-size: 13px;
  outline: 0;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.password-prompt__row input:focus {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.08);
}

.password-prompt__error {
  margin: 8px 0 0;
  color: #b91c1c;
  font-size: 11px;
}

.redemption-message strong {
  font-weight: 700;
}

@media (max-width: 1080px) {
  .summary-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .balance-card {
    grid-column: 1 / -1;
  }
}

@media (max-width: 720px) {
  .page-heading {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .page-heading h1 {
    font-size: 20px;
  }

  .summary-grid {
    grid-template-columns: 1fr;
  }

  .balance-card {
    grid-column: auto;
  }

  .summary-card {
    min-height: 140px;
    padding: 18px;
  }

  .page-alert {
    align-items: flex-start;
    flex-wrap: wrap;
  }

  .page-alert button {
    margin-left: auto;
  }

  .redemption-panel {
    padding: 16px;
  }

  .redemption-form {
    grid-template-columns: 1fr;
  }

  .password-prompt__row {
    grid-template-columns: 1fr;
  }

  .redeem-button {
    width: 100%;
  }

  .balance-value strong,
  .metric-value strong {
    font-size: 26px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .refresh-button,
  .balance-progress span,
  .currency-switch__option,
  .redemption-input,
  .password-prompt__row input,
  .redeem-button {
    transition: none;
  }

  .spinning {
    animation: none;
  }
}
</style>
