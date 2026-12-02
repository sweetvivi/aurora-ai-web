<script setup lang="ts">
/**
 * 提示词输入框（带 @ 参考图引用）。
 *
 * 从画布的 NodeControls 搬过来的交互：敲 @ 弹出参考图缩略图列表，↑↓ 选择、Enter/Tab 确认、
 * Esc 关闭；正文里的 @ 用彩色文字层高亮 —— textarea 本身没法只给某几个字改色，
 * 所以叠一层排版完全一致的彩色文本，textarea 把自己的文字设成透明，只留光标和选区。
 *
 * 两层的字号、行高、内边距、换行规则必须逐项一致，否则高亮会和原文错位；
 * 所以这里颜色只改颜色和底色，不加粗、不换字号。
 */
import { computed, nextTick, ref } from 'vue'
import { AtSign, Images } from 'lucide-vue-next'
import {
  REFERENCE_MENTION_PREFIX,
  findMentionAnchor,
  mentionedReferenceNumbers,
  splitPromptMentions,
  type PromptMentionCandidate,
} from '@/utils/referenceMention'

const prompt = defineModel<string>({ required: true })

/** 参考图较多时列表最多这么高，再多就内部滚动 */
const PICKER_LIST_MAX_HEIGHT = 208
/** 表头 + 上下内边距，用来算「展开后需要多少空间」 */
const PICKER_CHROME_HEIGHT = 40

const props = defineProps<{
  /** 可 @ 的参考图；为空时整个 @ 能力静默关闭，退化成普通文本框 */
  candidates: PromptMentionCandidate[]
  rows: number
  placeholder: string
  maxlength: number
}>()

const textareaRef = ref<HTMLTextAreaElement | null>(null)
const layerRef = ref<HTMLDivElement | null>(null)
const boxRef = ref<HTMLDivElement | null>(null)

const showPicker = ref(false)
const mentionFilter = ref('')
const mentionIndex = ref(0)
const mentionStart = ref(0)
/** 下方空间不够时向上展开，否则列表会被侧栏底部裁掉 */
const pickerUp = ref(false)
const pickerMaxHeight = ref(PICKER_LIST_MAX_HEIGHT)

const mentionsEnabled = computed(() => props.candidates.length > 0)
const parts = computed(() => splitPromptMentions(prompt.value))
const mentionedNumbers = computed(() => mentionedReferenceNumbers(prompt.value))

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
  prompt.value = el.value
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
 * 提示词框在侧栏靠下的位置，往下展开很容易被视口/侧栏底部裁掉，
 * 所以先量一下上下空间：下方放不下就翻到上方，列表高度也跟着可用空间收。
 */
function updatePickerPlacement() {
  const box = boxRef.value
  if (!box) return
  const rect = box.getBoundingClientRect()
  const needed = PICKER_LIST_MAX_HEIGHT + PICKER_CHROME_HEIGHT
  const spaceBelow = window.innerHeight - rect.bottom - 12
  const spaceAbove = rect.top - 12
  pickerUp.value = spaceBelow < needed && spaceAbove > spaceBelow
  const available = (pickerUp.value ? spaceAbove : spaceBelow) - PICKER_CHROME_HEIGHT
  pickerMaxHeight.value = Math.max(96, Math.min(PICKER_LIST_MAX_HEIGHT, available))
}

/** 把正在输入的 @xxx 换成本次选中的参考图，光标落到 token 后面 */
function insertMention(candidate: PromptMentionCandidate) {
  const el = textareaRef.value
  const current = el ? el.value : prompt.value
  const caret = el ? (el.selectionStart ?? current.length) : current.length
  const token = `@${REFERENCE_MENTION_PREFIX}${candidate.index + 1}`
  // @ 后面已经敲的过滤字一起替换掉；光标若被挪到 @ 前面，用 mentionStart 兜底
  const replaceEnd = Math.max(caret, mentionStart.value + 1 + mentionFilter.value.length)
  prompt.value = `${current.slice(0, mentionStart.value)}${token} ${current.slice(replaceEnd)}`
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
  if (!showPicker.value || filteredCandidates.value.length === 0) return
  const count = filteredCandidates.value.length

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    mentionIndex.value = (mentionIndex.value + 1) % count
  } else if (event.key === 'ArrowUp') {
    event.preventDefault()
    mentionIndex.value = (mentionIndex.value - 1 + count) % count
  } else if (event.key === 'Enter' || event.key === 'Tab') {
    event.preventDefault()
    const candidate = filteredCandidates.value[Math.min(mentionIndex.value, count - 1)]
    if (candidate) insertMention(candidate)
  } else if (event.key === 'Escape') {
    event.preventDefault()
    showPicker.value = false
  }
}

/** 彩色文字层跟着 textarea 滚，否则长提示词一滚就上下错行 */
function onScroll(event: Event) {
  const layer = layerRef.value
  if (!layer) return
  layer.scrollTop = (event.target as HTMLTextAreaElement).scrollTop
  layer.scrollLeft = (event.target as HTMLTextAreaElement).scrollLeft
}
</script>

<template>
  <div ref="boxRef" class="prompt-box">
    <!-- 彩色文字层：内容 / 字号 / 行高 / 内边距都与下面的 textarea 相同 -->
    <div v-if="mentionsEnabled" ref="layerRef" class="prompt-mention-layer" aria-hidden="true">
      <template v-for="(part, index) in parts" :key="index">
        <span v-if="part.mention" class="prompt-mention">{{ part.text }}</span>
        <template v-else>{{ part.text }}</template>
      </template>
      <!-- 末行是换行符时 textarea 会多一行，这里补位保证行数一致 -->
      &#8203;
    </div>

    <!-- 文字透明后拼写检查的红波浪线会浮在彩字上，参考图模式关掉 -->
    <textarea
      ref="textareaRef"
      :class="{ 'is-mention': mentionsEnabled }"
      :value="prompt"
      :rows="rows"
      :maxlength="maxlength"
      :placeholder="placeholder"
      :spellcheck="!mentionsEnabled"
      @input="onInput"
      @keydown="onKeydown"
      @scroll="onScroll"
      @blur="showPicker = false"
    ></textarea>

    <span class="char-count">{{ prompt.length }}/{{ maxlength }}</span>

    <!-- @ 参考图选择器：只在真有参考图可引用时出现 -->
    <div
      v-if="showPicker && filteredCandidates.length"
      class="mention-picker"
      :class="{ 'is-up': pickerUp }"
    >
      <div class="mention-picker-head">
        <Images :size="10" :stroke-width="2.25" aria-hidden="true" />
        插入参考图
      </div>
      <div class="mention-picker-list" :style="{ maxHeight: `${pickerMaxHeight}px` }">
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
          <span
            class="mention-label"
            :class="{ 'is-mentioned': mentionedNumbers.has(candidate.index + 1) }"
          >
            {{ candidate.label }}
          </span>
          <!-- 已经 @ 过的项标出来，避免重复插入同一张图 -->
          <span v-if="mentionedNumbers.has(candidate.index + 1)" class="mention-badge">
            <AtSign :size="9" :stroke-width="2.5" aria-hidden="true" />
            已@
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
