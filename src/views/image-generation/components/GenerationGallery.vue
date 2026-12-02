<script setup lang="ts">
import GenerationWorkCard from './GenerationWorkCard.vue'
import type { GenerationCardItem } from '../types'

defineProps<{
  items: GenerationCardItem[]
  selectedKeys: string[]
  batchMode: boolean
  loading: boolean
  timelineTitle: string
  /**
   * 本次生成中的张数：在网格最前面铺同样数量的占位卡。
   *
   * 之前生成中只有顶部一条横幅，用户视线在网格里时看不到"我那几张在哪"；
   * 铺占位卡之后，出图就是原地替换，而不是列表顶部「凭空多出来几张」。
   */
  pendingCount: number
}>()

const emit = defineEmits<{
  toggle: [item: GenerationCardItem]
  copy: [item: GenerationCardItem]
  download: [item: GenerationCardItem]
  regenerate: [item: GenerationCardItem]
  remove: [item: GenerationCardItem]
  preview: [item: GenerationCardItem]
}>()
</script>

<template>
  <div class="timeline-title">{{ timelineTitle }}</div>
  <div class="cards-grid anim-stagger">
    <!-- 生成中的占位卡：结构与真卡一致，出图时原地替换，不会让整行重排 -->
    <div
      v-for="n in pendingCount"
      :key="`pending-${n}`"
      class="work-card work-card--pending"
      aria-hidden="true"
    >
      <div class="card-preview">
        <div class="card-preview-placeholder card-preview-placeholder--pending">
          <span class="pending-sheen"></span>
        </div>
      </div>
      <div class="card-body">
        <div class="card-status-row">
          <span class="status-text status-text--pending">
            AI 正在绘制
            <span class="pending-dots"><i></i><i></i><i></i></span>
          </span>
        </div>
        <div class="prompt-text-box">
          <span class="prompt-content">即将完成，请稍候</span>
        </div>
      </div>
    </div>
    <GenerationWorkCard
      v-for="item in items"
      :key="item.key"
      :item="item"
      :selectable="batchMode"
      :selected="selectedKeys.includes(item.key)"
      @toggle="emit('toggle', $event)"
      @copy="emit('copy', $event)"
      @download="emit('download', $event)"
      @regenerate="emit('regenerate', $event)"
      @remove="emit('remove', $event)"
      @preview="emit('preview', $event)"
    />
  </div>
</template>
