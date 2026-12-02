<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { ArrowDown, ArrowUp, Plus, RefreshCw, Save, Trash2 } from 'lucide-vue-next'
import {
  fetchNavigationSettings,
  updateNavigationSettings,
  type NavigationSettings,
} from '@/api/navigationAdmin'
import type { NavigationSectionConfig } from '@/api/appConfig'
import { useAppStore } from '@/stores/app'
import { navSections, type NavItem } from '@/navigation/navData'
import { toUserMessage } from '@/utils/backendError'

const MAX_SECTIONS = 8
const MAX_TITLE_LENGTH = 40
const SECTION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]*$/

const allItems = navSections.flatMap((section) => section.items)
const navigationKeys = allItems.map((item) => item.key)
const itemByKey = new Map<string, NavItem>(allItems.map((item) => [item.key, item]))
const defaultSections = navSections.map<NavigationSectionConfig>((section) => ({
  id: section.id,
  title: section.title,
  itemKeys: section.items.map((item) => item.key),
}))

const app = useAppStore()
const visibilityDraft = ref<Record<string, boolean>>({})
const visibilitySaved = ref<Record<string, boolean>>({})
const sectionsDraft = ref<NavigationSectionConfig[]>([])
const sectionsSaved = ref<NavigationSectionConfig[]>([])
const loading = ref(false)
const saving = ref(false)
const loadError = ref('')

const dirty = computed(
  () =>
    navigationKeys.some((key) => visibilityDraft.value[key] !== visibilitySaved.value[key]) ||
    serializeSections(sectionsDraft.value) !== serializeSections(sectionsSaved.value),
)
const visibleCount = computed(
  () => navigationKeys.filter((key) => visibilityDraft.value[key] !== false).length,
)
const canAddSection = computed(() => sectionsDraft.value.length < MAX_SECTIONS)

function cloneSections(sections: NavigationSectionConfig[]) {
  return sections.map((section) => ({
    id: section.id,
    title: section.title,
    itemKeys: [...section.itemKeys],
  }))
}

function serializeSections(sections: NavigationSectionConfig[]) {
  return JSON.stringify(
    sections.map((section) => ({
      id: section.id,
      title: section.title,
      itemKeys: section.itemKeys,
    })),
  )
}

function normalizeVisibility(source?: Record<string, boolean>) {
  const values: Record<string, boolean> = {}
  for (const key of navigationKeys) values[key] = source?.[key] !== false
  return values
}

function normalizeSections(source?: NavigationSectionConfig[]) {
  if (!source?.length) return cloneSections(defaultSections)

  const seenIds = new Set<string>()
  const assignedKeys = new Set<string>()
  const normalized: NavigationSectionConfig[] = []

  for (const raw of source) {
    const id = typeof raw?.id === 'string' ? raw.id.trim() : ''
    if (!id || id.length > 48 || !SECTION_ID_PATTERN.test(id) || seenIds.has(id)) {
      continue
    }

    const itemKeys: string[] = []
    for (const key of Array.isArray(raw.itemKeys) ? raw.itemKeys : []) {
      if (!itemByKey.has(key) || assignedKeys.has(key)) continue
      assignedKeys.add(key)
      itemKeys.push(key)
    }

    seenIds.add(id)
    normalized.push({
      id,
      title: typeof raw.title === 'string' ? raw.title.slice(0, MAX_TITLE_LENGTH) : '',
      itemKeys,
    })
  }

  if (!normalized.length) return cloneSections(defaultSections)

  const keptSections = normalized.slice(0, MAX_SECTIONS)
  const missingKeys = navigationKeys.filter((key) => !assignedKeys.has(key))
  if (missingKeys.length) keptSections.at(-1)?.itemKeys.push(...missingKeys)
  return keptSections
}

function applySettings(settings: NavigationSettings) {
  visibilityDraft.value = normalizeVisibility(settings.navigation)
  visibilitySaved.value = { ...visibilityDraft.value }
  sectionsDraft.value = normalizeSections(settings.navigationSections)
  sectionsSaved.value = cloneSections(sectionsDraft.value)
}

function sectionItems(section: NavigationSectionConfig) {
  return section.itemKeys
    .map((key) => itemByKey.get(key))
    .filter((item): item is NavItem => Boolean(item))
}

async function loadSettings() {
  loading.value = true
  loadError.value = ''
  try {
    applySettings(await fetchNavigationSettings())
  } catch (error) {
    loadError.value = toUserMessage(error, 'load')
  } finally {
    loading.value = false
  }
}

function createSectionId() {
  let suffix = 0
  let id = ''
  do {
    id = `custom-${Date.now().toString(36)}${suffix ? `-${suffix}` : ''}`
    suffix += 1
  } while (sectionsDraft.value.some((section) => section.id === id))
  return id
}

function addSection() {
  if (!canAddSection.value) {
    ElMessage.warning(`最多可设置 ${MAX_SECTIONS} 个标题`)
    return
  }
  sectionsDraft.value.push({
    id: createSectionId(),
    title: '新标题',
    itemKeys: [],
  })
}

function moveSection(index: number, offset: -1 | 1) {
  const target = index + offset
  if (target < 0 || target >= sectionsDraft.value.length) return
  const [section] = sectionsDraft.value.splice(index, 1)
  if (!section) return
  sectionsDraft.value.splice(target, 0, section)
}

async function deleteSection(index: number) {
  if (sectionsDraft.value.length === 1) {
    ElMessage.warning('至少保留一个标题')
    return
  }

  const section = sectionsDraft.value[index]
  if (!section) return
  if (section.itemKeys.length) {
    try {
      await ElMessageBox.confirm(
        `“${section.title || '未命名标题'}”下的 ${section.itemKeys.length} 个功能将移到相邻标题。`,
        '删除标题',
        {
          confirmButtonText: '删除并移动',
          cancelButtonText: '取消',
          type: 'warning',
        },
      )
    } catch {
      return
    }
  }

  const [removed] = sectionsDraft.value.splice(index, 1)
  if (removed?.itemKeys.length) {
    const target = sectionsDraft.value[index] || sectionsDraft.value[index - 1]
    target?.itemKeys.push(...removed.itemKeys)
  }
}

function moveItem(itemKey: string, fromSectionId: string, toSectionId: string) {
  if (!toSectionId || fromSectionId === toSectionId) return
  const source = sectionsDraft.value.find((section) => section.id === fromSectionId)
  const target = sectionsDraft.value.find((section) => section.id === toSectionId)
  if (!source || !target) return

  const itemIndex = source.itemKeys.indexOf(itemKey)
  if (itemIndex < 0) return
  source.itemKeys.splice(itemIndex, 1)
  target.itemKeys.push(itemKey)
}

function validateBeforeSave() {
  if (!sectionsDraft.value.length) return '至少保留一个标题'
  if (sectionsDraft.value.length > MAX_SECTIONS) {
    return `最多可设置 ${MAX_SECTIONS} 个标题`
  }

  const sectionIds = new Set<string>()
  const assignedKeys: string[] = []
  for (const section of sectionsDraft.value) {
    if (
      !SECTION_ID_PATTERN.test(section.id) ||
      section.id.length > 48 ||
      sectionIds.has(section.id)
    ) {
      return '标题标识无效，请刷新页面后重试'
    }
    sectionIds.add(section.id)
    if (section.title.length > MAX_TITLE_LENGTH) {
      return `标题“${section.title.slice(0, 12)}”超过 ${MAX_TITLE_LENGTH} 个字符`
    }
    assignedKeys.push(...section.itemKeys)
  }

  if (
    assignedKeys.length !== navigationKeys.length ||
    new Set(assignedKeys).size !== navigationKeys.length ||
    navigationKeys.some((key) => !assignedKeys.includes(key))
  ) {
    return '功能归属不完整，请刷新页面后重试'
  }
  return ''
}

async function saveSettings() {
  if (saving.value || !dirty.value) return
  const validationError = validateBeforeSave()
  if (validationError) {
    ElMessage.error(validationError)
    return
  }

  saving.value = true
  try {
    const settings = await updateNavigationSettings({
      navigation: { ...visibilityDraft.value },
      navigationSections: cloneSections(sectionsDraft.value),
    })
    applySettings(settings)
    await app.loadNavigationSettings(true)
    ElMessage.success('前台页面设置已保存')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    saving.value = false
  }
}

onMounted(loadSettings)
</script>

<template>
  <div class="navigation-page">
    <header class="page-head">
      <div class="page-head__copy">
        <h1>前台页面</h1>
        <p>
          {{ visibleCount }} / {{ navigationKeys.length }} 个入口显示 ·
          {{ sectionsDraft.length }} 个标题
        </p>
      </div>
      <div class="page-head__actions">
        <el-button :icon="RefreshCw" :loading="loading" @click="loadSettings"> 刷新 </el-button>
        <el-button :icon="Plus" :disabled="loading || !canAddSection" @click="addSection">
          新增标题
        </el-button>
        <el-button
          type="primary"
          :icon="Save"
          :loading="saving"
          :disabled="!dirty || loading"
          @click="saveSettings"
        >
          保存
        </el-button>
      </div>
    </header>

    <el-alert
      v-if="loadError"
      class="load-error"
      type="error"
      :title="loadError"
      :closable="false"
      show-icon
    >
      <template #default>
        <el-button size="small" @click="loadSettings">重试</el-button>
      </template>
    </el-alert>

    <div v-loading="loading" class="settings-panel">
      <section
        v-for="(section, sectionIndex) in sectionsDraft"
        :key="section.id"
        class="settings-section"
      >
        <header class="section-head">
          <div class="section-title-field">
            <el-input
              v-model="section.title"
              :maxlength="MAX_TITLE_LENGTH"
              placeholder="留空则不显示标题"
              aria-label="前台标题名称"
            />
            <span>{{ section.itemKeys.length }} 项</span>
          </div>
          <div class="section-actions">
            <el-tooltip content="上移标题" placement="top">
              <el-button
                text
                circle
                :icon="ArrowUp"
                :disabled="sectionIndex === 0"
                aria-label="上移标题"
                @click="moveSection(sectionIndex, -1)"
              />
            </el-tooltip>
            <el-tooltip content="下移标题" placement="top">
              <el-button
                text
                circle
                :icon="ArrowDown"
                :disabled="sectionIndex === sectionsDraft.length - 1"
                aria-label="下移标题"
                @click="moveSection(sectionIndex, 1)"
              />
            </el-tooltip>
            <el-tooltip content="删除标题" placement="top">
              <el-button
                text
                circle
                type="danger"
                :icon="Trash2"
                :disabled="sectionsDraft.length === 1"
                aria-label="删除标题"
                @click="deleteSection(sectionIndex)"
              />
            </el-tooltip>
          </div>
        </header>

        <div v-if="section.itemKeys.length" class="settings-list">
          <div
            v-for="item in sectionItems(section)"
            :key="item.key"
            class="settings-row"
            :class="{ 'is-hidden': visibilityDraft[item.key] === false }"
          >
            <div class="settings-row__copy">
              <div class="settings-row__title">
                <strong>{{ item.name }}</strong>
                <span>{{ item.key }}</span>
              </div>
              <span class="settings-row__route">
                {{ item.route || '对话页内的功能入口' }}
              </span>
            </div>
            <div class="settings-row__controls">
              <el-select
                class="section-select"
                :model-value="section.id"
                aria-label="所属标题"
                @change="moveItem(item.key, section.id, String($event))"
              >
                <el-option
                  v-for="option in sectionsDraft"
                  :key="option.id"
                  :label="option.title || '未命名标题'"
                  :value="option.id"
                />
              </el-select>
              <div class="visibility-control">
                <span>{{ visibilityDraft[item.key] === false ? '隐藏' : '显示' }}</span>
                <el-switch
                  v-model="visibilityDraft[item.key]"
                  :aria-label="`${item.name}是否显示`"
                  :disabled="loading"
                />
              </div>
            </div>
          </div>
        </div>
        <div v-else class="empty-section">暂无功能，可从其他标题移动到这里</div>
      </section>

      <button
        v-if="canAddSection && sectionsDraft.length"
        type="button"
        class="add-section"
        @click="addSection"
      >
        <Plus :size="16" :stroke-width="2" />
        新增标题
      </button>
    </div>
  </div>
</template>

<style scoped>
.navigation-page {
  min-height: 100%;
  padding: 24px;
  background: #f5f7fa;
}

.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  max-width: 1120px;
  margin: 0 auto 16px;
}

.page-head__copy h1 {
  margin: 0;
  color: #172033;
  font-size: 22px;
  line-height: 1.3;
}

.page-head__copy p {
  margin: 5px 0 0;
  color: #64748b;
  font-size: 13px;
}

.page-head__actions {
  display: flex;
  flex: none;
  gap: 8px;
}

.load-error {
  max-width: 1120px;
  margin: 0 auto 16px;
}

.settings-panel {
  max-width: 1120px;
  min-height: 180px;
  margin: 0 auto;
}

.settings-section {
  overflow: hidden;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}

.settings-section + .settings-section {
  margin-top: 14px;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 58px;
  padding: 10px 12px 10px 18px;
  background: #f8fafc;
}

.section-title-field {
  display: flex;
  align-items: center;
  gap: 12px;
  width: min(420px, 100%);
  min-width: 0;
}

.section-title-field :deep(.el-input) {
  min-width: 0;
}

.section-title-field :deep(.el-input__wrapper) {
  background: #fff;
}

.section-title-field :deep(.el-input__inner) {
  color: #1e293b;
  font-size: 14px;
  font-weight: 700;
}

.section-title-field > span {
  flex: none;
  color: #94a3b8;
  font-size: 12px;
}

.section-actions {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
}

.settings-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
  min-height: 78px;
  padding: 13px 18px;
  border-top: 1px solid #f1f5f9;
}

.settings-row:nth-child(odd) {
  border-right: 1px solid #f1f5f9;
}

.settings-row:nth-child(-n + 2) {
  border-top: none;
}

.settings-row.is-hidden {
  background: #fafafa;
}

.settings-row__copy {
  min-width: 0;
}

.settings-row__title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.settings-row__title strong {
  overflow: hidden;
  color: #1e293b;
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-row__title span {
  flex: none;
  padding: 1px 5px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #64748b;
  font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
  font-size: 10px;
}

.settings-row__route {
  display: block;
  margin-top: 5px;
  overflow: hidden;
  color: #94a3b8;
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-row__controls {
  display: flex;
  flex: none;
  align-items: center;
  gap: 12px;
}

.section-select {
  width: 136px;
}

.visibility-control {
  display: flex;
  align-items: center;
  gap: 7px;
}

.visibility-control span {
  width: 28px;
  color: #64748b;
  font-size: 12px;
  text-align: right;
}

.empty-section {
  padding: 24px 18px;
  border-top: 1px solid #f1f5f9;
  color: #94a3b8;
  font-size: 13px;
  text-align: center;
}

.add-section {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  width: 100%;
  min-height: 46px;
  margin-top: 14px;
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s,
    background 0.15s;
}

.add-section:hover {
  border-color: #3b82f6;
  background: #f8fbff;
  color: #2563eb;
}

@media (max-width: 800px) {
  .navigation-page {
    padding: 16px 12px;
  }

  .page-head {
    align-items: flex-start;
  }

  .page-head__copy h1 {
    font-size: 19px;
  }

  .page-head__actions {
    flex-wrap: wrap;
    justify-content: flex-end;
  }

  .page-head__actions :deep(.el-button) {
    margin-left: 0;
  }

  .settings-list {
    grid-template-columns: 1fr;
  }

  .settings-row {
    border-top: 1px solid #f1f5f9;
  }

  .settings-row:nth-child(odd) {
    border-right: none;
  }

  .settings-row:first-child {
    border-top: none;
  }
}

@media (max-width: 560px) {
  .page-head {
    flex-direction: column;
  }

  .page-head__actions {
    justify-content: flex-start;
    width: 100%;
  }

  .section-head {
    align-items: flex-start;
    padding: 12px;
  }

  .section-title-field {
    align-items: flex-start;
    flex-direction: column;
    gap: 4px;
  }

  .section-title-field > span {
    padding-left: 2px;
  }

  .settings-row {
    align-items: flex-start;
    flex-direction: column;
    gap: 12px;
  }

  .settings-row__copy {
    width: 100%;
  }

  .settings-row__controls {
    justify-content: space-between;
    width: 100%;
  }

  .section-select {
    flex: 1 1 auto;
    width: auto;
    max-width: 190px;
  }
}
</style>
