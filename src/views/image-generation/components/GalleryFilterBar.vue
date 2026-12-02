<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'

export type TimeFilter = 'all' | 'today' | '7d' | '30d'

const props = defineProps<{
  filter: TimeFilter
  batchMode: boolean
  selectedCount: number
}>()

const emit = defineEmits<{
  'update:filter': [value: TimeFilter]
  toggleBatch: []
  batchAction: []
}>()

const menuOpen = ref(false)

const options: Array<{ value: TimeFilter; label: string }> = [
  { value: 'all', label: '全部时间' },
  { value: 'today', label: '今天' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
]

function choose(value: TimeFilter) {
  emit('update:filter', value)
  menuOpen.value = false
}

function closeMenu() {
  menuOpen.value = false
}

onMounted(() => document.addEventListener('click', closeMenu))
onBeforeUnmount(() => document.removeEventListener('click', closeMenu))
</script>

<template>
  <div class="filter-bar">
    <div class="filter-left">
      <div class="btn-dropdown-filter" @click.stop="menuOpen = !menuOpen">
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
          <line x1="16" y1="2" x2="16" y2="6"></line>
          <line x1="8" y1="2" x2="8" y2="6"></line>
          <line x1="3" y1="10" x2="21" y2="10"></line>
        </svg>
        {{ options.find((item) => item.value === props.filter)?.label }}
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
      </div>
      <div v-if="menuOpen" class="param-menu filter-menu" @click.stop>
        <button
          v-for="item in options"
          :key="item.value"
          class="param-menu-item"
          :class="{ active: item.value === filter }"
          type="button"
          @click="choose(item.value)"
        >
          {{ item.label }}
        </button>
      </div>
      <span class="btn-batch-action" @click="emit('batchAction')">
        {{ batchMode ? `删除已选(${selectedCount})` : '批量操作' }}
      </span>
    </div>
    <button class="btn-batch-btn" @click="emit('toggleBatch')">
      {{ batchMode ? '取消' : '批量' }}
    </button>
  </div>
</template>
