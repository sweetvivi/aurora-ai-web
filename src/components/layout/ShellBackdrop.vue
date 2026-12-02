<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useShellTheme } from '@/composables/useShellTheme'

/**
 * 全站壳层背景：蓝黑星空 + 流动Aurora + 独立闪烁星点 + 低频流星。
 *
 * 设计约定
 * ========
 * 1. 这是**跨页面全局**背景，挂在 App.vue 的路由之外，所有页面共用一层，
 *    不进任何业务页；业务内容区保持自己原有的底色，避免长文本可读性下降。
 * 2. 所有对既有壳层样式的覆盖都写成 `html[data-shell-sky="on"] ...`。
 *    开关关闭时 html 上不带这个属性，**所有覆盖立即失效**，项目完全回到
 *    「没有背景」的原版，不需要回滚代码 —— 这是刻意留的回退通道。
 * 3. 浅色主题（useShellTheme 的 light）自动关闭：星空依赖深底，浅色下
 *    硬套会毁掉对比度。
 *
 * 回退方式（任选其一，都无需改代码）
 * --------------------------------
 * - 地址栏加 `?sky=off`
 * - 控制台 `localStorage.setItem('shell_sky','off')` 后刷新
 * - 出大问题时把下面 DEFAULT_ENABLED 改成 false 重新构建，整站一次性回退
 */
const STORAGE_KEY = 'shell_sky'
const DEFAULT_ENABLED = true

const { isLight } = useShellTheme()
const override = ref<boolean | null>(readOverride())
const enabled = computed(() => (override.value ?? DEFAULT_ENABLED) && !isLight.value)

function readOverride(): boolean | null {
  try {
    const query = new URLSearchParams(window.location.search).get('sky')
    if (query === 'off') return false
    if (query === 'on') return true
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (stored === 'off') return false
    if (stored === 'on') return true
  } catch {
    /* 隐私模式 / 无 localStorage：按默认值走 */
  }
  return null
}

/** 排障用：`?sky-static=1` 保留背景但停掉全部动画，用来区分「动画拖累」与「样式覆盖」 */
function isStaticMode(): boolean {
  try {
    return new URLSearchParams(window.location.search).get('sky-static') === '1'
  } catch {
    return false
  }
}

function syncAttribute(on: boolean) {
  document.documentElement.dataset.shellSky = on ? 'on' : 'off'
}

/** 立即同步一次，避免首帧先渲染原版再闪成星空 */
syncAttribute(enabled.value)
watch(enabled, syncAttribute)

interface Star {
  style: Record<string, string>
}

function seeded(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453
  return x - Math.floor(x)
}

const stars = ref<Star[]>([])
const ready = ref(false)
let readyTimer: number | undefined

function buildStars() {
  const count = window.innerWidth < 900 ? 60 : 100
  const out: Star[] = []
  for (let i = 0; i < count; i++) {
    const r = seeded(i)
    const size = r > 0.94 ? 2.4 : seeded(i + 200) > 0.62 ? 1.6 : 1
    const tint = seeded(i + 127)
    const color = tint > 0.9 ? '#cfe6ff' : tint > 0.78 ? '#bfe9ff' : '#eaf4ff'
    const drifting = seeded(i + 53) > 0.62
    out.push({
      style: {
        left: `${(seeded(i + 11) * 100).toFixed(2)}%`,
        top: `${(seeded(i + 47) * 100).toFixed(2)}%`,
        width: `${size}px`,
        height: `${size}px`,
        background: color,
        boxShadow: `0 0 ${size > 2 ? 10 : 6}px rgba(200,228,255,.9)`,
        '--dur': `${(2.5 + seeded(i + 17) * 5.5).toFixed(2)}s`,
        '--delay': `${(-(seeded(i + 31) * 8)).toFixed(2)}s`,
        '--dx': drifting ? `${((seeded(i + 71) - 0.5) * 9).toFixed(1)}px` : '0px',
        '--dy': drifting ? `${((seeded(i + 89) - 0.5) * 9).toFixed(1)}px` : '0px',
        '--ddur': `${(18 + seeded(i + 101) * 28).toFixed(1)}s`,
        '--ddelay': `${(-(seeded(i + 113) * 40)).toFixed(1)}s`,
      },
    })
  }
  stars.value = out
}

/** 页面不可见时停掉全部动画，避免后台标签页白烧 GPU */
function onVisibilityChange() {
  if (isStaticMode()) return
  document.documentElement.dataset.skyPaused = document.hidden ? '1' : '0'
}

function onStorage(event: StorageEvent) {
  if (event.key !== STORAGE_KEY) return
  override.value = readOverride()
}

onMounted(() => {
  buildStars()
  if (isStaticMode()) {
    document.documentElement.dataset.skyPaused = '1'
  } else {
    /*
     * 首屏让路：业务页普遍有 0.5s 左右的入场动画且带 both 填充，
     * 若和 100 颗星的持续动画同时启动，低端机/无头浏览器会把入场动画卡在
     * opacity:0 的起始帧（AI 教育页的智能体卡片曾整片不见）。先静态呈现
     * 0.8s —— 负 animation-delay 让这期间Aurora已停在峰值，不是黑屏。
     */
    readyTimer = window.setTimeout(() => {
      ready.value = true
    }, 800)
  }
  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('storage', onStorage)
})

onBeforeUnmount(() => {
  if (readyTimer !== undefined) window.clearTimeout(readyTimer)
  document.removeEventListener('visibilitychange', onVisibilityChange)
  window.removeEventListener('storage', onStorage)
  delete document.documentElement.dataset.shellSky
  delete document.documentElement.dataset.skyPaused
})
</script>

<template>
  <div v-if="enabled" class="shell-sky" :class="{ 'shell-sky--ready': ready }" aria-hidden="true">
    <div class="shell-sky__base"></div>
    <div class="shell-sky__aurora"><b></b><b></b><b></b><b></b></div>
    <div class="shell-sky__stars">
      <svg class="shell-sky__constel" preserveAspectRatio="none" viewBox="0 0 1000 600">
        <g stroke="rgba(160,200,255,.22)" stroke-width=".6" fill="none">
          <path d="M680 90L745 150L820 120L880 190L760 230L680 90M745 150L760 230M880 190L930 130" />
          <path d="M120 420L190 380L250 440L210 510L120 420" />
        </g>
      </svg>
      <i v-for="(star, index) in stars" :key="index" :style="star.style"></i>
    </div>
    <div class="shell-sky__meteor shell-sky__meteor--1"></div>
    <div class="shell-sky__meteor shell-sky__meteor--2"></div>
    <div class="shell-sky__meteor shell-sky__meteor--3"></div>
  </div>
</template>

<style>
/*
 * 注意：这里刻意不用 scoped。组件挂载后，下面的覆盖规则需要命中
 * ToolsShell / SideNav / AppTopBar / 对话页里带 data-v 的 scoped 节点，
 * scoped 会额外加属性选择器导致命中不到。
 * 所有规则都以 html[data-shell-sky="on"] 开头，关闭开关即整体失效。
 */
html[data-shell-sky="on"] {
  --sky-aurora-peak: 0.3;
  --sky-stars-min: 0.6;
  --sky-stars-max: 1;
}

html[data-shell-sky="on"] body {
  background: #050a14;
}

.shell-sky {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  background: #050a14;
}

.shell-sky__base {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(1200px 700px at 72% -10%, rgba(30, 74, 140, 0.55), transparent 70%),
    radial-gradient(900px 600px at 8% 105%, rgba(18, 56, 110, 0.5), transparent 72%),
    linear-gradient(160deg, #060d1e 0%, #0a1830 48%, #050a18 100%);
}

/* Aurora：整体强度 0 → .30 → 0 呼吸；负延时让首屏就处于有光的相位 */
.shell-sky__aurora {
  position: absolute;
  inset: -6%;
  opacity: 0;
  filter: blur(36px);
  animation: shellSkyAuroraBreath 15s ease-in-out -7.5s infinite;
}

@keyframes shellSkyAuroraBreath {
  0%,
  100% {
    opacity: 0;
  }
  50% {
    opacity: var(--sky-aurora-peak);
  }
}

.shell-sky__aurora b {
  position: absolute;
  display: block;
  border-radius: 50%;
  mix-blend-mode: screen;
  will-change: transform;
}

.shell-sky__aurora b:nth-child(1) {
  width: 64%;
  height: 52%;
  left: -2%;
  top: -6%;
  background: radial-gradient(ellipse at 50% 50%, rgba(52, 211, 190, 0.95), rgba(52, 211, 190, 0) 72%);
  animation: shellSkyDriftA 27s ease-in-out -9s infinite;
}

.shell-sky__aurora b:nth-child(2) {
  width: 60%;
  height: 48%;
  right: -2%;
  top: 6%;
  background: radial-gradient(ellipse at 50% 50%, rgba(79, 130, 255, 0.9), rgba(79, 130, 255, 0) 72%);
  animation: shellSkyDriftB 33s ease-in-out -14s infinite;
}

.shell-sky__aurora b:nth-child(3) {
  width: 56%;
  height: 44%;
  left: 26%;
  bottom: -8%;
  background: radial-gradient(ellipse at 50% 50%, rgba(150, 96, 238, 0.78), rgba(150, 96, 238, 0) 72%);
  animation: shellSkyDriftC 39s ease-in-out -20s infinite;
}

.shell-sky__aurora b:nth-child(4) {
  width: 130%;
  height: 30%;
  left: -15%;
  top: 12%;
  background: linear-gradient(
    90deg,
    rgba(52, 211, 190, 0) 4%,
    rgba(52, 211, 190, 0.72) 24%,
    rgba(86, 150, 255, 0.78) 48%,
    rgba(158, 110, 240, 0.62) 72%,
    rgba(158, 110, 240, 0) 94%
  );
  animation: shellSkyDriftBand 31s ease-in-out -12s infinite, shellSkyBandHue 47s linear -18s infinite;
}

@keyframes shellSkyDriftA {
  0%,
  100% {
    transform: translate(-4%, -3%) rotate(-18deg) scale(1);
  }
  50% {
    transform: translate(7%, 5%) rotate(-10deg) scale(1.16);
  }
}

@keyframes shellSkyDriftB {
  0%,
  100% {
    transform: translate(3%, -2%) rotate(22deg) scale(1.08);
  }
  50% {
    transform: translate(-7%, 6%) rotate(12deg) scale(0.92);
  }
}

@keyframes shellSkyDriftC {
  0%,
  100% {
    transform: translate(-2%, 4%) rotate(8deg) scale(0.94);
  }
  50% {
    transform: translate(8%, -6%) rotate(-6deg) scale(1.2);
  }
}

@keyframes shellSkyDriftBand {
  0%,
  100% {
    transform: translate(-3%, 0) rotate(-13deg);
  }
  50% {
    transform: translate(9%, 7%) rotate(-8deg);
  }
}

@keyframes shellSkyBandHue {
  0%,
  100% {
    filter: hue-rotate(0deg);
  }
  50% {
    filter: hue-rotate(26deg);
  }
}

/* 星光：整体 .60 → 1.00 → .60 呼吸 + 整层极缓慢视差 */
.shell-sky__stars {
  position: absolute;
  inset: -2%;
  opacity: var(--sky-stars-min);
  animation: shellSkyStarsBreath 9s ease-in-out -4.5s infinite,
    shellSkyDrift 150s ease-in-out -75s infinite alternate;
}

@keyframes shellSkyStarsBreath {
  0%,
  100% {
    opacity: var(--sky-stars-min);
  }
  50% {
    opacity: var(--sky-stars-max);
  }
}

@keyframes shellSkyDrift {
  0% {
    transform: translate(0, 0) scale(1);
  }
  100% {
    transform: translate(-1.6%, -1.1%) scale(1.015);
  }
}

.shell-sky__stars i {
  position: absolute;
  border-radius: 50%;
  will-change: opacity, transform;
  animation: shellSkyTwinkle var(--dur) ease-in-out var(--delay) infinite alternate,
    shellSkyStarDrift var(--ddur) ease-in-out var(--ddelay) infinite alternate;
}

@keyframes shellSkyTwinkle {
  from {
    opacity: 0.12;
  }
  to {
    opacity: 1;
  }
}

@keyframes shellSkyStarDrift {
  from {
    transform: translate(0, 0);
  }
  to {
    transform: translate(var(--dx), var(--dy));
  }
}

.shell-sky__constel {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  opacity: 0.24;
}

/*
 * 流星：亮头在左端（rotate(-28deg) 后左端朝左下，正是位移方向），
 * 尾巴向右上拖。方向别反过来，否则看起来像倒着飞。
 */
.shell-sky__meteor {
  position: absolute;
  height: 1.5px;
  width: 150px;
  border-radius: 2px;
  opacity: 0;
  background: linear-gradient(90deg, rgba(215, 238, 255, 0.95), rgba(215, 238, 255, 0));
  filter: drop-shadow(0 0 5px rgba(170, 215, 255, 0.85));
  animation: shellSkyMeteor 24s linear infinite;
}

.shell-sky__meteor::after {
  content: '';
  position: absolute;
  left: 0;
  top: -1.25px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #f2f9ff;
  box-shadow: 0 0 9px 2px rgba(180, 220, 255, 0.9);
}

.shell-sky__meteor--1 {
  top: 14%;
  left: 78%;
}

.shell-sky__meteor--2 {
  top: 26%;
  left: 64%;
  animation-duration: 33s;
  animation-delay: -11s;
}

.shell-sky__meteor--3 {
  top: 58%;
  left: 38%;
  animation-duration: 41s;
  animation-delay: -25s;
  width: 110px;
}

@keyframes shellSkyMeteor {
  0%,
  85% {
    opacity: 0;
    transform: translate(0, 0) rotate(-28deg);
  }
  86% {
    opacity: 0.9;
  }
  92% {
    opacity: 0;
    transform: translate(-280px, 155px) rotate(-28deg);
  }
  100% {
    opacity: 0;
    transform: translate(-280px, 155px) rotate(-28deg);
  }
}

/*
 * 壳层透明化：玻璃参数锁定 0px / 0.00，只靠 1px 细线和文字阴影界定结构。
 * 用 !important 是因为这些节点多数带 scoped 的 data-v 属性选择器；
 * 全部挂在开关属性下，关掉开关即一条都不生效。
 */
html[data-shell-sky="on"] .tools-shell,
html[data-shell-sky="on"] .chat-page.chat-theme {
  background: transparent !important;
}

/*
 * 个人中心 / 通知等带 `.tools-main--scroll-gutter` 的页会预留 ~15px 滚动条槽；
 * 槽本身透明，星空开启后会透出蓝紫渐变竖条。这里给 `.tools-main` 补页面底色盖住缝隙。
 * 默认取壳层底色，深色栏目页（page-dark）用画布色，3D 页单独保回 #000。
 */
html[data-shell-sky="on"] .tools-main {
  background: var(--c-bg, #f4f6fb);
}

html[data-shell-sky="on"] .tools-main:has(.page-dark) {
  background: #0b0e14;
}

html[data-shell-sky="on"] .tools-main--model3d {
  background: #000;
}

html[data-shell-sky="on"] .sider {
  background: transparent !important;
  border-right-color: rgba(220, 235, 255, 0.18) !important;
  text-shadow: 0 1px 4px rgba(0, 6, 18, 0.9);
}

/*
 * 顶栏不能全透明：AI 教育等页面紧贴顶栏下方就是白色业务面板，
 * 透明后白色会透上来，而顶栏文字是深色态的浅色字，直接变成白底白字。
 * 这里给一层与星空同色的深蓝底（不是原来那块 #131825），既保住对比度，
 * 又和侧栏、背景连成一体。侧栏仍然保持 0/0 全透明。
 */
html[data-shell-sky="on"] .app-topbar--page-dark {
  background: linear-gradient(180deg, #0a1428 0%, #081020 100%) !important;
  border-bottom-color: rgba(220, 235, 255, 0.16) !important;
  text-shadow: 0 1px 4px rgba(0, 6, 18, 0.9);
}

/* 对话页自己的深色侧栏（new-chat.css 里的 .sider 变体）同样透明 */
html[data-shell-sky="on"] .chat-theme .sider {
  background: transparent !important;
  border-right-color: rgba(220, 235, 255, 0.18) !important;
}

/*
 * 独立页面（管理端登录页 / 管理后台布局）的根节点没有定位，也就没有层叠上下文。
 * 背景层是 fixed + z-index:0，按堆叠顺序会画在非定位内容之上，把登录页的
 * 浅色渐变和白面板整片盖掉，只剩 Element Plus 里自带定位的输入框露着。
 * 这里只给这两类根节点补一层定位，让它们绘制在背景层之上、恢复原本的白适配；
 * 规则仍以 sky 属性开头，关掉开关就一条都不生效。
 */
html[data-shell-sky="on"] .admin-login,
html[data-shell-sky="on"] .admin-shell {
  position: relative;
  z-index: 1;
}

/* 窄屏：减少模糊半径，避免移动端 GPU 压力 */
@media (max-width: 900px) {
  html[data-shell-sky="on"] .shell-sky__aurora {
    filter: blur(24px);
  }
}

/*
 * 首屏让路：默认先暂停，组件挂载 0.8s 后加 .shell-sky--ready 再统一放行。
 * 负 animation-delay 让暂停期间Aurora/星光仍停在各自峰值相位，不会黑屏。
 */
.shell-sky,
.shell-sky * {
  animation-play-state: paused;
}

.shell-sky--ready,
.shell-sky--ready * {
  animation-play-state: running;
}

html[data-sky-paused="1"] .shell-sky,
html[data-sky-paused="1"] .shell-sky * {
  animation-play-state: paused !important;
}

@media (prefers-reduced-motion: reduce) {
  .shell-sky,
  .shell-sky * {
    animation-play-state: paused !important;
  }
}
</style>
