<script setup lang="ts">
import { model3dReviewRowLeft, model3dReviewRowRight, model3dStats } from '../model3d.data'
</script>

<template>
  <section class="reviews-section" id="reviews">
    <h2 class="section-title">看看为什么创作者喜欢 Meshy</h2>
    <p class="section-subtitle">以下是我们数百万用户的一些反馈...</p>
    <div class="stats-grid">
      <div v-for="stat in model3dStats" :key="stat.label" class="stat-card">
        <strong>{{ stat.value }}</strong>
        <span>{{ stat.label }}</span>
      </div>
    </div>

    <div class="review-marquee" aria-label="用户评价滚动列表">
      <div class="marquee-row" data-direction="left">
        <div class="marquee-track">
          <div class="marquee-group">
            <article v-for="review in model3dReviewRowLeft" :key="`l-${review.name}`" class="review-card">
              <span class="review-avatar">{{ review.initial }}</span>
              <div>
                <strong>{{ review.name }}</strong>
                <span class="stars" aria-label="五星">★★★★★</span>
                <p>{{ review.text }}</p>
              </div>
            </article>
          </div>
          <div class="marquee-group" aria-hidden="true">
            <article v-for="review in model3dReviewRowLeft" :key="`l2-${review.name}`" class="review-card">
              <span class="review-avatar">{{ review.initial }}</span>
              <div>
                <strong>{{ review.name }}</strong>
                <span class="stars">★★★★★</span>
                <p>{{ review.text }}</p>
              </div>
            </article>
          </div>
        </div>
      </div>

      <div class="marquee-row" data-direction="right">
        <div class="marquee-track">
          <div class="marquee-group">
            <article v-for="review in model3dReviewRowRight" :key="`r-${review.name}`" class="review-card">
              <span class="review-avatar avatar-pink">{{ review.initial }}</span>
              <div>
                <strong>{{ review.name }}</strong>
                <span class="stars" aria-label="五星">★★★★★</span>
                <p>{{ review.text }}</p>
              </div>
            </article>
          </div>
          <div class="marquee-group" aria-hidden="true">
            <article v-for="review in model3dReviewRowRight" :key="`r2-${review.name}`" class="review-card">
              <span class="review-avatar avatar-pink">{{ review.initial }}</span>
              <div>
                <strong>{{ review.name }}</strong>
                <span class="stars">★★★★★</span>
                <p>{{ review.text }}</p>
              </div>
            </article>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>
