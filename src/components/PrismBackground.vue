<script setup lang="ts">
/**
 * 棱镜光束背景
 * ============
 *
 * 引擎在 `./prism/prism.ts`（WebGL2 光线步进，无第三方依赖，移植自 React Bits，MIT）。
 * 这里只做三件事：挂载、把 props 交给引擎、卸载时销毁。
 *
 * 用法与 ParticleBackground / GhostFibersBackground 一致：放在容器**第一个子元素**，
 * 父级需要 `position: relative` 与 `isolation: isolate`（用 `z-index: -1` 压在底色之上、
 * 内容之下）。浅色页面记得开 `light-mode`，否则加色发光在白底上会被吃掉。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createPrism, type PrismProps } from './prism/prism'

// type-only defineProps 下 Boolean prop 不传会是 false（不是 undefined），
// 引擎里 `?? true` 的兜底永远轮不到，所以默认 true 的布尔项必须在这里补。
const props = withDefaults(defineProps<PrismProps>(), {
  animationType: 'rotate',
  glow: 1,
  scale: 3.6,
  height: 3.5,
  baseWidth: 5.5,
  hueShift: 0,
  colorFrequency: 1,
  colors: () => [],
  saturation: 1.5,
  timeScale: 0.5,
  interactive: true,
  hoverStrength: 2,
  inertia: 0.05,
  intro: true,
  resolution: 0.5,
  noise: 0,
  lightMode: false,
})

const host = ref<HTMLDivElement | null>(null)
let destroy: (() => void) | null = null

onMounted(() => {
  if (!host.value) return
  // 传 props 本身而不是快照：引擎每帧读一次，参数变了下一帧就生效
  destroy = createPrism(host.value, () => props)
})

onBeforeUnmount(() => {
  destroy?.()
  destroy = null
})
</script>

<template>
  <div class="prism-background" aria-hidden="true">
    <div ref="host" class="prism-background__host"></div>
  </div>
</template>

<style scoped>
.prism-background {
  position: absolute;
  inset: 0;
  z-index: -1;
  overflow: hidden;
  /* 纯装饰层：不能挡住下面的点击；鼠标跟随是引擎自己监听 window 实现的 */
  pointer-events: none;
}

.prism-background__host {
  position: relative;
  width: 100%;
  height: 100%;
}

.prism-background__host :deep(canvas) {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
</style>
