<script setup lang="ts">
import { computed } from 'vue'
import { ChevronDown, Cpu, Sparkles } from 'lucide-vue-next'
import type { ThesisModelOption } from '@/api/thesis'

/**
 * 生成引擎 + 模型选择
 *
 * 两个引擎对一个用户是同一件事：「怎么得到大纲」。所以做成一行两段：
 * 左边切换引擎（模板 / AI 模型），右边在被选中的引擎下挑具体模型。
 *
 * - 模板：免费、毫秒级、可无限重试。服务端没配 key 时这是唯一选项，此时右边置灰。
 * - AI 模型：真实调用上游，标题由模型产出；上游失败时后端会自动回落模板，
 *   响应里的 mode 会告诉前端实际用了哪个。
 */
const props = defineProps<{
  /** 当前引擎状态 */
  useModel: boolean
  /** 当前选中的模型 key，空串表示默认模型 */
  modelKey: string
  /** 服务端是否配了可用的上游 key */
  enabled: boolean
  /** 可选模型；enabled 为 false 时通常是空数组 */
  options: ThesisModelOption[]
}>()

/**
 * 用两个独立事件而不是 defineModel 的对象绑定：
 * 父级原来绑的是一个 computed 返回的新对象，子组件对对象属性的赋值不会触发
 * 父级 setter，点「AI 模型」看起来毫无反应。拆成字段级事件后，每次点击都是一次明确的意图。
 */
const emit = defineEmits<{
  'update:useModel': [value: boolean]
  'update:modelKey': [value: string]
}>()

/**
 * 按家族分组，和站点「模型对话」的模型面板一致。
 * 平铺 9 个模型看不出谁是谁家的；分组后 DeepSeek / OpenAI / 字节跳动 / MiniMax 一目了然。
 */
const groups = computed(() => {
  const map = new Map<string, { label: string; items: ThesisModelOption[] }>()
  for (const item of props.options) {
    const key = item.familyKey || item.company || 'other'
    const label = item.familyLabel || item.company || '其它'
    if (!map.has(key)) map.set(key, { label, items: [] })
    map.get(key)!.items.push(item)
  }
  return [...map.values()]
})

/** 当前选中模型的标签，显示在下方提示行里 */
const currentTags = computed(() =>
  props.options.find((item) => item.key === props.modelKey)?.tags ?? [],
)
</script>

<template>
  <div class="thesis-engine">
    <div class="thesis-engine__tabs">
      <button
        class="thesis-engine__tab"
        :class="{ 'is-active': !props.useModel }"
        type="button"
        @click="emit('update:useModel', false)"
      >
        <Sparkles :size="11" />
        模板
      </button>
      <button
        class="thesis-engine__tab"
        :class="{ 'is-active': props.useModel }"
        type="button"
        title="真实调用上游模型生成标题"
        @click="emit('update:useModel', true)"
      >
        <Cpu :size="11" />
        AI 模型
      </button>
    </div>

    <div class="thesis-select thesis-engine__select">
      <select
        :value="props.modelKey"
        :disabled="!props.useModel"
        @change="emit('update:modelKey', ($event.target as HTMLSelectElement).value)"
      >
        <!-- 有可选模型时才出现「默认模型」和分组；一个模型都没有就是空列表，
             不拿占位项冒充可选项 -->
        <template v-if="props.options.length">
          <option value="">默认模型</option>
          <optgroup v-for="group in groups" :key="group.label" :label="group.label">
            <option v-for="item in group.items" :key="item.key" :value="item.key">
              {{ item.label }}{{ item.thinking ? ' · 思考' : '' }}
            </option>
          </optgroup>
        </template>
      </select>
      <ChevronDown :size="14" class="thesis-select__chevron" />
    </div>

    <p class="thesis-engine__hint">
      <template v-if="props.useModel && !props.enabled">
        <!-- 有模型但调不到：说清楚是「key 未接入」，不是「没有模型」——
             这两句混用会让人以为后台根本没配模型 -->
        {{ props.options.length ? '全文生成暂不可用：当前将使用模板生成' : '全文生成暂不可用，暂无可选模型' }}
      </template>
      <template v-else-if="props.useModel">
        真实调用模型，标题由模型产出；失败自动回落模板
        <span v-for="tag in currentTags" :key="tag" class="thesis-engine__tag">{{ tag }}</span>
      </template>
      <template v-else>模板生成：免费、毫秒级，可反复重试</template>
    </p>
  </div>
</template>

<style scoped>
.thesis-engine {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.thesis-engine__tabs {
  display: flex;
  gap: 4px;
  border-radius: 8px;
  background: #f1f5f9;
  padding: 3px;
}

.thesis-engine__tab {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  padding: 6px 0;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #64748b;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.thesis-engine__tab:hover {
  color: #334155;
}

.thesis-engine__tab.is-active {
  background: #fff;
  color: #1d4ed8;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.1);
}

.thesis-engine__select select:disabled {
  background: #f8fafc;
  color: #94a3b8;
  cursor: not-allowed;
}

.thesis-engine__hint {
  font-size: 10.5px;
  line-height: 1.5;
  color: #94a3b8;
}

.thesis-engine__tag {
  display: inline-block;
  margin-left: 4px;
  border-radius: 3px;
  background: #eff6ff;
  padding: 0 4px;
  font-size: 9.5px;
  font-weight: 600;
  color: #2563eb;
}
</style>
