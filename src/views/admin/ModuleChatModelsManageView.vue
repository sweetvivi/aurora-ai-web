<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { Refresh } from '@element-plus/icons-vue'
import { fetchAdminModels } from '@/api/modelAdmin'
import {
  fetchModuleChatModels,
  updateModuleChatModels,
  type ModuleChatModelKey,
  type ModuleChatModels,
} from '@/api/moduleChatModelsAdmin'
import { toUserFacingError } from '@/utils/backendError'

const MODULES = [
  { key: 'super-agent', label: '超级智能体' },
  { key: 'ai-education', label: 'AI 教育' },
  { key: 'commerce', label: '电商工具' },
] as const

const models = ref<Awaited<ReturnType<typeof fetchAdminModels>>>([])
const form = reactive<ModuleChatModels>({
  'super-agent': null,
  'ai-education': null,
  commerce: null,
})
const loading = ref(false)
const saving = ref(false)
const availableModels = computed(() =>
  models.value.filter(
    (model) => model.modelType === 'CHAT' && model.status === 'ACTIVE' && model.upstreamAvailable,
  ),
)

function getConfiguredModel(key: ModuleChatModelKey) {
  return form[key] ?? undefined
}

function setConfiguredModel(key: ModuleChatModelKey, value: string | undefined) {
  form[key] = value || null
}

async function load() {
  loading.value = true
  try {
    const [catalog, settings] = await Promise.all([
      fetchAdminModels({ type: 'CHAT' }),
      fetchModuleChatModels(),
    ])
    models.value = catalog
    Object.assign(form, settings.configured)
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '加载模块默认模型失败'))
  } finally {
    loading.value = false
  }
}

async function save() {
  if (saving.value) return
  saving.value = true
  try {
    const result = await updateModuleChatModels({ ...form })
    Object.assign(form, result.configured)
    ElMessage.success('模块默认模型已保存')
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '保存模块默认模型失败'))
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>模块默认模型</h1>
        <p>为各业务模块指定默认 CHAT 模型；留空时继承站点默认模型。</p>
      </div>
      <div class="head-actions">
        <el-button :loading="loading" @click="load">
          <el-icon><Refresh /></el-icon>
          刷新
        </el-button>
        <el-button type="primary" :loading="saving" @click="save">保存配置</el-button>
      </div>
    </header>

    <el-card shadow="never" class="admin-card" v-loading="loading">
      <el-table :data="MODULES" row-key="key">
        <el-table-column prop="label" label="业务模块" min-width="180" />
        <el-table-column label="默认 CHAT 模型" min-width="300">
          <template #default="{ row }">
            <el-select
              :model-value="getConfiguredModel(row.key)"
              clearable
              filterable
              placeholder="继承站点默认"
              class="model-select"
              @update:model-value="setConfiguredModel(row.key, $event)"
            >
              <el-option
                v-for="model in availableModels"
                :key="model.modelKey"
                :label="`${model.modelName} (${model.modelKey})`"
                :value="model.modelKey"
              />
            </el-select>
          </template>
        </el-table-column>
        <el-table-column label="当前配置" min-width="160">
          <template #default="{ row }">
            <el-tag v-if="getConfiguredModel(row.key)" type="primary" effect="plain">指定模型</el-tag>
            <el-tag v-else type="info" effect="plain">继承站点默认</el-tag>
          </template>
        </el-table-column>
      </el-table>
      <el-empty v-if="!loading && !availableModels.length" description="没有可用的 CHAT 模型" />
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
  gap: 18px;
  margin-bottom: 16px;
}

.admin-page__head h1 {
  color: #1f2937;
  font-size: 18px;
  font-weight: 700;
}

.admin-page__head p {
  margin-top: 4px;
  color: #64748b;
  font-size: 12.5px;
  line-height: 1.6;
}

.head-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.model-select {
  width: min(100%, 520px);
}

@media (max-width: 760px) {
  .admin-page {
    padding: 14px;
  }

  .admin-page__head {
    flex-direction: column;
  }
}
</style>
