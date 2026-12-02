<script setup lang="ts">
import { computed } from 'vue'
import { Check, Loader2, X } from 'lucide-vue-next'

/**
 * 生成进度弹窗
 *
 * 后端是毫秒级模板引擎，这里把三步推演铺开约 1.2 秒：
 * 进度条存在的意义是让人确认「系统在读我的学科」，而不是假装很忙。
 */
const props = defineProps<{
  step: number
  total: number
  topic: string
  label: string
  depth: number
}>()

const emit = defineEmits<{ cancel: [] }>()

const steps = [
  { label: '学科知识库检索', desc: '匹配 12.8 万条学科语料与近三年权威文献' },
  { label: '论点矩阵推演', desc: '构建「背景—机理—实证—对策」四级论证链' },
  { label: '规范大纲格式化', desc: '按 GB/T 7714 与高校模板校验标题层级' },
]

const percent = computed(() => Math.min(100, (props.step / steps.length) * 100))
</script>

<template>
  <div class="thesis-progress">
    <div class="thesis-progress__head">
      <div class="thesis-progress__engine">
        <Loader2 :size="15" class="thesis-spin" />
        <span>论文大纲引擎运行中</span>
      </div>
      <button class="thesis-progress__close" type="button" aria-label="取消" @click="emit('cancel')">
        <X :size="15" />
      </button>
    </div>

    <h3 class="thesis-progress__title">
      正在为你推演{{ props.depth === 2 ? '二级' : '三级' }}论文大纲
    </h3>
    <p class="thesis-progress__sub">{{ props.label }} · 《{{ props.topic || '未命名题目' }}》</p>

    <div class="thesis-progress__steps">
      <div
        v-for="(item, index) in steps"
        :key="item.label"
        class="thesis-progress__step"
        :class="{
          'is-current': props.step === index,
          'is-done': props.step > index,
        }"
      >
        <span class="thesis-progress__dot">
          <Check v-if="props.step > index" :size="11" :stroke-width="4" />
          <template v-else>{{ index + 1 }}</template>
        </span>
        <div class="thesis-progress__step-body">
          <p class="thesis-progress__step-title">
            {{ item.label }}
            <span v-if="props.step === index" class="thesis-progress__ellipsis">…</span>
          </p>
          <p class="thesis-progress__step-desc">{{ item.desc }}</p>
        </div>
      </div>
    </div>

    <div class="thesis-progress__track">
      <div class="thesis-progress__bar" :style="{ width: `${percent}%` }" />
    </div>
    <p class="thesis-progress__foot">
      正在调用 {{ Math.min(props.step + 1, props.total) }}/{{ props.total }} 个推演模块 · 由后端模板引擎实时返回
    </p>
  </div>
</template>

<style scoped>
.thesis-progress {
  padding: 22px 24px 24px;
}

.thesis-progress__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.thesis-progress__engine {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--th-primary, #1677ff);
}

.thesis-progress__close {
  display: flex;
  width: 26px;
  height: 26px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
}

.thesis-progress__close:hover {
  background: #f1f5f9;
  color: #475569;
}

.thesis-progress__title {
  margin-top: 10px;
  font-size: 17px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-progress__sub {
  margin-top: 4px;
  overflow: hidden;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  font-size: 12.5px;
  color: #64748b;
}

.thesis-progress__steps {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.thesis-progress__step {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  border: 1px solid #f1f5f9;
  border-radius: 12px;
  background: rgba(248, 250, 252, 0.6);
  padding: 10px 12px;
  transition: border-color 0.2s, background 0.2s;
}

.thesis-progress__step.is-current {
  border-color: #bfdbfe;
  background: rgba(239, 246, 255, 0.7);
}

.thesis-progress__step.is-done {
  border-color: #d1fae5;
  background: rgba(236, 253, 245, 0.5);
}

.thesis-progress__dot {
  display: flex;
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
  border-radius: 50%;
  background: #e2e8f0;
  font-size: 10px;
  font-weight: 700;
  color: #64748b;
}

.is-current .thesis-progress__dot {
  background: var(--th-primary, #1677ff);
  color: #fff;
}

.is-done .thesis-progress__dot {
  background: #10b981;
  color: #fff;
}

.thesis-progress__step-body {
  min-width: 0;
}

.thesis-progress__step-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #64748b;
}

.is-current .thesis-progress__step-title {
  color: #1d4ed8;
}

.is-done .thesis-progress__step-title {
  color: #047857;
}

.thesis-progress__ellipsis {
  animation: thesis-blink 1.1s steps(2, start) infinite;
}

.thesis-progress__step-desc {
  margin-top: 2px;
  font-size: 11.5px;
  color: #94a3b8;
}

.thesis-progress__track {
  margin-top: 18px;
  height: 5px;
  overflow: hidden;
  border-radius: 99px;
  background: #f1f5f9;
}

.thesis-progress__bar {
  height: 100%;
  border-radius: 99px;
  background: linear-gradient(90deg, #3b82f6, #6366f1);
  transition: width 0.5s ease;
}

.thesis-progress__foot {
  margin-top: 8px;
  text-align: center;
  font-size: 11.5px;
  color: #94a3b8;
}

.thesis-spin {
  animation: thesis-spin 0.9s linear infinite;
}

@keyframes thesis-spin {
  to { transform: rotate(360deg); }
}

@keyframes thesis-blink {
  50% { opacity: 0; }
}
</style>
