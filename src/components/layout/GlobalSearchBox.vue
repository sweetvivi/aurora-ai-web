<script setup lang="ts">
/**
 * 顶栏全局搜索框（工具检索）
 * ==========================
 *
 * 输入即搜左侧栏的工具，结果可点击 / 回车直接跳转。
 * 数据源是 `useNavigationVisibility()` 的 sections（与侧栏同源，含后台导航配置的显隐排序）。
 *
 * 交互约定：
 * - 聚焦或输入即展开结果面板；点击外部 / Esc 关闭
 * - ↑↓ 选中、Enter 打开选中项、Ctrl(⌘)+K 随时唤起
 * - 不抢页面已有的「输入即筛选」行为：Enter 仅在显式选中结果时才跳转，
 *   否则照旧把 `search` 事件抛给页面（图片生成 / AI绘画 / 智能体等页面用它做本地筛选）
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { resolveNavIcon } from '@/composables/useNavIcon'
import { useNavigationVisibility } from '@/composables/useNavigationVisibility'
import { buildToolIndex, searchTools, type ToolSearchEntry } from '@/utils/toolSearch'

const props = withDefaults(
  defineProps<{
    placeholder?: string
    /** 一次最多展示多少条结果 */
    limit?: number
  }>(),
  {
    placeholder: '搜索工具，支持拼音 (Ctrl+K)',
    limit: 8,
  },
)

const query = defineModel<string>({ default: '' })

const emit = defineEmits<{
  /** 回车但未选中结果：交回页面自行处理（多为页面内的本地筛选） */
  search: []
  /** 成功跳转（页面可用于关闭侧栏抽屉等） */
  navigate: []
}>()

const router = useRouter()
const route = useRoute()
const { sections } = useNavigationVisibility()

const rootRef = ref<HTMLElement | null>(null)
const inputRef = ref<HTMLInputElement | null>(null)
const listRef = ref<HTMLElement | null>(null)

const open = ref(false)
const activeIndex = ref(-1)

const index = computed(() => buildToolIndex(sections.value))
const results = computed<ToolSearchEntry[]>(() => searchTools(index.value, query.value, props.limit))
const showSection = computed(() => results.value.some((item) => Boolean(item.section)))

/** 输入变化：展开面板并重置高亮（高亮交给 ↑↓ 或鼠标悬停） */
function onInput() {
  open.value = true
  activeIndex.value = -1
}

function openPanel() {
  open.value = true
}

function closePanel() {
  open.value = false
  activeIndex.value = -1
}

function focusInput() {
  open.value = true
  inputRef.value?.focus()
}

/** ↑↓ 循环移动高亮，并保证选中项在可视区内 */
async function move(step: number) {
  if (!open.value) {
    openPanel()
    return
  }
  const total = results.value.length
  if (!total) return
  const next = activeIndex.value + step
  activeIndex.value = next < 0 ? total - 1 : next >= total ? 0 : next
  await nextTick()
  const el = listRef.value?.querySelector<HTMLElement>('.gsearch__item.is-active')
  el?.scrollIntoView({ block: 'nearest' })
}

/** 跳转；未上线（无 route）的入口不响应点击 */
function choose(entry: ToolSearchEntry) {
  if (!entry.route) return
  closePanel()
  query.value = ''
  emit('navigate')
  void router.push(entry.route)
}

function onEnter() {
  const picked = results.value[activeIndex.value]
  if (picked) {
    choose(picked)
    return
  }
  // 没有显式选中：把回车交回页面，避免抢掉页面内「输入即筛选」的既有行为
  emit('search')
}

function onDocumentPointerDown(event: PointerEvent) {
  if (!open.value) return
  const target = event.target as Node | null
  if (target && rootRef.value?.contains(target)) return
  closePanel()
}

/** Ctrl+K / ⌘+K：全站唤起搜索框（窄屏顶栏隐藏时聚焦不到，直接跳过） */
function onGlobalKeydown(event: KeyboardEvent) {
  if (event.key.toLowerCase() !== 'k' || !(event.metaKey || event.ctrlKey)) return
  if (!inputRef.value || inputRef.value.offsetParent === null) return
  event.preventDefault()
  focusInput()
  inputRef.value.select()
}

// 切页后收起面板，避免悬在下一个页面上
watch(
  () => route.fullPath,
  () => closePanel(),
)

onMounted(() => {
  document.addEventListener('pointerdown', onDocumentPointerDown)
  window.addEventListener('keydown', onGlobalKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onDocumentPointerDown)
  window.removeEventListener('keydown', onGlobalKeydown)
})
</script>

<template>
  <div ref="rootRef" class="gsearch" :class="{ 'is-open': open }">
    <label class="gsearch__field">
      <i class="ri-search-line" aria-hidden="true"></i>
      <input
        ref="inputRef"
        v-model="query"
        type="text"
        role="combobox"
        aria-controls="global-search-results"
        aria-autocomplete="list"
        :aria-expanded="open"
        :placeholder="placeholder"
        autocomplete="off"
        spellcheck="false"
        @focus="openPanel"
        @input="onInput"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="onEnter"
        @keydown.esc.prevent="closePanel"
        @keydown.tab="closePanel"
      />
      <kbd v-if="!query" class="gsearch__kbd">Ctrl K</kbd>
    </label>

    <transition name="gsearch-pop">
      <div v-if="open" class="gsearch__panel">
        <p class="gsearch__caption">
          {{ query ? `共 ${results.length} 个匹配工具` : '常用入口' }}
        </p>

        <ul
          v-if="results.length"
          id="global-search-results"
          ref="listRef"
          class="gsearch__list"
          role="listbox"
        >
          <li v-for="(item, i) in results" :key="item.key">
            <button
              type="button"
              class="gsearch__item"
              :class="{ 'is-active': i === activeIndex, 'is-soon': !item.route }"
              role="option"
              :aria-selected="i === activeIndex"
              @mouseenter="activeIndex = i"
              @click="choose(item)"
            >
              <span class="gsearch__icon">
                <component :is="resolveNavIcon(item.key)" :size="16" :stroke-width="1.8" />
              </span>
              <span class="gsearch__text">
                <span class="gsearch__name">{{ item.name }}</span>
                <span v-if="item.section && showSection" class="gsearch__section">
                  {{ item.section }}
                </span>
              </span>
              <span v-if="!item.route" class="gsearch__soon">即将上线</span>
              <i v-else class="ri-arrow-right-up-line gsearch__go" aria-hidden="true"></i>
            </button>
          </li>
        </ul>

        <p v-else class="gsearch__empty">
          没有找到「{{ query }}」，试试「绘画」「视频」「论文」，也支持拼音（huihua / znxt）
        </p>

        <p class="gsearch__foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> 选择</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </p>
      </div>
    </transition>
  </div>
</template>

<style scoped>
.gsearch {
  position: relative;
  width: 320px;
  max-width: 100%;
  flex-shrink: 1;
  min-width: 0;
}

.gsearch__field {
  position: relative;
  display: flex;
  align-items: center;
}

.gsearch__field > i {
  position: absolute;
  left: 12px;
  font-size: 14px;
  /* 顶栏切深色时由容器覆写这几个变量（见 AppTopBar 的 --gsearch-*） */
  color: var(--gsearch-icon, #94a3b8);
  pointer-events: none;
  transition: color 0.18s ease;
}

.gsearch__field input {
  width: 100%;
  height: 34px;
  padding: 0 56px 0 34px;
  border: 1px solid transparent;
  border-radius: 10px;
  background: var(--gsearch-bg, #f4f5f8);
  color: var(--gsearch-ink, #334155);
  font-size: 13px;
  line-height: 34px;
  outline: none;
  transition:
    background 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease,
    color 0.18s ease;
}

.gsearch__field input::placeholder {
  color: var(--gsearch-placeholder, #94a3b8);
}

.gsearch__field input:focus {
  background: var(--gsearch-bg-focus, #fff);
  border-color: var(--gsearch-focus-border, #93b4fd);
  box-shadow: 0 0 0 3px var(--gsearch-focus-ring, rgb(37 99 235 / 0.1));
}

.gsearch__kbd {
  position: absolute;
  right: 8px;
  padding: 2px 5px;
  border: 1px solid var(--gsearch-kbd-border, #e5e7eb);
  border-radius: 6px;
  background: var(--gsearch-kbd-bg, #fff);
  color: var(--gsearch-placeholder, #94a3b8);
  font-family: inherit;
  font-size: 10px;
  line-height: 1.2;
  pointer-events: none;
  transition:
    background 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease;
}

.gsearch__field input:focus ~ .gsearch__kbd {
  display: none;
}

/* ── 结果面板 ─────────────────────────────────── */
.gsearch__panel {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 60;
  width: 380px;
  max-width: min(380px, calc(100vw - 32px));
  padding: 8px;
  border: 1px solid var(--panel-border, #e6e9ef);
  border-radius: 14px;
  background: var(--panel-bg, #fff);
  /* 极夜主题的 --panel-bg 是 92% 不透明，加一层模糊避免底下文字透上来 */
  backdrop-filter: blur(16px);
  box-shadow: var(--panel-shadow, 0 16px 40px rgb(15 23 42 / 0.14));
  color: var(--ink, #0f172a);
}

.gsearch__caption {
  margin: 2px 6px 6px;
  color: var(--ink-3, #94a3b8);
  font-size: 11px;
  letter-spacing: 0.02em;
}

.gsearch__list {
  /* 8 条以内不出现滚动条，超出再滚 */
  max-height: 360px;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  list-style: none;
}

.gsearch__item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  padding: 8px 10px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--ink-2, #475569);
  font-family: inherit;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
  transition: background 0.12s ease;
}

.gsearch__item.is-active {
  background: var(--hover, #f1f5f9);
  color: var(--ink, #0f172a);
}

.gsearch__item.is-soon {
  cursor: default;
}

.gsearch__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  border-radius: 8px;
  background: var(--hover, #f4f5f8);
  color: var(--ink-3, #64748b);
}

.gsearch__item.is-active .gsearch__icon {
  background: #fff;
  color: #2563eb;
}

.gsearch__text {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.gsearch__name {
  flex-shrink: 0;
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gsearch__section {
  overflow: hidden;
  color: var(--ink-3, #94a3b8);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gsearch__soon {
  margin-left: auto;
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--hover, #f1f5f9);
  color: var(--ink-3, #94a3b8);
  font-size: 10px;
}

.gsearch__go {
  margin-left: auto;
  flex-shrink: 0;
  color: var(--ink-3, #94a3b8);
  font-size: 14px;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.gsearch__item.is-active .gsearch__go {
  opacity: 1;
  color: #2563eb;
}

.gsearch__empty {
  margin: 0;
  padding: 14px 10px;
  color: var(--ink-3, #94a3b8);
  font-size: 12px;
  line-height: 1.6;
}

.gsearch__foot {
  display: flex;
  gap: 12px;
  margin: 6px 0 0;
  padding: 8px 6px 2px;
  border-top: 1px solid var(--panel-border, #f1f5f9);
  color: var(--ink-3, #94a3b8);
  font-size: 11px;
}

.gsearch__foot kbd {
  margin-right: 2px;
  padding: 1px 4px;
  border: 1px solid var(--panel-border, #e5e7eb);
  border-radius: 4px;
  font-family: inherit;
  font-size: 10px;
}

/* 对话页极夜主题：输入框底色由 new-chat.css 覆盖，这里只去掉浅色聚焦环 */
.app-topbar--chat .gsearch__field input:focus {
  box-shadow: none;
}

.gsearch-pop-enter-active,
.gsearch-pop-leave-active {
  transition:
    opacity 0.14s ease,
    transform 0.14s ease;
}

.gsearch-pop-enter-from,
.gsearch-pop-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

@media (prefers-reduced-motion: reduce) {
  .gsearch__field input,
  .gsearch__item,
  .gsearch__go,
  .gsearch-pop-enter-active,
  .gsearch-pop-leave-active {
    transition: none;
  }
}
</style>
