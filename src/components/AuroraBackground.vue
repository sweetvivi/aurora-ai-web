<script setup lang="ts">
/**
 * Aurora背景（Aurora Background）
 * ============================
 *
 * 移植自 Aceternity UI 的 `<AuroraBackground />`（MIT）。原版是 React + Tailwind + motion，
 * 这里换成 Vue + scoped CSS：**效果本体是纯 CSS 的**（几条 repeating-linear-gradient 叠在一起，
 * 靠 `invert` + `mix-blend-mode: difference` 让白色的遮罩条纹"挖"出Aurora的带状分布），
 * 所以 motion 一个都不需要，只有 `after:` 伪元素的 background-position 在跑 60 秒循环。
 *
 * 与源实现的对应关系（Tailwind → CSS）：
 * - `-inset-[10px]`      → `inset: -10px`（多出 10px 给模糊后的边缘，否则四边会看到硬边）
 * - `blur-[10px] invert` → `filter: blur(10px) invert(100%)`
 * - `dark:invert-0`      → 深色下去掉 invert（`.is-dark` 那条）
 * - `after:animate-aurora` → `@keyframes aurora`，60s linear infinite，位移 50% → 350%
 * - `[mask-image:...]`   → `showRadialGradient` 为真时套一层椭圆遮罩，让右上角渐隐
 *
 * 用法：放在需要背景的容器里（容器要有 `position: relative`），组件自己是
 * `position: absolute; inset: 0; z-index: -1`，不拦点击、不参与布局。
 * **父级必须是层叠上下文**（本例给 `.main` 加了 `isolation: isolate`）：否则负 z-index
 * 会沉到父级背景色之下，整层看不见。
 */
withDefaults(
  defineProps<{
    /** 右上角椭圆渐隐遮罩，关掉是满屏Aurora */
    showRadialGradient?: boolean
    /** 浅色页面：保留源实现的白色遮罩 + invert。深色页面传 false 或省略 */
    lightMode?: boolean
    /**
     * 整层不透明度，1 = 源实现原样。
     * 源实现只有一个 0.5 的硬编码值，页面「太抢眼」时在它之上再压一档；
     * 不直接改 `.aurora__glow` 的 0.5，是为了让传 1 时仍然和源头完全一致。
     */
    opacity?: number
  }>(),
  {
    showRadialGradient: true,
    // type-only defineProps 下 Boolean prop 不传会是 false（不是 undefined），
    // 所以默认值必须写在这里，和 GhostFibers / LightTunnel 的写法一致。
    lightMode: false,
    opacity: 1,
  },
)
</script>

<template>
  <div class="aurora" :style="{ opacity }" aria-hidden="true">
    <div class="aurora__curtain">
      <div
        class="aurora__glow"
        :class="{ 'is-masked': showRadialGradient, 'is-dark': !lightMode }"
      />
    </div>
  </div>
</template>

<style scoped>
.aurora {
  --aurora: repeating-linear-gradient(
    100deg,
    #3b82f6 10%,
    #a5b4fc 15%,
    #93c5fd 20%,
    #ddd6fe 25%,
    #60a5fa 30%
  );
  --dark-gradient: repeating-linear-gradient(
    100deg,
    #000 0%,
    #000 7%,
    transparent 10%,
    transparent 12%,
    #000 16%
  );
  --white-gradient: repeating-linear-gradient(
    100deg,
    #fff 0%,
    #fff 7%,
    transparent 10%,
    transparent 12%,
    #fff 16%
  );

  position: absolute;
  inset: 0;
  z-index: -1;
  overflow: hidden;
  pointer-events: none;
}

.aurora__curtain {
  position: absolute;
  inset: 0;
  overflow: hidden;
}

.aurora__glow {
  position: absolute;
  inset: -10px;
  /* 半透明 + 模糊 + 反相：源的观感全靠这三个叠在一起，少一个就变成"彩虹条纹" */
  opacity: 0.5;
  filter: blur(10px) invert(100%);
  background-image: var(--white-gradient), var(--aurora);
  background-size: 300%, 200%;
  background-position: 50% 50%, 50% 50%;
  will-change: transform;
}

/*
 * 第二条同样式的图层，用 difference 混合去"削"出边缘。
 * 它自己带 60s 的位移，所以Aurora看起来是缓慢流动的；上层不动、下层动，
 * 两者错位才产生那种丝状的明暗过渡。
 */
.aurora__glow::after {
  content: '';
  position: absolute;
  inset: 0;
  background-image: var(--white-gradient), var(--aurora);
  background-size: 200%, 100%;
  background-attachment: fixed;
  mix-blend-mode: difference;
  animation: aurora 60s linear infinite;
}

.aurora__glow.is-masked {
  -webkit-mask-image: radial-gradient(ellipse at 100% 0%, black 10%, transparent 70%);
  mask-image: radial-gradient(ellipse at 100% 0%, black 10%, transparent 70%);
}

/* 深色页面：遮罩从白换成黑，并取消反相（源实现的 dark: 分支） */
.aurora__glow.is-dark {
  background-image: var(--dark-gradient), var(--aurora);
  filter: blur(10px);
}

.aurora__glow.is-dark::after {
  background-image: var(--dark-gradient), var(--aurora);
}

@keyframes aurora {
  from {
    background-position:
      50% 50%,
      50% 50%;
  }
  to {
    background-position:
      350% 50%,
      350% 50%;
  }
}

/* 源实现没有处理减速动效，但整层是纯装饰：关掉位移不影响任何信息 */
@media (prefers-reduced-motion: reduce) {
  .aurora__glow::after {
    animation: none;
  }
}
</style>
