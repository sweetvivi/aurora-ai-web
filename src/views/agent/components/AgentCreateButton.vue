<script setup lang="ts">
/**
 * 「创建智能体」按钮（超级智能体栏目）
 * 两处共用同一个按钮：
 * - 「我创建的」Tab 下，工具条右侧替换掉原本的热门搜索；
 * - 「我创建的」列表空态里，跟在「你还没有创建智能体」下面。
 */
withDefaults(
  defineProps<{
    label?: string
    /** sm：工具条内联高度；md：空态里的标准尺寸 */
    size?: 'sm' | 'md'
  }>(),
  { label: '创建智能体', size: 'md' },
)

const emit = defineEmits<{
  click: []
}>()
</script>

<template>
  <button
    type="button"
    class="bg-[#00b96b] hover:bg-emerald-600 active:bg-emerald-700 text-white rounded-lg text-sm font-medium flex items-center space-x-1.5 transition shadow-xs whitespace-nowrap"
    :class="size === 'sm' ? 'px-5 py-2' : 'px-6 py-2.5'"
    @click="emit('click')"
  >
    <i class="ri-add-line text-base font-bold"></i>
    <span>{{ label }}</span>
  </button>
</template>
