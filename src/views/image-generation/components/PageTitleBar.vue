<script setup lang="ts">
import { Images, Sparkles } from 'lucide-vue-next'

type WorkbenchView = 'create' | 'gallery'

defineProps<{
  view: WorkbenchView
  galleryCount?: number
}>()

const emit = defineEmits<{
  'update:view': [view: WorkbenchView]
}>()
</script>

<template>
  <div class="title-row">
    <div class="title-left">
      <h1 class="page-title">Aurora AI 智能生图</h1>
    </div>

    <div class="title-actions">
      <span class="retention-hint">图片保留 7 天，请及时下载保存</span>
      <div class="view-switch" role="tablist" aria-label="图片生成页面切换">
        <button
          class="view-switch__item"
          :class="{ 'is-active': view === 'create' }"
          type="button"
          role="tab"
          :aria-selected="view === 'create'"
          @click="emit('update:view', 'create')"
        >
          <Sparkles :size="14" aria-hidden="true" />
          <span>开始创作</span>
        </button>
        <button
          class="view-switch__item"
          :class="{ 'is-active': view === 'gallery' }"
          type="button"
          role="tab"
          :aria-selected="view === 'gallery'"
          :disabled="!galleryCount"
          @click="emit('update:view', 'gallery')"
        >
          <Images :size="14" aria-hidden="true" />
          <span>我的作品</span>
          <span v-if="galleryCount" class="view-switch__count">
            {{ galleryCount > 99 ? '99+' : galleryCount }}
          </span>
        </button>
      </div>
    </div>
  </div>
</template>
