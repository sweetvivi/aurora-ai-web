<script setup lang="ts">
/**
 * 页面底层的粒子背景
 * ==================
 *
 * 引擎在 `./particles/particleEngine.ts`（WebGL2，无第三方依赖，移植自 React Bits，MIT）。
 * 这里只做三件事：挂载、把 props 交给引擎、卸载时销毁。
 *
 * 用法：放在页面**根节点内的第一个子元素**，父级需要 `position: relative` 与
 * `isolation: isolate`（见 PaintingView 的 `.draw-studio`）。用 `z-index: -1`
 * 而不是 0，靠 isolation 把负层级关在父级里，这样它压在页面底色之上、所有内容之下，
 * 不会盖住白卡片。
 *
 * 默认参数是「墨尘」预设：浅底墨点、极慢上浮、无连线，走的是「页面在呼吸」而不是
 * 「页面在表演」。要换风格直接传 props（见 ParticleProps）。
 */
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { createParticles, type ParticleProps } from './particles/particleEngine'

const props = withDefaults(defineProps<ParticleProps>(), {
  particleColors: () => ['#0f766e', '#475569', '#94a3b8'],
  // 画布大部分被白卡片盖住，粒子只在留白处露出；数量加密 + 铺开范围收窄，
  // 是为了把可见留白里的密度顶上来（参数在 demo 全敞开背景下调的，直接搬会偏稀）
  particleCount: 420,
  particleSpread: 6.5,
  speed: 0.05,
  particleBaseSize: 60,
  sizeRandomness: 0.9,
  cameraDistance: 24,
  glow: 0.25,
  twinkle: 0.25,
  drift: 'up',
  driftSpeed: 0.5,
  moveParticlesOnHover: true,
  hoverEffect: 'parallax',
  particleHoverFactor: 1.6,
  clickBurst: false,
  intro: true,
  lightMode: true,
  opacity: 0.8,
})

const host = ref<HTMLDivElement | null>(null)
let destroy: (() => void) | null = null

onMounted(() => {
  if (!host.value) return
  // 传 props 本身而不是快照：引擎每帧读一次，页面里 WATCH 到的参数变化会即时生效
  destroy = createParticles(host.value, () => props)
})

onBeforeUnmount(() => {
  destroy?.()
  destroy = null
})
</script>

<template>
  <div class="particle-background" aria-hidden="true">
    <div ref="host" class="particle-background__host"></div>
  </div>
</template>

<style scoped>
.particle-background {
  position: absolute;
  inset: 0;
  z-index: -1;
  overflow: hidden;
  /* 背景层不该拦住任何操作；鼠标视差是引擎自己监听 window 实现的 */
  pointer-events: none;
}

.particle-background__host {
  position: relative;
  width: 100%;
  height: 100%;
}

.particle-background__host :deep(canvas) {
  display: block;
  width: 100%;
  height: 100%;
}
</style>
