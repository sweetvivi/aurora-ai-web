<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import type { ModelSummary, PublicModelFamily } from '@/api/modelCatalog'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { SHOW_POINTS } from '@/utils/billing'

const ALL_KEY = 'all'

const props = defineProps<{
  model: ModelSummary | null
  open: boolean
  models?: ModelSummary[]
  families?: PublicModelFamily[]
  loading?: boolean
  displayName?: string
}>()

const emit = defineEmits<{
  'update:open': [value: boolean]
  select: [model: ModelSummary]
}>()

interface BrandTab {
  key: string
  label: string
  iconUrl: string | null
  count: number
}

const activeTab = ref(ALL_KEY)
const search = ref('')
const rootRef = ref<HTMLElement | null>(null)
const tabsRef = ref<HTMLElement | null>(null)
const tabsOverflow = ref(false)
const canScrollNext = ref(false)
const canScrollPrev = ref(false)

const modelList = computed(() => props.models ?? [])
const familyList = computed(() => props.families ?? [])

/** modelKey → family metadata for icons / brand label */
const familyByModelKey = computed(() => {
  const map = new Map<string, PublicModelFamily>()
  for (const family of familyList.value) {
    for (const item of family.models) {
      map.set(item.modelKey, family)
    }
  }
  return map
})

/** company string → family (for catalog models missing from nested lists) */
const familyByCompany = computed(() => {
  const map = new Map<string, PublicModelFamily>()
  for (const family of familyList.value) {
    map.set(family.displayName.trim().toLowerCase(), family)
    for (const item of family.models) {
      const company = item.company?.trim().toLowerCase()
      if (company) map.set(company, family)
    }
  }
  return map
})

function familyOf(model: ModelSummary | null | undefined): PublicModelFamily | null {
  if (!model) return null
  return (
    familyByModelKey.value.get(model.modelKey) ||
    (model.company ? familyByCompany.value.get(model.company.trim().toLowerCase()) : null) ||
    null
  )
}

function iconSrc(url: string | null | undefined) {
  return url ? resolveMediaUrl(url) : ''
}

function modelIcon(model: ModelSummary | null | undefined): string {
  if (!model) return ''
  return iconSrc(model.iconUrl) || iconSrc(familyOf(model)?.iconUrl)
}

function initialOf(label: string) {
  return (label.trim().slice(0, 1) || 'M').toUpperCase()
}

/** Stable muted palette for letter fallbacks (chat-only, not video styles). */
const LETTER_TONES = [
  '#3b82f6',
  '#0d9488',
  '#ea580c',
  '#db2777',
  '#4f46e5',
  '#059669',
  '#d97706',
  '#0284c7',
]

function letterTone(seed: string) {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) | 0
  return LETTER_TONES[Math.abs(hash) % LETTER_TONES.length]
}

const triggerName = computed(() => props.displayName || props.model?.modelName || '暂无可用模型')
const triggerBrand = computed(() => {
  if (props.loading) return '正在加载模型'
  const family = familyOf(props.model)
  if (family?.displayName) return family.displayName
  if (props.model?.company?.trim()) return props.model.company.trim()
  return modelList.value.length > 0 ? '选择对话模型' : '暂无可用模型'
})
const triggerIcon = computed(() => modelIcon(props.model))
const triggerLetter = computed(() => initialOf(props.model?.modelName || triggerName.value))
const triggerTone = computed(() =>
  letterTone(props.model?.company || props.model?.modelKey || triggerName.value),
)

const tabs = computed<BrandTab[]>(() => {
  const result: BrandTab[] = [
    { key: ALL_KEY, label: '全部', iconUrl: null, count: modelList.value.length },
  ]
  if (familyList.value.length) {
    const sorted = [...familyList.value].sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
      return a.displayName.localeCompare(b.displayName, 'zh-CN')
    })
    for (const family of sorted) {
      const keys = new Set(family.models.map((m) => m.modelKey))
      const count = modelList.value.filter((m) => keys.has(m.modelKey)).length
      if (!count) continue
      result.push({
        key: `family:${family.familyKey}`,
        label: family.displayName,
        iconUrl: family.iconUrl,
        count,
      })
    }
    return result
  }
  // families 未加载时回退到 company 文本分组
  const companies = new Map<string, number>()
  for (const model of modelList.value) {
    const company = model.company?.trim()
    if (!company) continue
    companies.set(company, (companies.get(company) || 0) + 1)
  }
  for (const [company, count] of companies) {
    result.push({ key: `company:${company}`, label: company, iconUrl: null, count })
  }
  return result
})

const filtered = computed(() => {
  const query = search.value.trim().toLowerCase()
  let list = modelList.value

  if (activeTab.value.startsWith('family:')) {
    const familyKey = activeTab.value.slice('family:'.length)
    const family = familyList.value.find((item) => item.familyKey === familyKey)
    const keys = new Set((family?.models ?? []).map((m) => m.modelKey))
    list = list.filter((model) => keys.has(model.modelKey))
  } else if (activeTab.value.startsWith('company:')) {
    const company = activeTab.value.slice('company:'.length)
    list = list.filter((model) => model.company === company)
  }

  if (!query) return list
  return list.filter((model) => {
    const family = familyOf(model)
    return [model.modelName, model.company || '', family?.displayName || '', model.description || '', ...model.tags]
      .join(' ')
      .toLowerCase()
      .includes(query)
  })
})

function formatContext(tokens: number | null | undefined) {
  if (tokens == null || tokens <= 0) return ''
  if (tokens >= 1_000_000) {
    const m = tokens / 1_000_000
    return `${Number.isInteger(m) ? m : m.toFixed(1)}M 上下文`
  }
  if (tokens >= 1000) {
    const k = tokens / 1000
    return `${Number.isInteger(k) ? k : k.toFixed(0)}K 上下文`
  }
  return `${tokens} 上下文`
}

function capabilityChips(model: ModelSummary): string[] {
  const chips: string[] = []
  if (model.supportsVision) chips.push('视觉')
  if (model.supportsWebSearch) chips.push('联网')
  if (model.thinking) chips.push('推理')
  // 免费 / 积分都挂在计费体系上：站内还没有积分账户（见 utils/billing.ts），
  // 一旦渲染，用户就会去问「我的积分在哪」，所以整组跟着 SHOW_POINTS 关掉。
  if (SHOW_POINTS) {
    if (model.free) chips.push('免费')
    else if (model.consumePoints > 0) chips.push(`${model.consumePoints} 积分`)
  }
  const ctx = formatContext(model.contextWindow)
  if (ctx) chips.push(ctx)
  return chips.slice(0, 4)
}

function subtitleOf(model: ModelSummary) {
  const family = familyOf(model)
  const brand = family?.displayName || model.company?.trim() || ''
  const desc = model.description?.replace(/\s+/g, ' ').trim() || ''
  if (brand && desc) return `${brand} · ${desc}`
  return brand || desc || model.tags.slice(0, 2).join(' · ') || '对话模型'
}

function updateTabsScrollState() {
  const el = tabsRef.value
  if (!el) {
    tabsOverflow.value = false
    canScrollNext.value = false
    canScrollPrev.value = false
    return
  }
  const max = el.scrollWidth - el.clientWidth
  tabsOverflow.value = max > 2
  canScrollPrev.value = el.scrollLeft > 2
  canScrollNext.value = max > 2 && el.scrollLeft < max - 2
}

function scrollTabs(direction: 1 | -1) {
  const el = tabsRef.value
  if (!el) return
  const step = Math.max(120, Math.floor(el.clientWidth * 0.65))
  el.scrollBy({ left: direction * step, behavior: 'smooth' })
}

function selectTab(key: string) {
  activeTab.value = key
  void nextTick(() => {
    const button = tabsRef.value?.querySelector<HTMLElement>('.panel-tab.active')
    button?.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' })
    updateTabsScrollState()
  })
}

watch(
  () => props.open,
  (open) => {
    if (!open) return
    search.value = ''
    const family = familyOf(props.model)
    if (family && tabs.value.some((tab) => tab.key === `family:${family.familyKey}`)) {
      activeTab.value = `family:${family.familyKey}`
    } else if (props.model?.company) {
      const companyKey = `company:${props.model.company}`
      if (tabs.value.some((tab) => tab.key === companyKey)) activeTab.value = companyKey
    }
    void nextTick(() => {
      requestAnimationFrame(() => {
        const button = tabsRef.value?.querySelector<HTMLElement>('.panel-tab.active')
        button?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
        updateTabsScrollState()
      })
    })
  },
)

watch(tabs, (list) => {
  if (!list.some((tab) => tab.key === activeTab.value)) activeTab.value = ALL_KEY
  void nextTick(updateTabsScrollState)
})

function toggle(event: MouseEvent) {
  event.stopPropagation()
  emit('update:open', !props.open)
}

function onSelect(model: ModelSummary, event: MouseEvent) {
  event.stopPropagation()
  emit('select', model)
  emit('update:open', false)
}

function onDocClick(event: MouseEvent) {
  if (!props.open) return
  if (rootRef.value && !rootRef.value.contains(event.target as Node)) {
    emit('update:open', false)
  }
}

function onKey(event: KeyboardEvent) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    emit('update:open', true)
  }
}

function onResize() {
  updateTabsScrollState()
}

onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('keydown', onKey)
  window.addEventListener('resize', onResize)
})

onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onResize)
})
</script>

<template>
  <div ref="rootRef" class="model-picker" @click.stop>
    <button type="button" title="切换模型" @click="toggle">
      <img v-if="triggerIcon" class="mi" :src="triggerIcon" alt="" />
      <span v-else class="mi-letter" :style="{ background: triggerTone }">
        {{ triggerLetter }}
      </span>
      <span class="mmeta">
        <span class="mname">{{ triggerName }}</span>
        <span class="mtip">{{ triggerBrand }}</span>
      </span>
      <i class="ri-arrow-down-s-line chev"></i>
    </button>

    <div class="panel" :class="{ open }">
      <div class="panel-head">
        <div class="panel-head-row">
          <div class="panel-title">选择模型</div>
          <div class="panel-search">
            <i class="ri-search-line" style="font-size: 15px"></i>
            <input v-model="search" type="search" placeholder="搜索模型或厂商" />
          </div>
        </div>
        <div v-if="tabs.length > 1" class="panel-tabs-row">
          <button
            v-if="tabsOverflow && canScrollPrev"
            class="panel-tabs-nav prev"
            type="button"
            title="查看更多厂商"
            aria-label="向左滚动厂商"
            @click.stop="scrollTabs(-1)"
          >
            <i class="ri-arrow-left-s-line"></i>
          </button>
          <div ref="tabsRef" class="panel-tabs" @scroll="updateTabsScrollState">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              class="panel-tab"
              :class="{ active: tab.key === activeTab }"
              type="button"
              :title="`${tab.label} · ${tab.count} 个模型`"
              @click="selectTab(tab.key)"
            >
              <img
                v-if="tab.iconUrl"
                class="panel-tab-icon"
                :src="iconSrc(tab.iconUrl)"
                :alt="tab.label"
              />
              <span v-else-if="tab.key !== ALL_KEY" class="panel-tab-initial">
                {{ initialOf(tab.label) }}
              </span>
              <span class="panel-tab-label">{{ tab.label }}</span>
              <span class="panel-tab-count">{{ tab.count }}</span>
            </button>
          </div>
          <button
            v-if="tabsOverflow"
            class="panel-tabs-nav next"
            type="button"
            title="查看更多厂商"
            aria-label="向右滚动厂商"
            :disabled="!canScrollNext"
            @click.stop="scrollTabs(1)"
          >
            <i class="ri-arrow-right-s-line"></i>
          </button>
        </div>
      </div>
      <div class="panel-body">
        <div v-if="loading && !modelList.length" class="model-empty">正在加载模型…</div>
        <div v-else-if="!filtered.length" class="model-empty">暂无可用模型</div>
        <div
          v-for="item in filtered"
          :key="item.modelKey"
          class="model-item"
          :class="{ active: item.modelKey === model?.modelKey }"
          @click="onSelect(item, $event)"
        >
          <img v-if="modelIcon(item)" class="mi-icon" :src="modelIcon(item)" alt="" />
          <span
            v-else
            class="mi-letter"
            :style="{ background: letterTone(item.company || item.modelKey) }"
          >
            {{ initialOf(item.modelName) }}
          </span>
          <div class="mi-body">
            <div class="mi-title">
              <span class="mi-name">{{ item.modelName }}</span>
              <span
                v-for="chip in capabilityChips(item)"
                :key="chip"
                class="chip"
                :class="{
                  'chip-free': chip === '免费',
                  'chip-think': chip === '推理',
                  'chip-cost': chip.endsWith('积分'),
                }"
              >
                {{ chip }}
              </span>
            </div>
            <div class="mi-desc">{{ subtitleOf(item) }}</div>
          </div>
          <i class="ri-check-line mi-check"></i>
        </div>
      </div>
    </div>
  </div>
</template>
