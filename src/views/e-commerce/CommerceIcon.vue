<script setup lang="ts">
/**
 * 工具图标
 * --------
 * 三种形态按优先级回落：自定义图片 → remixicon 类名（`ri-*`）→ 单字。
 *
 * 只负责「里面放什么」，容器的尺寸 / 圆角 / 背景色由调用方用 class 与 style 决定
 * （侧栏是 20px、标题栏是 28px、卡片是 36px，各不相同）。
 */
withDefaults(
  defineProps<{
    glyph?: string | null
    iconUrl?: string | null
    /** 图片填充方式：cover 铺满裁切，contain 完整显示 */
    fit?: 'cover' | 'contain'
  }>(),
  { fit: 'cover' },
)
</script>

<template>
  <img
    v-if="iconUrl"
    :src="iconUrl"
    alt=""
    class="h-full w-full rounded-[inherit]"
    :class="fit === 'cover' ? 'object-cover' : 'object-contain'"
  />
  <i v-else-if="glyph && glyph.startsWith('ri-')" :class="glyph" />
  <template v-else>{{ glyph }}</template>
</template>
