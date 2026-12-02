<script setup lang="ts">
import { Check, ChevronRight } from 'lucide-vue-next'

/**
 * 工具台顶部步骤条
 *
 * 四步含义与参考站一致（题型 → 编辑 → 大纲 → 成文），当前步由页面状态推导：
 * 题目为空停在「题型」，填写后进入「编辑」，出现大纲后到「大纲」，生成全文后到「成文」。
 */
const props = defineProps<{
  current: number
  topic: string
}>()

const steps = ['题型', '编辑', '大纲', '成文']
</script>

<template>
  <header class="thesis-steps">
    <div class="thesis-steps__crumb">
      <span class="thesis-steps__crumb-muted">工作台</span>
      <ChevronRight :size="12" color="#cbd5e1" />
      <span class="thesis-steps__crumb-current">新建论文</span>
    </div>

    <div class="thesis-steps__track">
      <div v-for="(label, index) in steps" :key="label" class="thesis-step">
        <div class="thesis-step__body">
          <div
            class="thesis-step__dot"
            :class="{
              'is-done': index < props.current,
              'is-active': index === props.current,
            }"
          >
            <Check v-if="index < props.current" :size="10" :stroke-width="4" />
            <template v-else>{{ index + 1 }}</template>
          </div>
          <span
            class="thesis-step__label"
            :class="{
              'is-done': index < props.current,
              'is-active': index === props.current,
            }"
          >
            {{ label }}
          </span>
        </div>
        <span
          v-if="index < steps.length - 1"
          class="thesis-step__bar"
          :class="{ 'is-done': index < props.current }"
        />
      </div>
    </div>

    <p class="thesis-steps__topic">
      {{ props.topic ? `当前题目：${props.topic}` : '尚未填写题目' }}
    </p>

    <!-- 账号区已上移到 ToolsShell 的顶部账号条，所有栏目页共用一份，
         这里不再重复渲染头像，否则同一屏会出现两个账号入口 -->
  </header>
</template>

<style scoped>
.thesis-steps {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 12px;
  height: 72px;
  padding: 0 24px;
}

.thesis-steps__crumb {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  white-space: nowrap;
}

.thesis-steps__crumb-muted {
  color: #94a3b8;
}

.thesis-steps__crumb-current {
  font-weight: 500;
  color: #475569;
}

.thesis-steps__track {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
}

.thesis-step {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
}

.thesis-step__body {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  align-items: center;
}

.thesis-step__dot {
  display: flex;
  width: 20px;
  height: 20px;
  align-items: center;
  justify-content: center;
  border: 1px solid #e2e8f0;
  border-radius: 50%;
  background: #fff;
  font-size: 9px;
  font-weight: 600;
  color: #94a3b8;
  transition: background 0.2s, border-color 0.2s, color 0.2s, box-shadow 0.2s;
}

.thesis-step__dot.is-done,
.thesis-step__dot.is-active {
  border-color: var(--th-primary, #1677ff);
  background: var(--th-primary, #1677ff);
  color: #fff;
}

.thesis-step__dot.is-active {
  box-shadow: 0 0 0 4px rgba(22, 119, 255, 0.12);
}

.thesis-step__label {
  margin-top: 4px;
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
  color: #94a3b8;
}

.thesis-step__label.is-done {
  color: #64748b;
}

.thesis-step__label.is-active {
  font-weight: 600;
  color: var(--th-primary, #1677ff);
}

.thesis-step__bar {
  width: 100%;
  max-width: 120px;
  height: 2px;
  margin: 0 8px;
  flex: 0 0 auto;
  border-radius: 99px;
  background: #e2e8f0;
  transition: background 0.2s;
}

.thesis-step__bar.is-done {
  background: #bfdbfe;
}

.thesis-steps__topic {
  flex: 0 0 auto;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: #94a3b8;
}

@media (max-width: 1400px) {
  .thesis-steps__topic {
    display: none;
  }
}

@media (max-width: 900px) {
  .thesis-steps {
    height: 60px;
    padding: 0 16px;
  }

  .thesis-steps__crumb {
    display: none;
  }

  .thesis-steps__track {
    padding: 0;
    gap: 6px;
  }
}
</style>
