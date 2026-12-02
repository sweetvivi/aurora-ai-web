<script setup lang="ts">
import { model3dFeatures } from '../model3d.data'

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
</script>

<template>
  <section class="engine-section" aria-labelledby="engine-title">
    <img class="engine-bg" src="/3d-model/engine-bg.jpg" alt="" decoding="async">
    <div class="engine-shade" aria-hidden="true" />
    <div class="engine-content">
      <h2 id="engine-title">高保真材质合成引擎</h2>
      <p>
        专业级纹理生成，尖端 AI 驱动。创建令人惊叹的 PBR 材质，呈现无与伦比的表面细节、无缝拼接、智能风格迁移——从概念到成品资产，只需几秒。
      </p>
    </div>
  </section>

  <section class="showcase-section" id="showcase">
    <h2 class="section-title">您的终极 AI 3D 模型生成器</h2>
    <p class="section-subtitle">强大的 AI 生成工具，帮助您解锁无限可能性。</p>
    <div class="feature-list">
      <article
        v-for="feature in model3dFeatures"
        :key="feature.title"
        class="feature-card"
        :class="{ 'feature-card-reverse': feature.reverse }"
      >
        <div class="feature-copy">
          <h3>
            <svg v-if="!feature.reverse" class="feature-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 9 5v10l-9 5-9-5V7l9-5Z"/></svg>
            <svg v-else class="feature-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
            {{ feature.title }}
          </h3>
          <p>{{ feature.body }}</p>
          <div class="feature-actions">
            <a
              class="feature-btn"
              :class="{ 'feature-btn-pink': feature.accent === 'pink' }"
              href="#home"
              @click.prevent="scrollTo('home')"
            >
              了解更多
            </a>
            <a
              class="feature-link"
              :class="{ 'feature-link-pink': feature.accent === 'pink' }"
              href="#gallery"
              @click.prevent="scrollTo('gallery')"
            >
              探索社区 <span aria-hidden="true">→</span>
            </a>
          </div>
        </div>
        <div class="feature-media">
          <img :src="feature.image" :alt="feature.alt">
        </div>
      </article>
    </div>
  </section>
</template>
