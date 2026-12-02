<script setup lang="ts">
import { computed, type Component } from 'vue'
import { CircleCheck, Loader2, Search, Trash2, TriangleAlert } from 'lucide-vue-next'
import VideoWorkCard from './VideoWorkCard.vue'
import { type GalleryCounts, type GalleryFilter, type VideoCardItem } from '../types'

const props = defineProps<{
  items: VideoCardItem[]
  counts: GalleryCounts
  filter: GalleryFilter
  keyword: string
}>()

const emit = defineEmits<{
  'update:filter': [value: GalleryFilter]
  'update:keyword': [value: string]
  clearFailed: []
  copy: [item: VideoCardItem]
  retry: [item: VideoCardItem]
  cancel: [item: VideoCardItem]
  remove: [item: VideoCardItem]
  preview: [item: VideoCardItem, url: string]
  detail: [item: VideoCardItem]
}>()

const tabs = computed(() => [
  { key: 'all' as const, label: '全部作品' },
  {
    key: 'succeeded' as const,
    label: '已完成',
    icon: CircleCheck as Component,
    iconClass: 'text-emerald',
    spinning: false,
  },
  {
    key: 'busy' as const,
    label: '生成中',
    // 只有真正有排队/生成任务时才转圈，否则静止图标
    icon: Loader2 as Component,
    iconClass: props.counts.busy > 0 ? 'text-purple' : undefined,
    spinning: props.counts.busy > 0,
  },
  {
    key: 'failed' as const,
    label: '生成失败/回收站',
    icon: TriangleAlert as Component,
    iconClass: 'text-rose',
    spinning: false,
  },
])

const emptyHint = computed(() => {
  if (props.keyword.trim()) {
    return { title: '没有匹配的作品', desc: '换个关键词试试，或清空搜索框' }
  }
  if (props.counts.all > 0 && props.filter !== 'all') {
    return { title: '这个分类是空的', desc: '切回「全部作品」看看其它记录' }
  }
  return { title: '还没有作品', desc: '在左侧写好提示词，第一段视频会出现在这里' }
})
</script>

<template>
  <main class="gallery-area">
    <div class="gallery-toolbar">
      <div class="filter-tabs" role="tablist">
        <button
          v-for="tab in tabs"
          :key="tab.key"
          type="button"
          role="tab"
          class="filter-tab"
          :class="{ active: filter === tab.key }"
          @click="emit('update:filter', tab.key)"
        >
          <component
            :is="tab.icon"
            v-if="tab.icon"
            class="filter-tab-icon"
            :class="[tab.iconClass, { 'is-spinning': tab.spinning }]"
            :size="12"
            :stroke-width="2.25"
            aria-hidden="true"
          />
          {{ tab.label }}
          <span class="count">{{ counts[tab.key] }}</span>
        </button>
      </div>

      <div class="gallery-tools">
        <div class="video-search">
          <Search class="video-search-icon" :size="12" :stroke-width="2.25" aria-hidden="true" />
          <input
            :value="keyword"
            type="text"
            placeholder="搜索提示词或模型..."
            @input="emit('update:keyword', ($event.target as HTMLInputElement).value)"
          />
        </div>
        <button
          v-if="counts.failed > 0"
          type="button"
          class="clear-failed"
          @click="emit('clearFailed')"
        >
          <Trash2 :size="12" :stroke-width="2.25" aria-hidden="true" />
          <span>清理失败记录</span>
        </button>
      </div>
    </div>

    <div class="gallery-scroll">
      <div class="gallery-grid">
        <VideoWorkCard
          v-for="item in items"
          :key="item.key"
          :item="item"
          @copy="emit('copy', $event)"
          @retry="emit('retry', $event)"
          @cancel="emit('cancel', $event)"
          @remove="emit('remove', $event)"
          @preview="(card, url) => emit('preview', card, url)"
          @detail="emit('detail', $event)"
        />

        <div v-if="!items.length" class="gallery-empty">
          <strong>{{ emptyHint.title }}</strong>
          <span>{{ emptyHint.desc }}</span>
        </div>
      </div>
    </div>
  </main>
</template>

<style scoped>
.text-emerald {
  color: #34d399;
}
.text-purple {
  color: #c084fc;
}
.text-rose {
  color: #fb7185;
}
</style>
