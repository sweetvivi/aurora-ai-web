<script setup lang="ts">
/**
 * 左侧分类导航（超级智能体栏目）
 * 设计稿里是「全部 + 11 个分类」，每项右侧带计数；当前项为绿色实底。
 */
import type { AgentCategory } from '../data'

defineProps<{
  categories: AgentCategory[]
  active: string
}>()

const emit = defineEmits<{
  select: [key: string]
}>()
</script>

<template>
  <div
    class="w-64 bg-white rounded-xl border border-gray-100 p-2 space-y-0.5 flex-shrink-0 shadow-xs"
  >
    <a
      v-for="item in categories"
      :key="item.key"
      href="javascript:;"
      class="flex items-center justify-between px-3.5 py-2.5 rounded-lg text-sm transition"
      :class="
        item.key === active
          ? 'bg-[#00b96b] text-white font-medium shadow-xs'
          : 'text-gray-600 hover:bg-gray-50'
      "
      @click.prevent="emit('select', item.key)"
    >
      <div class="flex items-center space-x-2.5">
        <i v-if="item.icon" :class="[item.icon, 'text-emerald-600 text-base']"></i>
        <span>{{ item.name }}</span>
      </div>
      <span
        v-if="item.count !== undefined"
        :class="item.key === active ? 'text-sm font-semibold' : 'text-gray-400 text-xs'"
      >
        {{ item.count }}
      </span>
    </a>
  </div>
</template>
