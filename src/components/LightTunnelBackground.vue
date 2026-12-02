<script setup lang="ts">
/**
 * 光隧道背景
 * ==========
 *
 * 引擎在 `./tunnel/lightTunnel.ts`（WebGL2 单 pass fragment shader，零依赖，移植自 React Bits，MIT）。
 * 这里只做：挂载、把 props 交给引擎、卸载时销毁。
 *
 * 用法与 ParticleBackground / GhostFibersBackground 一致：父级 `position: relative`。
 * 浅色页面记得开 `lightMode`，否则加色光会白底吃掉。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createLightTunnel, type LightTunnelProps } from './tunnel/lightTunnel'

// 注意：type-only defineProps 下，Vue 会把未传的 Boolean prop 变成 false（不是 undefined），
// 引擎里 `?? true` 的兜底永远轮不到，所以默认 true 的布尔项必须在这里显式补默认值。
const props = withDefaults(defineProps<LightTunnelProps>(), {
  colorVariance: true,
  mouseInteraction: true,
  clickSurge: true,
  intro: true,
})

const host = ref<HTMLDivElement | null>(null)
let destroy: (() => void) | null = null

onMounted(() => {
  if (!host.value) return
  destroy = createLightTunnel(host.value, () => props)
})

onBeforeUnmount(() => {
  destroy?.()
  destroy = null
})
</script>

<template>
  <div class="light-tunnel" aria-hidden="true">
    <div ref="host" class="light-tunnel__host"></div>
  </div>
</template>

<style scoped>
.light-tunnel {
  position: absolute;
  inset: 0;
  overflow: hidden;
  /* 纯装饰层：不能挡住注册表单的点击 */
  pointer-events: none;
}

.light-tunnel__host {
  position: relative;
  width: 100%;
  height: 100%;
}

.light-tunnel__host :deep(canvas) {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
</style>
