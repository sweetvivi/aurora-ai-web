<script setup lang="ts">
/**
 * 对话输入框的「创作设置」（豆包式向上浮层）。
 *
 * 设计约束：
 * - 浮层绝对定位、从工具栏上方弹出，**不参与输入框布局** —— 旧版把面板塞在
 *   textarea 与工具栏之间，一展开就把整个 composer 撑高、把发送按钮顶下去。
 * - 配色全部走 .chat-theme 变量（--panel-bg / --ink / --blue …），旧版硬编码白底
 *   在默认极夜主题下会变成「白底 + 浅灰字」，基本看不清。
 * - 点击外部 / Esc / 关闭按钮都能收起；打开时按钮高亮，chevron 旋转。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { IMAGE_COUNT_OPTIONS, IMAGE_SIZE_OPTIONS } from '../data'

export interface CreativeModelOption {
  value: string
  label: string
}

const props = withDefaults(
  defineProps<{
    open: boolean
    imageModel: string
    imageCount: number
    imageSize: string
    imageModels: CreativeModelOption[]
    disabled?: boolean
    compact?: boolean
    /** 处于「基于会话图片改图」状态：张数/比例不生效，需明确告知 */
    editingExisting?: boolean
  }>(),
  {
    disabled: false,
    compact: false,
    editingExisting: false,
  },
)

const emit = defineEmits<{
  'update:open': [value: boolean]
  'update:imageModel': [value: string]
  'update:imageCount': [value: number]
  'update:imageSize': [value: string]
}>()

const rootRef = ref<HTMLElement | null>(null)

const noModels = computed(() => props.imageModels.length === 0)

/**
 * 下拉真正显示的值。
 *
 * <p>目录里没有这个 key（还没加载完、或模型被下架）就归到空值，让 select 显示占位项，
 * 而不是留一个「有值却没有任何 option 匹配」的空白框 —— 原生 select 这时会渲染成一片空白，
 * 用户看不出是没加载还是坏了。</p>
 */
const modelSelectValue = computed(() =>
  props.imageModels.some((item) => item.value === props.imageModel) ? props.imageModel : '',
)

const modelLabel = computed(() => {
  const selected = props.imageModels.find((item) => item.value === modelSelectValue.value)
  return selected?.label || modelSelectValue.value || '暂无可用模型'
})

/** 按钮上的摘要只保留最需要一眼看到的两项，避免胶囊被撑成一条长句 */
const summary = computed(() => {
  const size = IMAGE_SIZE_OPTIONS.find((item) => item.value === props.imageSize)?.label
  // 没有可用模型时胶囊只留「1 张 · 1:1」，别显示一个并不存在的模型名
  const head = modelSelectValue.value ? `${modelLabel.value} · ` : ''
  return `${head}${props.imageCount} 张${size ? ` · ${size}` : ''}`
})

function setOpen(next: boolean) {
  if (props.disabled && next) return
  emit('update:open', next)
}

function toggle() {
  setOpen(!props.open)
}

function setCount(n: number) {
  if (props.disabled || props.editingExisting) return
  emit('update:imageCount', n)
  // 和豆包一致：选完立刻收起，别一直挡着对话内容
  emit('update:open', false)
}

function setSize(value: string) {
  if (props.disabled || props.editingExisting) return
  emit('update:imageSize', value)
  emit('update:open', false)
}

function onModelChange(e: Event) {
  const value = (e.target as HTMLSelectElement).value
  // 占位项是 disabled 的，正常选不到；真落到空值就保持原选择，别把用户手上的模型清掉
  if (!value || !props.imageModels.some((item) => item.value === value)) return
  emit('update:imageModel', value)
  // 下拉选完也收起（原生 select 自己的弹层已经关了，不再占用浮层）
  emit('update:open', false)
}

/** 点击浮层外部收起（根节点 @click.stop 已阻止触发器自身冒泡到这里） */
function onDocClick(e: MouseEvent) {
  if (!props.open) return
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) {
    emit('update:open', false)
  }
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) {
    e.stopPropagation()
    emit('update:open', false)
  }
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKeydown)
})
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div ref="rootRef" class="creative-settings" :class="{ open, disabled, compact }" @click.stop>
    <button
      class="tool-btn creative-settings__trigger"
      :class="{ on: open }"
      type="button"
      :disabled="disabled"
      :aria-expanded="open"
      aria-haspopup="dialog"
      title="创作设置：生图模型、张数与比例"
      @click="toggle"
    >
      <i class="ri-palette-line" aria-hidden="true"></i>
      <span v-if="!compact" class="creative-settings__label">创作</span>
      <span class="creative-settings__summary">{{ summary }}</span>
      <i class="ri-arrow-down-s-line creative-settings__chevron" aria-hidden="true"></i>
    </button>

    <div
      class="creative-settings__pop"
      :class="{ open }"
      role="dialog"
      aria-label="创作设置"
      :aria-hidden="!open"
    >
      <div class="creative-settings__head">
        <div class="creative-settings__head-text">
          <span class="creative-settings__title">创作设置</span>
          <span class="creative-settings__subtitle">对话里让它「画一张…」时按这里出图</span>
        </div>
        <button
          class="creative-settings__close"
          type="button"
          aria-label="收起创作设置"
          @click="setOpen(false)"
        >
          <i class="ri-close-line" aria-hidden="true"></i>
        </button>
      </div>

      <section class="creative-settings__section">
        <div class="creative-settings__section-head">
          <span class="creative-settings__section-label">生图模型</span>
          <span v-if="noModels" class="creative-settings__section-note">暂无可选模型</span>
        </div>
        <div class="creative-settings__select-wrap">
          <select
            class="creative-settings__select"
            :value="modelSelectValue"
            :disabled="disabled || noModels"
            @change="onModelChange"
          >
            <!-- 目录为空时给一个不可选的占位：没有模型就是没有，不给「站点默认」这种看不见的后门 -->
            <option v-if="noModels" value="" disabled>暂无可用模型</option>
            <option v-for="opt in imageModels" :key="opt.value" :value="opt.value">
              {{ opt.label }}
            </option>
          </select>
          <i class="ri-arrow-down-s-line creative-settings__select-icon" aria-hidden="true"></i>
        </div>
      </section>

      <div class="creative-settings__grid">
        <section class="creative-settings__section">
          <div class="creative-settings__section-head">
            <span class="creative-settings__section-label">张数</span>
          </div>
          <div class="creative-settings__counts" role="group" aria-label="生成张数">
            <button
              v-for="n in IMAGE_COUNT_OPTIONS"
              :key="n"
              type="button"
              class="creative-settings__count"
              :class="{ on: imageCount === n }"
              :disabled="disabled || editingExisting"
              :aria-pressed="imageCount === n"
              :title="`生成 ${n} 张`"
              @click="setCount(n)"
            >
              <span class="creative-settings__count-glyph" :data-n="n" aria-hidden="true">
                <i v-for="k in n" :key="k" />
              </span>
              <span class="creative-settings__count-label">{{ n }} 张</span>
            </button>
          </div>
        </section>

        <section class="creative-settings__section creative-settings__section--size">
          <div class="creative-settings__section-head">
            <span class="creative-settings__section-label">比例</span>
            <span class="creative-settings__section-note">{{ imageSize }}</span>
          </div>
          <div class="creative-settings__sizes" role="group" aria-label="图片比例">
            <button
              v-for="opt in IMAGE_SIZE_OPTIONS"
              :key="opt.value"
              type="button"
              class="creative-settings__size"
              :class="{ on: imageSize === opt.value }"
              :disabled="disabled || editingExisting"
              :aria-pressed="imageSize === opt.value"
              :title="`${opt.label} · ${opt.desc} · ${opt.value}`"
              @click="setSize(opt.value)"
            >
              <span class="creative-settings__ratio" :data-ratio="opt.label" aria-hidden="true" />
              <span class="creative-settings__ratio-label">{{ opt.label }}</span>
            </button>
          </div>
        </section>
      </div>

      <p v-if="editingExisting" class="creative-settings__hint is-warn">
        <i class="ri-focus-3-line" aria-hidden="true"></i>
        正在基于会话图片改图：固定 1 张，比例沿用原图。
      </p>
      <p v-else class="creative-settings__hint">
        张数与比例只对「新画一张」生效；张数仅支持 1 / 2 / 4（最多 4 张）。
      </p>
    </div>
  </div>
</template>

<style scoped>
.creative-settings {
  position: relative;
  display: inline-flex;
  min-width: 0;
}

/* ── 触发器：与「深度思考 / 联网」同一套胶囊语言 ───────────── */
.creative-settings__trigger {
  max-width: 260px;
}

.creative-settings__trigger > i:first-child {
  font-size: 16px;
}

.creative-settings__label {
  font-weight: 500;
  flex-shrink: 0;
}

.creative-settings__summary {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ink-3);
}

.creative-settings.open .creative-settings__summary {
  color: inherit;
  opacity: 0.85;
}

.creative-settings__chevron {
  font-size: 14px !important;
  margin-left: -2px;
  flex-shrink: 0;
  transition: transform 0.18s ease;
}

.creative-settings.open .creative-settings__chevron {
  transform: rotate(180deg);
}

/* ── 浮层：向上弹出，不占输入框高度 ─────────────────────── */
.creative-settings__pop {
  position: absolute;
  left: 0;
  bottom: calc(100% + 10px);
  z-index: 60;
  width: 340px;
  max-width: calc(100vw - 32px);
  padding: 14px;
  border-radius: 16px;
  background: var(--panel-bg, #141722);
  border: 1px solid var(--panel-border, rgba(255, 255, 255, 0.08));
  box-shadow: var(--panel-shadow, 0 12px 40px rgba(0, 0, 0, 0.45));
  -webkit-backdrop-filter: blur(16px);
  backdrop-filter: blur(16px);
  color: var(--ink, #e8edf5);
  display: flex;
  flex-direction: column;
  gap: 14px;
  opacity: 0;
  pointer-events: none;
  transform: translateY(6px) scale(0.99);
  transform-origin: bottom left;
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.creative-settings__pop.open {
  opacity: 1;
  pointer-events: auto;
  transform: translateY(0) scale(1);
}

.creative-settings__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.creative-settings__head-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.creative-settings__subtitle {
  font-size: 11px;
  color: var(--ink-3, #7a8499);
}

.creative-settings__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink, #e8edf5);
}

.creative-settings__close {
  width: 24px;
  height: 24px;
  margin: -4px -4px -4px 0;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--ink-3);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 15px;
  cursor: pointer;
  transition:
    background 0.15s ease,
    color 0.15s ease;
}

.creative-settings__close:hover {
  background: var(--hover);
  color: var(--ink);
}

.creative-settings__section {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.creative-settings__section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.creative-settings__section-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-2, #a8b0c0);
  flex-shrink: 0;
}

.creative-settings__section-note {
  font-size: 11px;
  color: var(--ink-3, #7a8499);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 模型：原生 select，外观贴主题（下拉项由 color-scheme 控制） */
.creative-settings__select-wrap {
  position: relative;
}

.creative-settings__select {
  appearance: none;
  width: 100%;
  height: 34px;
  padding: 0 32px 0 10px;
  border-radius: 10px;
  border: 1px solid var(--line-2, rgba(255, 255, 255, 0.14));
  background: var(--surface-2, #141722);
  color: var(--ink, #e8edf5);
  font-size: 13px;
  font-family: inherit;
  outline: none;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.creative-settings__select:hover:not(:disabled) {
  border-color: var(--blue, #4d9fff);
}

.creative-settings__select:focus-visible {
  border-color: var(--blue, #4d9fff);
  box-shadow: 0 0 0 3px var(--blue-bg, rgba(59, 130, 246, 0.16));
}

.creative-settings__select:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.creative-settings__select-icon {
  position: absolute;
  right: 9px;
  top: 50%;
  transform: translateY(-50%);
  font-size: 14px;
  color: var(--ink-3);
  pointer-events: none;
}

.creative-settings__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 14px;
}

/* 张数：与下方「比例」同一套卡片语言，用缩略图直观表达 1 / 2 / 4 的排布 */
.creative-settings__counts {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 6px;
}

.creative-settings__count {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 8px 2px 7px;
  border-radius: 10px;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.08));
  background: transparent;
  color: var(--ink-3, #7a8499);
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;
}

.creative-settings__count:hover:not(:disabled) {
  border-color: var(--line-2);
  background: var(--hover);
  color: var(--ink-2);
}

.creative-settings__count.on {
  border-color: var(--blue, #4d9fff);
  background: var(--blue-bg, rgba(59, 130, 246, 0.16));
  color: var(--blue, #4d9fff);
}

.creative-settings__count:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

/* 缩略图：1 张＝单个方块，2 张＝左右两块，4 张＝2×2 */
.creative-settings__count-glyph {
  display: grid;
  gap: 2px;
  place-content: center;
  width: 22px;
  height: 18px;
  color: currentColor;
}

.creative-settings__count-glyph i {
  display: block;
  border-radius: 2px;
  background: currentColor;
  opacity: 0.75;
}

.creative-settings__count.on .creative-settings__count-glyph i {
  opacity: 1;
}

.creative-settings__count-glyph[data-n='1'] {
  grid-template-columns: 13px;
  grid-template-rows: 13px;
}

.creative-settings__count-glyph[data-n='2'] {
  grid-template-columns: 8px 8px;
  grid-template-rows: 8px;
}

.creative-settings__count-glyph[data-n='4'] {
  grid-template-columns: 8px 8px;
  grid-template-rows: 8px 8px;
}

.creative-settings__count-label {
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
}

/* 比例：一行比例卡片（方框示意 + 比例文案） */
.creative-settings__sizes {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}

.creative-settings__size {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 5px;
  padding: 8px 2px 7px;
  border-radius: 10px;
  border: 1px solid var(--line, rgba(255, 255, 255, 0.08));
  background: transparent;
  color: var(--ink-3, #7a8499);
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background 0.15s ease,
    color 0.15s ease;
}

.creative-settings__size:hover:not(:disabled) {
  border-color: var(--line-2);
  background: var(--hover);
  color: var(--ink-2);
}

.creative-settings__size.on {
  border-color: var(--blue, #4d9fff);
  background: var(--blue-bg, rgba(59, 130, 246, 0.16));
  color: var(--blue, #4d9fff);
}

.creative-settings__size:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.creative-settings__ratio {
  display: block;
  height: 18px;
  border: 1.5px solid currentColor;
  border-radius: 3px;
  box-sizing: border-box;
}

.creative-settings__ratio[data-ratio='1:1'] {
  aspect-ratio: 1 / 1;
}
.creative-settings__ratio[data-ratio='16:9'] {
  aspect-ratio: 16 / 9;
}
.creative-settings__ratio[data-ratio='9:16'] {
  aspect-ratio: 9 / 16;
}
.creative-settings__ratio[data-ratio='3:2'] {
  aspect-ratio: 3 / 2;
}
.creative-settings__ratio[data-ratio='2:3'] {
  aspect-ratio: 2 / 3;
}

.creative-settings__ratio-label {
  font-size: 11px;
  font-weight: 500;
  line-height: 1;
}

.creative-settings__hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  padding-top: 10px;
  border-top: 1px solid var(--line, rgba(255, 255, 255, 0.08));
  font-size: 11px;
  line-height: 1.5;
  color: var(--ink-3, #7a8499);
}

.creative-settings__hint i {
  font-size: 13px;
  flex-shrink: 0;
  margin-top: 1px;
}

.creative-settings__hint.is-warn {
  color: var(--warn-fg, #fb923c);
}

@media (max-width: 640px) {
  .creative-settings__summary {
    display: none;
  }
}
</style>
