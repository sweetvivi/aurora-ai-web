<script setup lang="ts">
/**
 * 幽灵光纤背景
 * ============
 *
 * 引擎在 `./fibers/ghostFibers.ts`（WebGL2，无第三方依赖，移植自 React Bits，MIT）。
 * 这里只做三件事：挂载、把 props 交给引擎、卸载时销毁。
 *
 * 用法：放在页面根节点内，父级需要 `position: relative`（本组件自己 absolute inset:0）。
 * 浅色页面记得开 `lightMode`——dark 模式的加色发光在白底上会被吃掉。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createGhostFibers, type GhostFiberProps } from './fibers/ghostFibers'

// 注意：type-only defineProps 下，Vue 会把未传的 Boolean prop 变成 false（不是 undefined），
// 引擎里 `?? true` 的兜底永远轮不到，所以默认 true 的布尔项必须在这里显式补默认值。
const props = withDefaults(defineProps<GhostFiberProps>(), {
  mouseInteraction: true,
  pulseOnClick: true,
  intro: true,
})

const host = ref<HTMLDivElement | null>(null)
let destroy: (() => void) | null = null

onMounted(() => {
  if (!host.value) return
  // 传 props 本身而不是快照：引擎每帧读一次，参数变了下一帧就生效
  destroy = createGhostFibers(host.value, () => props)
})

onBeforeUnmount(() => {
  destroy?.()
  destroy = null
})
</script>

<template>
  <div class="ghost-fibers" aria-hidden="true">
    <div ref="host" class="ghost-fibers__host"></div>
  </div>
</template>

<style scoped>
.ghost-fibers {
  position: absolute;
  inset: 0;
  overflow: hidden;
  /* 纯装饰层：不能挡住登录表单的点击 */
  pointer-events: none;
}

.ghost-fibers__host {
  position: relative;
  width: 100%;
  height: 100%;
}

.ghost-fibers__host :deep(canvas) {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}
</style>
