<script setup lang="ts">
/**
 * 站点 Logo
 * ---------
 * 统一默认 + 分位置覆盖。未单独配置的位置自动用统一默认，再回退到内置图。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import {
  COMMERCE_ASSET_ACCEPT,
  uploadCommerceAsset,
} from '@/api/commerceAdmin'
import {
  fetchSiteBranding,
  fetchSiteBrandingHistory,
  updateSiteBranding,
  type BrandingLogoSlot,
  type SiteBrandingHistoryItem,
  type SiteBrandingLogos,
} from '@/api/brandingAdmin'
import { useAppStore } from '@/stores/app'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { toUserMessage } from '@/utils/backendError'
import { LOGO as builtinLogoUrl } from '@/navigation/navData'

const app = useAppStore()

interface SlotMeta {
  key: BrandingLogoSlot
  title: string
  description: string
  /** 统一默认槽用大卡片展示 */
  primary?: boolean
}

const SLOTS: SlotMeta[] = [
  {
    key: 'default',
    title: '统一默认 Logo',
    description: '一处改、其它未单独配置的位置都会跟着变。全站没有配置时，前台使用系统内置图。',
    primary: true,
  },
  {
    key: 'auth',
    title: '登录与注册页',
    description: '登录页、注册页顶部品牌图标。',
  },
  {
    key: 'sidenav',
    title: '侧栏品牌（模块列表上方）',
    description: '对话与工具页左侧导航顶部的品牌图标。',
  },
  {
    key: 'chat',
    title: '对话欢迎区与顶栏',
    description: '大模型对话欢迎区、移动端顶栏品牌图标。',
  },
  {
    key: 'assistant',
    title: '对话助手头像',
    description: '对话消息列表里助手气泡旁的头像。',
  },
  {
    key: 'toast',
    title: '功能提示图标',
    description: '「功能即将上线」等提示气泡上的图标。',
  },
]

const form = reactive<Record<BrandingLogoSlot, string>>({
  default: '',
  auth: '',
  sidenav: '',
  chat: '',
  assistant: '',
  toast: '',
})

const loading = ref(false)
const saving = ref(false)
const historyLoading = ref(false)
const historyItems = ref<SiteBrandingHistoryItem[]>([])
const uploadingSlot = ref<BrandingLogoSlot | null>(null)
const fileInputs = ref<Partial<Record<BrandingLogoSlot, HTMLInputElement | null>>>({})

const primarySlot = computed(() => SLOTS.find((slot) => slot.primary)!)
const overrideSlots = computed(() => SLOTS.filter((slot) => !slot.primary))
const slotTitleMap = computed(() => {
  const map: Record<string, string> = {}
  for (const slot of SLOTS) map[slot.key] = slot.title
  return map
})

function previewOf(slot: BrandingLogoSlot): string {
  const own = form[slot].trim()
  if (own) return resolveMediaUrl(own)
  if (slot !== 'default') {
    const fallback = form.default.trim()
    if (fallback) return resolveMediaUrl(fallback)
  }
  return builtinLogoUrl
}

function badgeOf(slot: BrandingLogoSlot): string {
  if (form[slot].trim()) return '已单独配置'
  if (slot !== 'default' && form.default.trim()) return '使用统一默认'
  return '内置默认图'
}

function applyLogos(logos: SiteBrandingLogos) {
  for (const slot of SLOTS) {
    form[slot.key] = logos[slot.key]?.trim() || ''
  }
}

function mediaPreview(url?: string | null): string {
  const value = url?.trim()
  return value ? resolveMediaUrl(value) : ''
}

function formatHistoryTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function slotLabel(slot: string): string {
  return slotTitleMap.value[slot] || slot
}

async function loadHistory() {
  historyLoading.value = true
  try {
    const history = await fetchSiteBrandingHistory()
    historyItems.value = history.items || []
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    historyLoading.value = false
  }
}

async function load() {
  loading.value = true
  try {
    const branding = await fetchSiteBranding()
    applyLogos(branding.logos || {})
    await loadHistory()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

function pick(slot: BrandingLogoSlot) {
  fileInputs.value[slot]?.click()
}

async function onPicked(slot: BrandingLogoSlot, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return

  uploadingSlot.value = slot
  try {
    const asset = await uploadCommerceAsset(file)
    form[slot] = asset.url
    ElMessage.success('图片已上传，点击「保存全部」后前台生效')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    uploadingSlot.value = null
  }
}

function clearSlot(slot: BrandingLogoSlot) {
  form[slot] = ''
}

async function saveAll() {
  saving.value = true
  try {
    const payload: SiteBrandingLogos = {
      default: form.default.trim() || null,
      auth: form.auth.trim() || null,
      sidenav: form.sidenav.trim() || null,
      chat: form.chat.trim() || null,
      assistant: form.assistant.trim() || null,
      toast: form.toast.trim() || null,
    }
    const branding = await updateSiteBranding(payload)
    applyLogos(branding.logos || {})
    await Promise.all([loadHistory(), app.loadNavigationSettings(true)])
    ElMessage.success('站点 Logo 已保存')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    saving.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="admin-page brand-logo-page" v-loading="loading">
    <header class="brand-logo-page__head">
      <div>
        <h1>站点 Logo</h1>
        <p>
          可设置统一默认，也可为登录、侧栏、对话等位置单独替换。未单独配置的位置自动用统一默认；
          全部为空时前台使用系统内置图。支持 PNG / JPEG / WEBP / GIF，单张不超过 5MB。
        </p>
      </div>
      <div class="brand-logo-page__actions">
        <el-button type="primary" :loading="saving" @click="saveAll">保存全部</el-button>
      </div>
    </header>

    <el-card shadow="never" class="brand-slot brand-slot--primary">
      <input
        :ref="(el) => (fileInputs[primarySlot.key] = el as HTMLInputElement | null)"
        class="brand-slot__input"
        type="file"
        :accept="COMMERCE_ASSET_ACCEPT"
        @change="onPicked(primarySlot.key, $event)"
      />
      <div class="brand-slot__body">
        <div class="brand-slot__copy">
          <h2>{{ primarySlot.title }}</h2>
          <p>{{ primarySlot.description }}</p>
          <el-input
            v-model="form[primarySlot.key]"
            clearable
            placeholder="上传后自动填写，也可输入 /media/ 或 HTTP(S) 图片地址"
          />
          <div class="brand-slot__actions">
            <el-button
              :loading="uploadingSlot === primarySlot.key"
              @click="pick(primarySlot.key)"
            >
              {{ form[primarySlot.key] ? '替换图片' : '上传图片' }}
            </el-button>
            <el-button :disabled="!form[primarySlot.key]" @click="clearSlot(primarySlot.key)">
              清除
            </el-button>
          </div>
        </div>
        <div class="brand-slot__preview">
          <img :src="previewOf(primarySlot.key)" :alt="primarySlot.title" />
          <span class="brand-slot__badge">{{ badgeOf(primarySlot.key) }}</span>
        </div>
      </div>
    </el-card>

    <div class="brand-slot-grid">
      <el-card
        v-for="slot in overrideSlots"
        :key="slot.key"
        shadow="never"
        class="brand-slot"
      >
        <input
          :ref="(el) => (fileInputs[slot.key] = el as HTMLInputElement | null)"
          class="brand-slot__input"
          type="file"
          :accept="COMMERCE_ASSET_ACCEPT"
          @change="onPicked(slot.key, $event)"
        />
        <div class="brand-slot__body brand-slot__body--compact">
          <div class="brand-slot__copy">
            <h2>{{ slot.title }}</h2>
            <p>{{ slot.description }}</p>
            <el-input
              v-model="form[slot.key]"
              clearable
              size="small"
              placeholder="/media/… 或 https://…"
            />
            <div class="brand-slot__actions">
              <el-button
                size="small"
                :loading="uploadingSlot === slot.key"
                @click="pick(slot.key)"
              >
                {{ form[slot.key] ? '替换' : '上传' }}
              </el-button>
              <el-button size="small" :disabled="!form[slot.key]" @click="clearSlot(slot.key)">
                清除
              </el-button>
            </div>
          </div>
          <div class="brand-slot__preview brand-slot__preview--sm">
            <img :src="previewOf(slot.key)" :alt="slot.title" />
            <span class="brand-slot__badge">{{ badgeOf(slot.key) }}</span>
          </div>
        </div>
      </el-card>
    </div>

    <el-card shadow="never" class="brand-history" v-loading="historyLoading">
      <div class="brand-history__head">
        <div>
          <h2>变更历史</h2>
          <p>保存后按时间倒序记录最近 50 次替换；可对照旧图 / 新图与地址。管理端共用密钥，暂不区分具体操作人。</p>
        </div>
        <el-button :loading="historyLoading" @click="loadHistory">刷新</el-button>
      </div>

      <el-empty v-if="!historyItems.length" description="还没有变更记录" :image-size="72" />
      <div v-else class="brand-history__list">
        <div v-for="item in historyItems" :key="item.id" class="brand-history__row">
          <div class="brand-history__meta">
            <div class="brand-history__time">{{ formatHistoryTime(item.createdAt) }}</div>
            <div class="brand-history__slot">{{ slotLabel(item.slot) }}</div>
          </div>
          <div class="brand-history__change">
            <div class="brand-history__side">
              <div class="brand-history__thumb">
                <img v-if="item.oldUrl" :src="mediaPreview(item.oldUrl)" alt="旧图标" />
                <span v-else class="brand-history__empty">无图 / 清除前为空</span>
              </div>
              <div class="brand-history__url" :title="item.oldUrl || ''">
                {{ item.oldUrl || '（空）' }}
              </div>
            </div>
            <div class="brand-history__arrow" aria-hidden="true">→</div>
            <div class="brand-history__side">
              <div class="brand-history__thumb">
                <img v-if="item.newUrl" :src="mediaPreview(item.newUrl)" alt="新图标" />
                <span v-else class="brand-history__empty">已清除</span>
              </div>
              <div class="brand-history__url" :title="item.newUrl || ''">
                {{ item.newUrl || '（空）' }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </el-card>
  </div>
</template>

<style scoped>
.brand-logo-page {
  display: grid;
  gap: 16px;
  padding: 24px;
  box-sizing: border-box;
}

.brand-logo-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
}

.brand-logo-page__head h1 {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 700;
}

.brand-logo-page__head p {
  margin: 0;
  max-width: 720px;
  color: var(--el-text-color-secondary);
  line-height: 1.6;
  font-size: 13.5px;
}

.brand-logo-page__actions {
  flex: none;
  padding-top: 4px;
  padding-right: 4px;
}

.brand-slot {
  border-radius: 12px;
}

.brand-slot__input {
  display: none;
}

.brand-slot__body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 168px;
  gap: 18px;
  align-items: center;
}

.brand-slot__body--compact {
  grid-template-columns: minmax(0, 1fr) 112px;
  gap: 14px;
}

.brand-slot__copy h2 {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 650;
}

.brand-slot__copy p {
  margin: 0 0 12px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.55;
}

.brand-slot__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.brand-slot__preview {
  position: relative;
  width: 168px;
  height: 168px;
  border-radius: 16px;
  background: #f5f7fa;
  border: 1px solid var(--el-border-color-lighter);
  display: grid;
  place-items: center;
  overflow: hidden;
}

.brand-slot__preview--sm {
  width: 112px;
  height: 112px;
  border-radius: 14px;
}

.brand-slot__preview img {
  width: 72%;
  height: 72%;
  object-fit: contain;
}

.brand-slot__badge {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 8px;
  text-align: center;
  font-size: 11px;
  line-height: 1.3;
  color: var(--el-text-color-secondary);
  background: rgba(255, 255, 255, 0.88);
  border-radius: 999px;
  padding: 3px 6px;
}

.brand-slot-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(360px, 1fr));
  gap: 14px;
}

.brand-history {
  border-radius: 12px;
}

.brand-history__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.brand-history__head h2 {
  margin: 0 0 4px;
  font-size: 16px;
  font-weight: 650;
}

.brand-history__head p {
  margin: 0;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  line-height: 1.5;
}

.brand-history__list {
  display: grid;
  gap: 10px;
}

.brand-history__row {
  display: grid;
  grid-template-columns: 180px minmax(0, 1fr);
  gap: 14px;
  padding: 12px;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 12px;
  background: #fafbfc;
}

.brand-history__time {
  font-size: 13px;
  font-weight: 600;
}

.brand-history__slot {
  margin-top: 4px;
  color: var(--el-text-color-secondary);
  font-size: 12.5px;
}

.brand-history__change {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 24px minmax(0, 1fr);
  gap: 8px;
  align-items: center;
}

.brand-history__side {
  min-width: 0;
}

.brand-history__thumb {
  height: 64px;
  border-radius: 10px;
  border: 1px solid var(--el-border-color-lighter);
  background: #fff;
  display: grid;
  place-items: center;
  overflow: hidden;
}

.brand-history__thumb img {
  width: 70%;
  height: 70%;
  object-fit: contain;
}

.brand-history__empty {
  color: var(--el-text-color-placeholder);
  font-size: 12px;
}

.brand-history__url {
  margin-top: 6px;
  color: var(--el-text-color-secondary);
  font-size: 12px;
  line-height: 1.4;
  word-break: break-all;
}

.brand-history__arrow {
  text-align: center;
  color: var(--el-text-color-secondary);
  font-size: 16px;
}

@media (max-width: 720px) {
  .brand-logo-page__head {
    flex-direction: column;
  }

  .brand-slot__body,
  .brand-slot__body--compact {
    grid-template-columns: 1fr;
  }

  .brand-slot__preview,
  .brand-slot__preview--sm {
    width: 100%;
    height: 140px;
  }

  .brand-history__row,
  .brand-history__change {
    grid-template-columns: 1fr;
  }

  .brand-history__arrow {
    transform: rotate(90deg);
  }
}
</style>
