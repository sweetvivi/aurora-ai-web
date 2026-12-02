<script setup lang="ts">
/**
 * 电商工具 / 绘画工具管理（同一组件，场景由路由固定）
 * -----------
 * 对接 `GET/POST/PUT/DELETE /api/admin/v1/commerce-tools`（见 src/api/commerceAdmin.ts）。
 *
 * 为什么需要这个页面：原先 54 个工具的图标、提示词、表单 schema 全写死在 Flyway 迁移里，
 * 改一个字都要发一版后端。现在这些字段全部落到 `commerce_tools` 表，前台
 * `/e-commerce` 走同一个目录接口读取 —— 在这里改完，刷新前台即生效。
 *
 * 三个编辑区：
 *   1. 基础信息：名称、分类、图标、主题色、参数面板形态、排序、上下架；
 *   2. 提示词：提交给图像模型时使用的模板；
 *   3. 表单 schema：上传槽 / 参数字段 / 右栏说明 / **案例轮播** / 积分提示。
 *
 * schema 用 JSON 直接编辑，同时把 `gallery`（案例）单独抽成可视化小卡片 ——
 * 案例是运营改得最频繁的部分，让人手写 JSON 数组不现实。两处编辑的是同一份数据：
 * 案例区的增删改会回写 JSON，JSON 手改后案例区也跟着变（都以文本为唯一真相）。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  COMMERCE_ASSET_ACCEPT,
  COMMERCE_FORM_OPTIONS,
  COMMERCE_SORT_OPTIONS,
  COMMERCE_STATUS_OPTIONS,
  COMMERCE_STATUS_TEXT,
  EMPTY_SCHEMA_TEMPLATE,
  createCommerceTool,
  deleteCommerceTool,
  duplicateCommerceTool,
  fetchCommerceCategories,
  fetchCommerceTools,
  getAdminAccess,
  parseCommerceSchema,
  probeCommerceAdmin,
  purgeCommerceTool,
  updateCommerceTool,
  uploadCommerceAsset,
  type CommerceToolAdmin,
  type CommerceToolAdminRequest,
  type CommerceToolScene,
} from '@/api/commerceAdmin'
import CommerceIcon from '@/views/e-commerce/CommerceIcon.vue'
import type { CommerceForm, CommerceGalleryItem, CommerceGuide } from '@/views/e-commerce/data'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'

/* ------------------------------ 页面场景 ------------------------------ */

/**
 * 这个页面固定管理哪一套工具。
 *
 * 电商与绘画共用 `commerce_tools` 一张表，但**在管理端已经拆成两个页面**
 * （`/admin/commerce` 与 `/admin/painting-tools`）：一个页面里靠下拉切场景，
 * 运营容易在错误的场景里建工具，分类下拉也会互相污染。
 *
 * 组件本身仍然是同一个，场景由路由传进来 —— 两套的字段、校验、上传逻辑完全一样，
 * 复制一份只会让以后改一次要改两处。
 */
const props = withDefaults(
  defineProps<{
    fixedScene?: CommerceToolScene
  }>(),
  { fixedScene: 'commerce' },
)

const isPaintingScene = computed(() => props.fixedScene === 'painting')

const pageTitle = computed(() => (isPaintingScene.value ? '绘画工具管理' : '电商工具管理'))

const pageIntro = computed(() =>
  isPaintingScene.value
    ? '这里维护 /painting 页「图片创作」工具库：分类、图标、表单、提示词与使用指南。改完前台刷新即生效。'
    : '这里维护 /e-commerce 工作台的目录与表单：图标、名称、参数面板、提示词与案例轮播。改完无需重启后端，前台刷新即生效。',
)

/* ------------------------------ 列表 ------------------------------ */

const query = reactive({
  keyword: '',
  category: '',
  status: 'all',
  sort: 'sort',
  page: 1,
  pageSize: 10,
})

const list = ref<CommerceToolAdmin[]>([])
const total = ref(0)
const loading = ref(false)
const categories = ref<string[]>([])
const access = ref(getAdminAccess())

async function fetchList() {
  loading.value = true
  try {
    const page = await fetchCommerceTools({
      page: query.page - 1,
      size: query.pageSize,
      scene: props.fixedScene,
      category: query.category || undefined,
      status: query.status === 'all' ? undefined : query.status,
      keyword: query.keyword || undefined,
      sort: query.sort,
    })
    list.value = page.items
    total.value = page.total
    access.value = getAdminAccess()
  } catch (error) {
    access.value = getAdminAccess()
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

async function ensureCategories() {
  try {
    categories.value = await fetchCommerceCategories(props.fixedScene)
  } catch {
    // 分类下拉拿不到不影响主流程，工具列表自己会报错
    categories.value = []
  }
}

function search() {
  query.page = 1
  fetchList()
}

function reset() {
  Object.assign(query, {
    keyword: '',
    category: '',
    status: 'all',
    sort: 'sort',
    page: 1,
  })
  fetchList()
}

async function refresh() {
  access.value = await probeCommerceAdmin()
  await ensureCategories()
  await fetchList()
}

/* ------------------------------ 编辑器 ------------------------------ */

const drawerVisible = ref(false)
const editing = ref<CommerceToolAdmin | null>(null)
const submitting = ref(false)

const form = reactive({
  scene: props.fixedScene,
  toolKey: '',
  category: '',
  name: '',
  description: '',
  prompt: '',
  form: 'replace' as CommerceForm,
  glyph: '',
  iconUrl: '',
  accent: '#2563eb',
  sortOrder: 0,
  status: 'ACTIVE',
})

/**
 * 图标形态二选一。
 *
 * 只在保存时决定 iconUrl 的取值（文字 → 传空字符串清库），这样来回切换不会把
 * 已经填好的图片地址丢掉，误点一下也能切回来。
 */
const iconMode = ref<'text' | 'image'>('text')

const schemaText = ref('')
const schemaCheck = computed(() => parseCommerceSchema(schemaText.value))

/** 案例列表直接从 schema 文本派生，避免两份状态互相覆盖 */
const galleryItems = computed<CommerceGalleryItem[]>(() => {
  const schema = schemaCheck.value.value
  return Array.isArray(schema?.gallery) ? schema.gallery : []
})

const schemaSummary = computed(() => {
  const schema = schemaCheck.value.value
  if (!schema) return null
  return {
    uploads: schema.uploads?.length ?? 0,
    fields: schema.fields?.length ?? 0,
    gallery: schema.gallery?.length ?? 0,
    hasGuide: Boolean(schema.guide),
    hasCredits: Boolean(schema.credits),
  }
})

function openCreate() {
  editing.value = null
  Object.assign(form, {
    toolKey: '',
    scene: props.fixedScene,
    category: query.category || categories.value[0] || '',
    name: '',
    description: '',
    prompt: '',
    form: 'replace',
    glyph: 'ri-magic-line',
    iconUrl: '',
    accent: '#2563eb',
    sortOrder: nextSortOrder(),
    status: 'ACTIVE',
  })
  iconMode.value = 'text'
  schemaText.value = EMPTY_SCHEMA_TEMPLATE
  drawerVisible.value = true
}

function openEdit(row: CommerceToolAdmin) {
  editing.value = row
  Object.assign(form, {
    scene: (row.scene as CommerceToolScene) || 'commerce',
    toolKey: row.toolKey,
    category: row.category,
    name: row.name,
    description: row.description ?? '',
    prompt: row.prompt ?? '',
    form: (row.form as CommerceForm) || 'replace',
    glyph: row.glyph ?? '',
    iconUrl: row.iconUrl ?? '',
    accent: row.accent ?? '#2563eb',
    sortOrder: row.sortOrder,
    status: row.status,
  })
  iconMode.value = row.iconUrl ? 'image' : 'text'
  schemaText.value = row.formSchema ? JSON.stringify(row.formSchema, null, 2) : ''
  drawerVisible.value = true
}

/** 新增时默认排在当前分类末尾 */
function nextSortOrder() {
  const scoped = list.value.filter((row) => !form.category || row.category === form.category)
  if (!scoped.length) return 10
  return Math.max(...scoped.map((row) => row.sortOrder)) + 10
}

function applyTemplate() {
  schemaText.value = EMPTY_SCHEMA_TEMPLATE
}

function formatSchema() {
  const result = parseCommerceSchema(schemaText.value)
  if (!result.ok || !result.value) {
    ElMessage.warning(result.error || 'schema 为空，无法格式化')
    return
  }
  schemaText.value = JSON.stringify(result.value, null, 2)
}

/** 把改动写回 schema 文本；空数组就删掉 gallery 键，保持 JSON 干净 */
function writeGallery(next: CommerceGalleryItem[]) {
  const current = schemaCheck.value.value
  const base: Record<string, unknown> = current ? { ...current } : {}
  if (next.length) {
    base.gallery = next
  } else {
    delete base.gallery
  }
  schemaText.value = Object.keys(base).length ? JSON.stringify(base, null, 2) : ''
}

function addGalleryItem() {
  writeGallery([...galleryItems.value, { url: '', title: '', caption: '' }])
}

/* ------------------------------ 使用指南 ------------------------------ */

/**
 * 使用指南（schema.guide）的编辑。
 *
 * 为什么单独做一块表单：guide 只占 schema 里一个键，但运营**只**改这一块，
 * 让他去 14 行 JSON 里找 `"guide"` 再手写嵌套数组，等于没给他编辑能力。
 *
 * 与案例同一套「从 schema 文本派生 + 改完立刻写回」，避免两份状态互相覆盖。
 * steps / tips 用多行文本（一行一条）：空行原样往返，不在输入过程中过滤 ——
 * 否则用户按回车想分段时，那一行会被立刻吃掉，光标直接跳走。
 */
const guideDraft = computed(() => {
  const guide = schemaCheck.value.value?.guide
  return {
    intro: guide?.intro ?? '',
    steps: Array.isArray(guide?.steps) ? guide.steps.join('\n') : '',
    tips: Array.isArray(guide?.tips) ? guide.tips.join('\n') : '',
  }
})

function writeGuide(patch: Partial<{ intro: string; steps: string; tips: string }>) {
  const base = schemaCheck.value.value
  if (!base) return
  const draft = { ...guideDraft.value, ...patch }
  const steps = draft.steps.split('\n')
  const tips = draft.tips.split('\n')
  const next: CommerceGuide = {}
  if (draft.intro.trim()) next.intro = draft.intro
  if (steps.some((line) => line.trim())) next.steps = steps
  if (tips.some((line) => line.trim())) next.tips = tips

  const copy: Record<string, unknown> = { ...base }
  if (next.intro || next.steps || next.tips) copy.guide = next
  else delete copy.guide
  schemaText.value = JSON.stringify(copy, null, 2)
}

/* ------------------------------ 图片上传 ------------------------------ */

type AssetTarget = { type: 'icon' } | { type: 'gallery'; index: number }

const assetInput = ref<HTMLInputElement | null>(null)
const assetTarget = ref<AssetTarget | null>(null)
const uploading = ref(false)

function pickAsset(target: AssetTarget) {
  assetTarget.value = target
  assetInput.value?.click()
}

async function onAssetPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // 清掉 value，否则连续选同一张图不会再触发 change
  input.value = ''
  const target = assetTarget.value
  if (!file || !target) return

  uploading.value = true
  try {
    const asset = await uploadCommerceAsset(file)
    if (target.type === 'icon') {
      form.iconUrl = asset.url
      // 上传就是「我要用图片」，顺手把形态切过去，免得保存后还是文字图标
      iconMode.value = 'image'
    } else {
      updateGalleryItem(target.index, 'url', asset.url)
    }
    ElMessage.success('图片已上传')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    uploading.value = false
    assetTarget.value = null
  }
}

function removeGalleryItem(index: number) {
  writeGallery(galleryItems.value.filter((_, i) => i !== index))
}

function updateGalleryItem(index: number, field: keyof CommerceGalleryItem, value: string) {
  writeGallery(
    galleryItems.value.map((item, i) => (i === index ? { ...item, [field]: value } : item)),
  )
}

async function save() {
  if (!form.name.trim()) {
    ElMessage.warning('请填写工具名称')
    return
  }
  if (!form.category.trim()) {
    ElMessage.warning('请填写所属分类')
    return
  }
  if (!editing.value && !form.toolKey.trim()) {
    ElMessage.warning('请填写工具标识（toolKey）')
    return
  }
  if (!schemaCheck.value.ok) {
    ElMessage.error(schemaCheck.value.error || 'schema 格式有误')
    return
  }

  const payload: CommerceToolAdminRequest = {
    scene: form.scene,
    category: form.category.trim(),
    name: form.name.trim(),
    description: form.description,
    prompt: form.prompt,
    form: form.form,
    glyph: form.glyph,
    // 文字模式传空串 → 后端把 icon_url 置空；图片模式才写入地址
    iconUrl: iconMode.value === 'image' ? form.iconUrl.trim() : '',
    accent: form.accent,
    sortOrder: form.sortOrder,
    status: form.status,
    // 空文本 → {} → 后端把 form_schema 置空，前台退回按 form 推导的旧渲染
    formSchema: schemaCheck.value.value ?? {},
  }

  submitting.value = true
  try {
    if (editing.value) {
      await updateCommerceTool(editing.value.id, payload)
      ElMessage.success('已保存，前台刷新即可看到')
    } else {
      await createCommerceTool({ ...payload, toolKey: form.toolKey.trim() })
      ElMessage.success('已新增工具')
    }
    drawerVisible.value = false
    await ensureCategories()
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    submitting.value = false
  }
}

/* ------------------------------ 行操作 ------------------------------ */

async function setStatus(row: CommerceToolAdmin, status: 'ACTIVE' | 'DELETED') {
  try {
    await updateCommerceTool(row.id, { status })
    ElMessage.success(status === 'ACTIVE' ? '已恢复，前台目录重新可见' : '已下架，前台目录不再展示')
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '操作失败'))
  }
}

async function duplicate(row: CommerceToolAdmin) {
  try {
    const copy = await duplicateCommerceTool(row.id)
    ElMessage.success(`已复制为 ${copy.toolKey}`)
    await ensureCategories()
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '复制失败'))
  }
}

function remove(row: CommerceToolAdmin) {
  ElMessageBox.confirm(
    `确认下架「${row.name}」？下架后前台不再展示，数据保留，随时可以恢复。`,
    '下架确认',
    { type: 'warning', confirmButtonText: '确认下架', cancelButtonText: '取消' },
  )
    .then(async () => {
      try {
        await deleteCommerceTool(row.id)
        ElMessage.success('已下架')
        if (list.value.length === 1 && query.page > 1) query.page -= 1
        await fetchList()
      } catch (error) {
        ElMessage.error(toUserFacingError(error, '下架失败'))
      }
    })
    .catch(() => undefined)
}

/** 彻底删除：物理删行，不可恢复，所以只对已下架的条目开放 */
function purge(row: CommerceToolAdmin) {
  ElMessageBox.confirm(
    `彻底删除「${row.name}」？这一行会从数据库里真正删掉，无法恢复，只能重新手工建。`,
    '彻底删除确认',
    {
      type: 'error',
      confirmButtonText: '彻底删除',
      cancelButtonText: '取消',
      confirmButtonClass: 'el-button--danger',
    },
  )
    .then(async () => {
      try {
        await purgeCommerceTool(row.id)
        ElMessage.success('已彻底删除')
        if (list.value.length === 1 && query.page > 1) query.page -= 1
        await fetchList()
      } catch (error) {
        ElMessage.error(toUserMessage(error, 'delete'))
      }
    })
    .catch(() => undefined)
}

/* ------------------------------ 展示辅助 ------------------------------ */

function formLabel(value: string) {
  return COMMERCE_FORM_OPTIONS.find((item) => item.value === value)?.label ?? value
}

const previewColor = computed(() => form.accent || '#2563eb')

/** 预览按当前选中的图标形态走：文字模式忽略已填的图片地址 */
const previewIconUrl = computed(() => (iconMode.value === 'image' ? form.iconUrl.trim() : ''))

onMounted(async () => {
  access.value = await probeCommerceAdmin()
  await ensureCategories()
  await fetchList()
})
</script>

<template>
  <div class="admin-page">
    <input
      ref="assetInput"
      type="file"
      :accept="COMMERCE_ASSET_ACCEPT"
      class="asset-input"
      @change="onAssetPicked"
    />

    <header class="admin-page__head">
      <h1>{{ pageTitle }}</h1>
      <p>{{ pageIntro }}</p>
    </header>

    <el-alert
      v-if="access.access === 'offline'"
      class="admin-alert"
      type="warning"
      :closable="false"
      show-icon
      title="后端管理接口不可用"
    >
      <template #default>{{ access.message }}</template>
    </el-alert>

    <el-card shadow="never">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索名称 / toolKey / 分类"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="search"
          @clear="search"
        />
        <el-select
          v-model="query.category"
          placeholder="全部分类"
          clearable
          class="admin-toolbar__category"
          @change="search"
        >
          <el-option v-for="item in categories" :key="item" :label="item" :value="item" />
        </el-select>
        <el-select v-model="query.status" class="admin-toolbar__status" @change="search">
          <el-option label="全部状态" value="all" />
          <el-option
            v-for="item in COMMERCE_STATUS_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select v-model="query.sort" class="admin-toolbar__status" @change="search">
          <el-option
            v-for="item in COMMERCE_SORT_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-button type="primary" plain @click="search">查询</el-button>
        <el-button @click="reset">重置</el-button>
        <span class="admin-toolbar__spacer" />
        <el-button @click="refresh">刷新</el-button>
        <el-button type="primary" @click="openCreate">新增工具</el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe>
        <el-table-column prop="id" label="ID" width="64" />
        <el-table-column label="工具" min-width="220">
          <template #default="{ row }">
            <div class="tool-cell">
              <span class="tool-cell__glyph" :style="{ background: row.accent || '#2563eb' }">
                <CommerceIcon :glyph="row.glyph" :icon-url="row.iconUrl" />
              </span>
              <div class="tool-cell__text">
                <div class="tool-cell__name">{{ row.name }}</div>
                <div class="tool-cell__key">{{ row.toolKey }}</div>
              </div>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="category" label="分类" width="130" show-overflow-tooltip />
        <el-table-column label="参数面板" width="110">
          <template #default="{ row }">{{ formLabel(row.form) }}</template>
        </el-table-column>
        <el-table-column label="表单 / 案例" width="130">
          <template #default="{ row }">
            <el-tag v-if="row.formSchema" type="success" size="small">已配置</el-tag>
            <el-tag v-else type="info" size="small">按形态兜底</el-tag>
            <span v-if="row.formSchema?.gallery?.length" class="case-count">
              {{ row.formSchema.gallery.length }} 例
            </span>
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="排序" width="70" />
        <el-table-column label="状态" width="86">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'" size="small">
              {{ COMMERCE_STATUS_TEXT[row.status] || row.status }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="更新时间" width="150">
          <template #default="{ row }">
            <span class="muted">{{ (row.updatedAt || '').replace('T', ' ').slice(0, 16) || '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="250" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button link @click="duplicate(row)">复制</el-button>
            <el-button
              v-if="row.status === 'ACTIVE'"
              link
              type="danger"
              @click="remove(row)"
            >下架</el-button>
            <template v-else>
              <el-button link type="success" @click="setStatus(row, 'ACTIVE')">恢复</el-button>
              <el-button link type="danger" @click="purge(row)">彻底删除</el-button>
            </template>
          </template>
        </el-table-column>
      </el-table>

      <div class="admin-table__pager">
        <el-pagination
          v-model:current-page="query.page"
          v-model:page-size="query.pageSize"
          :total="total"
          :page-sizes="[10, 20, 50, 100]"
          layout="total, sizes, prev, pager, next"
          background
          @current-change="fetchList"
          @size-change="search"
        />
      </div>
    </el-card>

    <el-drawer
      v-model="drawerVisible"
      :title="editing ? `编辑工具 · ${editing.name}` : `新增${isPaintingScene ? '绘画' : '电商'}工具`"
      size="720px"
      destroy-on-close
    >
      <el-form label-position="top" class="drawer-form">
        <h3 class="section-title">基础信息</h3>

        <div class="form-grid">
          <el-form-item label="场景">
            <el-input
              :model-value="
                isPaintingScene ? '绘画（/painting 工具库）' : '电商（/e-commerce 工作台）'
              "
              disabled
            />
            <p class="form-hint">
              由当前页面固定：电商与绘画在后台是两个页面，避免建到错误的场景里
            </p>
          </el-form-item>
          <el-form-item label="工具标识（toolKey）">
            <el-input
              v-model="form.toolKey"
              :disabled="Boolean(editing)"
              placeholder="例如 display-stand-replace"
            />
            <p class="form-hint">
              {{ editing ? '稳定标识，创建后不可修改；需要新标识请用「复制」' : '小写字母、数字与连字符' }}
            </p>
          </el-form-item>
          <el-form-item label="所属分类">
            <el-select
              v-model="form.category"
              filterable
              allow-create
              default-first-option
              placeholder="选择或输入新分类"
            >
              <el-option v-for="item in categories" :key="item" :label="item" :value="item" />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item label="工具名称">
          <el-input v-model="form.name" placeholder="例如 展示台座替换大师" />
        </el-form-item>

        <el-form-item label="一句话简介">
          <el-input v-model="form.description" placeholder="展示在工具卡片上" />
        </el-form-item>

        <div class="form-grid form-grid--three">
          <el-form-item label="参数面板形态">
            <el-select v-model="form.form">
              <el-option
                v-for="item in COMMERCE_FORM_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              >
                <span>{{ item.label }}</span>
                <span class="option-hint">{{ item.hint }}</span>
              </el-option>
            </el-select>
          </el-form-item>
          <el-form-item label="排序号">
            <el-input-number v-model="form.sortOrder" :min="0" :step="10" controls-position="right" />
          </el-form-item>
          <el-form-item label="状态">
            <el-select v-model="form.status">
              <el-option label="正常（前台可见）" value="ACTIVE" />
              <el-option label="已下架" value="DELETED" />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item label="图标形式">
          <el-radio-group v-model="iconMode">
            <el-radio-button value="text">文字 / 字体图标</el-radio-button>
            <el-radio-button value="image">自定义图片</el-radio-button>
          </el-radio-group>
          <p class="form-hint">
            {{ iconMode === 'image' ? '填图片地址即显示图片，图片会铺满图标底色区域' : 'remixicon 类名以 ri- 开头，其余按单字渲染' }}
          </p>
        </el-form-item>

        <div class="form-grid">
          <el-form-item v-if="iconMode === 'text'" label="图标文字 / 类名">
            <el-input v-model="form.glyph" placeholder="ri-store-3-line 或单个汉字" />
            <p class="form-hint">例如 ri-store-3-line、ri-gift-line，或「台」「饰」这类单字</p>
          </el-form-item>
          <el-form-item v-else label="图标图片">
            <div class="asset-row">
              <el-input v-model="form.iconUrl" placeholder="https://… 或 /media/commerce/…" />
              <el-button :loading="uploading" @click="pickAsset({ type: 'icon' })">上传</el-button>
            </div>
            <p class="form-hint">支持 PNG / JPG / WEBP / GIF，单张不超过 5MB，建议正方形</p>
          </el-form-item>
          <el-form-item label="主题色">
            <div class="color-row">
              <el-color-picker v-model="form.accent" />
              <el-input v-model="form.accent" placeholder="#f07a38" />
            </div>
            <p class="form-hint">图标底色；用图片且不透明时基本看不到</p>
          </el-form-item>
        </div>

        <div class="tool-preview">
          <span class="tool-cell__glyph tool-cell__glyph--lg" :style="{ background: previewColor }">
            <CommerceIcon :glyph="form.glyph" :icon-url="previewIconUrl" fit="contain" />
          </span>
          <div>
            <div class="tool-cell__name">{{ form.name || '工具名称' }}</div>
            <div class="tool-cell__key">{{ form.description || '一句话简介' }}</div>
          </div>
        </div>

        <h3 class="section-title">提示词模板</h3>
        <el-form-item label="提交给模型的提示词">
          <el-input
            v-model="form.prompt"
            type="textarea"
            :rows="4"
            placeholder="例如：替换商品展示台座，并保持商品材质和品牌信息不变。"
          />
          <p class="form-hint">
            用户在表单里填的参数会由后端拼进系统提示词，这里写的是「默认意图」。
          </p>
        </el-form-item>

        <h3 class="section-title">
          表单 schema
          <span class="section-title__tail">上传槽 / 参数 / 说明 / 案例 / 积分</span>
        </h3>

        <div class="schema-toolbar">
          <el-button size="small" @click="applyTemplate">插入模板</el-button>
          <el-button size="small" @click="formatSchema">格式化</el-button>
          <span class="admin-toolbar__spacer" />
          <span v-if="schemaCheck.ok" class="schema-ok">JSON 正常</span>
          <span v-else class="schema-bad">{{ schemaCheck.error }}</span>
        </div>

        <el-input
          v-model="schemaText"
          type="textarea"
          :rows="14"
          class="schema-editor"
          placeholder='留空表示不配置，前台按「参数面板形态」推导上传槽。例如 {"uploads":[{"key":"product","label":"上传商品图"}]}'
        />

        <div v-if="schemaSummary" class="schema-summary">
          <span>上传槽 {{ schemaSummary.uploads }}</span>
          <span>参数字段 {{ schemaSummary.fields }}</span>
          <span>案例 {{ schemaSummary.gallery }}</span>
          <span>右栏说明 {{ schemaSummary.hasGuide ? '有' : '无' }}</span>
          <span>积分提示 {{ schemaSummary.hasCredits ? '有' : '无' }}</span>
        </div>

        <h3 class="section-title">
          使用指南
          <span class="section-title__tail">schema.guide：简介 + 步骤 + 技巧</span>
        </h3>

        <p class="form-hint case-hint">
          只写这个工具**独有**的操作要点。页面本身已经写着「先传图、再点生成」，
          这里再重复一遍等于占地方。修改会立刻写回上面的 schema 文本。
        </p>

        <el-form-item label="指南开头语">
          <el-input
            :model-value="guideDraft.intro"
            placeholder="例如：去掉背景只留主体，边缘不发白、不镂空"
            @update:model-value="(value: string) => writeGuide({ intro: value })"
          />
        </el-form-item>

        <div class="form-grid">
          <el-form-item label="操作步骤（一行一条）">
            <el-input
              type="textarea"
              :rows="4"
              :model-value="guideDraft.steps"
              placeholder="上传主体清晰的图片&#10;选择边缘精细度&#10;点生成，等待 30–60 秒"
              @update:model-value="(value: string) => writeGuide({ steps: value })"
            />
          </el-form-item>
          <el-form-item label="实用技巧（一行一条）">
            <el-input
              type="textarea"
              :rows="4"
              :model-value="guideDraft.tips"
              placeholder="主体与背景反差越大，边缘越干净&#10;发丝、绒毛选「精细」档"
              @update:model-value="(value: string) => writeGuide({ tips: value })"
            />
          </el-form-item>
        </div>

        <h3 class="section-title">
          案例轮播
          <span class="section-title__tail">工作台还没有生成结果时展示的示例图</span>
        </h3>

        <p class="form-hint case-hint">
          建议每个工具配 2–4 张：第一张最好是「成品效果」，后面可放前后对比。
          URL 支持外链与站内路径（如 /e-commerce/cases/xxx.jpg）。
        </p>

        <div v-if="!galleryItems.length" class="case-empty">
          还没有案例。<el-button link type="primary" @click="addGalleryItem">添加第一张</el-button>
        </div>

        <div v-for="(item, index) in galleryItems" :key="index" class="case-card">
          <div class="case-card__thumb">
            <img v-if="item.url" :src="item.url" :alt="item.title || '案例'" />
            <span v-else>无图</span>
          </div>
          <div class="case-card__fields">
            <div class="asset-row">
              <el-input
                :model-value="item.url || ''"
                size="small"
                placeholder="图片地址 https://… 或点右侧上传"
                @update:model-value="(value: string) => updateGalleryItem(index, 'url', value)"
              />
              <el-button
                size="small"
                :loading="uploading"
                @click="pickAsset({ type: 'gallery', index })"
              >上传</el-button>
            </div>
            <el-input
              :model-value="item.title || ''"
              size="small"
              placeholder="标题，例如 白底商品图"
              @update:model-value="(value: string) => updateGalleryItem(index, 'title', value)"
            />
            <el-input
              :model-value="item.caption || ''"
              size="small"
              placeholder="一句话说明，例如 替换为木纹展台并保留品牌标签"
              @update:model-value="(value: string) => updateGalleryItem(index, 'caption', value)"
            />
          </div>
          <el-button link type="danger" @click="removeGalleryItem(index)">移除</el-button>
        </div>

        <el-button v-if="galleryItems.length" class="case-add" @click="addGalleryItem">
          再添加一张
        </el-button>
      </el-form>

      <template #footer>
        <div class="drawer-footer">
          <span class="muted">保存后前台刷新即可看到，无需重启服务</span>
          <el-button @click="drawerVisible = false">取消</el-button>
          <el-button type="primary" :loading="submitting" @click="save">保存</el-button>
        </div>
      </template>
    </el-drawer>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.admin-page__head {
  margin-bottom: 16px;
}

.admin-page__head h1 {
  font-size: 18px;
  font-weight: 700;
  color: #1f2937;
}

.admin-page__head p {
  margin-top: 2px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #94a3b8;
}

.admin-page__head code {
  padding: 1px 4px;
  border-radius: 3px;
  background: rgba(148, 163, 184, 0.16);
  font-size: 12px;
}

.admin-alert {
  margin-bottom: 14px;
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__search {
  width: 220px;
}

.admin-toolbar__category {
  width: 160px;
}

.admin-toolbar__status {
  width: 140px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.tool-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}

.tool-cell__glyph {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  color: #fff;
  font-size: 12px;
  flex: none;
  overflow: hidden;
}

.tool-cell__glyph--lg {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  font-size: 16px;
}

.tool-cell__name {
  font-size: 13.5px;
  color: #1f2937;
}

.tool-cell__key {
  font-size: 12px;
  color: #94a3b8;
}

.case-count {
  margin-left: 6px;
  font-size: 12px;
  color: #94a3b8;
}

.muted {
  color: #94a3b8;
}

.asset-input {
  display: none;
}

.asset-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.drawer-form {
  padding: 0 4px 12px;
}

.section-title {
  margin: 20px 0 10px;
  font-size: 13.5px;
  font-weight: 700;
  color: #1f2937;
}

.section-title:first-child {
  margin-top: 0;
}

.section-title__tail {
  margin-left: 8px;
  font-weight: 400;
  font-size: 12px;
  color: #94a3b8;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 14px;
}

.form-grid--three {
  grid-template-columns: 1fr 1fr 1fr;
}

.form-hint {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: #94a3b8;
}

.color-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.option-hint {
  float: right;
  margin-left: 12px;
  font-size: 12px;
  color: #94a3b8;
}

.tool-preview {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 6px;
  padding: 12px 14px;
  border: 1px dashed #e2e8f0;
  border-radius: 8px;
  background: #fafbfc;
}

.schema-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.schema-ok {
  font-size: 12px;
  color: #16a34a;
}

.schema-bad {
  font-size: 12px;
  color: #dc2626;
}

.schema-editor :deep(textarea) {
  font-family: 'JetBrains Mono', 'Cascadia Code', Consolas, monospace;
  font-size: 12.5px;
  line-height: 1.6;
}

.schema-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 8px;
  font-size: 12px;
  color: #64748b;
}

.case-hint {
  margin-bottom: 10px;
}

.case-empty {
  padding: 14px;
  border: 1px dashed #e2e8f0;
  border-radius: 8px;
  text-align: center;
  font-size: 13px;
  color: #94a3b8;
}

.case-card {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 10px;
  padding: 10px;
  border: 1px solid #eef2f6;
  border-radius: 8px;
}

.case-card__thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 84px;
  height: 84px;
  border-radius: 6px;
  background: #f1f5f9;
  font-size: 12px;
  color: #cbd5e1;
  flex: none;
  overflow: hidden;
}

.case-card__thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.case-card__fields {
  display: flex;
  flex-direction: column;
  gap: 6px;
  flex: 1;
  min-width: 0;
}

.case-add {
  width: 100%;
  border-style: dashed;
}

.drawer-footer {
  display: flex;
  align-items: center;
  gap: 10px;
}

.drawer-footer .muted {
  flex: 1;
  font-size: 12px;
}
</style>
