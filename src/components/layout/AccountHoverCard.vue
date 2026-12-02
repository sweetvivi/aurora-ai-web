<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useId, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  Activity,
  AlertCircle,
  LogOut,
  Settings2,
  UserRound,
  Wallet,
} from 'lucide-vue-next'
import { DEFAULT_AVATAR_URL } from '@/assets/defaultAvatar'
import { useAccountUsageSummary } from '@/composables/useAccountUsageSummary'
import { useAnimatedNumber } from '@/composables/useAnimatedNumber'
import { usageMoney, useBalanceCurrency } from '@/composables/useBalanceCurrency'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { formatCurrencyValue } from '@/utils/money'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{
  displayName: string
  username?: string
  avatarUrl?: string | null
  accountId?: string | number
}>()

const emit = defineEmits<{
  openAccount: []
  logout: []
}>()

const open = defineModel<boolean>('open', { default: false })

const router = useRouter()
const auth = useAuthStore()
const media = useProtectedMedia()
const { snapshot, history, loading, snapshotError, historyError, load } = useAccountUsageSummary()
const { currency, label: balanceCurrencyLabel } = useBalanceCurrency()
/** 与余额页同一口径：美元由 quota 现算（对齐 New API 后台），可切人民币。 */
const balanceAmount = computed(() => usageMoney(snapshot.value)?.available ?? null)

/** 和侧栏一致：扣费 / 退款后滚动到新余额，并闪一下涨跌色（换币种只吸附） */
const { value: animatedAvailable, trend: balanceTrend } = useAnimatedNumber(
  () => {
    const amount = balanceAmount.value
    if (!amount) return null
    return currency.value === 'USD' ? amount.usd : amount.cny
  },
  { resetKey: () => currency.value },
)

const balanceValueText = computed(() => {
  const amount = balanceAmount.value
  if (!amount) return '--'
  const raw = currency.value === 'USD' ? amount.usd : amount.cny
  return formatCurrencyValue(animatedAvailable.value ?? raw, currency.value)
})

const cardId = `account-summary-${useId()}`
const closeTimer = ref<ReturnType<typeof setTimeout> | null>(null)
const openTimer = ref<ReturnType<typeof setTimeout> | null>(null)

const secondaryName = computed(() => {
  const username = props.username?.trim()
  if (!username || username === props.displayName) return '账户概览'
  return `@${username}`
})

watch(
  () => props.avatarUrl,
  (url) => {
    if (url) void media.load(url)
  },
  { immediate: true },
)

const displayAvatarUrl = computed(() => {
  if (!props.avatarUrl) return DEFAULT_AVATAR_URL
  return media.displayUrl(props.avatarUrl) || DEFAULT_AVATAR_URL
})

const avatarStyle = computed(() => ({
  backgroundImage: `url("${displayAvatarUrl.value.replaceAll('"', '%22')}")`,
}))
const statusMessage = computed(() => snapshotError.value || historyError.value)

const numberFormatter = new Intl.NumberFormat('zh-CN')
const compactFormatter = new Intl.NumberFormat('zh-CN', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

function formatCompact(value?: number): string {
  return typeof value === 'number' ? compactFormatter.format(value) : '--'
}

function formatFull(value?: number): string {
  return typeof value === 'number' ? `${numberFormatter.format(value)} Token` : ''
}

function clearTimer(timer: typeof closeTimer) {
  if (timer.value) {
    clearTimeout(timer.value)
    timer.value = null
  }
}

/** 退出登录后关闭悬停卡，避免未登录态仍弹出账户菜单 */
watch(
  () => auth.isLoggedIn,
  (loggedIn) => {
    if (loggedIn) return
    open.value = false
    clearTimer(openTimer)
    clearTimer(closeTimer)
  },
)

function showCard(delay = 90) {
  if (!auth.isLoggedIn) return
  clearTimer(closeTimer)
  clearTimer(openTimer)
  openTimer.value = setTimeout(() => {
    if (!auth.isLoggedIn) {
      openTimer.value = null
      return
    }
    open.value = true
    openTimer.value = null
    void load(props.accountId)
  }, delay)
}

function scheduleClose(delay = 150) {
  clearTimer(openTimer)
  clearTimer(closeTimer)
  closeTimer.value = setTimeout(() => {
    open.value = false
    closeTimer.value = null
  }, delay)
}

function keepCardOpen() {
  clearTimer(closeTimer)
  clearTimer(openTimer)
}

function handleFocusOut(event: FocusEvent) {
  const nextTarget = event.relatedTarget
  if (nextTarget instanceof Node && event.currentTarget instanceof Node) {
    if (event.currentTarget.contains(nextTarget)) return
  }
  scheduleClose(80)
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !open.value) return
  open.value = false
  clearTimer(openTimer)
  clearTimer(closeTimer)
}

function goProfile() {
  open.value = false
  emit('openAccount')
}

function goAccountSettings() {
  open.value = false
  void router.push('/user-center/account')
}

function handleLogout() {
  open.value = false
  emit('logout')
}

onBeforeUnmount(() => {
  clearTimer(openTimer)
  clearTimer(closeTimer)
})
</script>

<template>
  <div
    class="account-hover"
    @mouseenter="showCard()"
    @mouseleave="scheduleClose()"
    @focusin="showCard(0)"
    @focusout="handleFocusOut"
    @keydown="handleKeydown"
  >
    <button
      class="user-entry"
      type="button"
      :title="auth.isLoggedIn ? '个人中心' : '登录'"
      :aria-describedby="open ? cardId : undefined"
      @click="emit('openAccount')"
    >
      <span class="av has-image" :style="avatarStyle" aria-hidden="true"></span>
      <span class="uname">{{ displayName }}</span>
    </button>

    <Transition name="account-card">
      <aside
        v-if="open"
        :id="cardId"
        class="account-card"
        role="dialog"
        aria-label="账户菜单"
        @mouseenter="keepCardOpen"
        @mouseleave="scheduleClose()"
      >
        <header class="account-card__profile">
          <span class="account-card__avatar has-image" :style="avatarStyle" aria-hidden="true"></span>
          <span class="account-card__identity">
            <strong>{{ displayName }}</strong>
            <small>{{ secondaryName }}</small>
          </span>
        </header>

        <div
          class="account-card__metrics"
          :aria-label="`账户${balanceCurrencyLabel}余额与 Token 用量`"
        >
          <div class="account-metric">
            <span class="account-metric__label">
              <Wallet :size="14" aria-hidden="true" />
              可用余额
            </span>
            <span v-if="loading && !snapshot" class="account-metric__loading">同步中</span>
            <span v-else class="account-metric__value">
              <strong
                :class="{
                  'is-up': balanceTrend === 'up',
                  'is-down': balanceTrend === 'down',
                }"
                >{{ balanceValueText }}</strong
              >
            </span>
          </div>

          <div class="account-metric">
            <span class="account-metric__label">
              <Activity :size="14" aria-hidden="true" />
              近 7 天用量
            </span>
            <span v-if="loading && !history" class="account-metric__loading">同步中</span>
            <span v-else class="account-metric__value" :title="formatFull(history?.totalTokens)">
              <strong>{{ formatCompact(history?.totalTokens) }}</strong>
              <small>Token</small>
            </span>
          </div>
        </div>

        <div v-if="history" class="account-card__breakdown">
          <span
            >输入 <b>{{ formatCompact(history.totalPromptTokens) }}</b></span
          >
          <span
            >输出 <b>{{ formatCompact(history.totalCompletionTokens) }}</b></span
          >
        </div>

        <div v-if="statusMessage" class="account-card__notice">
          <AlertCircle :size="13" aria-hidden="true" />
          <span>{{ statusMessage }}</span>
        </div>

        <div class="account-card__actions">
          <button type="button" class="account-action" @click="goProfile">
            <UserRound :size="14" aria-hidden="true" />
            个人中心
          </button>
          <button type="button" class="account-action" @click="goAccountSettings">
            <Settings2 :size="14" aria-hidden="true" />
            账号资料
          </button>
          <button type="button" class="account-action is-danger" @click="handleLogout">
            <LogOut :size="14" aria-hidden="true" />
            退出登录
          </button>
        </div>
      </aside>
    </Transition>
  </div>
</template>

<style scoped>
.account-hover {
  position: relative;
}

.user-entry {
  position: relative;
  z-index: 1;
}

.user-entry .av {
  position: relative;
  flex-shrink: 0;
  overflow: hidden;
  background-position: center;
  background-size: cover;
}

.user-entry .av > span {
  line-height: 1;
}

.user-entry .uname {
  max-width: 132px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-card {
  position: absolute;
  z-index: 120;
  top: calc(100% + 10px);
  right: 0;
  width: min(320px, calc(100vw - 24px));
  padding: 15px;
  border: 1px solid var(--panel-border, #dbe5f1);
  border-radius: 12px;
  background: var(--panel-bg, #ffffff);
  box-shadow: var(--panel-shadow, 0 18px 44px rgba(15, 23, 42, 0.16));
  color: var(--ink-2, #334155);
  text-align: left;
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
}

.account-card::before {
  content: '';
  position: absolute;
  top: -5px;
  right: 25px;
  width: 9px;
  height: 9px;
  border-top: 1px solid var(--panel-border, #dbe5f1);
  border-left: 1px solid var(--panel-border, #dbe5f1);
  background: var(--panel-bg, #ffffff);
  transform: rotate(45deg);
}

.account-card__profile {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 2px 2px 14px;
  background: transparent;
}

.account-card__avatar {
  width: 46px;
  height: 46px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--surface-solid, #ffffff);
  border-radius: 50%;
  background-color: var(--blue-bg, #dbeafe);
  background-image: linear-gradient(135deg, #69b1ff, var(--blue, #4d6bfe));
  background-position: center;
  background-size: cover;
  box-shadow: 0 0 0 1px var(--panel-border, #dbe5f1);
  color: #ffffff;
  font-size: 17px;
  font-weight: 700;
}

.account-card__identity {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.account-card__identity strong {
  overflow: hidden;
  color: var(--ink, #0f172a);
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-card__identity small {
  overflow: hidden;
  color: var(--ink-3, #94a3b8);
  font-size: 11px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.account-card__metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  border-top: 1px solid var(--line, #eef2f7);
  border-bottom: 1px solid var(--line, #eef2f7);
}

.account-metric {
  min-width: 0;
  padding: 13px 2px 12px;
}

.account-metric + .account-metric {
  padding-left: 14px;
  border-left: 1px solid var(--line, #eef2f7);
}

.account-metric__label {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-3, #64748b);
  font-size: 10px;
  line-height: 1.3;
  white-space: nowrap;
}

.account-metric__label svg {
  color: var(--blue, #3b82f6);
}

.account-metric__value {
  min-width: 0;
  margin-top: 8px;
  display: flex;
  align-items: baseline;
  gap: 4px;
}

.account-metric__value strong {
  min-width: 0;
  overflow: hidden;
  color: var(--ink, #0f172a);
  font-size: 21px;
  font-weight: 700;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 240ms ease;
}

/* 与侧栏同一套语义：进账绿、扣费琥珀，播完回常态色 */
.account-metric__value strong.is-up {
  color: #059669;
}

.account-metric__value strong.is-down {
  color: #b45309;
}

.account-metric__value small {
  flex-shrink: 0;
  color: var(--ink-3, #94a3b8);
  font-size: 9px;
}

.account-metric__loading {
  display: inline-block;
  margin-top: 9px;
  color: var(--ink-3, #94a3b8);
  font-size: 11px;
}

.account-card__breakdown {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 2px 0;
  color: var(--ink-3, #94a3b8);
  font-size: 10px;
}

.account-card__breakdown b {
  color: var(--ink-2, #475569);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.account-card__notice {
  margin-top: 10px;
  padding: 8px 9px;
  display: flex;
  align-items: flex-start;
  gap: 6px;
  border-radius: 7px;
  background: var(--warn-bg, #fff7ed);
  color: var(--warn-fg, #c2410c);
  font-size: 10px;
  line-height: 1.45;
}

.account-card__notice svg {
  flex-shrink: 0;
  margin-top: 1px;
}

.account-card__actions {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid var(--line, #eef2f7);
  padding-top: 10px;
}

.account-action {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-2, #334155);
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.account-action:hover {
  background: var(--hover, #f8fafc);
  color: var(--ink, #0f172a);
}

.account-action.is-danger {
  color: var(--warn-fg, #c2410c);
}

.account-action.is-danger:hover {
  background: var(--warn-bg, #fff7ed);
}

.account-card-enter-active,
.account-card-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
  transform-origin: top right;
}

.account-card-enter-from,
.account-card-leave-to {
  opacity: 0;
  transform: translateY(-4px) scale(0.98);
}

@media (prefers-reduced-motion: reduce) {
  .account-card-enter-active,
  .account-card-leave-active {
    transition: none;
  }
}
</style>
