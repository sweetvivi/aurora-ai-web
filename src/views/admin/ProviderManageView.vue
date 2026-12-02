<script setup lang="ts">
/**
 * New API 渠道目录。
 *
 * 四个侧边栏入口复用本组件，只按 category 读取不同渠道分类。
 * 渠道和模型都必须在 New API 中维护，console 不接收、不保存、也不展示渠道密钥。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import {
  fetchProviders,
  getProviderAccess,
  probeProviderAdmin,
  syncProviders,
  categoryOf,
  PROVIDER_CATEGORY_TEXT,
  PROVIDER_STATUS_ACTIVE,
  TAB_CATEGORY,
  type LlmProvider,
  type ProviderCategoryValue,
  type ProviderTab,
} from '@/api/providerAdmin'

const props = defineProps<{ category: ProviderTab }>()

const backendCategory = computed<ProviderCategoryValue>(() => TAB_CATEGORY[props.category])
/** 视频模型常挂在对话分类渠道下，视频页列出全部渠道。 */
const listAllProviders = computed(() => props.category === 'video')
const pageTitles: Record<ProviderTab, string> = {
  language: '语言模型供应商',
  image: '绘画模型供应商',
  video: '视频模型供应商',
  audio: '语音模型供应商',
}
const pageHints: Record<ProviderTab, string> = {
  language: '展示 New API 中可用于对话和文本能力的渠道，本地不再手工维护供应商。',
  image: '展示 New API 中可用于图片生成能力的渠道，本地不再手工维护供应商。',
  video:
    '视频模型可能挂在对话等分类渠道下，本页列出全部渠道。成片下载统一走中继，无需再配置下载源。',
  audio: '展示 New API 中可用于语音和音频能力的渠道，本地不再手工维护供应商。',
}
const pageTitle = computed(() => pageTitles[props.category])
const pageHint = computed(() => pageHints[props.category])

const query = reactive({
  keyword: '',
  status: 'all',
})

const list = ref<LlmProvider[]>([])
const loading = ref(false)
const syncing = ref(false)
const access = ref(getProviderAccess())
const syncSummary = ref('')
const otherCategoryCount = ref(0)

async function fetchList() {
  loading.value = true
  try {
    list.value = await fetchProviders({
      keyword: query.keyword,
      status: query.status === 'all' ? undefined : query.status,
      // 视频页不过滤分类，否则挂在 CHAT 广场上的视频渠道会整页空白。
      category: listAllProviders.value ? undefined : backendCategory.value,
    })
    access.value = getProviderAccess()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

async function countOtherCategories() {
  try {
    const all = await fetchProviders()
    otherCategoryCount.value = all.filter(
      (item) => !Object.values(TAB_CATEGORY).includes(categoryOf(item)),
    ).length
  } catch {
    otherCategoryCount.value = 0
  }
}

async function refresh() {
  access.value = await probeProviderAdmin()
  await fetchList()
  await countOtherCategories()
}

function reset() {
  query.keyword = ''
  query.status = 'all'
  fetchList()
}

function syncSummaryText(result: Awaited<ReturnType<typeof syncProviders>>) {
  return [
    `同步完成（${formatDate(result.syncedAt)}）`,
    `渠道 ${result.providersTotal} 个，新增 ${result.providersCreated}，更新 ${result.providersUpdated}，不可用 ${result.providersUnavailable}`,
    `模型 ${result.modelsTotal} 个，新增 ${result.modelsCreated}，更新 ${result.modelsUpdated}，不可用 ${result.modelsUnavailable}`,
  ].join('；')
}

async function syncCatalog() {
  if (syncing.value) return
  syncing.value = true
  try {
    const result = await syncProviders()
    syncSummary.value = syncSummaryText(result)
    ElMessage.success('已从 New API 同步渠道目录')
    access.value = getProviderAccess()
    await fetchList()
    await countOtherCategories()
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '同步 New API 渠道目录失败'))
  } finally {
    syncing.value = false
  }
}

function categoryText(provider: LlmProvider) {
  return PROVIDER_CATEGORY_TEXT[categoryOf(provider)]
}

function localStatusText(provider: LlmProvider) {
  return (provider.status || '').toUpperCase() === PROVIDER_STATUS_ACTIVE ? '有效' : '停用'
}

function formatDate(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

watch(
  () => props.category,
  async () => {
    syncSummary.value = ''
    await fetchList()
    await countOtherCategories()
  },
)

onMounted(async () => {
  await refresh()
})
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>{{ pageTitle }}</h1>
        <p>{{ pageHint }} 修改渠道或模型后，在后台执行一次同步即可更新前台可用模型。</p>
      </div>
    </header>

    <el-alert
      v-if="access.access === 'offline'"
      class="admin-alert"
      type="warning"
      :closable="false"
      show-icon
      title="后端管理接口不可用，当前显示本机演示渠道目录"
    >
      <template #default>{{ access.message }}</template>
    </el-alert>

    <el-alert
      v-if="syncSummary"
      class="admin-alert"
      type="success"
      show-icon
      title="New API 渠道同步结果"
      @close="syncSummary = ''"
    >
      <template #default>{{ syncSummary }}</template>
    </el-alert>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          placeholder="搜索渠道名称、标识、地址或分组"
          clearable
          class="admin-toolbar__search"
          @keyup.enter="fetchList"
          @clear="reset"
        />
        <el-select v-model="query.status" class="admin-toolbar__status" @change="fetchList">
          <el-option label="全部本地状态" value="all" />
          <el-option label="有效" :value="PROVIDER_STATUS_ACTIVE" />
          <el-option label="停用" value="DISABLED" />
        </el-select>
        <el-button type="primary" plain @click="fetchList">查询</el-button>
        <el-button @click="reset">重置</el-button>
        <span class="admin-toolbar__spacer" />
        <el-button @click="refresh">刷新</el-button>
        <el-button type="primary" :loading="syncing" :disabled="access.access === 'offline'" @click="syncCatalog">
          <el-icon><Refresh /></el-icon>
          同步 New API
        </el-button>
      </div>

      <el-table v-loading="loading" :data="list" stripe row-key="id">
        <el-table-column label="渠道" min-width="190" fixed="left">
          <template #default="{ row }">
            <div class="provider-name">{{ row.name }}</div>
            <code class="provider-key">{{ row.providerKey }}</code>
          </template>
        </el-table-column>
        <el-table-column label="分类" width="82">
          <template #default="{ row }">
            <el-tag :type="categoryOf(row) === backendCategory ? 'primary' : 'info'" size="small">
              {{ categoryText(row) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="基础 URL" min-width="200" show-overflow-tooltip>
          <template #default="{ row }">{{ row.baseUrl || '-' }}</template>
        </el-table-column>
        <el-table-column label="本地状态" width="90">
          <template #default="{ row }">
            <el-tag
              :type="(row.status || '').toUpperCase() === PROVIDER_STATUS_ACTIVE ? 'success' : 'info'"
              size="small"
              effect="plain"
            >
              {{ localStatusText(row) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="New API 状态" width="112">
          <template #default="{ row }">
            <el-tag :type="row.upstreamAvailable ? 'success' : 'info'" size="small">
              {{ row.upstreamAvailable ? '上游可用' : '已下线' }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="分组" min-width="100">
          <template #default="{ row }">
            <code>{{ row.providerGroup || '-' }}</code>
          </template>
        </el-table-column>
        <el-table-column label="最近同步" min-width="150">
          <template #default="{ row }">{{ formatDate(row.updatedAt) }}</template>
        </el-table-column>
        <template #empty>
          <el-empty :description="`暂无${pageTitle}。请先在 New API 添加渠道并配置模型，再点击「同步 New API」。`" />
        </template>
      </el-table>

      <p v-if="otherCategoryCount && !listAllProviders" class="table-foot">
        另有 <strong>{{ otherCategoryCount }}</strong> 个渠道未归入对话、图片、视频或音频分类。
      </p>
      <p v-if="listAllProviders" class="table-foot">
        本页展示全部渠道，便于找到挂着视频模型的行（例如 New API Public Model Plaza）。成片下载统一走中继。
      </p>
    </el-card>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.admin-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.admin-page__head h1 {
  font-size: 18px;
  font-weight: 700;
  color: #1f2937;
}

.admin-page__head p {
  max-width: 860px;
  margin-top: 4px;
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
  width: 290px;
}

.admin-toolbar__status {
  width: 140px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.provider-name {
  overflow: hidden;
  font-weight: 600;
  color: #334155;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.provider-key,
code {
  display: inline-block;
  max-width: 100%;
  overflow: hidden;
  color: #64748b;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.table-foot {
  margin-top: 12px;
  padding: 8px 10px;
  border-radius: 6px;
  background: rgba(148, 163, 184, 0.1);
  font-size: 12px;
  line-height: 1.6;
  color: #64748b;
}

@media (max-width: 760px) {
  .admin-page {
    padding: 14px;
  }

  .admin-toolbar__search,
  .admin-toolbar__status {
    width: 100%;
  }

  .admin-toolbar__spacer {
    display: none;
  }
}
</style>
