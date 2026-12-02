<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  BookOpen,
  ChevronDown,
  FileText,
  GraduationCap,
  Hash,
  ListTree,
  Loader2,
  Microchip,
  PenTool,
  Quote,
  Sparkles,
  Wand2,
} from 'lucide-vue-next'
import type { OutlinePayload, ThesisCatalog, ThesisModelOption } from '@/api/thesis'
import ModelRow from './ModelRow.vue'

/**
 * 左表单（280px）
 *
 * 字段顺序与参考站一致：题目 → 专业领域 → 学历层次 → 大纲结构 → 目标字数 → 模型 → 增值项。
 * 两条细分割线把「描述类」与「配置类」分开，避免 6 组字段读成一片。
 *
 * 所有选项来自 `GET /thesis/catalog`，前端不硬编码任何学历或字数 —— 加一个学科只需要改后端。
 */
const props = defineProps<{
  catalog: ThesisCatalog | null
  loading: boolean
  generating: boolean
  optimizing: boolean
  /** 服务端是否能真实调模型；决定「AI 模型」引擎是否可选 */
  modelEnabled: boolean
  /** 可选模型列表 */
  models: ThesisModelOption[]
}>()

const model = defineModel<OutlinePayload>({ required: true })

const emit = defineEmits<{
  generate: []
  optimize: []
}>()

const flashTopic = ref(false)

/** 二级专业随一级学科联动：切换学科时自动选第一个专业，避免出现空下拉 */
const majors = computed(
  () => props.catalog?.disciplines.find((item) => item.name === model.value.discipline)?.majors ?? [],
)

const canGenerate = computed(() => model.value.topic.trim().length > 0 && !!model.value.major)


function pickEducation(label: string) {
  model.value.educationLevel = label
  const option = props.catalog?.educations.find((item) => item.label === label)
  if (option) {
    model.value.outlineDepth = option.defaultDepth === 2 ? 2 : 3
    model.value.targetWords = option.defaultWords
  }
}

function pickDiscipline(name: string) {
  model.value.discipline = name
  const list = props.catalog?.disciplines.find((item) => item.name === name)?.majors ?? []
  model.value.major = list[0] ?? ''
}

defineExpose({
  /** 题目被 AI 优化后闪一下边框，给「确实改了」一个视觉确认 */
  flash() {
    flashTopic.value = true
    window.setTimeout(() => (flashTopic.value = false), 1200)
  },
})
</script>

<template>
  <aside class="thesis-form">
    <div class="thesis-form__head">
      <span class="thesis-form__logo">
        <PenTool :size="14" />
      </span>
      <span class="thesis-form__title">论文助手</span>
    </div>

    <div class="thesis-form__body">
      <template v-if="props.loading">
        <div v-for="n in 5" :key="n" class="thesis-skeleton" />
      </template>

      <template v-else>
        <!-- 题目 -->
        <div class="thesis-field">
          <label class="thesis-label" for="thesis-topic">
            <FileText :size="12" color="#6366f1" />
            <span>论文题目</span>
            <span class="thesis-label__count">{{ model.topic.length }}/60</span>
          </label>
          <textarea
            id="thesis-topic"
            v-model="model.topic"
            class="thesis-textarea"
            :class="{ 'is-flash': flashTopic }"
            maxlength="60"
            placeholder="输入题目…"
            @keydown.enter.prevent="canGenerate && emit('generate')"
          />
          <button
            class="thesis-optimize"
            type="button"
            :disabled="optimizing"
            @click="emit('optimize')"
          >
            <Loader2 v-if="optimizing" :size="12" class="spin" />
            <Wand2 v-else :size="12" />
            {{ optimizing ? '正在优化题目…' : 'AI 优化题目' }}
          </button>
        </div>

        <!-- 专业领域 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <GraduationCap :size="12" color="#10b981" />
            <span>专业领域</span>
          </label>
          <div class="thesis-select">
            <select :value="model.discipline" @change="pickDiscipline(($event.target as HTMLSelectElement).value)">
              <option v-for="item in props.catalog?.disciplines ?? []" :key="item.name" :value="item.name">
                {{ item.name }}
              </option>
            </select>
            <ChevronDown :size="14" class="thesis-select__chevron" />
          </div>
          <div class="thesis-select">
            <select v-model="model.major">
              <option v-for="item in majors" :key="item" :value="item">{{ item }}</option>
            </select>
            <ChevronDown :size="14" class="thesis-select__chevron" />
          </div>
        </div>

        <hr class="thesis-rule" />

        <!-- 学历层次 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <GraduationCap :size="12" color="#3b82f6" />
            <span>学历层次</span>
          </label>
          <div class="thesis-grid">
            <button
              v-for="item in props.catalog?.educations ?? []"
              :key="item.label"
              class="thesis-chip"
              :class="{ 'is-active': model.educationLevel === item.label }"
              type="button"
              @click="pickEducation(item.label)"
            >
              <span class="thesis-chip__text">{{ item.label }}</span>
            </button>
          </div>
        </div>

        <!-- 大纲结构 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <ListTree :size="12" color="#a855f7" />
            <span>大纲结构</span>
          </label>
          <div class="thesis-grid">
            <button
              v-for="item in props.catalog?.outlineDepths ?? []"
              :key="item.value"
              class="thesis-chip thesis-chip--tall"
              :class="{ 'is-active': model.outlineDepth === item.value }"
              type="button"
              @click="model.outlineDepth = item.value"
            >
              <span class="thesis-chip__text">{{ item.label }}</span>
              <span class="thesis-chip__desc">{{ item.description }}</span>
            </button>
          </div>
        </div>

        <!-- 目标字数 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <Hash :size="12" color="#f43f5e" />
            <span>目标字数</span>
          </label>
          <div class="thesis-grid">
            <button
              v-for="item in props.catalog?.wordOptions ?? []"
              :key="item.value"
              class="thesis-chip"
              :class="{ 'is-active': model.targetWords === item.value }"
              type="button"
              @click="model.targetWords = item.value"
            >
              <span class="thesis-chip__text">{{ item.label }}</span>
            </button>
          </div>
        </div>

        <hr class="thesis-rule" />

        <!-- 生成引擎 + 模型 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <Microchip :size="12" color="#06b6d4" />
            <span>生成引擎</span>
          </label>
          <ModelRow
            :use-model="model.useModel"
            :model-key="model.model"
            :enabled="props.modelEnabled"
            :options="props.models"
            @update:use-model="(value: boolean) => (model.useModel = value)"
            @update:model-key="(value: string) => (model.model = value)"
          />
        </div>

        <!-- 增值项 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <Quote :size="12" color="#f59e0b" />
            <span>增值保障</span>
          </label>
          <button class="thesis-toggle-row" type="button" @click="model.referenceEnabled = !model.referenceEnabled">
            <span class="thesis-toggle-row__text">真实文献引用</span>
            <span class="thesis-switch" :class="{ 'is-on': model.referenceEnabled }" />
          </button>
          <button
            class="thesis-toggle-row"
            type="button"
            @click="model.attachmentsEnabled = !model.attachmentsEnabled"
          >
            <span class="thesis-toggle-row__text">开题 + 答辩提纲</span>
            <span class="thesis-switch" :class="{ 'is-on': model.attachmentsEnabled }" />
          </button>
          <button class="thesis-toggle-row" type="button" @click="model.dataModelEnabled = !model.dataModelEnabled">
            <span class="thesis-toggle-row__text">数据模型与代码</span>
            <span class="thesis-switch" :class="{ 'is-on': model.dataModelEnabled }" />
          </button>
        </div>

        <!-- 文本类型 -->
        <div class="thesis-field">
          <label class="thesis-label">
            <BookOpen :size="12" color="#f97316" />
            <span>文本类型</span>
          </label>
          <div class="thesis-select">
            <select v-model="model.paperType">
              <option v-for="item in props.catalog?.paperTypes ?? []" :key="item.label" :value="item.label">
                {{ item.label }}
              </option>
            </select>
            <ChevronDown :size="14" class="thesis-select__chevron" />
          </div>
        </div>
      </template>
    </div>

    <div class="thesis-form__foot">
      <button
        class="thesis-cta"
        type="button"
        :disabled="!canGenerate || generating"
        @click="emit('generate')"
      >
        <Loader2 v-if="generating" :size="15" class="spin" />
        <Sparkles v-else :size="15" />
        立即生成大纲
      </button>
      <p class="thesis-form__hint">大纲阶段免费 · 不限次数</p>
    </div>
  </aside>
</template>

<style scoped>
.thesis-skeleton {
  height: 38px;
  border-radius: 10px;
  background: #f1f5f9;
  animation: thesis-pulse 1.4s ease-in-out infinite;
}

@keyframes thesis-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}

.spin {
  animation: thesis-spin 0.9s linear infinite;
}

@keyframes thesis-spin {
  to { transform: rotate(360deg); }
}
</style>
