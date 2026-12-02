<script setup lang="ts">
/**
 * 绘画页的「图片创作」工具库
 * ==========================
 *
 * 参考站（ai1foo）的 `/draw` 不是一个页面对应一个功能：点「智能抠图」这类卡片，
 * 页面原地切换成一个**工具库**——左栏分类、右栏工具卡片，点工具才进入表单。
 * 这里实现的就是那一层。
 *
 * 「同 URL 切面板」而不是独立路由是刻意的：这个库是绘画页的一个视图，不是新页面。
 * 独立路由要处理「直接访问时没有分类数据」的加载态与返回路径，成本更高。
 *
 * 数据全部来自后端 `GET /commerce/catalog?scene=painting`，本组件不持有任何工具清单。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { CommerceCategory, CommerceTool } from '@/views/e-commerce/data'
import CommerceIcon from '@/views/e-commerce/CommerceIcon.vue'

const props = defineProps<{
  categories: CommerceCategory[]
  activeCategory: string
  loading: boolean
  errorText: string
}>()

const emit = defineEmits<{
  back: []
  'select-category': [category: string]
  pick: [tool: CommerceTool]
}>()

const activeTools = computed(
  () => props.categories.find((item) => item.label === props.activeCategory)?.items ?? [],
)

/**
 * 分类切换的滑入方向。
 *
 * <p>往上切分类就从上方滑入、往下切就从下方滑入 —— 方向和信息栏的排列顺序一致，
 * 用户不用读文字也能感到「往上走了」。恒定向同一侧滑会让人分不清是前进还是后退。</p>
 */
const slideDirection = ref<'next' | 'prev'>('next')

function categoryIndex(label: string): number {
  return props.categories.findIndex((item) => item.label === label)
}

watch(
  () => props.activeCategory,
  (next, prev) => {
    if (!prev || next === prev) return
    // 分类整体被替换（下拉重载）时 index 会是 -1，此时保持原方向、不做无意义的翻转
    const nextIndex = categoryIndex(next)
    const prevIndex = categoryIndex(prev)
    if (nextIndex < 0 || prevIndex < 0) return
    slideDirection.value = nextIndex > prevIndex ? 'next' : 'prev'
  },
)

const slideName = computed(() => (slideDirection.value === 'next' ? 'cat-next' : 'cat-prev'))

/**
 * 左栏的滑动指示条。
 *
 * <p>直接量激活项的 `offsetTop / offsetHeight` 再 `translateY`，而不是拿
 * `index * (行高 + 间距)` 算：分类名可能是两行、字号也可能随系统设置变化，
 * 算出来的位置迟早会偏。（nav 是 `position: relative`，子按钮的 offsetParent 就是它。）</p>
 */
const navEl = ref<HTMLElement | null>(null)
const indicator = ref({ top: 0, height: 0, ready: false })

function syncIndicator() {
  const active = navEl.value?.querySelector<HTMLElement>('button.active')
  if (!active) {
    indicator.value = { ...indicator.value, ready: false }
    return
  }
  indicator.value = { top: active.offsetTop, height: active.offsetHeight, ready: true }
}

watch(
  () => [props.activeCategory, props.categories.length],
  () => void nextTick(syncIndicator),
)

onMounted(() => {
  void nextTick(syncIndicator)
  // 侧栏宽度变化会让分类名换行，指示条高度跟着变，不重新量就会错位
  window.addEventListener('resize', syncIndicator)
})

onBeforeUnmount(() => window.removeEventListener('resize', syncIndicator))
</script>

<template>
  <div class="tool-library">
    <header class="library-head">
      <button type="button" class="library-back" @click="emit('back')">
        <i class="ri-arrow-left-line"></i>
        返回绘画
      </button>
      <div class="library-title">
        <h1>图片创作</h1>
        <p>选一个分类，再选具体工具。每个工具都有独立的表单，不再靠一句提示词碰运气。</p>
      </div>
    </header>

    <div v-if="loading" class="library-state">
      <span class="app-loading-spinner app-loading-spinner--small"></span>
      正在加载工具…
    </div>

    <div v-else-if="errorText" class="library-state library-state--error">
      <i class="ri-error-warning-line"></i>
      {{ errorText }}
    </div>

    <div v-else-if="!categories.length" class="library-state">
      工具库还是空的，稍后再来看看。
    </div>

    <div v-else class="library-body">
      <nav ref="navEl" class="library-nav">
        <!-- 滑动指示条：量激活项的位置，切分类时滑过去而不是闪过去 -->
        <span
          class="library-nav__indicator"
          :class="{ 'is-ready': indicator.ready }"
          :style="{ transform: `translateY(${indicator.top}px)`, height: `${indicator.height}px` }"
          aria-hidden="true"
        ></span>
        <button
          v-for="category in categories"
          :key="category.label"
          type="button"
          :class="{ active: category.label === activeCategory }"
          @click="emit('select-category', category.label)"
        >
          <span>{{ category.label }}</span>
          <span class="library-nav-count">{{ category.items.length }}</span>
        </button>
      </nav>

      <Transition :name="slideName" mode="out-in">
        <div :key="activeCategory" class="library-grid">
          <article
            v-for="(tool, index) in activeTools"
            :key="tool.value"
            class="tool-card"
            :style="{ '--i': Math.min(index, 9) }"
            @click="emit('pick', tool)"
          >
            <span class="tool-card-icon" :style="{ background: tool.accent || '#eef4ff' }">
              <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
            </span>
            <div class="tool-card-body">
              <strong>{{ tool.label }}</strong>
              <p>{{ tool.description }}</p>
            </div>
            <span class="tool-card-go">
              开始
              <i class="ri-arrow-right-line"></i>
            </span>
          </article>
        </div>
      </Transition>
    </div>
  </div>
</template>

<style scoped>
.tool-library {
  padding: 8px 4px 40px;
}

.library-head {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-bottom: 18px;
}

.library-back {
  display: inline-flex;
  align-self: flex-start;
  align-items: center;
  gap: 4px;
  padding: 5px 10px 5px 6px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.library-back:hover {
  border-color: #10b981;
  color: #0f766e;
}

.library-title h1 {
  margin: 0;
  color: #0f172a;
  font-size: 20px;
  font-weight: 700;
}

.library-title p {
  margin: 5px 0 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.5;
}

.library-state {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 60px 0;
  color: #94a3b8;
  font-size: 13px;
}

.library-state--error {
  color: #b91c1c;
}

.library-body {
  display: grid;
  grid-template-columns: 176px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

/*
 * 窄屏必须让左栏回到上面。
 * 176px 的固定左栏在 390px 视口下只剩 130px 给右栏，两列卡片各 54px ——
 * 卡片文字会挤成竖条，但也不会横向溢出，所以很难被「有没有滚动条」这类检查发现。
 */
@media (max-width: 900px) {
  .library-body {
    grid-template-columns: minmax(0, 1fr);
    gap: 14px;
  }
}

.library-nav {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px;
  border: 1px solid #eef1f5;
  border-radius: 14px;
  background: #fff;
}

/* 激活项的背景改由这条指示条承担，按钮自己不再画背景 */
.library-nav__indicator {
  position: absolute;
  top: 0;
  right: 8px;
  left: 8px;
  height: 0;
  border-radius: 9px;
  background: #ecfdf5;
  opacity: 0;
  pointer-events: none;
  transition:
    transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1),
    height 0.24s cubic-bezier(0.2, 0.8, 0.2, 1),
    opacity 0.18s ease;
}

.library-nav__indicator.is-ready {
  opacity: 1;
}

.library-nav button {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 9px 11px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #475569;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.library-nav button:hover:not(.active) {
  background: #f8fafc;
  color: #0f172a;
}

.library-nav button.active {
  color: #0f766e;
  font-weight: 600;
}

.library-nav-count {
  color: #a3aebf;
  font-size: 11px;
  font-weight: 400;
}

.library-nav button.active .library-nav-count {
  color: #34d399;
}

.library-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

@media (min-width: 1280px) {
  .library-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}

/*
 * 分类切换：整块短距离横向滑入/滑出（12px），方向跟着分类上下走。
 * out-in 是必要的 —— 两套网格同时存在会叠在一起，高度还不同，页面会跳。
 */
.cat-next-enter-active,
.cat-prev-enter-active {
  transition:
    opacity 0.16s ease,
    transform 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.cat-next-leave-active,
.cat-prev-leave-active {
  transition:
    opacity 0.1s ease,
    transform 0.12s ease;
}

.cat-next-enter-from {
  opacity: 0;
  transform: translateX(12px);
}

.cat-next-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}

.cat-prev-enter-from {
  opacity: 0;
  transform: translateX(-12px);
}

.cat-prev-leave-to {
  opacity: 0;
  transform: translateX(12px);
}

.tool-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 16px;
  border: 1px solid #eef1f5;
  border-radius: 14px;
  background: #fff;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease,
    transform 0.15s ease;
  /*
   * 卡片逐张进入。用 animation 而不是 transition：这批节点是随分类整体重新挂载的，
   * transition 需要一个「前值」，挂载瞬间没有前值就不会触发。
   * fill-mode 必须是 backwards 不能是 both —— both 会把动画末帧的 transform 一直压住，
   * 于是 :hover 的 translateY(-1px) 永远不生效。
   */
  animation: tool-card-in 0.26s cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
  animation-delay: calc(var(--i, 0) * 34ms);
}

@keyframes tool-card-in {
  from {
    opacity: 0;
    transform: translateY(8px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.tool-card:hover {
  border-color: #d7f0e4;
  box-shadow: 0 8px 20px rgb(15 118 110 / 8%);
  transform: translateY(-1px);
}

/* 按下时轻微内收，明确「这一下点中了」，随后才切到表单 */
.tool-card:active {
  transform: scale(0.985);
}

.tool-card-icon {
  display: inline-flex;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
  border-radius: 11px;
  color: #fff;
  font-size: 19px;
}

.tool-card-body strong {
  display: block;
  color: #0f172a;
  font-size: 14px;
  font-weight: 700;
}

.tool-card-body p {
  margin: 5px 0 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.55;
}

.tool-card-go {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-top: auto;
  color: #0f766e;
  font-size: 12px;
  font-weight: 600;
}

@media (prefers-reduced-motion: reduce) {
  .library-nav__indicator {
    transition: opacity 0.18s ease;
  }

  .cat-next-enter-active,
  .cat-prev-enter-active,
  .cat-next-leave-active,
  .cat-prev-leave-active {
    transition: none;
  }

  .cat-next-enter-from,
  .cat-next-leave-to,
  .cat-prev-enter-from,
  .cat-prev-leave-to {
    transform: none;
  }

  .tool-card {
    animation: none;
  }
}
</style>
