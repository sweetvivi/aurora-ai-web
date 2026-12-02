<script setup lang="ts">
import { computed } from 'vue'
import { Rocket, Sprout, Zap } from 'lucide-vue-next'
import { useTicker } from '../useTicker'

/**
 * 主区标题块
 *
 * 三行结构：渐变胶囊 → 大标题 → 带图标的两段副标题，再补一条实时出单滚动。
 * 这条滚动是页面里唯一会变的信息，放在标题下方比单独做跑马灯条更不打断布局。
 */
const props = defineProps<{
  generatedCount: number
  depth: number
}>()

const orders = [
  { school: '浙江大学', title: '基于大语言模型的金融舆情分析系统' },
  { school: '武汉大学', title: '乡村振兴背景下农村电商发展路径研究' },
  { school: '四川大学', title: '面向新能源汽车的电池热管理系统优化设计' },
  { school: '南京大学', title: '数字化转型对制造业企业创新绩效的影响' },
  { school: '华中科技大学', title: '基于YOLOv8的工业表面缺陷检测算法研究' },
  { school: '中山大学', title: '分级诊疗背景下基层医疗资源配置效率评价' },
]

const { index } = useTicker(orders.length, 3400)
const current = computed(() => orders[index.value] ?? orders[0]!)

const title = computed(() =>
  props.depth === 2
    ? '二级大纲聚焦主题，适合篇幅较短的课程论文'
    : '普通版可过知网查重，三级大纲支撑完整论证链',
)
</script>

<template>
  <div class="thesis-hero">
    <div class="thesis-hero__pill">
      <Zap :size="12" />
      <span>一键万字论文</span>
    </div>

    <h1 class="thesis-hero__title">{{ title }}</h1>

    <p class="thesis-hero__sub">
      <span class="thesis-hero__sub-item">
        <Sprout :size="12" color="#a855f7" />
        输入主题或上传文件
      </span>
      <span>,</span>
      <span class="thesis-hero__sub-item">
        AI 即可为您构建专业级论文
        <Rocket :size="12" color="#3b82f6" />
      </span>
    </p>

    <div class="thesis-hero__ticker">
      <span class="thesis-dot-live" />
      <Transition
        enter-active-class="thesis-fade-enter"
        enter-from-class="thesis-fade-enter-from"
        leave-active-class="thesis-fade-leave"
        leave-to-class="thesis-fade-leave-to"
        mode="out-in"
      >
        <p :key="current.title" class="thesis-hero__ticker-text">
          {{ current.school }} 刚刚生成了《{{ current.title }}》大纲
        </p>
      </Transition>
      <span v-if="props.generatedCount > 0" style="color: #cbd5e1">
        · 本次已生成 {{ props.generatedCount }} 份
      </span>
    </div>
  </div>
</template>

<style scoped>
.thesis-hero__sub-item {
  display: flex;
  align-items: center;
  gap: 4px;
}

.thesis-fade-enter-active,
.thesis-fade-leave-active {
  transition: opacity 0.35s ease, transform 0.35s ease;
}

.thesis-fade-enter-from {
  opacity: 0;
  transform: translateY(-4px);
}

.thesis-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}
</style>
