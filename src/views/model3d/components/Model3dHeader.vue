<script setup lang="ts">
const links = [
  { id: 'home', label: '首页' },
  { id: 'showcase', label: '3D展示' },
  { id: 'features', label: '功能介绍' },
  { id: 'reviews', label: '用户评价' },
]

function scrollTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}
</script>

<template>
  <header class="site-header">
    <a class="brand" href="#home" aria-label="Deep 3D 首页" @click.prevent="scrollTo('home')">
      <img class="brand-logo" src="/3d-model/logo.png" alt="" width="32" height="32">
      <span>Deep 3D</span>
    </a>
    <nav class="main-nav" aria-label="主导航">
      <a
        v-for="link in links"
        :key="link.id"
        :href="`#${link.id}`"
        @click.prevent="scrollTo(link.id)"
      >
        {{ link.label }}
      </a>
    </nav>
  </header>
</template>
