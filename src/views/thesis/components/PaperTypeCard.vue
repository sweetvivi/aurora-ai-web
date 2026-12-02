<script setup lang="ts">
import { computed } from 'vue'
import type { Component } from 'vue'
import {
  Award,
  Book,
  BookOpen,
  ChartNoAxesColumn,
  ClipboardList,
  Compass,
  FileCheck2,
  FileText,
  FlaskConical,
  GraduationCap,
  Landmark,
  Library,
  NotebookPen,
  PenLine,
  Presentation,
  ScrollText,
  Sparkles,
  Target,
  Users,
} from 'lucide-vue-next'
import type { PaperTypeOption } from '@/api/thesis'

/**
 * 「选择论文类型」卡片
 *
 * 参考站是 13 个横条按钮（图标方块 + 单行标签）。图标与底色按类型分组：
 * 论文类橙色系、教学类紫色系、职场类蓝色系 —— 13 个近似选项里靠颜色就能定位。
 *
 * 每个类型下方再补一行关键字（摘要 / 绪论 / 教学反思 …），让用户点之前就知道
 * 这类文本会生成哪些章节；选中项额外展开说明与完整关键字，避免 13 个方块标签看不出差别。
 */
const props = defineProps<{
  types: PaperTypeOption[]
  selected: string
}>()

defineEmits<{ pick: [label: string] }>()

/** 当前选中的类型，用于展开区展示 */
const activeType = computed<PaperTypeOption | undefined>(() =>
  props.types.find((item) => item.label === props.selected),
)

interface Look {
  icon: Component
  bg: string
  fg: string
}

/** 类型名 → 图标与配色；未命中的回落到默认样式，不会因为没映射而消失 */
const looks: Record<string, Look> = {
  论文助手: { icon: FileText, bg: '#fff7ed', fg: '#f97316' },
  期末范文: { icon: PenLine, bg: '#ecfdf5', fg: '#10b981' },
  课程范文: { icon: Book, bg: '#faf5ff', fg: '#a855f7' },
  职称文章: { icon: Award, bg: '#fffbeb', fg: '#d97706' },
  期刊文章: { icon: ChartNoAxesColumn, bg: '#eff6ff', fg: '#3b82f6' },
  开题报告: { icon: ClipboardList, bg: '#ecfeff', fg: '#0891b2' },
  文献综述: { icon: Library, bg: '#eef2ff', fg: '#6366f1' },
  成教专升本毕设: { icon: GraduationCap, bg: '#f0fdfa', fg: '#0d9488' },
  研究生小文章: { icon: NotebookPen, bg: '#f5f3ff', fg: '#8b5cf6' },
  职业生涯规划书: { icon: Compass, bg: '#f0f9ff', fg: '#0ea5e9' },
  实训报告: { icon: FileCheck2, bg: '#f7fee7', fg: '#65a30d' },
  教学设计: { icon: Presentation, bg: '#fff1f2', fg: '#f43f5e' },
  科学小文章: { icon: Sparkles, bg: '#fdf4ff', fg: '#d946ef' },
}

const fallback: Look = { icon: FileText, bg: '#f1f5f9', fg: '#64748b' }
const lookOf = (label: string): Look => looks[label] ?? fallback

/** 语义更准的补充映射：13 个方块长得一样就失去了图标的意义 */
const extraIcons: Record<string, Component> = {
  职称文章: Users,
  文献综述: BookOpen,
  职业生涯规划书: Target,
  科学小文章: Landmark,
  期刊文章: ScrollText,
  研究生小文章: FlaskConical,
}

const iconOf = (label: string): Component => extraIcons[label] ?? lookOf(label).icon

/**
 * 后端老版本不返回 keywords 时的兜底文案：至少让方块不是空白的。
 * 新后端以 PaperTypeProfile 为唯一来源，这里只作为降级。
 */
const keywordFallback: Record<string, string[]> = {
  论文助手: ['摘要', '绪论', '文献综述', '结论'],
  期末范文: ['课程背景', '理论梳理', '案例分析', '结语'],
  课程范文: ['作业要求', '知识点', '例证', '总结'],
  职称文章: ['行业背景', '问题诊断', '实践做法', '成效'],
  期刊文章: ['摘要', '引言', '数据变量', '稳健性'],
  开题报告: ['选题依据', '研究现状', '研究内容', '技术路线'],
  文献综述: ['检索策略', '主题聚类', '观点比较', '研究空白'],
  成教专升本毕设: ['选题背景', '现状调查', '方案设计', '反思'],
  研究生小文章: ['研究问题', '理论框架', '实证检验', '讨论'],
  职业生涯规划书: ['自我认知', '环境分析', '目标定位', '行动计划'],
  实训报告: ['实训目标', '过程记录', '问题处理', '总结反思'],
  教学设计: ['教材分析', '学情分析', '教学目标', '教学过程'],
  科学小文章: ['现象引入', '原理解读', '生活应用', '延伸思考'],
}

const keywordsOf = (item: PaperTypeOption): string[] =>
  item.keywords?.length ? item.keywords : (keywordFallback[item.label] ?? [])

/** 方块里最多显示 3 个，再多会挤成两行失去扫读意义 */
const previewKeywords = (item: PaperTypeOption): string[] => keywordsOf(item).slice(0, 3)
</script>

<template>
  <section class="thesis-card">
    <div class="thesis-card__head">
      <span class="thesis-card__icon">
        <Book :size="13" />
      </span>
      <div>
        <h2 class="thesis-card__title">选择论文类型</h2>
        <p class="thesis-card__desc">选择您需要的论文类型，我们将为您生成专业的论文内容</p>
      </div>
    </div>

    <div class="thesis-types">
      <button
        v-for="item in props.types"
        :key="item.label"
        class="thesis-type"
        :class="{ 'is-active': props.selected === item.label }"
        type="button"
        :title="item.description"
        @click="$emit('pick', item.label)"
      >
        <span
          class="thesis-type__icon"
          :style="{ background: lookOf(item.label).bg, color: lookOf(item.label).fg }"
        >
          <component :is="iconOf(item.label)" :size="18" />
        </span>
        <span class="thesis-type__label">{{ item.label }}</span>
        <span class="thesis-type__keywords">
          <span v-for="word in previewKeywords(item)" :key="word" class="thesis-type__keyword">
            {{ word }}
          </span>
        </span>
      </button>
    </div>

    <!-- 选中项的完整说明：13 个方块只放得下 3 个关键字，这里补全 -->
    <div v-if="activeType" class="thesis-type-hint">
      <p class="thesis-type-hint__desc">
        <strong>{{ activeType.label }}</strong>
        · {{ activeType.description }}
      </p>
      <div class="thesis-type-hint__words">
        <span
          v-for="word in keywordsOf(activeType)"
          :key="word"
          class="thesis-type-hint__word"
        >{{ word }}</span>
      </div>
      <p class="thesis-type-hint__note">生成的大纲与正文会按上述结构组织</p>
    </div>
  </section>
</template>
