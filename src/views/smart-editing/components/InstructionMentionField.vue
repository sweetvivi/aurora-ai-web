<script setup lang="ts">
/**
 * 修图指令输入框（带 @ 参考图引用）。
 *
 * 交互与视频生成 3.0 / AI 画布保持一致：敲 @ 弹出参考图缩略图，方向键选择、Enter/Tab 确认、
 * Esc 关闭；正文里的 @ 用彩色文字层高亮 —— textarea 没法只给某几个字改色，所以叠一层
 * 排版完全一致的彩色文本，textarea 把自己的文字设成透明，只留光标和选区。
 *
 * 两层的字号、行高、内边距、换行规则必须逐项一致，否则高亮会和原文错位；
 * 所以这里颜色只改颜色和底色，不加粗、不换字号。
 *
 * 与视频模块的区别：这里的输入框贴在面板底部，选择器默认朝上展开；候选最多 4 张，
 * 所以列表做成一行横排，不需要滚动。
 */
import { computed, nextTick, ref } from 'vue'
import {
  REFERENCE_MENTION_PREFIX,
  findMentionAnchor,
  mentionedReferenceNumbers,
  splitPromptMentions,
  type PromptMentionCandidate,
} from '@/utils/referenceMention'

const instruction = defineModel<string>({ required: true })

/** 选择器整体高度（含表头与内边距），用来判断朝上还是朝下放得下 */
const PICKER_HEIGHT = 132

const props = defineProps<{
  /** 可 @ 的参考图；为空时整个 @ 能力静默关闭，退化成普通文本框 */
  candidates: PromptMentionCandidate[]
  placeholder: string
}>()

const emit = defineEmits<{
  /** 纯 Enter（无 Shift / 无输入法组合）时请求发送 */
  submit: []
}>()

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const layerRef = ref<HTMLDivElement | null>(null)
const fieldRef = ref<HTMLDivElement | null>(null)

const showPicker = ref(false)
const mentionFilter = ref('')
const mentionIndex = ref(0)
const mentionStart = ref(0)
/** 下方放不下就向上展开，否则列表会被面板底部裁掉 */
const pickerUp = ref(true)

const mentionsEnabled = computed(() => props.candidates.length > 0)
const parts = computed(() => splitPromptMentions(instruction.value))
const mentionedNumbers = computed(() => mentionedReferenceNumbers(instruction.value))

const filteredCandidates = computed(() => {
  const keyword = mentionFilter.value.trim().toLowerCase()
  if (!keyword) return props.candidates
  return props.candidates.filter(
    (item) => item.label.toLowerCase().includes(keyword) || String(item.index + 1) === keyword,
  )
})

/** 输入时先判断要不要弹选择器，再更新 v-model */
function onInput(event: Event) {
  const el = event.target as HTMLTextAreaElement
  instruction.value = el.value
  syncPicker(el.value, el.selectionStart ?? el.value.length)
}

function syncPicker(next: string, caret: number) {
  if (!mentionsEnabled.value) {
    showPicker.value = false
    return
  }
  const anchor = findMentionAnchor(next, caret)
  if (anchor === -1) {
    showPicker.value = false
    return
  }
  showPicker.value = true
  mentionFilter.value = next.slice(anchor + 1, caret)
  mentionStart.value = anchor
  mentionIndex.value = 0
  updatePickerPlacement()
}

/**
 * 输入框在面板底部，默认朝上；只有当上方确实放不下、而下方更宽裕时才朝下。
 */
function updatePickerPlacement() {
  const field = fieldRef.value
  if (!field) return
  const rect = field.getBoundingClientRect()
  const spaceAbove = rect.top - 12
  const spaceBelow = window.innerHeight - rect.bottom - 12
  pickerUp.value = spaceAbove >= PICKER_HEIGHT || spaceAbove >= spaceBelow
}

/** 把正在输入的 @xxx 换成本次选中的参考图，光标落到 token 后面 */
function insertMention(candidate: PromptMentionCandidate) {
  const el = textareaRef.value
  const current = el ? el.value : instruction.value
  const caret = el ? (el.selectionStart ?? current.length) : current.length
  const token = `@${REFERENCE_MENTION_PREFIX}${candidate.index + 1}`
  // @ 后面已经敲的过滤字一起替换掉；光标若被挪到 @ 前面，用 mentionStart 兜底
  const replaceEnd = Math.max(caret, mentionStart.value + 1 + mentionFilter.value.length)
  instruction.value = `${current.slice(0, mentionStart.value)}${token} ${current.slice(replaceEnd)}`
  showPicker.value = false
  mentionFilter.value = ''

  const nextCaret = mentionStart.value + token.length + 1 // @ + 名字 + 空格
  void nextTick(() => {
    const node = textareaRef.value
    if (!node) return
    node.focus()
    node.setSelectionRange(nextCaret, nextCaret)
  })
}

function onKeydown(event: KeyboardEvent) {
  // 输入法组合中的 Enter 是「选词确认」，不能当发送/选择处理
  if (event.isComposing) return

  if (showPicker.value && filteredCandidates.value.length) {
    const count = filteredCandidates.value.length
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      event.preventDefault()
      mentionIndex.value = (mentionIndex.value + 1) % count
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      event.preventDefault()
      mentionIndex.value = (mentionIndex.value - 1 + count) % count
      return
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const candidate = filteredCandidates.value[Math.min(mentionIndex.value, count - 1)]
      if (candidate) insertMention(candidate)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      showPicker.value = false
      return
    }
  }

  // 选择器没开时，纯 Enter 发送；Shift/Ctrl/Alt + Enter 仍留给用户换行
  if (
    event.key === 'Enter' &&
    !event.shiftKey &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey
  ) {
    event.preventDefault()
    emit('submit')
  }
}

/** 彩色文字层跟着 textarea 滚，否则长指令一滚就上下错行 */
function onScroll(event: Event) {
  const layer = layerRef.value
  if (!layer) return
  layer.scrollTop = (event.target as HTMLTextAreaElement).scrollTop
  layer.scrollLeft = (event.target as HTMLTextAreaElement).scrollLeft
}

defineExpose({
  focus: () => textareaRef.value?.focus(),
})
</script>

<template>
  <div ref="fieldRef" class="mention-field">
    <!-- 彩色文字层：内容 / 字号 / 行高 / 内边距都与下面的 textarea 相同 -->
    <div v-if="mentionsEnabled" ref="layerRef" class="mention-layer" aria-hidden="true">
      <template v-for="(part, index) in parts" :key="index">
        <span v-if="part.mention" class="mention-token">{{ part.text }}</span>
        <template v-else>{{ part.text }}</template>
      </template>
      <!-- 末行是换行符时 textarea 会多一行，这里补位保证行数一致 -->
      &#8203;
    </div>

    <!-- 文字透明后拼写检查的红波浪线会浮在彩字上，有参考图时关掉 -->
    <textarea
      ref="textareaRef"
      class="mention-input"
      :class="{ 'is-mention': mentionsEnabled }"
      :value="instruction"
      :placeholder="placeholder"
      :spellcheck="!mentionsEnabled"
      @input="onInput"
      @keydown="onKeydown"
      @scroll="onScroll"
      @blur="showPicker = false"
    ></textarea>

    <!-- @ 参考图选择器：只在真有参考图可引用时出现 -->
    <div
      v-if="showPicker && filteredCandidates.length"
      class="mention-picker"
      :class="{ 'is-up': pickerUp }"
    >
      <div class="mention-picker-head">插入参考图</div>
      <div class="mention-picker-list">
        <button
          v-for="(candidate, index) in filteredCandidates"
          :key="candidate.index"
          type="button"
          class="mention-option"
          :class="{ 'is-active': index === mentionIndex }"
          @mouseenter="mentionIndex = index"
          @mousedown.prevent
          @click="insertMention(candidate)"
        >
          <img
            :src="candidate.url"
            :alt="candidate.label"
            :class="{ 'is-mentioned': mentionedNumbers.has(candidate.index + 1) }"
          />
          <span class="mention-label">{{ candidate.label }}</span>
          <!-- 已经 @ 过的项标出来，避免重复插入同一张图 -->
          <span v-if="mentionedNumbers.has(candidate.index + 1)" class="mention-badge">已@</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.mention-field {
  position: relative;
  width: 100%;
}

/* 与模块里原来的 .input-textarea 逐项一致：13px / 1.5 行高 / 54px 高 */
.mention-input {
  display: block;
  width: 100%;
  height: 54px;
  background: transparent;
  border: none;
  outline: none;
  resize: none;
  padding: 0;
  color: var(--se-ink);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
}

.mention-input::placeholder {
  color: var(--se-ink-5);
}

/* 文字设透明只留光标；滚动条也要去掉，否则 textarea 的可用宽度比覆盖层窄，换行会错开 */
.mention-input.is-mention {
  color: transparent;
  caret-color: var(--se-ink);
  scrollbar-width: none;
}
.mention-input.is-mention::-webkit-scrollbar {
  width: 0;
  height: 0;
}

.mention-layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  color: var(--se-ink);
  font-size: 13px;
  line-height: 1.5;
  font-weight: 400;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: break-word;
}

.mention-token {
  color: var(--se-accent-ink);
  background: var(--se-accent-soft-2);
  border-radius: 3px;
}

.mention-picker {
  position: absolute;
  left: 0;
  right: 0;
  top: calc(100% + 8px);
  z-index: 40;
  padding: 8px;
  background: var(--se-raise);
  border: 1px solid var(--se-line);
  border-radius: 10px;
  box-shadow: 0 16px 36px rgba(0, 0, 0, 0.55);
}
.mention-picker.is-up {
  top: auto;
  bottom: calc(100% + 8px);
}

.mention-picker-head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 2px 6px;
  font-size: 11px;
  color: var(--se-ink-3);
}

.mention-picker-list {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  /* 面板被拖窄时宁可横向滚，也不要把缩略图挤变形 */
  overflow-x: auto;
  scrollbar-width: thin;
}

.mention-option {
  position: relative;
  flex: 0 0 64px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  width: 64px;
  padding: 4px;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  cursor: pointer;
  font-family: inherit;
}
.mention-option.is-active {
  background: var(--se-accent-soft);
  border-color: rgba(56, 189, 248, 0.45);
}

.mention-option img {
  width: 52px;
  height: 52px;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--se-line);
  background: var(--se-bg);
  display: block;
}
.mention-option img.is-mentioned {
  box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.7);
}

.mention-label {
  font-size: 11px;
  color: var(--se-ink-2);
  white-space: nowrap;
}

.mention-badge {
  position: absolute;
  top: 1px;
  right: 1px;
  padding: 0 3px;
  font-size: 9px;
  line-height: 1.4;
  color: var(--se-accent-ink);
  background: var(--se-accent-deep);
  border-radius: 4px;
}
</style>
