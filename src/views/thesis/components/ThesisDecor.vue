<script setup lang="ts">
/**
 * 论文页装饰层
 * ============
 *
 * 纯装饰：铺在 `.thesis-main` 底下的一层纸感底纹 + 柔光 + 手绘线稿符号。
 * `pointer-events: none`、`aria-hidden`，不参与布局、不拦点击、不进无障碍树。
 *
 * 素材版权
 * --------
 * 这里所有图形都是**手写 SVG path**（本仓库原创），没有引用任何第三方图库、
 * 字体文件或 CDN 图片，因此不附带任何使用限制 —— 等同于 CC0，可商用、可再分发。
 * 后续若要换成外部素材，务必先确认许可证（CC0 / MIT / OFL 这类才可用；
 * unDraw、Lucide 可商用但图标本身已有本地包，不必再引图）。
 *
 * 配色沿用页面既有的功能色（与 PaperTypeCard 的 13 组图标同源），
 * 透明度压到 0.1～0.35 —— 装饰一旦抢过正文，就变成噪声了。
 */
</script>

<template>
  <div class="thesis-decor" aria-hidden="true">
    <!-- 稿纸网格：28px 见方，靠 mask 向上浓、向下淡，避免整屏铺满一片格子 -->
    <div class="thesis-decor__grid"></div>

    <!-- 三团柔光：靛蓝（主）、天蓝（右上）、琥珀（左下），给平坦底色一点纵深 -->
    <div class="thesis-decor__glow thesis-decor__glow--indigo"></div>
    <div class="thesis-decor__glow thesis-decor__glow--sky"></div>
    <div class="thesis-decor__glow thesis-decor__glow--amber"></div>

    <!--
      打孔点阵：贴着主区两角的极淡噪点，把「一块白布」变成「一张稿纸」。
      刻意留在最外圈的小边距里 —— 卡片是满宽的，只有这里不会被盖住。
    -->
    <span class="thesis-decor__dots thesis-decor__dots--tl"></span>
    <span class="thesis-decor__dots thesis-decor__dots--br"></span>

    <!--
      手绘符号：书页 / 四角星 / 波浪线。
      必须是**标题块两侧**这块留白 —— 卡片是满宽铺开的，放在主区左右边缘
      （只有 24px）会被卡片整块盖住，等于白写。这里 y 锁定在标题带（约 60–150px）。
    -->
    <svg class="thesis-decor__doodle thesis-decor__doodle--page" viewBox="0 0 48 48" fill="none">
      <path
        d="M11 6h18l8 8v28H11z"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linejoin="round"
      />
      <path d="M29 6v9h8" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
      <path
        d="M17 22h14M17 28h14M17 34h9"
        stroke="currentColor"
        stroke-width="1.4"
        stroke-linecap="round"
      />
    </svg>

    <svg class="thesis-decor__doodle thesis-decor__doodle--spark" viewBox="0 0 40 40" fill="none">
      <path
        d="M20 2c1.6 10.4 7 15.8 16 18-9 2.2-14.4 7.6-16 18-1.6-10.4-7-15.8-16-18 9-2.2 14.4-7.6 16-18z"
        fill="currentColor"
      />
    </svg>

    <svg class="thesis-decor__doodle thesis-decor__doodle--wave" viewBox="0 0 72 20" fill="none">
      <path
        d="M2 12c6-8 12-8 18 0s12 8 18 0 12-8 18 0 12 8 14 4"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
      />
    </svg>
  </div>
</template>

<style scoped>
.thesis-decor {
  position: absolute;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
}

/* ---------------------------- 稿纸网格 ---------------------------- */

.thesis-decor__grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, rgba(100, 116, 139, 0.09) 1px, transparent 1px),
    linear-gradient(to bottom, rgba(100, 116, 139, 0.09) 1px, transparent 1px);
  background-size: 28px 28px;
  background-position: -1px -1px;
  /* 顶部可见、越往下越淡：内容区的格子不该跟表格似的顶到页脚 */
  -webkit-mask-image: linear-gradient(to bottom, #000 0%, rgba(0, 0, 0, 0.45) 55%, transparent 92%);
  mask-image: linear-gradient(to bottom, #000 0%, rgba(0, 0, 0, 0.45) 55%, transparent 92%);
}

/* ---------------------------- 柔光 ---------------------------- */

.thesis-decor__glow {
  position: absolute;
  border-radius: 50%;
  filter: blur(64px);
  will-change: transform;
}

.thesis-decor__glow--indigo {
  top: -220px;
  left: 50%;
  width: 720px;
  height: 420px;
  margin-left: -360px;
  background: rgba(99, 102, 241, 0.16);
  animation: thesis-decor-drift 26s ease-in-out infinite;
}

.thesis-decor__glow--sky {
  top: -120px;
  right: -140px;
  width: 460px;
  height: 320px;
  background: rgba(56, 189, 248, 0.14);
  animation: thesis-decor-drift 32s ease-in-out infinite reverse;
}

.thesis-decor__glow--amber {
  bottom: -160px;
  left: -120px;
  width: 400px;
  height: 300px;
  background: rgba(251, 191, 36, 0.12);
  animation: thesis-decor-drift 38s ease-in-out infinite;
}

/* ---------------------------- 打孔点阵 ---------------------------- */

.thesis-decor__dots {
  position: absolute;
  width: 88px;
  height: 88px;
  background-image: radial-gradient(rgba(148, 163, 184, 0.55) 1.4px, transparent 1.6px);
  background-size: 14px 14px;
  opacity: 0.45;
}

.thesis-decor__dots--tl {
  top: 2px;
  left: 2px;
  width: 58px;
  height: 58px;
  background-size: 12px 12px;
  -webkit-mask-image: radial-gradient(circle at 0 0, #000 10%, transparent 72%);
  mask-image: radial-gradient(circle at 0 0, #000 10%, transparent 72%);
}

/* 第二组跟着符号一起放到标题带右下，避免被满宽的卡片盖住 */
.thesis-decor__dots--br {
  top: 26px;
  right: 2.5%;
  -webkit-mask-image: radial-gradient(circle at 100% 0, #000 10%, transparent 72%);
  mask-image: radial-gradient(circle at 100% 0, #000 10%, transparent 72%);
}

/* ---------------------------- 手绘符号 ---------------------------- */
/*
 * 只放在标题块两侧的留白里 —— 卡片是满宽铺开的，放在主区左右边缘会被整块盖住。
 * 因此这里用百分比横向定位、纵向锁定标题带（60～150px），不随内容高度漂移。
 */

.thesis-decor__doodle {
  position: absolute;
  opacity: 0.3;
  animation: thesis-decor-float 20s ease-in-out infinite;
}

/*
 * 位置由「实测留白」决定：标题块是居中的，两侧各留出一块窄条
 * （主区 873px 时，左侧 0–107px、右侧 751–873px 是空的）。
 * 符号只放这两条，纵向对齐标题带；一旦放到主区最外缘就会被满宽的卡片盖住。
 */
.thesis-decor__doodle--page {
  top: 50px;
  left: 2.4%;
  width: 38px;
  color: #f59e0b;
  transform: rotate(-8deg);
}

.thesis-decor__doodle--spark {
  top: 46px;
  right: 8%;
  width: 24px;
  color: #a5b4fc;
  animation:
    thesis-decor-float 17s ease-in-out infinite,
    thesis-decor-twinkle 5.5s ease-in-out infinite;
}

.thesis-decor__doodle--wave {
  top: 112px;
  left: 3%;
  width: 58px;
  color: #7dd3fc;
  animation-duration: 23s;
}

/* ---------------------------- 动效 ---------------------------- */

@keyframes thesis-decor-float {
  0%,
  100% {
    transform: translateY(0) rotate(-8deg);
  }
  50% {
    transform: translateY(-10px) rotate(-4deg);
  }
}

@keyframes thesis-decor-twinkle {
  0%,
  100% {
    opacity: 0.16;
  }
  50% {
    opacity: 0.5;
  }
}

@keyframes thesis-decor-drift {
  0%,
  100% {
    transform: translate3d(0, 0, 0) scale(1);
  }
  50% {
    transform: translate3d(24px, 18px, 0) scale(1.06);
  }
}

/* 装饰是纯视觉信息，关掉动效没有任何损失 */
@media (prefers-reduced-motion: reduce) {
  .thesis-decor__glow,
  .thesis-decor__doodle {
    animation: none;
  }
}

/*
 * 窄屏：标题块会占满整行（1280 下胶囊只剩 39px 空档，1440 才回到 ~107px），
 * 符号没有立锥之地。所以这不是「放大缩小」的问题，而是干脆不显示 ——
 * 只保留柔光与网格这两档「无侵入」的装饰。
 */
@media (max-width: 1400px) {
  .thesis-decor__doodle,
  .thesis-decor__dots {
    display: none;
  }
}
</style>