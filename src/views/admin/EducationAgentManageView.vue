<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { ElMessage } from 'element-plus'
import AgentManageView from './AgentManageView.vue'
import {
  COMMERCE_ASSET_ACCEPT,
  uploadCommerceAsset,
} from '@/api/commerceAdmin'
import { toUserMessage } from '@/utils/backendError'
import {
  fetchEducationAppearanceAdmin,
  updateEducationAppearanceAdmin,
} from '@/api/educationAdmin'

const DEFAULT_HERO_IMAGE_URL = '/ai-education/default-assistant.png'

const educationSubcategories = [
  '升学备考',
  '学习辅导',
  '家庭教育',
  '教师工具',
  '素质教育',
  '语言学习',
]

const heroImageUrl = ref('')
const heroInput = ref<HTMLInputElement | null>(null)
const loadingAppearance = ref(false)
const uploadingHero = ref(false)
const savingAppearance = ref(false)

async function loadAppearance() {
  loadingAppearance.value = true
  try {
    const appearance = await fetchEducationAppearanceAdmin()
    heroImageUrl.value = appearance.heroImageUrl ?? ''
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loadingAppearance.value = false
  }
}

function pickHeroImage() {
  heroInput.value?.click()
}

async function onHeroPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  uploadingHero.value = true
  try {
    const asset = await uploadCommerceAsset(file)
    heroImageUrl.value = asset.url
    ElMessage.success('图片上传成功，点击保存后前台生效')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    uploadingHero.value = false
  }
}

async function saveAppearance() {
  savingAppearance.value = true
  try {
    const appearance = await updateEducationAppearanceAdmin(heroImageUrl.value.trim() || null)
    heroImageUrl.value = appearance.heroImageUrl ?? ''
    ElMessage.success('AI 教育首页图片已保存')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    savingAppearance.value = false
  }
}

function clearHeroImage() {
  heroImageUrl.value = ''
}

onMounted(loadAppearance)
</script>

<template>
  <AgentManageView
    category-key="ai-education"
    page-title="AI 教育智能体"
    page-description="维护 AI 教育独立工作台中的智能体、教育子分类、提示词、发布状态、图标和参数面板；可按任务设置字段、选项、上传项与必填规则。"
    fixed-classify="AI 教育"
    :child-classify-options="educationSubcategories"
  >
    <template #before-list>
      <el-card v-loading="loadingAppearance" shadow="never" class="education-appearance-card">
        <input
          ref="heroInput"
          class="education-appearance-card__input"
          type="file"
          :accept="COMMERCE_ASSET_ACCEPT"
          @change="onHeroPicked"
        />
        <div class="education-appearance-card__content">
          <div class="education-appearance-card__copy">
            <h2>首页右侧展示图片</h2>
            <p>
              显示在 AI 教育助手输入框右上方。支持 PNG、JPG、WEBP 和 GIF，单张不超过 5MB；
              清除自定义图片并保存后，前台恢复项目内置默认图。
            </p>
            <el-input
              v-model="heroImageUrl"
              clearable
              placeholder="上传后自动填写，也可输入 /media/ 或 HTTP(S) 图片地址"
            />
            <div class="education-appearance-card__actions">
              <el-button :loading="uploadingHero" @click="pickHeroImage">
                {{ heroImageUrl ? '替换图片' : '上传图片' }}
              </el-button>
              <el-button :disabled="!heroImageUrl" @click="clearHeroImage">清除</el-button>
              <el-button type="primary" :loading="savingAppearance" @click="saveAppearance">
                保存首页配置
              </el-button>
            </div>
          </div>
          <div class="education-appearance-card__preview">
            <img :src="heroImageUrl || DEFAULT_HERO_IMAGE_URL" alt="AI 教育首页展示图预览" />
            <span v-if="!heroImageUrl" class="education-appearance-card__default-badge">内置默认图</span>
          </div>
        </div>
      </el-card>
    </template>
  </AgentManageView>
</template>

<style scoped>
.education-appearance-card {
  margin-bottom: 14px;
}

.education-appearance-card__input {
  display: none;
}

.education-appearance-card__content {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 220px;
  gap: 24px;
  align-items: center;
}

.education-appearance-card__copy h2 {
  margin: 0;
  color: #1f2937;
  font-size: 15px;
  font-weight: 700;
}

.education-appearance-card__copy p {
  margin: 5px 0 14px;
  color: #94a3b8;
  font-size: 12.5px;
  line-height: 1.6;
}

.education-appearance-card__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 12px;
}

.education-appearance-card__preview {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 220px;
  height: 150px;
  overflow: hidden;
  border: 1px dashed #cbd5e1;
  border-radius: 8px;
  background: #f8fafc;
}

.education-appearance-card__default-badge {
  position: absolute;
  right: 8px;
  bottom: 8px;
  border-radius: 4px;
  background: rgb(15 23 42 / 74%);
  padding: 3px 7px;
  color: #fff;
  font-size: 11px;
}

.education-appearance-card__preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.education-appearance-card__empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  color: #94a3b8;
  font-size: 12px;
}

.education-appearance-card__empty i {
  font-size: 28px;
}

@media (max-width: 760px) {
  .education-appearance-card__content {
    grid-template-columns: 1fr;
  }

  .education-appearance-card__preview {
    width: 100%;
  }
}
</style>
