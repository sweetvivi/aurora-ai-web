<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { setCanvasFrameSlot } from './canvasFrameSlot'

/**
 * AI 画布（路由 `/canvas`）
 * ========================
 *
 * 新版画布子站（`D:\workspace\web-app\twitcanva`，构建产物在 `public/twitcanva/`）由
 * `components/layout/CanvasFrameHost.vue` 以常驻 iframe 的方式承载，本页只负责
 * **留出位置**：渲染一个撑满内容区的空占位，挂载时注册给宿主，宿主按它的
 * `getBoundingClientRect()` 把 iframe 覆盖上去。
 *
 * 为什么不在这一页直接放 iframe：这里一卸载，iframe 就被浏览器销毁，画布里
 * 正在跑的视频任务（提交拿 taskId + 分钟级轮询）会直接断掉，切回来只剩一个
 * 「上次生成未完成」的节点。iframe 必须活在路由之外。
 *
 * 登录态、余额不足提示等跨窗口消息也由宿主统一处理，这里不再关心。
 * 旧版画布页见 `/canvas/old`（name `AiCanvasOld`），仍是普通路由页。
 */
const slot = ref<HTMLElement | null>(null)

onMounted(() => {
  setCanvasFrameSlot(slot.value)
})

onBeforeUnmount(() => {
  setCanvasFrameSlot(null)
})
</script>

<template>
  <div ref="slot" class="twitcanva-slot" aria-hidden="true"></div>
</template>

<style scoped>
/*
 * 与原先 iframe 尺寸一致：铺满 `.tools-main` 的内容区。宿主把 iframe 覆盖到
 * 这块矩形上，所以这里只需要撑开布局，不要放任何可见内容。
 */
.twitcanva-slot {
  width: 100%;
  height: 100%;
  min-height: 0;
  background: #050505;
}
</style>
