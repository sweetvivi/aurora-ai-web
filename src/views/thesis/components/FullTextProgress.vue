<script setup lang="ts">
import { computed } from 'vue'
import { BookOpen, Check, Loader2, Sparkles } from 'lucide-vue-next'
import { FINAL_POLISHING_TITLE, type FullTextProgress } from '@/api/thesis'

/**
 * 全文生成进度。
 *
 * 与大纲弹窗的区别在于「步数不是固定的」：大纲固定三段动画，全文是按章真实推进，
 * 所以这里的 total 来自服务端（章节数），已完成的一定是真实写好的章数。
 * 用户关掉弹窗等于中止请求 —— 后端按 token 计费，不能假装没发生。
 */
const props = defineProps<{
  progress: FullTextProgress | null
  /** 已完成的章数，用于画出真实的进度条 */
  finished: number
  total: number
  topic: string
  engineLabel: string
  /** 开启文献引用时展示，让用户知道这一步在等文献检索 */
  referenceEnabled: boolean
}>()

const emit = defineEmits<{ cancel: [] }>()

const percent = computed(() => {
  if (!props.total) return 0
  return Math.min(100, Math.round((props.finished / props.total) * 100))
})

const currentTitle = computed(() => props.progress?.title ?? '正在准备文献与写作要求')

/**
 * 收尾阶段：所有章节都已写完，服务端正在做最后的整合。
 *
 * 判断依据是服务端推来的那条阶段事件（标题固定为 {@link FINAL_POLISHING_TITLE}），
 * 而不是拿 `finished === total` 猜 —— 最后一章写完后、收尾开始前的那一瞬间两者也相等，
 * 那时标题还应该是章名。
 */
const isFinalPolishing = computed(() => props.progress?.title === FINAL_POLISHING_TITLE)

</script>

<template>
  <div class="thesis-progress">
    <div class="thesis-progress__head">
      <div class="thesis-progress__icon">
        <BookOpen :size="20" />
      </div>
    </div>

    <h3 class="thesis-progress__title">
      {{ isFinalPolishing ? '正文已写完，正在收尾' : '正在按大纲逐章撰写全文' }}
    </h3>
    <p class="thesis-progress__topic">{{ props.topic || '（未填写题目）' }}</p>

    <div class="thesis-progress__bar">
      <div class="thesis-progress__bar-fill" :style="{ width: `${percent}%` }" />
    </div>
    <div class="thesis-progress__meta">
      <span>{{ props.finished }} / {{ props.total || '?' }} 章</span>
      <span>{{ percent }}%</span>
    </div>

    <div class="thesis-progress__now">
      <Loader2 :size="13" class="thesis-progress__spin" />
      <span>{{ currentTitle }}</span>
    </div>

    <ul class="thesis-progress__notes">
      <li>
        <Check :size="12" />
        <span>每章都按左侧表单的题目、学历、专业与字数要求撰写</span>
      </li>
      <li v-if="props.referenceEnabled">
        <Sparkles :size="12" />
        <span>参考文献取自公开文献索引，只保留可核验 DOI 的条目</span>
      </li>
      <li>
        <Check :size="12" />
        <span>{{ props.engineLabel || 'AI 模型' }}</span>
      </li>
    </ul>

    <p class="thesis-progress__hint">
      正文较长，通常需要 40–120 秒。关闭窗口或点「中止生成」都会中断本次生成，已完成的章节不会保留。
    </p>

    <button class="thesis-progress__cancel" type="button" @click="emit('cancel')">中止生成</button>
  </div>
</template>

<style scoped>
.thesis-progress {
  padding: 22px 22px 18px;
}

.thesis-progress__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.thesis-progress__icon {
  display: flex;
  height: 40px;
  width: 40px;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: linear-gradient(135deg, #2563eb, #7c3aed);
  color: #fff;
  box-shadow: 0 6px 16px rgba(37, 99, 235, 0.28);
}

.thesis-progress__title {
  margin-top: 14px;
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-progress__topic {
  margin-top: 5px;
  font-size: 12.5px;
  line-height: 1.5;
  color: #64748b;
}

.thesis-progress__bar {
  margin-top: 14px;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: #eef2f7;
}

.thesis-progress__bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #2563eb, #7c3aed);
  transition: width 0.4s ease;
}

.thesis-progress__meta {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  color: #94a3b8;
}

.thesis-progress__now {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  border: 1px solid #dbeafe;
  border-radius: 10px;
  background: #eff6ff;
  padding: 9px 12px;
  font-size: 12.5px;
  font-weight: 600;
  color: #1d4ed8;
}

.thesis-progress__spin {
  flex: 0 0 auto;
  animation: thesis-progress-spin 0.9s linear infinite;
}

.thesis-progress__notes {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 14px;
  padding: 0;
  list-style: none;
}

.thesis-progress__notes li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: #64748b;
}

.thesis-progress__hint {
  margin-top: 14px;
  border-top: 1px dashed #e2e8f0;
  padding-top: 10px;
  font-size: 11px;
  line-height: 1.6;
  color: #94a3b8;
}

.thesis-progress__cancel {
  width: 100%;
  margin-top: 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  padding: 8px 0;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: #64748b;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s;
}

.thesis-progress__cancel:hover {
  border-color: #fca5a5;
  color: #dc2626;
}

@keyframes thesis-progress-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
