<script setup lang="ts">
/**
 * 模型厂商管理：运营维护品牌名、图标、排序；模型通过 company 归属。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  COMMERCE_ASSET_ACCEPT,
  uploadCommerceAsset,
} from '@/api/commerceAdmin'
import {
  MODEL_BRAND_STATUS_ACTIVE,
  MODEL_BRAND_STATUS_DISABLED,
  MODEL_BRAND_STATUS_OPTIONS,
  createModelBrand,
  deleteModelBrand,
  fetchModelBrands,
  suggestBrandKey,
  updateModelBrand,
  updateModelBrandStatus,
  type ModelBrand,
  type ModelBrandRequest,
  type ModelBrandStatus,
} from '@/api/modelBrandAdmin'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { toUserMessage } from '@/utils/backendError'

const list = ref<ModelBrand[]>([])
const loading = ref(false)
const saving = ref(false)
const iconUploading = ref(false)
const dialogVisible = ref(false)
const editing = ref<ModelBrand | null>(null)
const iconInput = ref<HTMLInputElement | null>(null)

const query = reactive({
  keyword: '',
  status: 'all' as ModelBrandStatus | 'all',
})

const form = reactive({
  brandKey: '',
  displayName: '',
  iconUrl: '',
  description: '',
  sortOrder: 0,
  status: MODEL_BRAND_STATUS_ACTIVE as ModelBrandStatus,
  keyTouched: false,
})

const filteredList = computed(() => {
  const keyword = query.keyword.trim().toLowerCase()
  return list.value.filter((item) => {
    if (query.status !== 'all' && item.status !== query.status) return false
    if (!keyword) return true
    return (
      item.brandKey.toLowerCase().includes(keyword) ||
      item.displayName.toLowerCase().includes(keyword) ||
      (item.description || '').toLowerCase().includes(keyword)
    )
  })
})

function emptyForm() {
  return {
    brandKey: '',
    displayName: '',
    iconUrl: '',
    description: '',
    sortOrder: 0,
    status: MODEL_BRAND_STATUS_ACTIVE as ModelBrandStatus,
    keyTouched: false,
  }
}

async function fetchList() {
  loading.value = true
  try {
    list.value = await fetchModelBrands()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

function openCreate() {
  editing.value = null
  Object.assign(form, emptyForm())
  dialogVisible.value = true
}

function openEdit(row: ModelBrand) {
  editing.value = row
  Object.assign(form, {
    brandKey: row.brandKey,
    displayName: row.displayName,
    iconUrl: row.iconUrl || '',
    description: row.description || '',
    sortOrder: row.sortOrder,
    status: row.status,
    keyTouched: true,
  })
  dialogVisible.value = true
}

function onDisplayNameInput() {
  if (form.keyTouched || editing.value) return
  form.brandKey = suggestBrandKey(form.displayName)
}

function pickIcon() {
  iconInput.value?.click()
}

async function onIconPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  iconUploading.value = true
  try {
    const asset = await uploadCommerceAsset(file)
    form.iconUrl = asset.url
    ElMessage.success('图标已上传')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    iconUploading.value = false
  }
}

function buildPayload(): ModelBrandRequest | null {
  const brandKey = form.brandKey.trim().toLowerCase()
  const displayName = form.displayName.trim()
  if (!displayName) {
    ElMessage.warning('请填写展示名称')
    return null
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(brandKey) || brandKey === 'other') {
    ElMessage.warning('厂商 key 须为小写英文/数字 kebab-case，且不能是 other')
    return null
  }
  return {
    brandKey,
    displayName,
    iconUrl: form.iconUrl.trim() || null,
    description: form.description.trim() || null,
    sortOrder: Number(form.sortOrder) || 0,
    status: form.status,
  }
}

async function submit() {
  const payload = buildPayload()
  if (!payload) return
  saving.value = true
  try {
    if (editing.value) {
      const updated = await updateModelBrand(editing.value.id, payload)
      const index = list.value.findIndex((item) => item.id === updated.id)
      if (index >= 0) list.value[index] = updated
      else list.value.unshift(updated)
      ElMessage.success('厂商已更新')
    } else {
      const created = await createModelBrand(payload)
      list.value.unshift(created)
      ElMessage.success('厂商已创建')
    }
    dialogVisible.value = false
    list.value.sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id)
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    saving.value = false
  }
}

async function toggleStatus(row: ModelBrand) {
  const next =
    row.status === MODEL_BRAND_STATUS_ACTIVE
      ? MODEL_BRAND_STATUS_DISABLED
      : MODEL_BRAND_STATUS_ACTIVE
  try {
    const updated = await updateModelBrandStatus(row.id, next)
    const index = list.value.findIndex((item) => item.id === updated.id)
    if (index >= 0) list.value[index] = updated
    ElMessage.success(next === MODEL_BRAND_STATUS_ACTIVE ? '已启用' : '已停用')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  }
}

function confirmDelete(row: ModelBrand) {
  ElMessageBox.confirm(
    `删除厂商「${row.displayName}」不会删除模型，只去掉图标与排序装饰。确认删除？`,
    '删除厂商',
    { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
  )
    .then(async () => {
      await deleteModelBrand(row.id)
      list.value = list.value.filter((item) => item.id !== row.id)
      ElMessage.success('已删除')
    })
    .catch(() => undefined)
}

function iconSrc(url?: string | null) {
  return url ? resolveMediaUrl(url) : ''
}

onMounted(() => {
  void fetchList()
})
</script>

<template>
  <div class="admin-page model-brand-page">
    <header class="page-header">
      <div>
        <h1>模型厂商</h1>
        <p class="page-desc">
          维护前台「厂商 → 模型」选择器的品牌名与图标。模型仍由 New API
          同步；请到「模型列表」把 company 设为这里的展示名称。
        </p>
      </div>
      <div class="page-actions">
        <el-button @click="fetchList" :loading="loading">刷新</el-button>
        <el-button type="primary" @click="openCreate">新建厂商</el-button>
      </div>
    </header>

    <div class="toolbar">
      <el-input
        v-model="query.keyword"
        clearable
        placeholder="搜索名称 / key / 说明"
        style="max-width: 260px"
      />
      <el-select v-model="query.status" style="width: 140px">
        <el-option label="全部状态" value="all" />
        <el-option
          v-for="item in MODEL_BRAND_STATUS_OPTIONS"
          :key="item.value"
          :label="item.label"
          :value="item.value"
        />
      </el-select>
    </div>

    <el-table v-loading="loading" :data="filteredList" stripe empty-text="暂无厂商，请先新建">
      <el-table-column label="图标" width="72">
        <template #default="{ row }">
          <div class="brand-icon-cell">
            <img v-if="row.iconUrl" :src="iconSrc(row.iconUrl)" :alt="row.displayName" />
            <span v-else class="brand-icon-fallback">{{ row.displayName.slice(0, 1) }}</span>
          </div>
        </template>
      </el-table-column>
      <el-table-column prop="displayName" label="展示名称" min-width="140" />
      <el-table-column prop="brandKey" label="厂商 key" min-width="120" />
      <el-table-column prop="description" label="说明" min-width="160" show-overflow-tooltip>
        <template #default="{ row }">{{ row.description || '-' }}</template>
      </el-table-column>
      <el-table-column prop="sortOrder" label="排序" width="80" />
      <el-table-column label="关联模型" width="100">
        <template #default="{ row }">{{ row.linkedModelCount }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="row.status === MODEL_BRAND_STATUS_ACTIVE ? 'success' : 'info'" size="small">
            {{ row.status === MODEL_BRAND_STATUS_ACTIVE ? '启用' : '停用' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="220" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
          <el-button link @click="toggleStatus(row)">
            {{ row.status === MODEL_BRAND_STATUS_ACTIVE ? '停用' : '启用' }}
          </el-button>
          <el-button link type="danger" @click="confirmDelete(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>

    <el-dialog
      v-model="dialogVisible"
      :title="editing ? '编辑厂商' : '新建厂商'"
      width="520px"
      destroy-on-close
    >
      <el-form label-position="top" @submit.prevent="submit">
        <el-form-item label="展示名称" required>
          <el-input
            v-model="form.displayName"
            maxlength="128"
            show-word-limit
            placeholder="如 可灵"
            @input="onDisplayNameInput"
          />
        </el-form-item>
        <el-form-item label="厂商 key" required>
          <el-input
            v-model="form.brandKey"
            maxlength="64"
            placeholder="如 kling（小写英文）"
            @input="form.keyTouched = true"
          />
          <p class="form-hint">
            纯中文名称无法自动生成 key，请手填英文 slug。模型 company
            填本页展示名称即可归属。
          </p>
        </el-form-item>
        <el-form-item label="图标">
          <div class="icon-editor">
            <div class="icon-editor__row">
              <el-input v-model="form.iconUrl" placeholder="https://… 或 /media/commerce/…" />
              <el-button :loading="iconUploading" @click="pickIcon">上传</el-button>
              <el-button v-if="form.iconUrl" @click="form.iconUrl = ''">清除</el-button>
            </div>
            <div v-if="form.iconUrl" class="icon-editor__preview">
              <img :src="iconSrc(form.iconUrl)" alt="厂商图标预览" />
            </div>
            <p class="form-hint">建议正方形 PNG / WEBP，不超过 5MB。</p>
          </div>
          <input
            ref="iconInput"
            type="file"
            class="sr-only"
            :accept="COMMERCE_ASSET_ACCEPT"
            @change="onIconPicked"
          />
        </el-form-item>
        <el-form-item label="短说明">
          <el-input
            v-model="form.description"
            maxlength="512"
            show-word-limit
            placeholder="前台厂商副标题，可选"
          />
        </el-form-item>
        <div class="form-grid">
          <el-form-item label="排序号">
            <el-input-number v-model="form.sortOrder" :min="0" :max="1000000" style="width: 100%" />
          </el-form-item>
          <el-form-item label="状态">
            <el-select v-model="form.status" style="width: 100%">
              <el-option
                v-for="item in MODEL_BRAND_STATUS_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
        </div>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="saving" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}
.page-header {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 16px;
}
.page-header h1 {
  margin: 0 0 6px;
  font-size: 22px;
}
.page-desc {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.5;
  max-width: 640px;
}
.page-actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
  padding-top: 2px;
}
.toolbar {
  display: flex;
  gap: 12px;
  margin-bottom: 12px;
}
.brand-icon-cell {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  overflow: hidden;
  background: #f2f3f5;
  display: grid;
  place-items: center;
}
.brand-icon-cell img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.brand-icon-fallback {
  font-size: 14px;
  font-weight: 600;
  color: #606266;
}
.form-hint {
  margin: 6px 0 0;
  font-size: 12px;
  color: var(--el-text-color-secondary);
  line-height: 1.45;
}
.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.icon-editor__row {
  display: flex;
  gap: 8px;
}
.icon-editor__preview {
  margin-top: 10px;
  width: 56px;
  height: 56px;
  border-radius: 12px;
  overflow: hidden;
  border: 1px solid var(--el-border-color);
}
.icon-editor__preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
</style>
