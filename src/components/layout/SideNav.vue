<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ChevronLeft,
  ChevronRight,
  Gift,
  Loader2,
  MessageSquarePlus,
  Wallet,
} from 'lucide-vue-next'
import { useRoute, useRouter } from 'vue-router'
import { useAccountUsageSummary } from '@/composables/useAccountUsageSummary'
import { useAnimatedNumber } from '@/composables/useAnimatedNumber'
import { usageMoney, useBalanceCurrency } from '@/composables/useBalanceCurrency'
import { formatCurrencyValue } from '@/utils/money'
import { resolveNavIcon } from '@/composables/useNavIcon'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import type { NavItem, NavSection } from '@/navigation/navData'

const props = defineProps<{
  sections: NavSection[]
  collapsed: boolean
  open: boolean
  activeKey: string
  /** 浅色主题时启用白侧栏（偏好已由 useShellTheme 持久化，切模块不丢） */
  light?: boolean
}>()

const emit = defineEmits<{
  toggleCollapse: []
  navigate: []
  select: [payload: { key: string; name: string; page?: boolean; route?: string }]
}>()

const router = useRouter()
const route = useRoute()
const auth = useAuthStore()
const app = useAppStore()
const { snapshot, loading, snapshotError, load } = useAccountUsageSummary()
const { currency } = useBalanceCurrency()
const sidenavLogo = computed(() => app.logoUrl('sidenav'))

/* ──────────────── 侧栏选中框：弹簧驱动 + 果冻形变 ────────────────
 * 选中态不再由 .nav-item.active 自己铺背景，而是一块绝对定位的浮块在高亮项之间「滑」过去：
 *   1. 位移用欠阻尼弹簧（k=200 / c=18）积分，会冲过目标再回弹 —— 这就是非线性 + 弹性；
 *   2. 形变由瞬时速度反推：移动越快，纵向拉伸越多、横向收窄越多，停稳后自然回正 —— 果冻感；
 *   3. 首帧、折叠态、容器尺寸变化一律直接吸附，不做「从 0 飞过来」的假动画；
 *   4. prefers-reduced-motion 下退化为瞬移，终态始终正确。
 */
const navRef = ref<HTMLElement | null>(null)
const indicatorRef = ref<HTMLElement | null>(null)
const navItemEls = new Map<string, HTMLElement>()

function setNavItemRef(key: string, el: unknown) {
  if (el instanceof HTMLElement) navItemEls.set(key, el)
  else navItemEls.delete(key)
}

/**
 * 弹簧参数。阻尼比 ζ 不写死，而是按本次位移反解出来：
 *   过冲比例 q 与位移量成正比（线性弹簧的固有性质），直接固定 ζ 会让「隔壁项 → 跨 20 项」
 *   的过冲从 3px 涨到 60px。所以先定过冲上限（OVERSHOOT_MAX），再反解 ζ，短距离仍弹性十足、
 *   长距离稳稳落位。
 */
/** 刚度：决定「多快到位」，与过冲比例解耦 */
const SPRING_STIFFNESS = 340
/** 短距离（阈值内）的过冲比例，0.077 约等于 44px 项高下弹 3px */
const OVERSHOOT_RATIO = 0.077
/** 过冲的绝对像素上限：再远也不飞过头超过这个值 */
const OVERSHOOT_MAX = 16
/**
 * 峰值速度软上限。硬 clamp 会切出一段匀速直线（看着像线性动画），
 * 用 tanh 平滑逼近上限，加速段仍然是曲线。
 */
const MAX_VELOCITY = 4800
const SPRING_STEP = 1 / 120
/** 形变上限 13%（约 ±2.9px），正好吃掉菜单项之间 4px 的间隙，再大就会压到相邻文字。 */
const STRETCH_LIMIT = 0.13
/** 收敛判定：剩下的位移和速度都进不了肉眼分辨范围就收尾，避免末段 1px 磨半天 */
const REST_DISTANCE = 0.6
const REST_VELOCITY = 24
/** 点击「已经选中的项」时的按压反馈时长 */
const PULSE_MS = 260

let targetY = 0
let currentY = 0
let velocityY = 0
let targetHeight = 0
let currentHeight = 0
let damping = dampingForDistance(0)
let frameId = 0
let lastFrameTs = 0
let hasSettled = false
/** 按压缩放动画的起始时间，0 表示没有正在进行的按压 */
let pulseStart = 0

/**
 * 由「允许的最大过冲比例」反解阻尼比 ζ：
 *   q = e^(-πζ/√(1-ζ²))  ⇒  ζ = -ln q / √(π² + ln²q)
 * 再按 c = 2ζ√(k·m)（m=1）换成阻尼系数。
 */
function dampingForDistance(distance: number) {
  const ratio = Math.min(OVERSHOOT_RATIO, OVERSHOOT_MAX / Math.max(distance, 1))
  const u = Math.log(ratio)
  const zeta = -u / Math.sqrt(Math.PI * Math.PI + u * u)
  return 2 * zeta * Math.sqrt(SPRING_STIFFNESS)
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
}

function readNavItem(key: string) {
  const el = navItemEls.get(key)
  if (!el || !el.offsetWidth || !el.offsetHeight) return null
  // offsetTop/offsetLeft 与 absolute 定位同以 nav 的 padding box 为原点，可直接互用
  return {
    top: el.offsetTop,
    left: el.offsetLeft,
    width: el.offsetWidth,
    height: el.offsetHeight,
  }
}

function paintIndicator() {
  const el = indicatorRef.value
  if (!el) return
  // 开方映射：小幅滑动也有可见形变，跨组大跳又不会一上来就顶满上限
  const stretch = Math.min(1, Math.sqrt(Math.abs(velocityY) / 2600)) * STRETCH_LIMIT
  // 点已经选中的项时没有位移可演，用一个短促的「按一下」缩放补上反馈
  const press = readPress()
  const scaleY = (1 + stretch) * press
  const scaleX = (1 - stretch * 0.55) * press
  el.style.height = `${currentHeight.toFixed(2)}px`
  el.style.transform = `translate3d(0, ${currentY.toFixed(2)}px, 0) scale(${scaleX.toFixed(
    4,
  )}, ${scaleY.toFixed(4)})`
}

/** 按压反馈的当前缩放：按下再回弹，260ms 一轮 */
function readPress() {
  if (!pulseStart) return 1
  const progress = Math.min(1, (performance.now() - pulseStart) / PULSE_MS)
  if (progress >= 1) {
    pulseStart = 0
    return 1
  }
  return 1 - 0.055 * Math.sin(Math.PI * progress)
}

function pulseIndicator() {
  if (prefersReducedMotion()) return
  pulseStart = performance.now()
  if (!frameId) {
    lastFrameTs = 0
    frameId = requestAnimationFrame(runSpring)
  }
}

function stopSpring() {
  if (frameId) cancelAnimationFrame(frameId)
  frameId = 0
  lastFrameTs = 0
}

function settleIndicator() {
  stopSpring()
  currentY = targetY
  velocityY = 0
  currentHeight = targetHeight
  pulseStart = 0
  hasSettled = true
  paintIndicator()
}

function runSpring(ts: number) {
  frameId = 0
  if (!lastFrameTs) lastFrameTs = ts
  // 切标签/切页面时主线程可能被占住，单帧时长封顶，避免积分炸开
  let remaining = Math.min((ts - lastFrameTs) / 1000, 0.064)
  lastFrameTs = ts

  // 固定步长积分：结果与刷新率无关，120Hz 屏和 60Hz 屏手感一致
  while (remaining > 0) {
    const dt = Math.min(SPRING_STEP, remaining)
    remaining -= dt
    const accel = -SPRING_STIFFNESS * (currentY - targetY) - damping * velocityY
    velocityY += accel * dt
    velocityY = MAX_VELOCITY * Math.tanh(velocityY / MAX_VELOCITY)
    currentY += velocityY * dt
    currentHeight += (targetHeight - currentHeight) * Math.min(1, dt * 20)
  }

  // 先绘制（按压动画结束时会在里面把 pulseStart 清零），再判断要不要收尾
  paintIndicator()
  const resting =
    Math.abs(currentY - targetY) < REST_DISTANCE && Math.abs(velocityY) < REST_VELOCITY
  if (resting && !pulseStart) {
    settleIndicator()
    return
  }
  frameId = requestAnimationFrame(runSpring)
}

/**
 * 目标项可能在滚动区外（导航 22 项、可视区只放得下 13 项）。
 * 不滚过去的话，选中块就是在屏幕外飞完全程 —— 用户看到的就是「点了没反应」。
 */
function revealNavItem(el: HTMLElement, smooth: boolean) {
  const nav = navRef.value
  if (!nav) return
  const navRect = nav.getBoundingClientRect()
  const itemRect = el.getBoundingClientRect()
  const margin = 14
  let next: number | null = null

  if (itemRect.bottom < navRect.top || itemRect.top > navRect.bottom) {
    // 完全不可见：滚到居中，别贴在边缘
    next = nav.scrollTop + itemRect.top - navRect.top - (navRect.height - itemRect.height) / 2
  } else if (itemRect.top < navRect.top + margin) {
    next = nav.scrollTop + (itemRect.top - navRect.top) - margin
  } else if (itemRect.bottom > navRect.bottom - margin) {
    next = nav.scrollTop + (itemRect.bottom - navRect.bottom) + margin
  }
  if (next === null) return

  const max = Math.max(0, nav.scrollHeight - nav.clientHeight)
  next = Math.max(0, Math.min(max, next))
  if (Math.abs(next - nav.scrollTop) < 1) return
  nav.scrollTo({ top: next, behavior: smooth ? 'smooth' : 'auto' })
}

/**
 * 选中框实际停留的 key。
 * 正常跟随 props.activeKey；但「未接入」的入口（点了只弹提示、甚至什么都不做）不会改 activeKey，
 * 若严格跟随 props，这些项点下去选中框永远不动 —— 就成了「有的项有动画、有的项没有」。
 * 所以点击时先由组件本地接管，等外部真的切了页面再以 props 为准。
 */
const indicatorKey = ref(props.activeKey)

/**
 * 跨页交接：侧栏在每个路由页面都是新实例，弹簧跑到一半就随页面卸载。
 * 把「上一页停在哪、这次要去哪」写进 sessionStorage，新实例据此从旧位置滑进来。
 */
const HANDOFF_KEY = 'sidenav:indicator-handoff'

function writeHandoff(from: string, to: string) {
  try {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ from, to }))
  } catch {
    // 隐私模式下 sessionStorage 不可用，退化成没有入场动画
  }
}

/** 取出可用的起点；顺手清掉，避免刷新页面时误用陈旧的交接 */
function takeHandoffStart(): string | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF_KEY)
    sessionStorage.removeItem(HANDOFF_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { from?: string; to?: string }
    // to 必须正好是本次选中的项，否则这条交接已经过期
    return parsed.to === indicatorKey.value && typeof parsed.from === 'string' ? parsed.from : null
  } catch {
    return null
  }
}

/** 从上一页停留的位置滑进新位置；没有可用交接就返回 false，交给常规吸附 */
function playEntrance() {
  const startKey = takeHandoffStart()
  if (!startKey) return false
  const el = indicatorRef.value
  const from = readNavItem(startKey)
  const to = readNavItem(indicatorKey.value)
  if (!el || !from || !to) return false
  const distance = Math.abs(from.top - to.top)
  // 太近看不出运动，太远（>6 项）会从视野外飞进来，都不做入场
  if (distance < 2 || distance > 320) return false

  el.style.left = `${to.left}px`
  el.style.width = `${to.width}px`
  el.classList.add('is-visible')
  currentY = from.top
  currentHeight = from.height
  hasSettled = true
  paintIndicator()
  moveIndicator(true, false)
  return true
}

/**
 * 点哪个标签，选中框就跟到哪个 —— 与该项是否已接入页面无关。
 * 点的是当前项时没有位移可演，改给一个短促的按压反馈。
 */
function activate(key: string) {
  if (props.collapsed) return
  if (key === indicatorKey.value) {
    pulseIndicator()
    return
  }
  // 目标项常常是独立页面（/painting 等），一点下去当前侧栏就会被卸载，
  // 所以先把「从哪来、去哪」交给下一个页面实例，让它接着滑。
  writeHandoff(indicatorKey.value, key)
  indicatorKey.value = key
  void nextTick(() => moveIndicator(true, true))
}

function onItemClick(item: NavItem) {
  activate(item.key)
  emit('select', { key: item.key, name: item.name, page: item.page, route: item.route })
}

/**
 * @param animate 是否播弹簧动画
 * @param reveal  是否把目标项滚进视野。只有「用户真的切了标签」才滚，
 *                否则任务进度刷新导致 sections 重算时会把用户手动滚动的位置拽回去。
 */
function moveIndicator(animate: boolean, reveal = false) {
  const el = indicatorRef.value
  const itemEl = navItemEls.get(indicatorKey.value)
  const metrics = readNavItem(indicatorKey.value)

  if (!el || !metrics) {
    el?.classList.remove('is-visible')
    stopSpring()
    return
  }

  el.style.left = `${metrics.left}px`
  el.style.width = `${metrics.width}px`
  el.classList.add('is-visible')

  const canAnimate = animate && hasSettled && !prefersReducedMotion()
  targetY = metrics.top
  targetHeight = metrics.height
  // 阻尼随本次位移自适应：隔壁项弹一点，跨整个列表也只是轻轻收住
  damping = dampingForDistance(Math.abs(targetY - currentY))

  if (!canAnimate) {
    settleIndicator()
    if (itemEl && reveal) revealNavItem(itemEl, false)
    return
  }
  if (itemEl && reveal) revealNavItem(itemEl, true)
  if (!frameId) frameId = requestAnimationFrame(runSpring)
}

watch(
  () => props.activeKey,
  (key) => {
    indicatorKey.value = key
    void nextTick(() => {
      if (!props.collapsed) moveIndicator(true, true)
    })
  },
)

// 导航项增删/徽标变化后位置会变：这里用动画跟随而不是瞬移，
// 因为父级 sections 是 computed（生图任务进度一变就重建数组），瞬移会打断正在跑的弹簧。
watch(
  () => props.sections,
  () => {
    void nextTick(() => {
      if (!props.collapsed) moveIndicator(true, false)
    })
  },
)

// 从折叠态展开：选中项可能被折叠期间滚出了视野，重新把它带回来（不做动画）
watch(
  () => props.collapsed,
  (collapsed) => {
    if (collapsed) return
    void nextTick(() => moveIndicator(false, true))
  },
)

let navResizeObserver: ResizeObserver | null = null
let lastNavBox = ''
/** ResizeObserver 在 observe() 后会立刻回调一次，那次不是「尺寸变化」，不能拿来吸附 */
let resizeSettled = false

onMounted(() => {
  void nextTick(() => {
    if (!playEntrance()) moveIndicator(false)
  })
  if (typeof ResizeObserver === 'undefined' || !navRef.value) return
  navResizeObserver = new ResizeObserver((entries) => {
    const box = entries[0]?.contentRect
    const stamp = box ? `${Math.round(box.width)}x${Math.round(box.height)}` : ''
    if (!resizeSettled) {
      // observe() 后的首次回调：只登记基准尺寸。
      // 这里若直接吸附，会把刚由 playEntrance 启动的入场弹簧当场掐断。
      resizeSettled = true
      lastNavBox = stamp
      return
    }
    if (stamp === lastNavBox) return
    lastNavBox = stamp
    if (!props.collapsed) moveIndicator(false)
  })
  navResizeObserver.observe(navRef.value)
})

onBeforeUnmount(() => {
  stopSpring()
  navResizeObserver?.disconnect()
  navResizeObserver = null
})

/** 余额口径跟余额页共用同一个偏好：默认美元（与 New API 后台一致），可切人民币。 */
const balanceAmount = computed(() => usageMoney(snapshot.value)?.available ?? null)

/**
 * 侧栏余额在「扣费 / 退款」后会变，直接换字太突然：用户分不清是自己看错还是真的动了钱。
 * 这里把旧值到新值补一段滚动，并按涨跌闪一下颜色；换币种只吸附不滚动（那是换算，不是盈亏）。
 */
const { value: animatedAvailable, trend: balanceTrend } = useAnimatedNumber(
  () => {
    const amount = balanceAmount.value
    if (!amount) return null
    return currency.value === 'USD' ? amount.usd : amount.cny
  },
  { resetKey: () => currency.value },
)

const balanceText = computed(() => {
  if (!auth.isLoggedIn) return '--'
  const amount = balanceAmount.value
  if (!amount) return loading.value ? '同步中' : '--'
  const raw = currency.value === 'USD' ? amount.usd : amount.cny
  return formatCurrencyValue(animatedAvailable.value ?? raw, currency.value)
})

const balanceTitle = computed(() => {
  if (!auth.isLoggedIn) return '登录后查看余额'
  return snapshotError.value || '查看余额'
})

watch(
  () => [auth.isLoggedIn, auth.user?.id] as const,
  ([isLoggedIn, accountId]) => {
    if (isLoggedIn) void load(accountId)
  },
  { immediate: true },
)

function goToAccountPage(path: string, hash = '') {
  emit('navigate')
  if (!auth.isLoggedIn) {
    const target = `${path}${hash}`
    void router.push({ path: '/login', query: { redirect: target } })
    return
  }
  void router.push({ path, hash })
}

function openBalance() {
  goToAccountPage('/user-center/balance')
}

function openRedemption() {
  goToAccountPage('/user-center/balance', '#redemption')
}

/**
 * 意见反馈：不要求登录，游客同样能提。
 * 带上当前页地址，反馈页会把它当「来源页面」一起提交，便于复现问题。
 */
function openFeedback() {
  emit('navigate')
  const from = route.fullPath
  const query = from && !from.startsWith('/feedback') ? { from } : {}
  void router.push({ path: '/feedback', query })
}
</script>

<template>
  <!--
    收起/展开：
    - 展开：宽侧栏，右侧边缘中点的把手用于收起
    - 收起：导航整体隐藏、主内容铺满；把手仍在侧栏边缘垂直居中
  -->
  <aside class="sider" :class="{ collapsed, open, 'is-light': light }">
    <div class="sider-panel">
      <div class="sider-brand">
        <img class="sider-logo" :src="sidenavLogo" alt="" />
        <span class="sider-name">Aurora AI</span>
      </div>

      <nav ref="navRef" class="sider-nav" aria-label="主导航">
        <span ref="indicatorRef" class="nav-indicator" aria-hidden="true"></span>
        <section v-for="sec in sections" :key="sec.id" class="nav-group">
          <h3 v-if="sec.title" class="nav-group-title">{{ sec.title }}</h3>
          <a
            v-for="it in sec.items"
            :key="it.key"
            :ref="(el) => setNavItemRef(it.key, el)"
            class="nav-item"
            :class="{ active: it.key === indicatorKey }"
            href="javascript:;"
            :title="it.name"
            @click.prevent="onItemClick(it)"
          >
            <span class="nav-item__icon-wrap">
              <component :is="resolveNavIcon(it.key)" class="nav-item__icon" :stroke-width="1.75" />
            </span>
            <span class="nav-item__label">{{ it.name }}</span>
            <span
              v-if="it.loading"
              class="nav-item__spinner"
              aria-hidden="true"
              title="图片生成进行中"
            >
              <Loader2 :size="14" :stroke-width="2.25" />
            </span>
            <span
              v-if="it.tag"
              class="nav-item__badge"
              :class="{ 'nav-item__badge--loading': it.loading }"
              >{{ it.tag }}</span
            >
          </a>
        </section>
      </nav>

      <div class="sider-wallet" aria-label="账户余额、意见反馈与兑换">
        <!-- 意见反馈放在余额上方：比余额更「随时可点」，又不会抢余额的视觉主位 -->
        <button class="sider-wallet__feedback" type="button" @click="openFeedback">
          <MessageSquarePlus :size="16" :stroke-width="1.9" aria-hidden="true" />
          <span>意见反馈</span>
          <ChevronRight :size="15" :stroke-width="2" aria-hidden="true" />
        </button>
        <button
          class="sider-wallet__balance"
          type="button"
          :title="balanceTitle"
          :aria-label="`当前余额 ${balanceText}，查看余额`"
          @click="openBalance"
        >
          <Wallet :size="16" :stroke-width="1.9" aria-hidden="true" />
          <span class="sider-wallet__label">当前余额</span>
          <strong
            class="sider-wallet__value"
            :class="{
              'is-pending': balanceText === '同步中',
              'is-up': balanceTrend === 'up',
              'is-down': balanceTrend === 'down',
            }"
            aria-live="polite"
          >
            {{ balanceText }}
          </strong>
        </button>
        <button class="sider-wallet__redeem" type="button" @click="openRedemption">
          <Gift :size="16" :stroke-width="2" aria-hidden="true" />
          <span>兑换</span>
          <ChevronRight :size="15" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>
    </div>

    <button
      class="sider-collapse"
      type="button"
      :aria-label="collapsed ? '展开侧边栏' : '折叠侧边栏'"
      :title="collapsed ? '展开' : '收起'"
      @click="emit('toggleCollapse')"
    >
      <ChevronRight v-if="collapsed" :size="16" :stroke-width="2" />
      <ChevronLeft v-else :size="16" :stroke-width="2" />
    </button>
  </aside>
</template>

<style scoped>
.sider {
  /* 默认极夜；.is-light 随对话浅色主题（localStorage） */
  --sidebar-bg: #131825;
  --sidebar-hover: rgba(59, 130, 246, 0.1);
  --sidebar-active: rgba(59, 130, 246, 0.14);
  --sidebar-text: #e2e8f0;
  --sidebar-text-muted: #94a3b8;
  --sidebar-border: rgba(148, 163, 184, 0.14);
  --sidebar-tag-bg: rgba(255, 255, 255, 0.06);
  --sidebar-tag-text: #94a3b8;
  --sidebar-icon: #94a3b8;
  --sidebar-icon-hover: #cbd5e1;
  --sidebar-width: 248px;
  --sidebar-rail: 32px;
  --sidebar-item-h: 44px;
  --brand: #3b82f6;
  --brand-soft: #93c5fd;
  --radius-sm: 12px;

  position: relative;
  z-index: 12;
  display: flex;
  flex-direction: column;
  width: var(--sidebar-width);
  height: 100%;
  flex-shrink: 0;
  background: var(--sidebar-bg);
  color: var(--sidebar-text);
  border-right: 1px solid var(--sidebar-border);
  overflow: visible;
  transition:
    background 0.2s ease,
    border-color 0.2s ease,
    color 0.2s ease;
}

/* 浅色侧栏：对齐 test(1).html 白底 + slate hover + emerald 选中 */
.sider.is-light {
  --sidebar-bg: #ffffff;
  --sidebar-hover: #f1f5f9;
  --sidebar-active: rgba(236, 253, 245, 0.8);
  --sidebar-text: #475569;
  --sidebar-text-muted: #94a3b8;
  --sidebar-border: rgba(226, 232, 240, 0.8);
  --sidebar-tag-bg: #f1f5f9;
  --sidebar-tag-text: #64748b;
  --sidebar-icon: #94a3b8;
  --sidebar-icon-hover: #64748b;
  --brand: #10b981;
  --brand-soft: #047857;
  --radius-sm: 12px;
  color: var(--sidebar-text);
}

/* 收起时保留窄轨道，轨道上的把手仍可用于展开 */
.sider.collapsed {
  width: var(--sidebar-rail);
}

.sider-panel {
  display: flex;
  flex-direction: column;
  width: var(--sidebar-width);
  height: 100%;
  min-width: var(--sidebar-width);
  overflow: hidden;
}

.sider.collapsed .sider-panel {
  width: 0;
  min-width: 0;
}

/* 与参考站一致：贴在侧栏右缘垂直中点的半圆把手 */
.sider-collapse {
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  width: 28px;
  height: 32px;
  border-radius: 999px 0 0 999px;
  background: rgba(255, 255, 255, 0.05);
  color: rgba(255, 255, 255, 0.55);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  z-index: 25;
  box-shadow: none;
  padding: 0;
  border: none;
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s;
}

.sider-collapse:hover {
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.9);
}

.sider.is-light .sider-collapse {
  background: #f1f5f9;
  color: #94a3b8;
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-right: none;
}

.sider.is-light .sider-collapse:hover {
  background: #e2e8f0;
  color: #475569;
}

.sider-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 56px;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid var(--sidebar-border);
  flex-shrink: 0;
}

.sider-logo {
  width: 28px;
  height: 28px;
  border-radius: 6px;
  flex-shrink: 0;
  object-fit: contain;
  background: #fff;
}

.sider-name {
  flex: 1;
  min-width: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
  color: #fff;
  opacity: 1;
}

.sider.is-light .sider-name {
  color: #0f172a;
  font-weight: 700;
}

.sider.collapsed .sider-brand {
  justify-content: center;
  padding-left: 0;
  padding-right: 0;
}

.sider.collapsed .sider-name,
.sider.collapsed .nav-item__label,
.sider.collapsed .nav-item__badge,
.sider.collapsed .nav-group-title {
  opacity: 0;
  pointer-events: none;
}

.sider-nav {
  position: relative; /* 选中框（.nav-indicator）的定位基准，滚动时随内容一起走 */
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 10px 0 16px;
  scrollbar-width: none;
  -ms-overflow-style: none;
}

/* 选中浮块：几何全由 JS 驱动（left/width/height/transform），这里只管皮 */
.nav-indicator {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  z-index: 0;
  border-radius: var(--radius-sm);
  background: var(--sidebar-active);
  box-shadow:
    inset 0 0 0 1px rgba(96, 165, 250, 0.2),
    0 2px 12px rgba(37, 99, 235, 0.14);
  opacity: 0;
  pointer-events: none;
  transform-origin: 50% 50%;
  will-change: transform;
  transition: opacity 0.16s ease;
}

.nav-indicator.is-visible {
  opacity: 1;
}

.sider-nav::-webkit-scrollbar {
  display: none;
  width: 0;
  height: 0;
}

.sider-wallet {
  flex-shrink: 0;
  display: grid;
  gap: 6px;
  padding: 10px;
  border-top: 1px solid rgba(148, 163, 184, 0.16);
  background: #0a0e16;
}

.sider.is-light .sider-wallet {
  background: #f8fafc;
  border-top-color: #f1f5f9;
}

.sider-wallet__balance,
.sider-wallet__redeem {
  min-width: 0;
  height: 40px;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 0 11px;
  border-radius: var(--radius-sm);
  font-size: 13px;
  font-weight: 500;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease;
}

.sider-wallet__balance {
  border: 1px solid rgba(148, 163, 184, 0.16);
  background: rgba(255, 255, 255, 0.045);
  color: rgba(255, 255, 255, 0.72);
}

.sider-wallet__balance:hover {
  border-color: rgba(96, 165, 250, 0.38);
  background: rgba(59, 130, 246, 0.11);
  color: #ffffff;
}

.sider-wallet__balance > svg {
  flex-shrink: 0;
  color: #60a5fa;
}

.sider-wallet__label {
  min-width: 0;
  overflow: hidden;
  color: #94a3b8;
  font-weight: 400;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sider-wallet__value {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  color: #ffffff;
  font-size: 13px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: color 240ms ease;
}

.sider-wallet__value.is-pending {
  color: #94a3b8;
  font-size: 12px;
  font-weight: 500;
}

/* 余额刚变过：进账绿、扣费琥珀，1.4 秒后回到常态色。
   数字本身由 useAnimatedNumber 滚动，这里只补方向感 —— 光看数字变大变小，
   用户还得想一下「这是退款还是我充值了」。 */
.sider-wallet__value.is-up {
  color: #34d399;
}

.sider-wallet__value.is-down {
  color: #fbbf24;
}

.sider.is-light .sider-wallet__value.is-up {
  color: #059669;
}

.sider.is-light .sider-wallet__value.is-down {
  color: #b45309;
}

/* 意见反馈：纯文字链接形态，比余额弱一档，避免底部出现两个「按钮」互相争注意力 */
.sider-wallet__feedback {
  min-width: 0;
  height: 32px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 11px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: #94a3b8;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.sider-wallet__feedback:hover {
  background: rgba(255, 255, 255, 0.05);
  color: #e2e8f0;
}

.sider-wallet__feedback > svg:first-child {
  flex-shrink: 0;
  color: #60a5fa;
}

.sider-wallet__feedback > span {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sider-wallet__feedback > svg:last-child {
  flex-shrink: 0;
  opacity: 0.45;
}

.sider.is-light .sider-wallet__feedback {
  color: #64748b;
}

.sider.is-light .sider-wallet__feedback:hover {
  background: #f1f5f9;
  color: #0f172a;
}

.sider.is-light .sider-wallet__feedback > svg:first-child {
  color: #10b981;
}

.sider-wallet__redeem {
  border: 1px solid rgba(59, 130, 246, 0.45);
  background: rgba(59, 130, 246, 0.16);
  color: #bfdbfe;
  cursor: pointer;
}

.sider-wallet__redeem:hover {
  border-color: rgba(96, 165, 250, 0.55);
  background: rgba(59, 130, 246, 0.26);
  color: #eff6ff;
}

.sider.is-light .sider-wallet__balance {
  border-color: #f1f5f9;
  background: #f8fafc;
  color: #475569;
}

.sider.is-light .sider-wallet__balance:hover {
  border-color: #e2e8f0;
  background: #f1f5f9;
  color: #0f172a;
}

.sider.is-light .sider-wallet__balance > svg {
  color: #10b981;
}

.sider.is-light .sider-wallet__label {
  color: #94a3b8;
}

.sider.is-light .sider-wallet__value {
  color: #0f172a;
}

.sider.is-light .sider-wallet__value.is-pending {
  color: #94a3b8;
}

.sider.is-light .sider-wallet__redeem {
  border-color: #10b981;
  background: #10b981;
  color: #fff;
}

.sider.is-light .sider-wallet__redeem:hover {
  border-color: #059669;
  background: #059669;
}

.sider-wallet__redeem > span {
  flex: 1;
  text-align: left;
}

.nav-group {
  padding-bottom: 10px;
}

.nav-group + .nav-group {
  margin-top: 2px;
}

.nav-group-title {
  padding: 12px 20px 8px;
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  color: var(--sidebar-text-muted);
  letter-spacing: 0.06em;
  line-height: 1;
}

.nav-item {
  position: relative;
  z-index: 1; /* 文字/图标压在选中浮块之上 */
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--sidebar-item-h);
  padding: 0 12px;
  margin: 2px 8px;
  border-radius: var(--radius-sm);
  color: var(--sidebar-text);
  text-decoration: none;
  transition:
    background 0.15s ease,
    color 0.15s ease;
  min-width: 0;
  cursor: pointer;
  border: none;
  background: transparent;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.nav-item:hover {
  background: var(--sidebar-hover);
}

.nav-item:hover .nav-item__icon {
  color: var(--sidebar-icon-hover);
}

/* 选中底色交给 .nav-indicator，这里只留字形变化；hover 也不能盖住浮块 */
.nav-item.active {
  background: transparent;
  color: var(--brand-soft);
  font-weight: 500;
}

.nav-item.active:hover {
  background: transparent;
}

.nav-item.active .nav-item__icon {
  color: var(--brand-soft);
}

/* 浅色：模块项 slate 字色 + emerald 选中块 */
.sider.is-light .nav-item {
  font-weight: 500;
  color: #475569;
}

.sider.is-light .nav-item:hover {
  background: #f1f5f9;
  color: #334155;
}

.sider.is-light .nav-item:hover .nav-item__icon {
  color: #64748b;
}

.sider.is-light .nav-item__icon {
  color: #94a3b8;
}

.sider.is-light .nav-item.active {
  background: transparent;
  color: #047857;
  font-weight: 600;
}

.sider.is-light .nav-item.active:hover {
  background: transparent;
}

.sider.is-light .nav-indicator {
  background: rgba(236, 253, 245, 0.92);
  box-shadow:
    inset 0 0 0 1px rgba(16, 185, 129, 0.24),
    0 2px 12px rgba(5, 150, 105, 0.1);
}

.sider.is-light .nav-item.active .nav-item__icon {
  color: #059669;
}

.nav-item__icon-wrap {
  position: relative;
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.nav-item__icon {
  width: 18px;
  height: 18px;
  flex-shrink: 0;
  color: var(--sidebar-icon);
}

.nav-item__label {
  flex: 1 1 auto;
  min-width: 0;
  color: inherit;
  font-size: 15px;
  font-weight: 400;
  line-height: 1.4;
  font-family:
    -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans',
    'PingFang SC', 'Microsoft YaHei', sans-serif;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.nav-item__badge {
  flex: 0 1 auto;
  max-width: 42%;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--sidebar-tag-bg);
  color: var(--sidebar-tag-text);
  font-size: 11px;
  line-height: 1.3;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 图片生成进行中：菜单项右侧的旋转图标 + 绿色「生成中」徽标 */
.nav-item__spinner {
  flex: 0 0 auto;
  width: 14px;
  height: 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #60a5fa;
  animation: nav-item-spin 0.9s linear infinite;
}

@keyframes nav-item-spin {
  to {
    transform: rotate(360deg);
  }
}

.nav-item__badge--loading {
  color: #bbf7d0;
  background: rgba(34, 197, 94, 0.16);
}

.nav-item.active .nav-item__badge {
  color: #bfdbfe;
  background: rgba(59, 130, 246, 0.2);
}

.sider.is-light .nav-item__badge {
  background: #f1f5f9;
  color: #64748b;
}

.sider.is-light .nav-item.active .nav-item__badge {
  background: rgba(167, 243, 208, 0.6);
  color: #065f46;
  font-weight: 600;
}

.sider.is-light .nav-item__badge--loading {
  color: #047857;
  background: rgba(16, 185, 129, 0.12);
}

.sider.is-light .nav-item__spinner {
  color: #10b981;
}

@media (prefers-reduced-motion: reduce) {
  .nav-indicator {
    transition: none;
  }
}

@media (max-width: 900px) {
  .sider {
    position: fixed;
    inset: 0 auto 0 0;
    z-index: 50;
    width: var(--sidebar-width);
    height: 100vh;
    height: 100dvh;
    transform: translateX(-100%);
    transition: transform 0.22s ease;
    box-shadow: 8px 0 28px rgba(15, 23, 42, 0.16);
  }

  .sider.open {
    transform: translateX(0);
  }

  .sider.collapsed {
    width: var(--sidebar-width);
  }

  .sider.collapsed .sider-panel {
    width: var(--sidebar-width);
    min-width: var(--sidebar-width);
  }

  .sider.collapsed .sider-brand {
    justify-content: flex-start;
    padding: 0 12px 0 16px;
  }

  .sider.collapsed .sider-name,
  .sider.collapsed .sider-new-chat .txt,
  .sider.collapsed .nav-item__label,
  .sider.collapsed .nav-item__badge,
  .sider.collapsed .nav-group-title {
    opacity: 1;
    pointer-events: auto;
    transform: none;
  }

  .sider-collapse {
    display: none;
  }
}
</style>
