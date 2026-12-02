<script setup lang="ts">
import { model3dGallery } from '../model3d.data'
</script>

<template>
  <section class="gallery-section" id="gallery">
    <h2 class="section-title">角色展示库</h2>
    <p class="section-subtitle">探索由 AI 生成的精美 3D 角色作品</p>
    <div class="gallery-grid">
      <article v-for="item in model3dGallery" :key="item.title" class="gallery-card">
        <div class="gallery-media">
          <video
            :src="item.video"
            :poster="item.poster"
            autoplay
            loop
            muted
            playsinline
          />
        </div>
        <div class="gallery-meta">
          <h3>{{ item.title }}</h3>
          <p>{{ item.subtitle }}</p>
        </div>
      </article>
    </div>
  </section>
</template>
