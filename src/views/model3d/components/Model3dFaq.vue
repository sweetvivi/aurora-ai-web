<script setup lang="ts">
import { model3dFaqs } from '../model3d.data'
</script>

<template>
  <section class="faq-section" id="features">
    <h2 class="section-title">常见问题解答</h2>
    <div class="faq-grid">
      <article v-for="(faq, index) in model3dFaqs" :key="faq.title" class="faq-card">
        <svg v-if="index === 0" class="faq-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 2 5 13h6l-.5 9L19 10h-6l.5-8Z"/></svg>
        <svg v-else-if="index === 1" class="faq-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="15" rx="2"/><path d="M3 10h18M7 7.5h.01M10 7.5h.01"/></svg>
        <svg v-else class="faq-icon" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M9 18h6"/></svg>
        <h3>{{ faq.title }}</h3>
        <p>{{ faq.body }}</p>
      </article>
    </div>
  </section>
</template>
