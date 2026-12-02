<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  createSupportFaq,
  deleteSupportDoc,
  deleteSupportFaq,
  fetchSupportDocs,
  fetchSupportFaqs,
  setSupportDocEnabled,
  updateSupportFaq,
  uploadSupportDoc,
  type SupportDocItem,
  type SupportFaqItem,
} from '@/api/supportAdmin'
import { toUserMessage } from '@/utils/backendError'

const loading = ref(false)
const faqs = ref<SupportFaqItem[]>([])
const docs = ref<SupportDocItem[]>([])

const faqForm = reactive({
  id: null as number | null,
  question: '',
  answer: '',
  keywords: '',
  enabled: true,
  sortOrder: 0,
})
const faqSaving = ref(false)
const uploading = ref(false)

onMounted(() => {
  void reload()
})

async function reload() {
  loading.value = true
  try {
    const [faqList, docList] = await Promise.all([fetchSupportFaqs(), fetchSupportDocs()])
    faqs.value = faqList
    docs.value = docList
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

function resetFaq() {
  faqForm.id = null
  faqForm.question = ''
  faqForm.answer = ''
  faqForm.keywords = ''
  faqForm.enabled = true
  faqForm.sortOrder = 0
}

function editFaq(row: SupportFaqItem) {
  faqForm.id = row.id
  faqForm.question = row.question
  faqForm.answer = row.answer
  faqForm.keywords = row.keywords
  faqForm.enabled = row.enabled
  faqForm.sortOrder = row.sortOrder
}

async function saveFaq() {
  faqSaving.value = true
  try {
    const payload = {
      question: faqForm.question.trim(),
      answer: faqForm.answer.trim(),
      keywords: faqForm.keywords.trim(),
      enabled: faqForm.enabled,
      sortOrder: faqForm.sortOrder,
    }
    if (faqForm.id == null) {
      await createSupportFaq(payload)
    } else {
      await updateSupportFaq(faqForm.id, payload)
    }
    ElMessage.success('FAQ 已保存')
    resetFaq()
    await reload()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    faqSaving.value = false
  }
}

async function removeFaq(row: SupportFaqItem) {
  await ElMessageBox.confirm(`删除 FAQ「${row.question}」？`, '确认', { type: 'warning' })
  await deleteSupportFaq(row.id)
  ElMessage.success('已删除')
  await reload()
}

async function onUpload(file: File) {
  uploading.value = true
  try {
    await uploadSupportDoc(file)
    ElMessage.success('文档已上传并分块')
    await reload()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    uploading.value = false
  }
  return false
}

async function toggleDoc(row: SupportDocItem) {
  await setSupportDocEnabled(row.id, !row.enabled)
  await reload()
}

async function removeDoc(row: SupportDocItem) {
  await ElMessageBox.confirm(`删除文档「${row.title}」？`, '确认', { type: 'warning' })
  await deleteSupportDoc(row.id)
  ElMessage.success('已删除')
  await reload()
}
</script>

<template>
  <div class="page" v-loading="loading">
    <header class="page-header">
      <div>
        <h1>客服知识库</h1>
        <p>FAQ 优先命中；文档支持 txt / md / csv / html，上传后自动分块供检索注入。</p>
      </div>
      <el-button @click="reload">刷新</el-button>
    </header>

    <el-row :gutter="16">
      <el-col :lg="14" :span="24">
        <section class="card">
          <div class="card-title">FAQ</div>
          <el-table :data="faqs" size="small">
            <el-table-column prop="question" label="问题" min-width="180" />
            <el-table-column prop="keywords" label="关键词" min-width="120" />
            <el-table-column label="启用" width="80">
              <template #default="{ row }">
                <el-tag :type="row.enabled ? 'success' : 'info'" size="small">
                  {{ row.enabled ? '是' : '否' }}
                </el-tag>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="140" fixed="right">
              <template #default="{ row }">
                <el-button link type="primary" @click="editFaq(row)">编辑</el-button>
                <el-button link type="danger" @click="removeFaq(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>

          <div class="faq-editor">
            <div class="card-title">{{ faqForm.id == null ? '新增 FAQ' : `编辑 FAQ #${faqForm.id}` }}</div>
            <el-input v-model="faqForm.question" placeholder="问题" class="mb" />
            <el-input v-model="faqForm.answer" type="textarea" :rows="4" placeholder="答案" class="mb" />
            <el-input v-model="faqForm.keywords" placeholder="关键词，逗号分隔" class="mb" />
            <div class="row">
              <el-switch v-model="faqForm.enabled" active-text="启用" />
              <el-input-number v-model="faqForm.sortOrder" :min="0" />
              <el-button @click="resetFaq">清空</el-button>
              <el-button type="primary" :loading="faqSaving" @click="saveFaq">保存 FAQ</el-button>
            </div>
          </div>
        </section>
      </el-col>

      <el-col :lg="10" :span="24">
        <section class="card">
          <div class="card-title">文档</div>
          <el-upload
            :show-file-list="false"
            :http-request="(options: { file: File }) => onUpload(options.file)"
            accept=".txt,.md,.csv,.html,.htm"
          >
            <el-button type="primary" :loading="uploading">上传文本文档</el-button>
          </el-upload>
          <el-table :data="docs" size="small" class="mt">
            <el-table-column prop="title" label="标题" min-width="120" />
            <el-table-column prop="chunkCount" label="分块" width="70" />
            <el-table-column label="启用" width="90">
              <template #default="{ row }">
                <el-button link type="primary" @click="toggleDoc(row)">
                  {{ row.enabled ? '停用' : '启用' }}
                </el-button>
              </template>
            </el-table-column>
            <el-table-column label="操作" width="80">
              <template #default="{ row }">
                <el-button link type="danger" @click="removeDoc(row)">删除</el-button>
              </template>
            </el-table-column>
          </el-table>
        </section>
      </el-col>
    </el-row>
  </div>
</template>

<style scoped>
.page {
  padding: 20px 24px 40px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.page-header h1 {
  margin: 0 0 6px;
  font-size: 22px;
}

.page-header p {
  margin: 0;
  color: #64748b;
}

.card {
  background: #fff;
  border-radius: 12px;
  padding: 16px;
  margin-bottom: 16px;
}

.card-title {
  font-weight: 700;
  margin-bottom: 12px;
}

.faq-editor {
  margin-top: 18px;
  padding-top: 16px;
  border-top: 1px solid #e2e8f0;
}

.mb {
  margin-bottom: 10px;
}

.mt {
  margin-top: 14px;
}

.row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
</style>
