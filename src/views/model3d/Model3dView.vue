<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import Model3dFaq from './components/Model3dFaq.vue'
import Model3dFooter from './components/Model3dFooter.vue'
import Model3dGallery from './components/Model3dGallery.vue'
import Model3dHeader from './components/Model3dHeader.vue'
import Model3dReviews from './components/Model3dReviews.vue'
import Model3dShowcase from './components/Model3dShowcase.vue'
import Model3dWorkbench from './components/Model3dWorkbench.vue'
import './model3d.css'

const toastText = ref('')
const toastVisible = ref(false)
let toastTimer = 0

function showToast(message: string) {
  toastText.value = message
  toastVisible.value = true
  window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastVisible.value = false
  }, 2800)
}

onUnmounted(() => window.clearTimeout(toastTimer))
</script>

<template>
  <div class="model3d-page">
    <Model3dHeader />
    <main>
      <Model3dWorkbench @toast="showToast" />
      <Model3dShowcase />
      <Model3dGallery />
      <Model3dReviews />
      <Model3dFaq />
    </main>
    <Model3dFooter />
    <div class="toast" :class="{ visible: toastVisible }" role="status" aria-live="polite">{{ toastText }}</div>
  </div>
</template>
