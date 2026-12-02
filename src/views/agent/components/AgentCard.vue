<script setup lang="ts">
/**
 * 智能体卡片（超级智能体栏目右栏网格里的单元）
 * 结构在数据里高度一致，这里抽成一个组件，由 AgentView 用 v-for 渲染。
 */
import { computed, nextTick, onBeforeUnmount, ref } from 'vue'
import type { AgentItem } from '../data'

const props = withDefaults(
  defineProps<{
    agent: AgentItem
    variant?: 'default' | 'education'
  }>(),
  { variant: 'default' },
)

const emit = defineEmits<{
  open: [agent: AgentItem]
  favorite: [agent: AgentItem]
}>()

/** 3 个以上标签时用紧凑排布（设计稿里的两种标签样式） */
const compactTags = computed(() => props.agent.tags.length >= 3)
const isEducationAgent = computed(() => props.agent.sn.startsWith('education-'))
const isGeneralEducationAgent = computed(() => props.agent.sn === 'education-learning-assistant')
const hasViews = computed(() => Number.isFinite(props.agent.views) && props.agent.views > 0)
const interactionLabel = computed(() =>
  props.agent.interactionMode === 'chat' ? '直接对话' : '填写参数',
)

/**
 * 收藏星星的「爆一下」。
 * 动画类必须先摘掉一帧再挂上，否则连点两次时第二次不会重播；
 * 请求失败时状态没变，但这一下反馈照样给 —— 那是点击确认，不是结果确认。
 */
const popping = ref(false)
let popTimer: ReturnType<typeof setTimeout> | undefined

function handleFavorite() {
  popping.value = false
  void nextTick(() => {
    popping.value = true
    if (popTimer) clearTimeout(popTimer)
    popTimer = setTimeout(() => {
      popping.value = false
    }, 460)
  })
  emit('favorite', props.agent)
}

onBeforeUnmount(() => {
  if (popTimer) clearTimeout(popTimer)
})
</script>

<template>
  <article v-if="variant === 'education'" class="education-agent-card">
    <button
      type="button"
      class="education-agent-card__open"
      :aria-label="`打开智能体：${agent.name}`"
      @click="emit('open', agent)"
    >
      <div class="education-agent-card__visual">
        <span class="education-agent-card__category">
          {{ agent.childCategory || 'AI 教育' }}
        </span>
        <div class="education-agent-card__avatar" :class="agent.avatarClass">
          <img v-if="agent.avatarKind === 'image'" :src="agent.avatar" :alt="agent.name" />
          <i v-else-if="agent.avatarKind === 'icon'" :class="agent.avatar"></i>
          <template v-else>{{ agent.avatar }}</template>
        </div>
      </div>
      <div class="education-agent-card__body">
        <h3>{{ agent.name }}</h3>
        <p>{{ agent.desc || '暂无描述' }}</p>
      </div>
    </button>
  </article>

  <article v-else class="agent-card relative h-full">
    <button
      type="button"
      class="agent-card__open bg-white rounded-xl border p-5 card-hover flex flex-col justify-between min-h-[188px] shadow-xs"
      :class="isGeneralEducationAgent ? 'border-blue-200 ring-1 ring-blue-50' : 'border-gray-100'"
      :aria-label="`打开智能体：${agent.name}`"
      @click="emit('open', agent)"
    >
      <div>
        <div class="flex items-center justify-between mb-2.5 pr-7">
          <div class="flex items-center space-x-3 min-w-0">
            <div
              class="w-10 h-10 rounded-lg flex items-center justify-center overflow-hidden shadow-xs flex-shrink-0"
              :class="agent.avatarClass"
            >
              <img
                v-if="agent.avatarKind === 'image'"
                :src="agent.avatar"
                :alt="agent.name"
                class="w-full h-full object-cover"
              />
              <i v-else-if="agent.avatarKind === 'icon'" :class="agent.avatar"></i>
              <template v-else>{{ agent.avatar }}</template>
            </div>
            <h3 class="font-bold text-sm text-gray-900 truncate">{{ agent.name }}</h3>
          </div>
        </div>
        <div class="flex items-center space-x-3.5 text-xs text-gray-400 mb-2">
          <span class="flex items-center text-amber-600" title="由运营编辑精选，不是用户评分">
            <i class="ri-star-fill mr-1 text-sm" aria-hidden="true"></i>编辑推荐
          </span>
          <span v-if="hasViews" class="flex items-center text-sky-600">
            <i class="ri-eye-line mr-1 text-sm" aria-hidden="true"></i>{{ agent.views }}
            <span class="sr-only">次浏览</span>
          </span>
        </div>
        <p class="text-xs text-gray-500 line-clamp-2 leading-relaxed">
          {{ agent.desc || '暂无描述' }}
        </p>
      </div>
      <div
        class="flex items-center pt-1.5"
        :class="compactTags ? 'space-x-1 overflow-hidden' : 'space-x-1.5'"
      >
        <span
          v-if="isEducationAgent"
          class="rounded px-2 py-0.5 text-[11px] whitespace-nowrap"
          :class="
            isGeneralEducationAgent ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-700'
          "
        >
          {{ isGeneralEducationAgent ? '通用入口' : interactionLabel }}
        </span>
        <span
          v-for="tag in agent.tags"
          :key="tag"
          class="bg-gray-50 text-gray-500 rounded text-[11px]"
          :class="compactTags ? 'px-2 py-0.5 whitespace-nowrap' : 'px-2.5 py-1'"
        >
          {{ tag }}
        </span>
      </div>
    </button>
    <button
      type="button"
      class="favorite-btn"
      :class="[
        agent.favorite ? 'text-amber-500' : 'text-gray-300 hover:text-amber-400',
        { 'favorite-btn--pop': popping },
      ]"
      :aria-label="agent.favorite ? `取消收藏：${agent.name}` : `收藏：${agent.name}`"
      :title="agent.favorite ? '取消收藏' : '收藏'"
      @click="handleFavorite"
    >
      <i
        :class="[
          agent.favorite ? 'ri-star-fill' : 'ri-star-line',
          { 'favorite-icon--pop': popping },
        ]"
        aria-hidden="true"
      ></i>
    </button>
  </article>
</template>

<style scoped>
.agent-card {
  min-width: 0;
}

.agent-card__open {
  position: relative;
  width: 100%;
  height: 100%;
  appearance: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

/**
 * 悬停流光：一道光沿卡片边框跑一圈。
 *
 * 做法是 conic-gradient 画一条 120° 的光带，再用 mask 把中间挖空，只留 1.5px 的环，
 * 环叠在卡片原有的 1px 边框上，所以看起来就是「边框在发光」。
 * 角度靠 @property 注册成 <angle> 才能参与动画（普通自定义属性不能补间）。
 *
 * inset:-1px 是为了让环压住按钮的 border box 外沿；按钮有 1px 边框，
 * 绝对定位的包含块是 padding box，所以要外扩 1px 才能对齐，圆角随之用 12px。
 */
@property --agent-ring-angle {
  syntax: '<angle>';
  initial-value: 0deg;
  inherits: false;
}

.agent-card__open::after {
  content: '';
  position: absolute;
  inset: -1px;
  border-radius: 12px;
  padding: 1.5px;
  background: conic-gradient(
    from var(--agent-ring-angle),
    transparent 0deg 238deg,
    rgb(0 185 107 / 28%) 286deg,
    #00b96b 330deg,
    #5ee0a8 348deg,
    transparent 358deg
  );
  -webkit-mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  mask-composite: exclude;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s ease;
}

.agent-card__open:hover::after {
  opacity: 1;
  animation: agent-card-ring 2.6s linear infinite;
}

@keyframes agent-card-ring {
  to {
    --agent-ring-angle: 360deg;
  }
}

.agent-card__open:hover {
  border-color: #d1d5db;
}

.favorite-btn {
  position: absolute;
  z-index: 1;
  top: 14px;
  right: 14px;
}

.agent-card__open:focus-visible,
.education-agent-card__open:focus-visible,
.favorite-btn:focus-visible {
  outline: 3px solid #3b82f6;
  outline-offset: 3px;
}

/**
 * 收藏：星星先弹一下，同时一圈描边向外扩散。
 * 只做「点击已收到」的即时反馈 —— 真正的收藏结果由服务端返回后再改图标形状。
 */
.favorite-icon--pop {
  animation: favorite-icon-pop 0.46s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.favorite-btn::after {
  content: '';
  position: absolute;
  inset: -3px;
  border: 1.5px solid currentColor;
  border-radius: 999px;
  opacity: 0;
  pointer-events: none;
}

.favorite-btn--pop::after {
  animation: favorite-ring-out 0.52s ease-out;
}

@keyframes favorite-icon-pop {
  0% {
    transform: scale(1) rotate(0deg);
  }

  38% {
    transform: scale(1.38) rotate(-14deg);
  }

  68% {
    transform: scale(0.94) rotate(7deg);
  }

  100% {
    transform: scale(1) rotate(0deg);
  }
}

@keyframes favorite-ring-out {
  0% {
    opacity: 0.75;
    transform: scale(0.55);
  }

  100% {
    opacity: 0;
    transform: scale(1.9);
  }
}

@media (prefers-reduced-motion: reduce) {
  .agent-card__open:hover::after {
    animation: none;
    background: conic-gradient(#00b96b 0deg, #00b96b 360deg);
  }

  .favorite-icon--pop {
    animation: none;
  }

  .favorite-btn--pop::after {
    animation: none;
  }
}

.education-agent-card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid #edf1f5;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 2px 8px rgb(15 23 42 / 4%);
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    transform 0.18s ease;
}

.education-agent-card__open {
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  appearance: none;
  border: 0;
  background: transparent;
  padding: 0;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.education-agent-card:hover {
  border-color: #cbd5e1;
  box-shadow: 0 10px 24px rgb(15 23 42 / 8%);
  transform: translateY(-2px);
}

.education-agent-card__visual {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 94px;
  background: #f8fafc;
}

.education-agent-card__category {
  position: absolute;
  top: 10px;
  right: 10px;
  max-width: calc(100% - 20px);
  overflow: hidden;
  border-radius: 4px;
  background: #eef5ff;
  padding: 2px 6px;
  color: #3b82f6;
  font-size: 10px;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.education-agent-card__avatar {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 46px;
  height: 46px;
  overflow: hidden;
  border-radius: 10px;
  box-shadow: 0 5px 14px rgb(15 23 42 / 10%);
  font-size: 18px;
  font-weight: 700;
}

.education-agent-card__avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.education-agent-card__body {
  min-height: 104px;
  padding: 14px 14px 16px;
}

.education-agent-card__body h3 {
  overflow: hidden;
  margin: 0 0 7px;
  color: #1f2937;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.35;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.education-agent-card__body p {
  display: -webkit-box;
  overflow: hidden;
  margin: 0;
  color: #64748b;
  font-size: 12px;
  line-height: 1.65;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.favorite-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  transition: color 0.15s ease;
}

@media (prefers-reduced-motion: reduce) {
  .education-agent-card,
  .favorite-btn {
    transition: none;
  }
}
</style>
