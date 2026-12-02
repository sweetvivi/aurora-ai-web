<script setup lang="ts">
/**
 * 高级设置：模型 / 清晰度 / 存储时长
 *
 * 对应 ai1foo 修图面板底部的「参数微调」弹层。
 */
import { computed } from 'vue'
import { type PhotoModel } from '@/api/smartEditing'

const props = defineProps<{
  models: PhotoModel[]
  modelKey: string
  dpiVal: string
}>()

const emit = defineEmits<{
  (e: 'update:modelKey', value: string): void
  (e: 'update:dpiVal', value: string): void
  (e: 'close'): void
}>()

const model = computed(() => props.models.find((item) => item.key === props.modelKey))
const dpiOptions = computed(() => model.value?.draw.dpi ?? [])

function pickModel(key: string) {
  emit('update:modelKey', key)
  const next = props.models.find((item) => item.key === key)
  const first = next?.draw.dpi[0]
  if (first) emit('update:dpiVal', first.val)
  else emit('update:dpiVal', '')
  // 选中后自动收起面板
  emit('close')
}

function pickDpi(val: string) {
  emit('update:dpiVal', val)
  // 选中后自动收起面板
  emit('close')
}
</script>

<template>
  <div class="adv-panel">
    <header class="adv-panel__head">
      <span>参数微调</span>
      <button type="button" class="adv-panel__close" @click="emit('close')">×</button>
    </header>

    <section class="adv-section">
      <h4>修图模型</h4>
      <div class="adv-models">
        <p v-if="!models.length" class="adv-models__empty">
          模型目录未加载，本次生成将使用站点默认模型
        </p>
        <button
          v-for="item in models"
          :key="item.key"
          type="button"
          class="adv-model"
          :class="{ 'is-active': item.key === modelKey }"
          @click="pickModel(item.key)"
        >
          <span class="adv-model__name">{{ item.name }}</span>
          <span class="adv-model__meta">{{ item.company }}</span>
        </button>
      </div>
    </section>

    <section v-if="dpiOptions.length" class="adv-section">
      <h4>清晰度</h4>
      <div class="adv-chips">
        <button
          v-for="option in dpiOptions"
          :key="option.val"
          type="button"
          class="adv-chip"
          :class="{ 'is-active': option.val === dpiVal }"
          @click="pickDpi(option.val)"
        >
          {{ option.key }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.adv-panel {
  position: absolute;
  right: 12px;
  bottom: 12px;
  z-index: 40;
  width: 300px;
  max-height: 70vh;
  overflow-y: auto;
  border: 1px solid var(--se-field-line);
  border-radius: 10px;
  background: var(--se-raise);
  color: var(--se-ink);
  box-shadow: 0 18px 40px rgba(0, 0, 0, 0.5);
  /* 面板贴在输入区右下角，展开方向从这里长出来（进出场动画在父级 adv-pop 里） */
  transform-origin: bottom right;
  scrollbar-width: thin;
  scrollbar-color: var(--smart-scrollbar-thumb, var(--se-scroll-thumb)) transparent;
}
.adv-panel::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}
.adv-panel::-webkit-scrollbar-track,
.adv-panel::-webkit-scrollbar-corner {
  background: transparent;
}
.adv-panel::-webkit-scrollbar-thumb {
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--smart-scrollbar-thumb, var(--se-scroll-thumb));
  background-clip: padding-box;
}
.adv-panel::-webkit-scrollbar-thumb:hover {
  background: var(--smart-scrollbar-thumb-hover, var(--se-scroll-thumb-hover));
  background-clip: padding-box;
}
.adv-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--se-field-line-weak);
  font-size: 13px;
  font-weight: 600;
}
.adv-panel__close {
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: var(--se-ink-3);
  font-size: 16px;
  cursor: pointer;
}
.adv-section {
  padding: 10px 12px;
  border-bottom: 1px solid var(--se-field-line-weak);
}
.adv-section h4 {
  margin: 0 0 8px;
  color: var(--se-ink-3);
  font-size: 11.5px;
  font-weight: 500;
}
.adv-models {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.adv-models__empty {
  margin: 0;
  color: var(--se-ink-4);
  font-size: 11.5px;
  line-height: 1.5;
}
.adv-model {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: 1px solid var(--se-field-line);
  border-radius: 7px;
  background: transparent;
  color: var(--se-ink-2);
  text-align: left;
  cursor: pointer;
}
.adv-model.is-active {
  border-color: var(--se-accent);
  background: var(--se-accent-soft);
}
.adv-model__name {
  font-size: 12.5px;
  font-weight: 600;
}
.adv-model__meta {
  color: var(--se-ink-4);
  font-size: 10.5px;
  white-space: nowrap;
}
.adv-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.adv-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border: 1px solid var(--se-field-line);
  border-radius: 999px;
  background: transparent;
  color: var(--se-ink-2);
  font-size: 11.5px;
  cursor: pointer;
}
.adv-chip.is-active {
  border-color: var(--se-accent);
  background: var(--se-accent-soft);
  color: var(--se-accent-ink);
}
</style>
