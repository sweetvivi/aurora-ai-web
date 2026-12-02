<script setup lang="ts">
import { computed } from 'vue'
import { useAppStore } from '@/stores/app'

defineProps<{
  show: boolean
  title: string
  desc: string
}>()

const emit = defineEmits<{
  close: []
}>()

const app = useAppStore()
const toastLogo = computed(() => app.logoUrl('toast'))
</script>

<template>
  <div class="toast-mask" :class="{ show }" @click.self="emit('close')">
    <div class="toast-box">
      <div class="toast-ico" aria-hidden="true">
        <img class="toast-logo" :src="toastLogo" alt="" width="48" height="48" />
      </div>
      <h3>{{ title }}</h3>
      <p>{{ desc }}</p>
      <button class="toast-ok" type="button" @click="emit('close')">知道了</button>
    </div>
  </div>
</template>
