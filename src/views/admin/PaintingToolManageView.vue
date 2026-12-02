<script setup lang="ts">
/**
 * 绘画工具管理（`/admin/painting-tools`）
 *
 * 只做一件事：把 `CommerceManageView` 固定到 painting 场景。
 *
 * 为什么不复制一份页面：两套的字段、校验、上传、schema 编辑、使用指南**完全一样**，
 * 差别只有「管哪一段数据」。复制一份等于以后每加一个字段都要改两处，迟早只改一处。
 *
 * 为什么用独立组件而不是让路由直接指向 `CommerceManageView`：两个页面是不同组件类型，
 * 路由切换时 Vue 一定销毁重建，不会出现「切过去列表还是上一套数据」。同组件复用的话
 * `onMounted` 不再触发，还得额外写 watch 兜。
 *
 * 场景值仍然从路由传进来（不写死）：路由表是唯一真相，单测能直接锁。
 */
import CommerceManageView from './CommerceManageView.vue'

withDefaults(
  defineProps<{
    fixedScene?: 'commerce' | 'painting'
  }>(),
  { fixedScene: 'painting' },
)
</script>

<template>
  <CommerceManageView :fixed-scene="fixedScene" />
</template>
