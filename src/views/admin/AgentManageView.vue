<script setup lang="ts">
/**
 * 智能体管理（后台清单）
 * ---------------------
 * 对接 `GET/POST/PUT/DELETE /api/admin/v1/agents`（见 src/api/agentAdmin.ts）。
 *
 * 与前台「超级智能体」目录的区别：这里**含软删除（DELETED）的条目**，并且能看到
 * `systemPrompt`、发布状态、归属用户等后台字段，覆盖全部站点。
 *
 * 写入侧 `PUT` 是**按字段更新**：请求里为 `null` 的字段保持原值，集合传 `[]` 表示清空
 * （与 `/models` 的「整体替换」不同）。因此「恢复」只需回传 `{ status: 'ACTIVE' }`；
 * 后台把 `status=DELETED` 视为软删除，历史会话不受影响。
 *
 * 分类下拉使用管理接口 `GET /api/admin/v1/agents/categories`（read-only）。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { fetchUserList, type AdminUser } from '@/api/admin'
import {
  AGENT_PUBLISH_STATUS_OPTIONS,
  AGENT_PUBLISH_STATUS_TEXT,
  AGENT_SCOPE_OPTIONS,
  AGENT_SORT_OPTIONS,
  AGENT_STATUS_OPTIONS,
  AGENT_STATUS_TEXT,
  AGENT_TYPE_OPTIONS,
  AGENT_TYPE_TEXT,
  AGENT_UI_TYPE_OPTIONS,
  AGENT_VISIBILITY_OPTIONS,
  AGENT_VISIBILITY_TEXT,
  createAgentAdmin,
  deleteAgentAdmin,
  fetchAgentAdmin,
  fetchAgentAdmins,
  fetchAgentCategories,
  getAgentAccess,
  probeAgentAdmin,
  resetOfflineAgents,
  updateAgentAdmin,
  unpublishAgentAdmin,
  type AgentAdmin,
  type AgentAdminRequest,
  type AgentCategoryOption,
} from '@/api/agentAdmin'
import type { AgentPanelConfig, AgentPanelField } from '@/api/agent'
import { fetchAdminModels, type AdminModel } from '@/api/modelAdmin'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import {
  COMMERCE_ASSET_ACCEPT,
  uploadCommerceAsset,
} from '@/api/commerceAdmin'

const props = withDefaults(
  defineProps<{
    categoryKey?: string
    pageTitle?: string
    pageDescription?: string
    fixedClassify?: string
    childClassifyOptions?: string[]
  }>(),
  {
    categoryKey: '',
    pageTitle: '智能体管理',
    pageDescription: '',
    fixedClassify: '',
    childClassifyOptions: () => [],
  },
)

const EDUCATION_UPLOAD_PRESETS = [
  { value: 'image/*', label: '图片（常见图片格式）' },
  { value: '.mp3,.wav', label: '音频（MP3、WAV）' },
  { value: 'image/*,.mp3,.wav', label: '图片和音频（MP3、WAV）' },
  { value: 'custom', label: '自定义' },
]
const customUploadFieldKeys = reactive(new Set<string>())

const scopedCategory = computed(() =>
  categories.value.find((item) => item.key === props.categoryKey),
)
const isScoped = computed(() => Boolean(props.categoryKey))

/* ------------------------------ 列表查询 ------------------------------ */

const query = reactive({
  keyword: '',
  categoryId: undefined as number | undefined,
  agentType: 'all',
  status: 'all',
  visibility: 'all',
  publishStatus: 'all',
  sort: 'updated',
  hot: 'all',
  page: 1,
  pageSize: 10,
})

const list = ref<AgentAdmin[]>([])
const total = ref(0)
const loading = ref(false)
const categories = ref<AgentCategoryOption[]>([])
const access = ref(getAgentAccess())

async function fetchList() {
  loading.value = true
  try {
    const page = await fetchAgentAdmins({
      page: query.page - 1,
      size: query.pageSize,
      keyword: query.keyword,
      categoryId: query.categoryId,
      agentType: query.agentType === 'all' ? undefined : query.agentType,
      status: query.status === 'all' ? undefined : query.status,
      visibility: query.visibility === 'all' ? undefined : query.visibility,
      publishStatus: query.publishStatus === 'all' ? undefined : query.publishStatus,
      sort: query.sort,
      hot: query.hot === 'all' ? undefined : query.hot === 'true',
    })
    list.value = page.items
    total.value = page.total
    access.value = getAgentAccess()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

async function ensureCategories() {
  categories.value = await fetchAgentCategories()
  if (props.categoryKey) {
    const category = categories.value.find((item) => item.key === props.categoryKey)
    if (!category) throw new Error(`分类 ${props.categoryKey} 尚未配置`)
    query.categoryId = category.id
  }
}

function search() {
  query.page = 1
  fetchList()
}

function reset() {
  Object.assign(query, {
    keyword: '',
    categoryId: scopedCategory.value?.id,
    agentType: 'all',
    status: 'all',
    visibility: 'all',
    publishStatus: 'all',
    sort: 'updated',
    hot: 'all',
    page: 1,
  })
  fetchList()
}

async function refresh() {
  access.value = await probeAgentAdmin()
  await ensureCategories()
  await fetchList()
}

function resetDemo() {
  resetOfflineAgents()
  ElMessage.success('本机演示数据已重置')
  search()
}

function formatTime(value?: string | null) {
  if (!value) return '—'
  return String(value).replace('T', ' ').slice(0, 16)
}

/* ------------------------------ 编辑弹窗 ------------------------------ */

const dialogVisible = ref(false)
const editing = ref<AgentAdmin | null>(null)
const submitting = ref(false)
const iconInput = ref<HTMLInputElement | null>(null)
const iconUploading = ref(false)
const ownerUsers = ref<AdminUser[]>([])
const ownerUsersLoading = ref(false)

interface AgentForm {
  name: string
  systemPrompt: string
  description: string
  iconUrl: string
  categoryId: number | undefined
  agentType: string
  ownerUserId: number | undefined
  visibility: string
  publishStatus: string
  status: string
  uiType: number
  scope: number
  classify: string
  childClassify: string
  /** 引用的电商工具 key：填了就是「表单形态」，详情页左侧多一块「开始创作」 */
  linkedToolKey: string
  chatSuggest: boolean
  chatPrologue: string
  sourceModel: string
  sourcePath: string
  uiBg: string
  score: number | undefined
  sortOrder: number | undefined
  seeCount: number | undefined
  useCount: number | undefined
  hot: boolean
  siteId: number | undefined
  tagsText: string
  abilityKeysText: string
  questionsText: string
  /**
   * 这个智能体用哪个对话模型（单选，留空 = 跟随站点默认）。
   *
   * 一个智能体只绑一个模型：systemPrompt 与工具集是围着某个模型调过的，换模型等于换脑子；
   * 而且前台据此不展示模型下拉，用户无法切到更贵的档位（站内没有余额与限流闸门）。
   */
  modelId: number | undefined
  uiConfig: AgentPanelConfig
}

function emptyForm(): AgentForm {
  return {
    name: '',
    systemPrompt: '',
    description: '',
    iconUrl: '',
    categoryId: scopedCategory.value?.id ?? categories.value[0]?.id,
    agentType: 'OFFICIAL',
    ownerUserId: undefined,
    visibility: 'PUBLIC',
    publishStatus: 'DRAFT',
    status: 'ACTIVE',
    uiType: 1,
    scope: 1,
    classify: props.fixedClassify,
    childClassify: '',
    linkedToolKey: '',
    chatSuggest: false,
    chatPrologue: '',
    sourceModel: '',
    sourcePath: '',
    uiBg: '',
    score: 5,
    sortOrder: 0,
    seeCount: 0,
    useCount: 0,
    hot: false,
    siteId: undefined,
    tagsText: '',
    abilityKeysText: '',
    questionsText: '',
    modelId: undefined,
    uiConfig: { enabled: false, title: '', description: '', icon: 'ri-sparkling-2-line', submitLabel: '发送任务', fields: [] },
  }
}

const form = reactive<AgentForm>(emptyForm())

/* ---------------- 对话模型选项 ---------------- */

const chatModels = ref<AdminModel[]>([])
const chatModelsLoading = ref(false)

/**
 * 可选的对话模型：只列 CHAT 类型，且属于「全局」或当前表单所属站点。
 *
 * 停用的模型仍然列出来（标灰禁用），因为编辑一个老智能体时，它绑的模型可能已经被停用 ——
 * 直接从选项里抹掉，下拉会显示成一个空白的 ID，运营看不出问题出在哪。
 */
const chatModelOptions = computed(() => {
  const siteId = form.siteId ?? null
  return chatModels.value
    .filter((model) => model.siteId === null || model.siteId === undefined || model.siteId === siteId)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.id - right.id)
})

function modelOptionLabel(model: AdminModel) {
  const parts = [model.modelName || model.modelKey, '对话']
  if (model.status !== 'ACTIVE') parts.push('已停用')
  if (!model.upstreamAvailable) parts.push('上游不可用')
  return parts.join(' · ')
}

async function loadChatModels() {
  if (chatModels.value.length > 0 || chatModelsLoading.value) return
  chatModelsLoading.value = true
  try {
    chatModels.value = await fetchAdminModels({ type: 'CHAT' })
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    chatModelsLoading.value = false
  }
}

function mergeOwnerUsers(users: AdminUser[]) {
  const merged = new Map(ownerUsers.value.map((item) => [item.id, item]))
  for (const user of users) merged.set(user.id, user)
  ownerUsers.value = [...merged.values()]
}

function ensureOwnerUserOption(ownerUserId?: number) {
  if (!ownerUserId || ownerUsers.value.some((item) => item.id === ownerUserId)) return
  ownerUsers.value.push({
    id: ownerUserId,
    username: `user-${ownerUserId}`,
    nickname: `用户 #${ownerUserId}`,
    status: 'active',
    createdAt: '',
    remark: '',
  })
}

async function loadOwnerUsers(keyword = '') {
  ownerUsersLoading.value = true
  try {
    const result = await fetchUserList({
      keyword: keyword.trim(),
      status: 'all',
      page: 1,
      pageSize: 100,
    })
    mergeOwnerUsers(result.list)
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    ownerUsersLoading.value = false
  }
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

function openCreate() {
  editing.value = null
  Object.assign(form, emptyForm())
  dialogVisible.value = true
  void loadOwnerUsers()
}

async function openEdit(row: AgentAdmin) {
  try {
    const detail = await fetchAgentAdmin(row.id)
    editing.value = detail
    Object.assign(form, {
      name: detail.name || '',
      systemPrompt: detail.systemPrompt || '',
      description: detail.description || '',
      iconUrl: detail.iconUrl || '',
      categoryId: detail.categoryId ?? undefined,
      agentType: detail.agentType || 'OFFICIAL',
      ownerUserId: detail.ownerUserId ?? undefined,
      visibility: detail.visibility || 'PUBLIC',
      publishStatus: detail.publishStatus || 'DRAFT',
      status: detail.status || 'ACTIVE',
      uiType: detail.uiType ?? 1,
      scope: detail.scope ?? 1,
      classify: detail.classify || '',
      childClassify: detail.childClassify || '',
      linkedToolKey: detail.linkedToolKey || '',
      chatSuggest: Boolean(detail.chatSuggest),
      chatPrologue: detail.chatPrologue || '',
      sourceModel: detail.sourceModel || '',
      sourcePath: detail.sourcePath || '',
      uiBg: detail.uiBg || '',
      score: detail.score === null || detail.score === undefined ? undefined : Number(detail.score),
      sortOrder: detail.sortOrder ?? 0,
      seeCount: detail.seeCount ?? 0,
      useCount: detail.useCount ?? 0,
      hot: Boolean(detail.hot),
      siteId: detail.siteId ?? undefined,
      tagsText: (detail.tags || []).join('\n'),
      abilityKeysText: (detail.abilityKeys || []).join('\n'),
      questionsText: (detail.questions || []).join('\n'),
      // 兼容两种存量数据：优先取默认模型标记，退而取列表第一个（老数据可能只放了列表没标默认）。
      modelId: detail.defaultModelId ?? (detail.modelIds || [])[0] ?? undefined,
      uiConfig: clonePanelConfig(detail.uiConfig),
    })
    ensureOwnerUserOption(detail.ownerUserId ?? undefined)
    dialogVisible.value = true
    await loadOwnerUsers()
    // 模型下拉是懒加载的（只在展开时拉），但回填时得先有选项，否则下拉会显示成一个空 ID。
    await loadChatModels()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  }
}

async function openCopy(row: AgentAdmin) {
  try {
    const detail = await fetchAgentAdmin(row.id)
    editing.value = null
    Object.assign(form, {
      ...emptyForm(),
      name: `${detail.name || '未命名'} - 副本`,
      systemPrompt: detail.systemPrompt || '',
      description: detail.description || '',
      iconUrl: detail.iconUrl || '',
      categoryId: scopedCategory.value?.id ?? detail.categoryId ?? undefined,
      agentType: detail.agentType || 'OFFICIAL',
      visibility: detail.visibility || 'PUBLIC',
      publishStatus: 'DRAFT',
      status: 'ACTIVE',
      uiType: detail.uiType ?? 1,
      scope: detail.scope ?? 1,
      classify: props.fixedClassify || detail.classify || '',
      childClassify: detail.childClassify || '',
      chatSuggest: Boolean(detail.chatSuggest),
      chatPrologue: detail.chatPrologue || '',
      sourceModel: detail.sourceModel || '',
      sourcePath: '',
      uiBg: detail.uiBg || '',
      score: detail.score === null || detail.score === undefined ? 5 : Number(detail.score),
      sortOrder: detail.sortOrder ?? 0,
      hot: false,
      tagsText: (detail.tags || []).join('\n'),
      abilityKeysText: (detail.abilityKeys || []).join('\n'),
      questionsText: (detail.questions || []).join('\n'),
      // 兼容两种存量数据：优先取默认模型标记，退而取列表第一个（老数据可能只放了列表没标默认）。
      modelId: detail.defaultModelId ?? (detail.modelIds || [])[0] ?? undefined,
      uiConfig: clonePanelConfig(detail.uiConfig),
    })
    dialogVisible.value = true
    await loadOwnerUsers()
    // 模型下拉是懒加载的（只在展开时拉），但回填时得先有选项，否则下拉会显示成一个空 ID。
    await loadChatModels()
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '复制智能体失败'))
  }
}

/** 逗号 / 顿号 / 分号 / 换行 分隔成去空列表 */
function splitList(text: string): string[] {
  return String(text || '')
    .split(/[\n,，、;；]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function clonePanelConfig(config?: AgentPanelConfig | Record<string, never> | null): AgentPanelConfig {
  if (!config || !('fields' in config) || !Array.isArray(config.fields)) return emptyForm().uiConfig
  return JSON.parse(JSON.stringify(config)) as AgentPanelConfig
}

function addPanelField() {
  form.uiConfig.enabled = true
  form.uiConfig.fields.push({ key: `field_${form.uiConfig.fields.length + 1}`, label: '新字段', type: 'text' })
}

function removePanelField(index: number) {
  const [removed] = form.uiConfig.fields.splice(index, 1)
  if (removed) customUploadFieldKeys.delete(removed.key)
}

function fieldOptionsText(field: AgentPanelField): string {
  return (field.options || []).join('\n')
}

function setFieldOptions(field: AgentPanelField, text: string) {
  field.options = splitList(text)
}

function uploadPreset(field: AgentPanelField): string {
  if (customUploadFieldKeys.has(field.key)) return 'custom'
  const value = field.accept?.trim() || 'image/*'
  return EDUCATION_UPLOAD_PRESETS.some((preset) => preset.value === value) ? value : 'custom'
}

function setUploadPreset(field: AgentPanelField, value: string) {
  if (value === 'custom') {
    customUploadFieldKeys.add(field.key)
    return
  }
  customUploadFieldKeys.delete(field.key)
  field.accept = value
}

function buildPayload(): AgentAdminRequest {
  return {
    name: form.name.trim(),
    systemPrompt: form.systemPrompt.trim(),
    description: form.description.trim(),
    iconUrl: form.iconUrl.trim(),
    categoryId: scopedCategory.value?.id ?? form.categoryId ?? null,
    agentType: form.agentType,
    ownerUserId: form.ownerUserId ?? null,
    visibility: form.visibility,
    publishStatus: form.publishStatus,
    status: form.status,
    uiType: form.uiType,
    scope: form.scope,
    classify: props.fixedClassify || form.classify.trim(),
    childClassify: form.childClassify.trim(),
    linkedToolKey: isScoped.value ? '' : form.linkedToolKey.trim(),
    chatSuggest: form.chatSuggest,
    chatPrologue: form.chatPrologue.trim(),
    sourceModel: form.sourceModel.trim(),
    sourcePath: form.sourcePath.trim(),
    uiBg: form.uiBg.trim(),
    score: form.score ?? null,
    sortOrder: form.sortOrder ?? null,
    seeCount: form.seeCount ?? null,
    useCount: form.useCount ?? null,
    hot: form.hot,
    siteId: form.siteId ?? null,
    tags: splitList(form.tagsText),
    abilityKeys: splitList(form.abilityKeysText),
    questions: splitList(form.questionsText),
    // 一个智能体只绑一个模型：列表与默认值必须是同一个，否则后端的「默认值必须在列表内」校验会拦。
    modelIds: form.modelId === undefined ? [] : [form.modelId],
    defaultModelId: form.modelId ?? null,
    uiConfig: form.uiConfig.enabled ? {
      ...form.uiConfig,
      fields: form.uiConfig.fields.map((field) => ({
        ...field,
        key: field.key.trim(),
        label: field.label.trim(),
        options: field.options?.map((item) => item.trim()).filter(Boolean),
      })),
    } : {},
  }
}

function panelConfigError(config: AgentPanelConfig): string {
  if (!config.enabled) return ''
  const keys = new Set<string>()
  for (const [index, field] of config.fields.entries()) {
    const position = `第 ${index + 1} 个面板字段`
    const key = field.key.trim()
    if (!key) return `${position}缺少字段 key`
    if (!field.label.trim()) return `${position}缺少字段标签`
    if (keys.has(key)) return `面板字段 key「${key}」重复`
    keys.add(key)
    if ((field.type === 'choice' || field.type === 'select') && !field.options?.some((item) => item.trim())) {
      return `${position}是选择控件，但还没有配置选项`
    }
    if (field.type === 'upload') {
      const unsupported = (field.accept || 'image/*')
        .split(',')
        .map((rule) => rule.trim().toLowerCase())
        .filter(Boolean)
        .some((rule) => {
          if (rule.startsWith('image/') || rule.startsWith('audio/')) return false
          return !['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.mp3', '.wav', '.m4a', '.ogg', '.webm'].includes(rule)
        })
      if (unsupported) return `${position}目前仅支持图片和音频格式`
    }
  }
  return ''
}

async function submit() {
  if (submitting.value) return

  const payload = buildPayload()
  if (!payload.name) {
    ElMessage.warning('请填写智能体名称')
    return
  }
  if (!payload.systemPrompt) {
    ElMessage.warning('请填写系统提示词')
    return
  }
  if (isScoped.value && !payload.childClassify) {
    ElMessage.warning('请选择教育子分类')
    return
  }
  if (
    payload.score !== null &&
    payload.score !== undefined &&
    (payload.score < 0 || payload.score > 10)
  ) {
    ElMessage.warning('评分区间为 0 - 10')
    return
  }
  if (payload.defaultModelId && !(payload.modelIds || []).includes(payload.defaultModelId)) {
    ElMessage.warning('模型选择异常，请重新选择对话模型')
    return
  }
  const panelError = panelConfigError(form.uiConfig)
  if (panelError) {
    ElMessage.warning(panelError)
    return
  }

  submitting.value = true
  let saved = false
  try {
    if (editing.value) {
      await updateAgentAdmin(editing.value.id, payload)
      ElMessage.success('已保存智能体')
    } else {
      await createAgentAdmin(payload)
      ElMessage.success('已新增智能体')
    }
    dialogVisible.value = false
    saved = true
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    submitting.value = false
  }
  if (saved) await fetchList()
}

/** 临时下架保留发布状态；真正删除恢复时才回到草稿。 */
async function restore(row: AgentAdmin) {
  try {
    await updateAgentAdmin(row.id, { status: 'ACTIVE' })
    ElMessage.success(row.status === 'UNPUBLISHED' ? '已恢复上架' : '已恢复，发布状态重置为草稿')
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '恢复失败'))
  }
}

function remove(row: AgentAdmin) {
  const educationScoped = isScoped.value
  ElMessageBox.confirm(
    educationScoped
      ? `确认下架智能体「${row.name}」？下架后前台不可见，配置与历史会话会保留，之后仍可恢复。`
      : `确认删除智能体「${row.name}」？这是软删除，历史会话不受影响，之后仍可恢复。`,
    educationScoped ? '下架确认' : '删除确认',
    {
      type: 'warning',
      confirmButtonText: educationScoped ? '确认下架' : '确认删除',
      cancelButtonText: '取消',
    },
  )
    .then(async () => {
      try {
        if (educationScoped) await unpublishAgentAdmin(row.id)
        else await deleteAgentAdmin(row.id)
        ElMessage.success(educationScoped ? '已下架' : '已删除')
        if (list.value.length === 1 && query.page > 1) query.page -= 1
        await fetchList()
      } catch (error) {
        ElMessage.error(toUserMessage(error, 'delete'))
      }
    })
    .catch(() => undefined)
}

onMounted(async () => {
  access.value = await probeAgentAdmin()
  await ensureCategories()
  await fetchList()
})
</script>

<template>
  <div class="admin-page">
    <input
      ref="iconInput"
      class="asset-input"
      type="file"
      :accept="COMMERCE_ASSET_ACCEPT"
      @change="onIconPicked"
    />
    <header class="admin-page__head">
      <h1>{{ props.pageTitle }}</h1>
      <p v-if="props.pageDescription">{{ props.pageDescription }}</p>
      <p v-else>
        后台清单含<strong>软删除</strong>条目与全部站点，可查看系统提示词、发布状态与归属用户。
        删除为软删除，恢复后发布会回到「草稿」。
      </p>
    </header>

    <slot name="before-list" />

    <el-alert
      v-if="access.access === 'offline'"
      class="admin-alert"
      type="warning"
      :closable="false"
      show-icon
      title="后端管理接口不可用，当前为本机演示数据"
    >
      <template #default>{{ access.message }}</template>
    </el-alert>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索名称 / key / 分类"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="search"
          @clear="search"
        />
        <el-select
          v-model="query.categoryId"
          placeholder="全部分类"
          clearable
          :disabled="isScoped"
          class="admin-toolbar__category"
          @change="search"
        >
          <el-option
            v-for="item in categories"
            :key="item.id"
            :label="item.name"
            :value="item.id"
          />
        </el-select>
        <el-select v-model="query.agentType" class="admin-toolbar__type" @change="search">
          <el-option label="全部类型" value="all" />
          <el-option
            v-for="item in AGENT_TYPE_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select v-model="query.visibility" class="admin-toolbar__type" @change="search">
          <el-option label="全部可见性" value="all" />
          <el-option
            v-for="item in AGENT_VISIBILITY_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select v-model="query.publishStatus" class="admin-toolbar__type" @change="search">
          <el-option label="全部发布状态" value="all" />
          <el-option
            v-for="item in AGENT_PUBLISH_STATUS_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select v-model="query.status" class="admin-toolbar__status" @change="search">
          <el-option label="全部状态" value="all" />
          <el-option
            v-for="item in AGENT_STATUS_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select v-model="query.hot" class="admin-toolbar__status" @change="search">
          <el-option label="不限热门" value="all" />
          <el-option label="仅热门" value="true" />
          <el-option label="排除热门" value="false" />
        </el-select>
        <el-select v-model="query.sort" class="admin-toolbar__status" @change="search">
          <el-option
            v-for="item in AGENT_SORT_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-button type="primary" plain @click="search">查询</el-button>
        <el-button @click="reset">重置</el-button>
        <span class="admin-toolbar__spacer" />
        <el-button v-if="access.access === 'offline'" @click="resetDemo">重置演示数据</el-button>
        <el-button @click="refresh">刷新</el-button>
        <el-button type="primary" @click="openCreate">新增智能体</el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe>
        <el-table-column prop="id" label="ID" width="60" />
        <el-table-column label="名称" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">
            <span>{{ row.name || '未命名' }}</span>
            <span v-if="row.hot" class="tag-chip tag-chip--hot">热门</span>
          </template>
        </el-table-column>
        <el-table-column label="Key / SN" min-width="150" show-overflow-tooltip>
          <template #default="{ row }">{{ row.agentKey || row.sn || '—' }}</template>
        </el-table-column>
        <el-table-column label="分类" min-width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ row.categoryName || '—' }}</template>
        </el-table-column>
        <el-table-column v-if="isScoped" label="教育子分类" min-width="110" show-overflow-tooltip>
          <template #default="{ row }">{{ row.childClassify || '未分类' }}</template>
        </el-table-column>
        <el-table-column label="类型" width="76">
          <template #default="{ row }">
            <el-tag :type="row.agentType === 'OFFICIAL' ? 'primary' : 'info'" size="small">
              {{ AGENT_TYPE_TEXT[row.agentType as string] || row.agentType || '—' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="归属" width="90">
          <template #default="{ row }">
            <span v-if="row.ownerUserId" class="muted">用户 #{{ row.ownerUserId }}</span>
            <span v-else>平台</span>
          </template>
        </el-table-column>
        <el-table-column label="可见性" width="80">
          <template #default="{ row }">
            <el-tag :type="row.visibility === 'PUBLIC' ? 'success' : 'info'" size="small">
              {{ AGENT_VISIBILITY_TEXT[row.visibility as string] || row.visibility || '—' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="发布状态" width="92">
          <template #default="{ row }">
            <el-tag
              :type="
                row.publishStatus === 'PUBLISHED'
                  ? 'success'
                  : row.publishStatus === 'DELETED'
                    ? 'danger'
                    : 'warning'
              "
              size="small"
            >
              {{
                AGENT_PUBLISH_STATUS_TEXT[row.publishStatus as string] || row.publishStatus || '—'
              }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="82">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : row.status === 'UNPUBLISHED' ? 'warning' : 'danger'" size="small">
              {{ AGENT_STATUS_TEXT[row.status as string] || row.status || '—' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="评分" width="66">
          <template #default="{ row }">{{
            row.score === null || row.score === undefined ? '—' : row.score
          }}</template>
        </el-table-column>
        <el-table-column label="浏览 / 使用" width="104">
          <template #default="{ row }">{{ row.seeCount ?? 0 }} / {{ row.useCount ?? 0 }}</template>
        </el-table-column>
        <el-table-column v-if="isScoped" label="起始问题" width="82">
          <template #default="{ row }">{{ row.questions?.length ?? 0 }}</template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="排序" width="66" />
        <el-table-column label="更新时间" width="140">
          <template #default="{ row }">{{ formatTime(row.updatedAt) }}</template>
        </el-table-column>
        <el-table-column label="操作" :width="isScoped ? 190 : 150" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button v-if="isScoped" link type="primary" @click="openCopy(row)">复制</el-button>
            <el-button v-if="row.status === 'DELETED' || row.status === 'UNPUBLISHED'" link type="success" @click="restore(row)"
              >{{ row.status === 'UNPUBLISHED' || isScoped ? '恢复上架' : '恢复' }}</el-button
            >
            <el-button v-else link type="danger" @click="remove(row)">{{
              isScoped ? '下架' : '删除'
            }}</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="暂无智能体，点右上角「新增智能体」创建" />
        </template>
      </el-table>

      <div class="admin-table__pager">
        <el-pagination
          v-model:current-page="query.page"
          v-model:page-size="query.pageSize"
          layout="total, sizes, prev, pager, next"
          :total="total"
          :page-sizes="[10, 20, 50, 100]"
          @current-change="fetchList"
          @size-change="search"
        />
      </div>
    </el-card>

    <el-dialog v-model="dialogVisible" :title="editing ? '编辑智能体' : '新增智能体'" width="760px">
      <el-form label-position="top" @submit.prevent="submit">
        <div class="form-grid">
          <el-form-item label="名称（必填）">
            <el-input v-model="form.name" placeholder="前台显示名称" />
          </el-form-item>
          <el-form-item label="所属分类">
            <el-select
              v-model="form.categoryId"
              clearable
              :disabled="isScoped"
              placeholder="留空 = 不分类"
              style="width: 100%"
            >
              <el-option
                v-for="item in categories"
                :key="item.id"
                :label="item.name"
                :value="item.id"
              />
            </el-select>
          </el-form-item>
        </div>

        <el-form-item label="系统提示词（必填）">
          <el-input
            v-model="form.systemPrompt"
            type="textarea"
            :rows="5"
            placeholder="设定智能体的角色与回答约束"
          />
        </el-form-item>

        <el-form-item label="开场白（可选）">
          <el-input
            v-model="form.chatPrologue"
            type="textarea"
            :rows="2"
            placeholder="进入对话时展示的第一条消息"
          />
        </el-form-item>

        <el-form-item label="简介（可选）">
          <el-input v-model="form.description" type="textarea" :rows="2" />
        </el-form-item>

        <div class="form-grid">
          <el-form-item label="类型">
            <el-select v-model="form.agentType" style="width: 100%">
              <el-option
                v-for="item in AGENT_TYPE_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="归属用户">
            <el-select
              v-model="form.ownerUserId"
              clearable
              filterable
              remote
              :remote-method="loadOwnerUsers"
              :loading="ownerUsersLoading"
              placeholder="留空 = 平台官方"
              style="width: 100%"
              @visible-change="(visible: boolean) => visible && loadOwnerUsers()"
            >
              <el-option
                v-for="user in ownerUsers"
                :key="user.id"
                :label="`${user.nickname || user.username}（${user.username}，#${user.id}）`"
                :value="user.id"
              />
            </el-select>
            <p class="form-hint">留空即创建平台官方智能体（ownerUserId 为 null）。</p>
          </el-form-item>
        </div>

        <div class="form-grid form-grid--three">
          <el-form-item label="可见性">
            <el-select v-model="form.visibility" style="width: 100%">
              <el-option
                v-for="item in AGENT_VISIBILITY_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="发布状态">
            <el-select v-model="form.publishStatus" style="width: 100%">
              <el-option
                v-for="item in AGENT_PUBLISH_STATUS_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="状态">
            <el-select v-model="form.status" style="width: 100%">
              <el-option
                v-for="item in AGENT_STATUS_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
        </div>

        <div class="form-grid form-grid--three">
          <el-form-item label="评分（0 - 10）">
            <el-input-number
              v-model="form.score"
              :min="0"
              :max="10"
              :step="0.1"
              :precision="1"
              :controls="false"
              style="width: 100%"
            />
          </el-form-item>
          <el-form-item label="排序号">
            <el-input-number v-model="form.sortOrder" :min="0" style="width: 100%" />
          </el-form-item>
          <el-form-item label="所属站点 ID">
            <el-input-number
              v-model="form.siteId"
              :min="1"
              :controls="false"
              placeholder="留空 = 全局"
              style="width: 100%"
            />
          </el-form-item>
        </div>

        <div class="form-grid form-grid--three">
          <el-form-item label="浏览数">
            <el-input-number v-model="form.seeCount" :min="0" style="width: 100%" />
          </el-form-item>
          <el-form-item label="使用数">
            <el-input-number v-model="form.useCount" :min="0" style="width: 100%" />
          </el-form-item>
          <el-form-item label="标记">
            <div class="switch-inline">
              <el-checkbox v-model="form.hot" label="热门" />
              <el-checkbox v-model="form.chatSuggest" label="推荐提问" />
            </div>
          </el-form-item>
        </div>

        <div class="form-grid form-grid--three">
          <el-form-item label="渲染类型 uiType">
            <el-select v-model="form.uiType" style="width: 100%">
              <el-option
                v-for="item in AGENT_UI_TYPE_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="范围 scope">
            <el-select v-model="form.scope" style="width: 100%">
              <el-option
                v-for="item in AGENT_SCOPE_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="来源模型 / 路径">
            <el-input v-model="form.sourceModel" placeholder="来源模型" />
          </el-form-item>
        </div>

        <div class="form-grid">
          <el-form-item label="一级分类文案 classify">
            <el-input
              v-model="form.classify"
              :disabled="Boolean(props.fixedClassify)"
              placeholder="展示用分类名"
            />
          </el-form-item>
          <el-form-item label="二级分类文案 childClassify">
            <el-select
              v-if="props.childClassifyOptions.length"
              v-model="form.childClassify"
              filterable
              allow-create
              default-first-option
              placeholder="选择或输入教育子分类"
              style="width: 100%"
            >
              <el-option
                v-for="item in props.childClassifyOptions"
                :key="item"
                :label="item"
                :value="item"
              />
            </el-select>
            <el-input v-else v-model="form.childClassify" placeholder="可留空" />
          </el-form-item>
        </div>

        <div class="form-grid">
          <el-form-item label="来源路径 sourcePath">
            <el-input v-model="form.sourcePath" placeholder="/agents/xxx" />
          </el-form-item>
          <el-form-item label="智能体图标">
            <div class="icon-editor">
              <div class="icon-editor__row">
                <el-input v-model="form.iconUrl" placeholder="https://… 或 /media/commerce/…" />
                <el-button :loading="iconUploading" @click="pickIcon">上传</el-button>
                <el-button v-if="form.iconUrl" @click="form.iconUrl = ''">清除</el-button>
              </div>
              <div v-if="form.iconUrl" class="icon-editor__preview">
                <img :src="form.iconUrl" alt="智能体图标预览" />
                <span>当前图标预览</span>
              </div>
              <p class="form-hint">支持 PNG / JPG / WEBP / GIF，单张不超过 5MB，建议使用正方形图片。</p>
            </div>
          </el-form-item>
        </div>

        <el-form-item label="界面背景 uiBg">
          <el-input v-model="form.uiBg" placeholder="可选，背景图地址或主题标记" />
        </el-form-item>

        <el-form-item v-if="!isScoped" label="引用的电商工具 linkedToolKey">
          <el-input
            v-model="form.linkedToolKey"
            placeholder="如 one-click-background；留空 = 纯对话"
          />
          <p class="form-tip">
            填了就是「表单形态」：详情页左侧渲染该工具的上传槽与参数（schema 直接读工具，不复制），
            填完点「立即生成」走工具页同一条出图链路。工具下架或 key 写错会自动退回纯对话。
          </p>
        </el-form-item>

        <div class="form-grid">
          <el-form-item label="标签（换行或逗号分隔）">
            <el-input
              v-model="form.tagsText"
              type="textarea"
              :rows="3"
              placeholder="每行一个，如：编程 / 效率"
            />
          </el-form-item>
          <el-form-item label="能力标识 abilityKeys">
            <el-input
              v-model="form.abilityKeysText"
              type="textarea"
              :rows="3"
              placeholder="每行一个"
            />
          </el-form-item>
        </div>

        <div class="form-grid">
          <el-form-item label="推荐提问 questions">
            <el-input
              v-model="form.questionsText"
              type="textarea"
              :rows="3"
              placeholder="每行一个问题"
            />
          </el-form-item>
          <el-form-item label="对话模型">
            <el-select
              v-model="form.modelId"
              clearable
              filterable
              :loading="chatModelsLoading"
              placeholder="跟随站点默认模型"
              style="width: 100%"
              @visible-change="(visible: boolean) => visible && loadChatModels()"
            >
              <el-option
                v-for="model in chatModelOptions"
                :key="model.id"
                :label="modelOptionLabel(model)"
                :value="model.id"
                :disabled="model.status !== 'ACTIVE' || !model.upstreamAvailable"
              />
            </el-select>
            <p class="form-hint">
              只能选一个，前台不会给用户切换模型的入口。留空则跟随站点默认模型。
            </p>
          </el-form-item>
        </div>

        <el-divider content-position="left">左侧配置面板</el-divider>
        <el-form-item label="面板状态">
          <el-switch v-model="form.uiConfig.enabled" active-text="启用动态面板" inactive-text="普通对话" />
          <p class="form-hint">启用后，前台会根据下面的字段在对话左侧渲染面板；每个智能体可以拥有不同字段。</p>
        </el-form-item>
        <template v-if="form.uiConfig.enabled">
          <div class="form-grid">
            <el-form-item label="面板标题">
              <el-input v-model="form.uiConfig.title" placeholder="例如：开始批改" />
            </el-form-item>
            <el-form-item label="按钮文案">
              <el-input v-model="form.uiConfig.submitLabel" placeholder="例如：生成方案" />
            </el-form-item>
          </div>
          <div class="form-grid">
            <el-form-item label="说明文字">
              <el-input v-model="form.uiConfig.description" type="textarea" :rows="2" />
            </el-form-item>
            <el-form-item label="图标 class">
              <el-input v-model="form.uiConfig.icon" placeholder="ri-book-open-line" />
            </el-form-item>
          </div>
          <div class="panel-schema-list">
            <div v-for="(field, index) in form.uiConfig.fields" :key="`${field.key}-${index}`" class="panel-schema-row">
              <div class="form-grid form-grid--three">
                <el-input v-model="field.key" placeholder="字段 key" />
                <el-input v-model="field.label" placeholder="字段标签" />
                <el-select v-model="field.type" style="width: 100%">
                  <el-option label="按钮选项" value="choice" />
                  <el-option label="下拉选择" value="select" />
                  <el-option label="单行文本" value="text" />
                  <el-option label="多行文本" value="textarea" />
                  <el-option label="数字" value="number" />
                  <el-option label="上传说明" value="upload" />
                  <el-option label="勾选项" value="checkbox" />
                </el-select>
              </div>
              <div class="form-grid form-grid--three panel-schema-row__meta">
                <el-input :model-value="fieldOptionsText(field)" :disabled="field.type !== 'select' && field.type !== 'choice'" placeholder="选项：每行一个" @update:model-value="setFieldOptions(field, $event)" />
                <el-input v-model="field.placeholder" placeholder="占位提示" />
                <div class="panel-schema-row__actions">
                  <el-checkbox v-model="field.required" label="必填" />
                  <el-button link type="danger" @click="removePanelField(index)">删除</el-button>
                </div>
              </div>
              <div v-if="field.type === 'upload'" class="form-grid form-grid--three panel-schema-row__meta">
                <el-select
                  v-if="isScoped"
                  :model-value="uploadPreset(field)"
                  aria-label="附件类型预设"
                  @change="setUploadPreset(field, $event)"
                >
                  <el-option
                    v-for="preset in EDUCATION_UPLOAD_PRESETS"
                    :key="preset.value"
                    :label="preset.label"
                    :value="preset.value"
                  />
                </el-select>
                <el-input
                  v-if="!isScoped || uploadPreset(field) === 'custom'"
                  v-model="field.accept"
                  :placeholder="isScoped ? '自定义图片/音频类型，如 .mp3,.wav' : '允许类型，如 image/*'"
                />
                <el-input-number v-model="field.maxFiles" :min="1" :max="9" :controls="false" placeholder="最多文件数" style="width: 100%" />
                <el-input v-model="field.helpText" placeholder="上传说明" />
              </div>
            </div>
            <el-button type="primary" plain @click="addPanelField">添加字段</el-button>
          </div>
        </template>

        <p class="form-warn">
          后台 PUT 为<strong>按字段更新</strong>：留空的文本会写成空字符串，集合留空即清空。
        「已下架」保留当前发布状态；「已删除」是软删除，恢复后会回到草稿。
        </p>
      </el-form>
      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submit">保存</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.asset-input {
  display: none;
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

.admin-toolbar__type {
  width: 150px;
}

.admin-toolbar__status {
  width: 130px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.admin-table__pager {
  display: flex;
  justify-content: flex-end;
  margin-top: 14px;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 14px;
}

.form-tip {
  margin: 6px 0 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.6;
}

.form-grid--three {
  grid-template-columns: 1fr 1fr 1fr;
}

.switch-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  min-height: 32px;
}

.form-hint {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.5;
  color: #94a3b8;
}

.icon-editor {
  width: 100%;
}

.icon-editor__row {
  display: flex;
  gap: 8px;
  width: 100%;
}

.icon-editor__preview {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-top: 9px;
  color: #64748b;
  font-size: 12px;
}

.icon-editor__preview img {
  width: 42px;
  height: 42px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
  object-fit: contain;
}

.form-warn {
  margin: -4px 0 0;
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(217, 119, 6, 0.08);
  color: #b45309;
  font-size: 12px;
  line-height: 1.6;
}

.panel-schema-list {
  display: grid;
  gap: 10px;
  margin: -4px 0 16px;
  padding: 12px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fafafa;
}

.panel-schema-row {
  padding: 10px;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  background: #fff;
}

.panel-schema-row__meta {
  align-items: center;
  margin-top: 8px;
}

.panel-schema-row__actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.tag-chip {
  display: inline-block;
  margin-left: 6px;
  padding: 0 6px;
  border-radius: 4px;
  font-size: 12px;
  background: rgba(148, 163, 184, 0.18);
  color: #475569;
}

.tag-chip--hot {
  background: rgba(220, 38, 38, 0.12);
  color: #dc2626;
}

.muted {
  color: #94a3b8;
}
</style>
