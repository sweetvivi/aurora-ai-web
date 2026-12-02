<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { Building2, ChevronLeft, ChevronRight, Cpu } from 'lucide-vue-next'
import type { VideoModel, VideoModelFamily } from '@/api/video'
import { resolveMediaUrl } from '@/utils/mediaUrl'

const ALL_KEY = 'all'

const props = defineProps<{
  families: VideoModelFamily[]
  models: VideoModel[]
  selectedFamilyKey: string
  selectedKey: string
  loading: boolean
}>()

const emit = defineEmits<{
  'update:selectedFamilyKey': [familyKey: string]
  select: [modelKey: string]
}>()

const vendorTrack = ref<HTMLElement | null>(null)
const modelPanelKey = ref(0)
const canScrollLeft = ref(false)
const canScrollRight = ref(false)

watch(
  () => props.selectedFamilyKey,
  () => {
    modelPanelKey.value += 1
  },
)

const vendorTabs = computed(() => {
  const tabs = [
    {
      key: ALL_KEY,
      label: '全部',
      iconUrl: null as string | null,
      count: props.models.length,
      configured: false,
    },
  ]
  for (const family of props.families) {
    tabs.push({
      key: family.familyKey,
      label: family.displayName,
      iconUrl: family.iconUrl,
      count: family.models.length,
      configured: family.configured,
    })
  }
  return tabs
})

const vendorCountLabel = computed(() => {
  const n = props.families.length
  return n > 0 ? `已加载 ${n} 个厂商` : '暂无厂商'
})

const visibleModels = computed(() => {
  if (props.selectedFamilyKey === ALL_KEY || !props.selectedFamilyKey) {
    return props.models
  }
  const family = props.families.find((item) => item.familyKey === props.selectedFamilyKey)
  return family?.models ?? []
})

const selectedSummary = computed(() => {
  const model = props.models.find((item) => item.modelKey === props.selectedKey)
  if (!model) return ''
  const family =
    props.families.find((item) => item.familyKey === model.familyKey)?.displayName ||
    model.company ||
    ''
  return family ? `${family} / ${model.modelName}` : model.modelName
})

function specsOf(model: VideoModel): string[] {
  const caps = model.capabilities
  const tags: string[] = []
  if (caps?.durations?.length) {
    tags.push(`${Math.max(...caps.durations)}s`)
  }
  if (caps?.resolutions?.length) {
    tags.push(caps.resolutions[caps.resolutions.length - 1] || '')
  }
  if (caps?.audio) tags.push('含音频')
  if (tags.length < 2 && model.description?.trim()) {
    const blurb = model.description.replace(/\s+/g, ' ').trim()
    if (blurb.length <= 8) tags.push(blurb)
  }
  if (!tags.length && model.familyDescription?.trim()) {
    const blurb = model.familyDescription.replace(/\s+/g, ' ').trim()
    if (blurb.length <= 10) tags.push(blurb)
  }
  return tags.filter(Boolean).slice(0, 3)
}

function badgeOf(model: VideoModel): { text: string; tone: 'pro' | 'std' } | null {
  const text = `${model.modelName} ${model.modelKey}`.toLowerCase()
  if (/\b(pro|turbo|flagship)\b/.test(text)) return { text: 'Pro', tone: 'pro' }
  if (/\b(lite|fast|mini)\b/.test(text)) return { text: 'Fast', tone: 'std' }
  if (/\b(standard|std)\b/.test(text)) return { text: 'Standard', tone: 'std' }
  return null
}

function iconSrc(url: string | null | undefined) {
  return url ? resolveMediaUrl(url) : ''
}

function initialOf(label: string) {
  return (label.trim().slice(0, 1) || '?').toUpperCase()
}

function selectVendor(key: string) {
  if (key === props.selectedFamilyKey) return
  emit('update:selectedFamilyKey', key)
  const nextModels =
    key === ALL_KEY
      ? props.models
      : props.families.find((item) => item.familyKey === key)?.models ?? []
  if (!nextModels.some((model) => model.modelKey === props.selectedKey)) {
    const first = nextModels[0]
    if (first) emit('select', first.modelKey)
  }
}

function updateScrollHints() {
  const el = vendorTrack.value
  if (!el) {
    canScrollLeft.value = false
    canScrollRight.value = false
    return
  }
  const max = el.scrollWidth - el.clientWidth
  canScrollLeft.value = el.scrollLeft > 2
  canScrollRight.value = max > 2 && el.scrollLeft < max - 2
}

function scrollVendors(direction: -1 | 1) {
  const el = vendorTrack.value
  if (!el) return
  el.scrollBy({ left: direction * Math.max(160, el.clientWidth * 0.55), behavior: 'smooth' })
}

function onVendorWheel(event: WheelEvent) {
  const el = vendorTrack.value
  if (!el) return
  // 竖向滚轮转为横滑，方便鼠标用户浏览厂商
  if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
  if (el.scrollWidth <= el.clientWidth + 1) return
  event.preventDefault()
  el.scrollBy({ left: event.deltaY, behavior: 'auto' })
  updateScrollHints()
}

watch(
  () => [props.selectedFamilyKey, props.families.length, props.models.length] as const,
  async () => {
    await nextTick()
    const active = vendorTrack.value?.querySelector<HTMLElement>('.vendor-chip.active')
    active?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' })
    updateScrollHints()
  },
)

onMounted(() => {
  nextTick(updateScrollHints)
})
</script>

<template>
  <div class="model-rail">
    <div v-if="loading" class="model-rail-empty">加载中…</div>
    <div v-else-if="!models.length" class="model-rail-empty">暂无可用视频模型</div>

    <template v-else>
      <div class="vendor-section">
        <div class="model-rail-heading">
          <span class="model-rail-label">
            <Building2 :size="12" :stroke-width="2.25" aria-hidden="true" />选择厂商
          </span>
          <span class="model-rail-meta">{{ vendorCountLabel }}</span>
        </div>

        <div class="vendor-rail" :class="{ 'can-left': canScrollLeft, 'can-right': canScrollRight }">
          <button
            v-show="canScrollLeft"
            type="button"
            class="vendor-nav vendor-nav--prev"
            title="向左查看厂商"
            aria-label="向左滚动厂商"
            @click="scrollVendors(-1)"
          >
            <ChevronLeft :size="14" :stroke-width="2.25" aria-hidden="true" />
          </button>

          <div
            ref="vendorTrack"
            class="vendor-track"
            @scroll.passive="updateScrollHints"
            @wheel="onVendorWheel"
          >
            <button
              v-for="tab in vendorTabs"
              :key="tab.key"
              type="button"
              class="vendor-chip"
              :class="{ active: selectedFamilyKey === tab.key }"
              :title="`${tab.label} · ${tab.count} 个模型`"
              @click="selectVendor(tab.key)"
            >
              <span v-if="tab.iconUrl" class="vendor-chip-icon">
                <img :src="iconSrc(tab.iconUrl)" :alt="tab.label" />
              </span>
              <span v-else-if="tab.key !== ALL_KEY" class="vendor-chip-initial">
                {{ initialOf(tab.label) }}
              </span>
              <span class="vendor-chip-name">{{ tab.label }}</span>
              <span class="vendor-chip-count">{{ tab.count }}</span>
            </button>
          </div>

          <button
            v-show="canScrollRight"
            type="button"
            class="vendor-nav vendor-nav--next"
            title="向右查看厂商"
            aria-label="向右滚动厂商"
            @click="scrollVendors(1)"
          >
            <ChevronRight :size="14" :stroke-width="2.25" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div class="model-section">
        <div class="model-rail-heading">
          <span class="model-rail-label model-rail-label--models">
            <Cpu :size="12" :stroke-width="2.25" aria-hidden="true" />模型版本
          </span>
          <span class="model-count-tag">{{ visibleModels.length }} 个可用</span>
        </div>

        <div :key="modelPanelKey" class="model-rail-grid model-rail-grid--swap">
          <button
            v-for="model in visibleModels"
            :key="model.modelKey"
            type="button"
            class="model-btn"
            :class="{ active: model.modelKey === selectedKey }"
            :title="[model.modelName, model.description || model.company].filter(Boolean).join(' — ')"
            @click="emit('select', model.modelKey)"
          >
            <div class="model-btn-body">
              <div class="model-btn-top">
                <span class="model-btn-name">{{ model.modelName }}</span>
                <span
                  v-if="badgeOf(model)"
                  class="model-btn-badge"
                  :class="badgeOf(model)?.tone === 'pro' ? 'tone-pro' : 'tone-std'"
                >
                  {{ badgeOf(model)?.text }}
                </span>
              </div>
              <div v-if="specsOf(model).length" class="model-btn-specs">
                <span v-for="spec in specsOf(model)" :key="spec" class="model-spec">{{
                  spec
                }}</span>
              </div>
              <span v-else class="model-btn-sub">{{
                model.description || model.company || '视频生成模型'
              }}</span>
            </div>
            <span class="model-btn-radio" aria-hidden="true">
              <span v-if="model.modelKey === selectedKey" class="model-btn-radio-dot" />
            </span>
          </button>
        </div>
      </div>

      <div v-if="selectedSummary" class="model-rail-status">
        <span class="model-rail-status-dot" aria-hidden="true" />
        <span>当前选中：{{ selectedSummary }}</span>
      </div>
    </template>
  </div>
</template>
