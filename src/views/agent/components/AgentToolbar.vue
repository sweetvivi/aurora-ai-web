<script setup lang="ts">
/**
 * 智能体列表工具条（超级智能体栏目）
 * 左侧 Tab（官方智能体 / 我创建的 / 我收藏的）+ 中间搜索框 + 右侧热门搜索。
 * 自身不持有状态，用 v-model 交给页面，便于「热门搜索点击即填入搜索框」。
 * showCreate 为真时（「我创建的」Tab），右侧热门搜索换成「创建智能体」按钮。
 */
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AgentCreateButton from './AgentCreateButton.vue'
import type { AgentTab } from '../data'

const props = defineProps<{
  tabs: AgentTab[]
  tab: string
  keyword: string
  hot: string[]
  showCreate?: boolean
}>()

const emit = defineEmits<{
  'update:tab': [key: string]
  'update:keyword': [value: string]
  create: []
}>()

function pickHot(word: string) {
  emit('update:keyword', word)
}

/**
 * Tab 下划线的几何位置。
 *
 * <p>量激活按钮的 `offsetLeft / offsetWidth` 再 `translateX` 过去，而不是按
 * 「序号 × 宽度」估算：三个 Tab 文案长短差很多（官方智能体 / 我创建的 / 我收藏的），
 * 等宽假设一开始就是错的。列表是 `position: relative`、按钮静态定位，
 * 所以按钮的 offsetParent 就是这个列表，量出来的值可直接用。</p>
 *
 * <p>`animate` 是单独一个开关，只有「用户切 Tab」才为真。首次测量、窗口缩放、
 * 字体加载完成后的重量都必须瞬间就位 —— 否则第一帧会看到一条线从 0 宽度长出来，
 * 或者窗口拖动时线慢半拍地去追按钮。</p>
 */
const tabListEl = ref<HTMLElement | null>(null)
const indicator = ref({ left: 0, width: 0, ready: false, animate: false })
let resizeObserver: ResizeObserver | null = null

function syncIndicator(animate = false) {
  const active = tabListEl.value?.querySelector<HTMLElement>('.agent-tabs__btn.active')
  if (!active) {
    indicator.value = { ...indicator.value, ready: false }
    return
  }
  indicator.value = {
    left: active.offsetLeft,
    width: active.offsetWidth,
    ready: true,
    // 已经就位过、且这次是用户操作，才允许补间
    animate: animate && indicator.value.ready,
  }
}

watch(
  () => props.tab,
  () => void nextTick(() => syncIndicator(true)),
)

onMounted(async () => {
  await nextTick()
  syncIndicator(false)
  // 字体加载完成、容器宽度变化都会改变按钮的实际宽度，重新量一次（不带动画）
  resizeObserver = new ResizeObserver(() => syncIndicator(false))
  if (tabListEl.value) resizeObserver.observe(tabListEl.value)
  if (document.fonts) void document.fonts.ready.then(() => syncIndicator(false))
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})
</script>

<template>
  <div
    class="bg-white rounded-xl border border-gray-100 px-5 py-3 flex items-center justify-between mb-4 shadow-xs"
  >
    <!-- 左侧 Tab 选项卡：三个按钮共享同一条下划线，切 Tab 时滑过去 -->
    <div
      ref="tabListEl"
      class="agent-tabs relative flex items-center gap-1"
      role="tablist"
      aria-label="智能体分组"
    >
      <span
        class="agent-tabs__indicator"
        :class="{ 'is-ready': indicator.ready, 'is-animated': indicator.animate }"
        :style="{ transform: `translateX(${indicator.left}px)`, width: `${indicator.width}px` }"
        aria-hidden="true"
      ></span>
      <button
        v-for="item in tabs"
        :key="item.key"
        type="button"
        class="agent-tabs__btn flex items-center space-x-1.5 rounded-lg border border-transparent px-3.5 py-2 text-sm font-medium"
        :class="{ active: item.key === tab }"
        role="tab"
        :aria-selected="item.key === tab"
        @click="emit('update:tab', item.key)"
      >
        <i :class="[item.icon, 'text-sm']"></i>
        <span>{{ item.label }}</span>
      </button>
    </div>

    <!-- 中间：搜索智能体输入框 -->
    <div class="w-96 relative flex items-center mx-4">
      <i class="ri-search-line absolute left-3.5 text-gray-400 text-sm"></i>
      <input
        :value="keyword"
        type="text"
        placeholder="搜索智能体..."
        class="w-full pl-9 pr-3.5 py-2 text-sm bg-white rounded-lg border border-gray-200 focus:border-emerald-500 outline-none text-gray-700 placeholder-gray-400 transition"
        @input="emit('update:keyword', ($event.target as HTMLInputElement).value)"
      />
    </div>

    <!-- 右侧：默认热门搜索，「我创建的」Tab 下换成创建按钮 -->
    <AgentCreateButton v-if="showCreate" size="sm" @click="emit('create')" />
    <div v-else class="flex items-center space-x-2.5 text-xs">
      <span class="text-gray-400">热门搜索:</span>
      <div class="flex items-center space-x-2.5 text-blue-600">
        <a
          v-for="word in hot"
          :key="word"
          href="javascript:;"
          class="hover:underline"
          @click.prevent="pickHot(word)"
          >{{ word }}</a
        >
      </div>
    </div>
  </div>
</template>

<style scoped>
/* ============ Tab 与共享下划线 ============
 *
 * 三个 Tab 不再各自持有激活背景，改由一条绝对定位的线负责「现在选中谁」。
 * `left/width` 由 JS 量出来写进 transform，所以切换时是滑过去的，不是闪过去的。
 * `width` 的时长比 `transform` 略长（0.36s vs 0.30s），滑动途中会看到线先拉开再收拢，
 * 比两者同时等速更顺 —— 这是让位移看起来「有质量」的关键。
 *
 * 选中态只用「绿字 + 下划线」表达，不再叠绿底：两种标记同时出现会互相削弱，
 * 而且胶囊背景做宽度补间时边缘会抖。
 */
.agent-tabs__indicator {
  position: absolute;
  bottom: 0;
  left: 0;
  height: 2px;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(0, 185, 107, 0.2), #00b96b 42%, #34d399);
  box-shadow: 0 0 8px rgba(0, 185, 107, 0.35);
  opacity: 0;
  pointer-events: none;
  will-change: transform, width;
}

.agent-tabs__indicator.is-ready {
  opacity: 1;
}

/* 补间只挂在 is-animated 上：首次就位与容器缩放走的是瞬时定位 */
.agent-tabs__indicator.is-animated {
  transition:
    transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1),
    width 0.36s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.agent-tabs__btn {
  color: #4b5563;
  transition: color 0.18s ease;
}

.agent-tabs__btn:hover:not(.active) {
  color: #111827;
}

.agent-tabs__btn.active {
  color: #00b96b;
}

@media (prefers-reduced-motion: reduce) {
  .agent-tabs__indicator.is-animated {
    transition-duration: 0.01ms;
  }

  .agent-tabs__btn {
    transition-duration: 0.01ms;
  }
}
</style>
