<script setup lang="ts">
/**
 * 「免费工具」子页面。
 *
 * 工具站点以静态资源形式托管在 `public/free-tools/`（Nuxt 静态产物，
 * hash 路由 + `/free-tools/` 资源前缀），这里用 iframe 直接嵌入，
 * 使其与前台项目的运行时互不干扰。
 */
const TOOLS_URL = '/free-tools/index.html'
</script>

<template>
  <div class="free-tools">
    <h1 class="sr-only">Aurora AI 免费在线工具</h1>
    <iframe
      class="free-tools__frame"
      :src="TOOLS_URL"
      title="免费工具"
      allow="display-capture; fullscreen"
      loading="eager"
    ></iframe>
  </div>
</template>

<style scoped>
.free-tools {
  width: 100%;
  height: 100%;
  min-height: 0;
  background: #f5f6f8;
}

.free-tools__frame {
  display: block;
  width: 100%;
  height: 100%;
  border: 0;
}
</style>
