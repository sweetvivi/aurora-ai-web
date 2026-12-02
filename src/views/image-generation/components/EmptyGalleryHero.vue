<script setup lang="ts">
import { computed, ref } from 'vue'
import { IMAGE_EFFECT_CATEGORIES, IMAGE_EFFECTS, type ImageEffect } from '../effects'

/**
 * 空画廊状态：用户还没有生成过图片时展示。
 * 结构：Hero 引导区 → 效果分类筛选 → 效果卡片网格。
 * 点击卡片可叠加效果，再次点击已选效果即可移除。
 */
const emit = defineEmits<{
  useEffect: [effect: ImageEffect]
}>()

const props = defineProps<{
  selectedEffectValues: string[]
}>()

const activeCategory = ref('all')

const filteredEffects = computed(() =>
  activeCategory.value === 'all'
    ? IMAGE_EFFECTS
    : IMAGE_EFFECTS.filter((item) => item.category === activeCategory.value),
)

const featurePills = [
  { icon: '✓', label: '支持多种艺术风格' },
  { icon: '▣', label: '高清画质输出' },
  { icon: '⚡', label: '快速生成' },
]

function toggleEffect(effect: ImageEffect) {
  if (props.selectedEffectValues.includes(effect.value)) {
    emit('useEffect', effect)
    return
  }
  emit('useEffect', effect)
}
</script>

<template>
  <div class="empty-gallery">
    <!-- Hero 引导区 -->
    <section class="ig-hero">
      <div class="ig-hero__badge">
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect>
          <circle cx="8.5" cy="8.5" r="1.5"></circle>
          <polyline points="21 15 16 10 5 21"></polyline>
        </svg>
      </div>
      <h1 class="ig-hero__title">开始生成你的第一张图片吧</h1>
      <p class="ig-hero__desc">输入你的创意灵感，开始你的 AI 艺术作品之旅</p>
      <div class="ig-hero__pills">
        <span v-for="pill in featurePills" :key="pill.label" class="ig-hero__pill">
          <i>{{ pill.icon }}</i>{{ pill.label }}
        </span>
      </div>
    </section>

    <!-- 效果分类筛选（单选） -->
    <div class="effect-chips">
      <button
        v-for="cat in IMAGE_EFFECT_CATEGORIES"
        :key="cat.value"
        type="button"
        class="effect-chip"
        :class="{ 'is-active': activeCategory === cat.value }"
        @click="activeCategory = cat.value"
      >
        <span v-if="cat.value !== 'all'" class="effect-chip__dot" />{{ cat.label }}
      </button>
    </div>

    <!-- 效果卡片 -->
    <section class="effect-grid anim-stagger">
      <article
        v-for="effect in filteredEffects"
        :key="effect.value"
        class="effect-card"
        :class="{ 'is-selected': selectedEffectValues.includes(effect.value) }"
      >
        <div
          class="effect-card__preview"
          :style="{ background: `linear-gradient(115deg, ${effect.before} 0 50%, ${effect.after} 50% 100%)` }"
        >
          <span class="effect-card__flag effect-card__flag--before">原图</span>
          <span class="effect-card__flag effect-card__flag--after">效果图</span>
          <span class="effect-card__emoji"><i>{{ effect.emoji }}</i></span>
          <span
            v-if="selectedEffectValues.includes(effect.value)"
            class="effect-card__chosen"
          >
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3">
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
            已选用
          </span>
        </div>
        <div class="effect-card__body">
          <header class="effect-card__head">
            <h3>{{ effect.title }}</h3>
            <div class="effect-card__tags">
              <span v-for="tag in effect.tags" :key="tag">{{ tag }}</span>
            </div>
          </header>
          <p class="effect-card__desc">{{ effect.desc }}</p>
          <div class="effect-card__steps">
            <span class="effect-card__steps-label">操作步骤：</span>
            <p v-for="(step, index) in effect.steps" :key="step">
              <i>{{ index + 1 }}</i>{{ step }}
            </p>
          </div>
          <button
            class="effect-card__btn"
            type="button"
            :class="{ 'is-active': selectedEffectValues.includes(effect.value) }"
            @click="toggleEffect(effect)"
          >
            {{ selectedEffectValues.includes(effect.value) ? '移除该效果' : '使用该效果' }}
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
