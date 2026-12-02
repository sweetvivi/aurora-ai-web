<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, Copy, Download, ExternalLink, FileText, Loader2, Sparkles } from 'lucide-vue-next'
import type { FullTextResult } from '@/api/thesis'
import { abstractOf } from '@/api/thesis'

/**
 * 全文阅读器。
 *
 * 全文很长（8000 字起），所以这个面板做三件事而不是简单地把字符串铺开：
 *
 * 1. **左侧目录跳转** —— 40 屏正文没有导航等于没法用；
 * 2. **正文里的 [n] 可点** —— 点一下滚到文末对应条目，引用才有意义；
 * 3. **文献可核验** —— 每条都带 DOI 链接，读者能自己点开确认这篇文献真的存在，
 *    这是「引用真实文献」这个要求的落地方式：不是让模型说它引了谁，而是给出可验证的出处。
 */
const props = defineProps<{
  result: FullTextResult
  /** 补生成摘要进行中：按钮要禁用并换文案，否则连点会重复扣费 */
  abstractBusy?: boolean
}>()
const emit = defineEmits<{ close: []; exportWord: []; regenerateAbstract: [] }>()

const activeIndex = ref(0)
const copied = ref(false)

const sections = computed(() => props.result.sections)
const references = computed(() => props.result.references)

/**
 * 有没有中英文摘要。
 *
 * 旧稿件（摘要功能上线前生成）和摘要调用失败的稿件里，这四个字段是空值
 * （可能是空串，也可能是 null —— 旧 JSON 里压根没有这些键）。
 * 用 `abstractOf` 归一后再判断，避免 `null.split()` 把阅读器打白屏。
 */
const abstract = computed(() => abstractOf(props.result))

const hasAbstract = computed(() => Boolean(abstract.value.zh.trim() || abstract.value.en.trim()))

const hasChineseAbstract = computed(
  () => Boolean(abstract.value.zh.trim() || abstract.value.keywordsZh.trim()),
)

const hasEnglishAbstract = computed(
  () => Boolean(abstract.value.en.trim() || abstract.value.keywordsEn.trim()),
)

/** 摘要正文按行拆开渲染：模型偶尔会给英文摘要分段，合并成一段会挤成一坨。 */
const chineseLines = computed(() => abstract.value.zh.split(/\n+/).filter(Boolean))
const englishLines = computed(() => abstract.value.en.split(/\n+/).filter(Boolean))

/**
 * 字数与目标的偏差。
 *
 * 后端的承诺是「不超过目标的 110%」，但压缩是尽力而为（模型调用可能失败），
 * 所以这里如实显示实际偏差，超过 10% 标红提示用户手动删减，而不是把数字藏起来。
 */
const wordDelta = computed(() => {
  const target = props.result.targetWords
  const actual = props.result.wordCount
  if (!target) return { text: '', kind: '' as const }
  const percent = ((actual - target) / target) * 100
  const rounded = Math.abs(percent).toFixed(1)
  if (percent > 10) return { text: `超出 ${rounded}%`, kind: 'is-over' as const }
  if (percent > 0) return { text: `+${rounded}%`, kind: 'is-near' as const }
  return { text: `-${rounded}%`, kind: 'is-under' as const }
})

/** 一个可渲染块：正文段落，或附录里的代码 / 建表语句 */
interface ReaderBlock {
  kind: 'text' | 'code'
  lang: string
  text: string
}

/**
 * 把一节正文切成段落与代码块。
 *
 * 「数据模型与代码」生成的附录由服务端以 ``` 围栏返回，直接按段落铺开会把缩进和换行吃掉，
 * 代码变得没法读 —— 所以这里先按围栏切分，代码块交给 <pre> 原样呈现。
 * 正文里没有围栏时，结果与之前按空行分段完全一致。
 */
function toBlocks(content: string): ReaderBlock[] {
  const blocks: ReaderBlock[] = []
  const fence = /```([^\n`]*)\n?([\s\S]*?)```/g
  let cursor = 0
  let match: RegExpExecArray | null

  while ((match = fence.exec(content)) !== null) {
    pushText(content.slice(cursor, match.index))
    blocks.push({ kind: 'code', lang: (match[1] ?? '').trim(), text: (match[2] ?? '').replace(/\s+$/, '') })
    cursor = match.index + match[0].length
  }
  pushText(content.slice(cursor))
  return blocks

  function pushText(raw: string) {
    for (const block of raw.split(/\n{2,}/)) {
      const text = block.trim()
      if (text) blocks.push({ kind: 'text', lang: '', text })
    }
  }
}

/** 段落里把 [1] [2] 变成可点击的片段 */
function citationParts(text: string): string[] {
  return text.split(/(\[\d+\])/g).filter((part) => part.length > 0)
}

function isCitation(part: string): boolean {
  return /^\[\d+\]$/.test(part)
}

function jumpToReference(index: number) {
  const el = document.getElementById(`thesis-ref-${index}`)
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

function scrollToSection(index: number) {
  activeIndex.value = index
  document.getElementById(`thesis-sec-${index}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

async function copyAll() {
  // 摘要排在正文之前：学生把内容贴进学校的模板时，顺序必须是摘要、正文、参考文献
  const parts: string[] = []
  if (hasChineseAbstract.value) {
    parts.push(`摘　要\n\n${abstract.value.zh}`)
    if (abstract.value.keywordsZh) parts.push(`关键词：${abstract.value.keywordsZh}`)
  }
  if (hasEnglishAbstract.value) {
    parts.push(`Abstract\n\n${abstract.value.en}`)
    if (abstract.value.keywordsEn) parts.push(`Key words: ${abstract.value.keywordsEn}`)
  }
  parts.push(
    ...sections.value.map((section) => `${section.title}\n\n${section.content}`),
  )
  const text = parts.join('\n\n')
  try {
    await navigator.clipboard.writeText(text)
    copied.value = true
    window.setTimeout(() => (copied.value = false), 1600)
  } catch {
    copied.value = false
  }
}
</script>

<template>
  <div class="thesis-reader">
    <header class="thesis-reader__head">
      <div class="thesis-reader__title">
        <FileText :size="16" />
        <div>
          <h2>论文全文</h2>
          <p>
            {{ props.result.wordCount.toLocaleString() }} 字
            <template v-if="props.result.targetWords">
              / 目标 {{ props.result.targetWords.toLocaleString() }} 字
              <span :class="['thesis-reader__delta', wordDelta.kind]">{{ wordDelta.text }}</span>
            </template>
            · {{ sections.length }} 节 · {{ props.result.model }}
            <template v-if="references.length"> · {{ references.length }} 篇参考文献</template>
          </p>
        </div>
      </div>
      <div class="thesis-reader__actions">
        <button
          class="thesis-reader__btn"
          type="button"
          :disabled="props.abstractBusy"
          :title="
            hasAbstract
              ? '重新生成会覆盖当前摘要，只花一次摘要调用的额度'
              : '这篇还没有中英文摘要，补生成不需要重跑正文'
          "
          @click="emit('regenerateAbstract')"
        >
          <Loader2 v-if="props.abstractBusy" :size="13" class="thesis-reader__spin" />
          <Sparkles v-else :size="13" />
          {{ props.abstractBusy ? '生成中…' : hasAbstract ? '重新生成摘要' : '生成摘要' }}
        </button>
        <button class="thesis-reader__btn" type="button" @click="copyAll">
          <Check v-if="copied" :size="13" />
          <Copy v-else :size="13" />
          {{ copied ? '已复制' : '复制全文' }}
        </button>
        <button class="thesis-reader__btn thesis-reader__btn--primary" type="button" @click="emit('exportWord')">
          <Download :size="13" />
          导出 Word
        </button>
      </div>
    </header>

    <div class="thesis-reader__body">
      <nav class="thesis-reader__toc">
        <span class="thesis-reader__toc-label">目录</span>
        <button
          v-for="(section, index) in sections"
          :key="index"
          type="button"
          class="thesis-reader__toc-item"
          :class="{ 'is-active': activeIndex === index }"
          @click="scrollToSection(index)"
        >
          {{ section.title }}
        </button>
      </nav>

      <article class="thesis-reader__paper">
        <h1 class="thesis-reader__topic">{{ props.result.topic }}</h1>

        <!-- 封面的位置留给 Word 导出：这里不模拟封面，避免和真实导出版式不一致 -->

        <section v-if="hasChineseAbstract" class="thesis-reader__section">
          <h2>摘　　要</h2>
          <p v-for="(line, i) in chineseLines" :key="`zh-${i}`" class="thesis-reader__para">
            {{ line }}
          </p>
          <p v-if="abstract.keywordsZh" class="thesis-reader__keywords">
            <strong>关键词：</strong>{{ abstract.keywordsZh }}
          </p>
        </section>

        <section v-if="hasEnglishAbstract" class="thesis-reader__section">
          <h2>Abstract</h2>
          <p v-for="(line, i) in englishLines" :key="`en-${i}`" class="thesis-reader__para thesis-reader__para--en">
            {{ line }}
          </p>
          <p v-if="abstract.keywordsEn" class="thesis-reader__keywords">
            <strong>Key words: </strong>{{ abstract.keywordsEn }}
          </p>
        </section>

        <section
          v-for="(section, index) in sections"
          :id="`thesis-sec-${index}`"
          :key="section.title"
          class="thesis-reader__section"
        >
          <h2>{{ section.title }}</h2>
          <p v-if="section.title.includes('参考文献')" class="thesis-reader__source">
            {{ props.result.referenceSource }}
          </p>
          <template v-if="section.title.includes('参考文献')">
            <ol v-if="references.length" class="thesis-reader__refs">
              <li v-for="reference in references" :id="`thesis-ref-${reference.index}`" :key="reference.index">
                <span>{{ reference.citation }}</span>
                <a :href="reference.doi" target="_blank" rel="noopener noreferrer" class="thesis-reader__doi">
                  核验 DOI
                  <ExternalLink :size="10" />
                </a>
              </li>
            </ol>
            <p v-else class="thesis-reader__empty">{{ section.content }}</p>
          </template>
          <template v-else>
            <template v-for="(block, bi) in toBlocks(section.content)" :key="bi">
              <pre v-if="block.kind === 'code'" class="thesis-reader__code"><code>{{ block.text }}</code></pre>
              <p v-else class="thesis-reader__para">
                <template v-for="(part, qi) in citationParts(block.text)" :key="qi">
                  <button
                    v-if="isCitation(part)"
                    type="button"
                    class="thesis-reader__cite"
                    :title="`查看参考文献 ${part}`"
                    @click="jumpToReference(Number(part.slice(1, -1)))"
                  >
                    {{ part }}
                  </button>
                  <span v-else>{{ part }}</span>
                </template>
              </p>
            </template>
          </template>
        </section>
      </article>
    </div>
  </div>
</template>

<style scoped>
.thesis-reader {
  display: flex;
  height: 100%;
  flex-direction: column;
  overflow: hidden;
}

.thesis-reader__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid #e8edf5;
  /* 右侧留 40px：关闭键由 BaseDialog 统一渲染在右上角，这里不能再放一个 */
  padding: 12px 40px 12px 18px;
}

.thesis-reader__title {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #1d4ed8;
}

.thesis-reader__title h2 {
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-reader__title p {
  margin-top: 2px;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-reader__delta {
  margin-left: 4px;
  font-weight: 600;
}

.thesis-reader__delta.is-under {
  color: #059669;
}

.thesis-reader__delta.is-near {
  color: #d97706;
}

.thesis-reader__delta.is-over {
  color: #dc2626;
}

.thesis-reader__actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.thesis-reader__btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid #dbe3ec;
  border-radius: 7px;
  background: #fff;
  padding: 6px 10px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
}

.thesis-reader__btn:hover {
  border-color: #bfdbfe;
  color: #1d4ed8;
}

.thesis-reader__btn--primary {
  border-color: #2563eb;
  background: #2563eb;
  color: #fff;
}

.thesis-reader__btn--primary:hover {
  background: #1d4ed8;
  color: #fff;
}

/* 补生成摘要期间禁用：这个按钮会真实扣额度，不能连点 */
.thesis-reader__btn:disabled {
  border-color: #e2e8f0;
  background: #f8fafc;
  color: #94a3b8;
  cursor: not-allowed;
}

.thesis-reader__spin {
  animation: thesis-reader-spin 0.9s linear infinite;
}

@keyframes thesis-reader-spin {
  to {
    transform: rotate(360deg);
  }
}

.thesis-reader__body {
  display: flex;
  min-height: 0;
  flex: 1;
}

.thesis-reader__toc {
  display: flex;
  width: 168px;
  flex: 0 0 auto;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  border-right: 1px solid #eef2f7;
  padding: 14px 10px;
}

.thesis-reader__toc-label {
  padding: 0 8px 6px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  color: #94a3b8;
  text-transform: uppercase;
}

.thesis-reader__toc-item {
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 6px 8px;
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1.45;
  color: #475569;
  text-align: left;
  cursor: pointer;
}

.thesis-reader__toc-item:hover {
  background: #f1f5f9;
}

.thesis-reader__toc-item.is-active {
  background: #eff6ff;
  font-weight: 600;
  color: #1d4ed8;
}

.thesis-reader__paper {
  flex: 1;
  overflow-y: auto;
  padding: 22px 30px 60px;
}

.thesis-reader__topic {
  margin-bottom: 22px;
  font-size: 17px;
  font-weight: 800;
  line-height: 1.5;
  color: #0f172a;
  text-align: center;
}

.thesis-reader__section + .thesis-reader__section {
  margin-top: 24px;
}

.thesis-reader__section h2 {
  margin-bottom: 10px;
  font-size: 14.5px;
  font-weight: 700;
  color: #1e293b;
}

.thesis-reader__para {
  margin-bottom: 10px;
  font-size: 13px;
  line-height: 2;
  color: #334155;
  text-indent: 2em;
}

/* 英文摘要不做首行缩进：西文排版靠段间距，缩进反而不像论文 */
.thesis-reader__para--en {
  text-indent: 0;
}

/* 关键词行：紧跟摘要，与正文同字号，标签加粗 */
.thesis-reader__keywords {
  margin-top: 6px;
  font-size: 13px;
  line-height: 1.9;
  color: #334155;
}

.thesis-reader__keywords strong {
  font-weight: 700;
  color: #1e293b;
}

/* 附录里的建表语句与代码：保留换行与缩进，不加首行缩进 */
.thesis-reader__code {
  overflow-x: auto;
  margin: 0 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  padding: 12px 14px;
  font-family: 'JetBrains Mono', 'Cascadia Code', Consolas, 'Courier New', monospace;
  font-size: 11.5px;
  line-height: 1.65;
  color: #1e293b;
  white-space: pre;
  tab-size: 2;
}

.thesis-reader__cite {
  border: 0;
  border-radius: 3px;
  background: #eff6ff;
  padding: 0 2px;
  font-family: inherit;
  font-size: 10px;
  font-weight: 700;
  vertical-align: super;
  color: #2563eb;
  cursor: pointer;
}

.thesis-reader__cite:hover {
  background: #dbeafe;
}

.thesis-reader__refs {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-left: 20px;
  font-size: 11.5px;
  line-height: 1.7;
  color: #475569;
}

.thesis-reader__doi {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 6px;
  font-size: 10.5px;
  font-weight: 600;
  color: #2563eb;
  text-decoration: none;
  white-space: nowrap;
}

.thesis-reader__doi:hover {
  text-decoration: underline;
}

.thesis-reader__source {
  margin-bottom: 8px;
  font-size: 10.5px;
  color: #94a3b8;
}

.thesis-reader__empty {
  font-size: 12.5px;
  color: #94a3b8;
}
</style>
