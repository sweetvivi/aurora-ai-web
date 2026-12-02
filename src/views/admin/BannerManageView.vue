<script setup lang="ts">
/**
 * 顶部 Banner 管理
 * -----------------
 * 后端接口契约见 `docs/banner-admin-api.md`。正常连接时使用真实 CRUD；
 * 仅在旧后端返回 404 时使用 localStorage 草稿，确保运营配置流程可预览。
 */
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import {
  BANNER_STATUS_ACTIVE,
  BANNER_STATUS_DISABLED,
  BANNER_STATUS_OPTIONS,
  createBanner,
  deleteBanner,
  fetchBanners,
  getBannerBackend,
  probeBannerBackend,
  resetOfflineBanners,
  updateBanner,
  updateBannerStatus,
  type BannerConfig,
  type BannerRequest,
  type BannerStatus,
} from '@/api/bannerAdmin'
import { fetchAdminSites, type AdminSite } from '@/api/modelAdmin'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'

const list = ref<BannerConfig[]>([])
const sites = ref<AdminSite[]>([])
const loading = ref(false)
const backend = ref(getBannerBackend())
const query = reactive({
  keyword: '',
  status: 'all',
})

const filteredList = computed(() => {
  const keyword = query.keyword.trim().toLowerCase()
  return list.value.filter((item) => {
    const matchStatus = query.status === 'all' || item.status === query.status
    const matchKeyword =
      !keyword ||
      item.name.toLowerCase().includes(keyword) ||
      item.title.toLowerCase().includes(keyword) ||
      item.content.toLowerCase().includes(keyword)
    return matchStatus && matchKeyword
  })
})

const siteText = computed(() => {
  const map: Record<number, string> = {}
  sites.value.forEach((site) => {
    map[site.id] = site.displayName || site.siteKey
  })
  return map
})

type RuntimeState = 'ACTIVE' | 'SCHEDULED' | 'EXPIRED' | 'DISABLED'

function timestampOf(value?: string | null): number | null {
  if (!value) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : null
}

function runtimeState(row: BannerConfig): RuntimeState {
  if (row.status !== BANNER_STATUS_ACTIVE) return 'DISABLED'
  const now = Date.now()
  const startsAt = timestampOf(row.startAt)
  const endsAt = timestampOf(row.endAt)
  if (startsAt !== null && startsAt > now) return 'SCHEDULED'
  if (endsAt !== null && endsAt <= now) return 'EXPIRED'
  return 'ACTIVE'
}

function runtimeMeta(row: BannerConfig): {
  label: string
  type: 'success' | 'warning' | 'info' | 'danger'
} {
  const state = runtimeState(row)
  if (state === 'ACTIVE') return { label: '生效中', type: 'success' }
  if (state === 'SCHEDULED') return { label: '待生效', type: 'warning' }
  if (state === 'EXPIRED') return { label: '已过期', type: 'danger' }
  return { label: '已停用', type: 'info' }
}

function siteLabel(siteId?: number | null) {
  if (!siteId) return '全局'
  return siteText.value[siteId] || `站点 #${siteId}`
}

function formatTime(value?: string | null) {
  if (!value) return '不限'
  return value.replace('T', ' ').slice(0, 16)
}

function toDateTimeInput(value?: string | null) {
  if (!value) return ''
  const matched = String(value).match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/)
  return matched ? `${matched[1]}T${matched[2]}` : ''
}

function toDateTimePayload(value: string) {
  const text = value.trim()
  if (!text) return null
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(text) ? `${text}:00` : text
}

async function loadSites() {
  if (backend.value.state !== 'live') return
  try {
    sites.value = await fetchAdminSites()
  } catch {
    sites.value = []
  }
}

async function fetchList() {
  loading.value = true
  try {
    list.value = await fetchBanners()
    backend.value = getBannerBackend()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

async function refresh() {
  backend.value = await probeBannerBackend()
  await Promise.all([fetchList(), loadSites()])
}

function resetDraft() {
  ElMessageBox.confirm(
    '将清空本机 Banner 草稿并恢复内置示例，不会修改后端数据。确认重置？',
    '重置本机草稿',
    { type: 'warning', confirmButtonText: '确认重置', cancelButtonText: '取消' },
  )
    .then(() => {
      resetOfflineBanners()
      ElMessage.success('本机 Banner 草稿已重置')
      return fetchList()
    })
    .catch(() => undefined)
}

/* ------------------------------ 编辑弹窗 ------------------------------ */

const dialogVisible = ref(false)
const editing = ref<BannerConfig | null>(null)
const submitting = ref(false)
const form = reactive({
  name: '',
  title: '',
  content: '',
  highlightText: '',
  buttonText: '',
  linkUrl: '',
  imageUrl: '',
  status: BANNER_STATUS_ACTIVE as BannerStatus,
  siteId: null as number | null,
  startAt: '',
  endAt: '',
  dismissible: true,
  sortOrder: 10,
})

function openCreate() {
  editing.value = null
  Object.assign(form, {
    name: '',
    title: '',
    content: '',
    highlightText: '',
    buttonText: '',
    linkUrl: '',
    imageUrl: '',
    status: BANNER_STATUS_ACTIVE,
    siteId: null,
    startAt: '',
    endAt: '',
    dismissible: true,
    sortOrder: (list.value[list.value.length - 1]?.sortOrder ?? 0) + 10,
  })
  dialogVisible.value = true
}

function openEdit(row: BannerConfig) {
  editing.value = row
  Object.assign(form, {
    name: row.name,
    title: row.title,
    content: row.content,
    highlightText: row.highlightText || '',
    buttonText: row.buttonText || '',
    linkUrl: row.linkUrl || '',
    imageUrl: row.imageUrl || '',
    status: row.status,
    siteId: row.siteId ?? null,
    startAt: toDateTimeInput(row.startAt),
    endAt: toDateTimeInput(row.endAt),
    dismissible: row.dismissible !== false,
    sortOrder: row.sortOrder ?? 0,
  })
  dialogVisible.value = true
}

function buildPayload(): BannerRequest {
  return {
    name: form.name.trim(),
    title: form.title.trim(),
    content: form.content.trim(),
    highlightText: form.highlightText.trim() || null,
    buttonText: form.buttonText.trim() || null,
    linkUrl: form.linkUrl.trim() || null,
    imageUrl: form.imageUrl.trim() || null,
    status: form.status,
    siteId: form.siteId ?? null,
    startAt: toDateTimePayload(form.startAt),
    endAt: toDateTimePayload(form.endAt),
    dismissible: form.dismissible,
    sortOrder: Number(form.sortOrder) || 0,
  }
}

function isAllowedLink(value: string) {
  return /^(https?:\/\/|\/|#)/i.test(value)
}

async function submit() {
  if (submitting.value) return

  const payload = buildPayload()
  if (!payload.name) {
    ElMessage.warning('请填写后台内部名称')
    return
  }
  if (!payload.title) {
    ElMessage.warning('请填写 Banner 标题')
    return
  }
  if (!payload.content) {
    ElMessage.warning('请填写 Banner 正文')
    return
  }
  if (payload.imageUrl && !/^(https?:\/\/|\/)/i.test(payload.imageUrl)) {
    ElMessage.warning('图片地址需以 http://、https:// 或 / 开头')
    return
  }
  if (payload.linkUrl && !isAllowedLink(payload.linkUrl)) {
    ElMessage.warning('跳转地址需以 http://、https:// 或 / 开头')
    return
  }
  if (payload.buttonText && !payload.linkUrl) {
    ElMessage.warning('填写按钮文案后需要同时填写跳转地址')
    return
  }
  if (payload.linkUrl && !payload.buttonText) {
    ElMessage.warning('填写跳转地址后需要同时填写按钮文案')
    return
  }
  const startsAt = payload.startAt ? timestampOf(payload.startAt) : null
  const endsAt = payload.endAt ? timestampOf(payload.endAt) : null
  if (startsAt !== null && endsAt !== null && startsAt >= endsAt) {
    ElMessage.warning('结束时间必须晚于开始时间')
    return
  }

  submitting.value = true
  try {
    if (editing.value) {
      await updateBanner(editing.value.id, payload)
      ElMessage.success('已保存 Banner')
    } else {
      await createBanner(payload)
      ElMessage.success('已新增 Banner')
    }
    dialogVisible.value = false
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    submitting.value = false
  }
}

async function toggleStatus(row: BannerConfig) {
  const next = row.status === BANNER_STATUS_ACTIVE ? BANNER_STATUS_DISABLED : BANNER_STATUS_ACTIVE
  try {
    const updated = await updateBannerStatus(row.id, next)
    Object.assign(row, updated)
    ElMessage.success(next === BANNER_STATUS_ACTIVE ? '已启用' : '已停用')
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '切换状态失败'))
  }
}

function remove(row: BannerConfig) {
  ElMessageBox.confirm(`确认删除 Banner「${row.name}」？删除后无法恢复。`, '删除确认', {
    type: 'warning',
    confirmButtonText: '确认删除',
    cancelButtonText: '取消',
  })
    .then(async () => {
      try {
        await deleteBanner(row.id)
        ElMessage.success('已删除 Banner')
        await fetchList()
      } catch (error) {
        ElMessage.error(toUserMessage(error, 'delete'))
      }
    })
    .catch(() => undefined)
}

/* ------------------------------ 实时预览 ------------------------------ */

function splitHighlight(text: string, highlight: string) {
  const value = text || ''
  const keyword = highlight.trim()
  if (!keyword || !value.includes(keyword)) return [{ text: value, highlight: false }]
  return value.split(keyword).flatMap((part, index, all) => {
    const chunks = [{ text: part, highlight: false }]
    if (index < all.length - 1) chunks.push({ text: keyword, highlight: true })
    return chunks
  })
}

const previewParts = computed(() => splitHighlight(form.content, form.highlightText))
const previewImage = computed(() => resolveMediaUrl(form.imageUrl.trim()))

onMounted(refresh)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>顶部 Banner</h1>
        <p>配置对话页顶部活动条，支持多站点、定时生效、图片背景、跳转按钮和访客关闭策略。</p>
      </div>
      <code>/api/admin/v1/banners</code>
    </header>

    <el-alert
      v-if="backend.state === 'missing'"
      class="admin-alert"
      type="info"
      :closable="false"
      show-icon
      title="当前后端未提供 Banner 接口（可能仍是旧版本），当前编辑的是本机草稿"
    >
      <template #default>
        <span>
          接口契约已整理至 <code>docs/banner-admin-api.md</code>。旧后端返回 404 时不会影响供应商与模型接口。
        </span>
      </template>
    </el-alert>
    <el-alert
      v-else-if="backend.state === 'offline'"
      class="admin-alert"
      type="warning"
      :closable="false"
      show-icon
      title="Banner 管理接口不可用，当前编辑的是本机草稿"
    >
      <template #default>
        <span>{{ backend.message }}</span>
      </template>
    </el-alert>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-input
          v-model="query.keyword"
          class="admin-toolbar__search"
          placeholder="搜索名称 / 标题 / 正文"
          clearable
        />
        <el-select v-model="query.status" class="admin-toolbar__status">
          <el-option label="全部状态" value="all" />
          <el-option label="已启用" :value="BANNER_STATUS_ACTIVE" />
          <el-option label="已停用" :value="BANNER_STATUS_DISABLED" />
        </el-select>
        <span class="admin-toolbar__spacer" />
        <el-button v-if="backend.state !== 'live'" @click="resetDraft">重置本机草稿</el-button>
        <el-button @click="refresh">刷新</el-button>
        <el-button type="primary" @click="openCreate">新增 Banner</el-button>
      </div>

      <el-table v-loading="loading" :data="filteredList" stripe>
        <el-table-column prop="id" label="ID" width="66" />
        <el-table-column label="活动" min-width="190">
          <template #default="{ row }">
            <div class="banner-name-cell">
              <strong>{{ row.name }}</strong>
              <span>{{ row.title }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="content" label="正文" min-width="230" show-overflow-tooltip />
        <el-table-column label="站点" width="120" show-overflow-tooltip>
          <template #default="{ row }">{{ siteLabel(row.siteId) }}</template>
        </el-table-column>
        <el-table-column label="运行态" width="94">
          <template #default="{ row }">
            <el-tag size="small" :type="runtimeMeta(row).type">{{ runtimeMeta(row).label }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="生效时间" min-width="178">
          <template #default="{ row }">
            <div class="time-cell">
              <span>{{ formatTime(row.startAt) }}</span>
              <span>至 {{ formatTime(row.endAt) }}</span>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="素材" width="76">
          <template #default="{ row }">
            <el-tag v-if="row.imageUrl" size="small" type="success">图片</el-tag>
            <span v-else class="muted">纯文字</span>
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="排序" width="66" />
        <el-table-column label="操作" width="178" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button
              link
              :type="row.status === BANNER_STATUS_ACTIVE ? 'warning' : 'success'"
              @click="toggleStatus(row)"
            >
              {{ row.status === BANNER_STATUS_ACTIVE ? '停用' : '启用' }}
            </el-button>
            <el-button link type="danger" @click="remove(row)">删除</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="暂无 Banner，点击右上角「新增 Banner」开始配置" />
        </template>
      </el-table>

      <p class="table-foot">
        同一站点可配置多条 Banner。公开接口只返回当前时间窗口内、状态为
        <code>ACTIVE</code> 且排序最靠前的一条；同排序值按 ID 升序。
      </p>
    </el-card>

    <el-dialog
      v-model="dialogVisible"
      :title="editing ? '编辑 Banner' : '新增 Banner'"
      width="min(920px, calc(100vw - 24px))"
      top="5vh"
    >
      <div class="banner-editor">
        <el-form label-position="top" class="banner-form" @submit.prevent="submit">
          <div class="form-grid">
            <el-form-item label="后台内部名称">
              <el-input v-model="form.name" placeholder="如 四周年会员活动" />
            </el-form-item>
            <el-form-item label="状态">
              <el-select v-model="form.status" style="width: 100%">
                <el-option
                  v-for="item in BANNER_STATUS_OPTIONS"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                />
              </el-select>
            </el-form-item>
          </div>

          <el-form-item label="Banner 标题">
            <el-input v-model="form.title" maxlength="80" show-word-limit placeholder="展示在顶部的主要文案" />
          </el-form-item>

          <el-form-item label="正文">
            <el-input
              v-model="form.content"
              type="textarea"
              :rows="2"
              maxlength="240"
              show-word-limit
              placeholder="例如：会员低至 8 折，畅享全场模型与工具"
            />
          </el-form-item>

          <div class="form-grid">
            <el-form-item label="高亮文案（可选）">
              <el-input v-model="form.highlightText" placeholder="正文中的一段文字，如 8 折" />
            </el-form-item>
            <el-form-item label="按钮文案（可选）">
              <el-input v-model="form.buttonText" maxlength="20" placeholder="如 查看活动" />
            </el-form-item>
          </div>

          <el-form-item label="跳转地址（可选）">
            <el-input v-model="form.linkUrl" placeholder="/user-center/points 或 https://example.com" />
            <p class="form-hint">站内地址以 <code>/</code> 开头；站外地址以 <code>https://</code> 开头。</p>
          </el-form-item>

          <el-form-item label="背景图片 URL（可选）">
            <el-input v-model="form.imageUrl" placeholder="/uploads/banner.webp 或 https://cdn.example.com/banner.webp" />
            <p class="form-hint">建议横图 1600×160 以上；未填写时使用深色渐变背景。</p>
          </el-form-item>

          <div class="form-grid">
            <el-form-item label="站点">
              <el-select v-model="form.siteId" clearable placeholder="留空 = 全局" style="width: 100%">
                <el-option
                  v-for="site in sites"
                  :key="site.id"
                  :label="`${site.displayName || site.siteKey} (#${site.id})`"
                  :value="site.id"
                />
              </el-select>
              <p class="form-hint">全局 Banner 会作为所有站点没有专属 Banner 时的兜底。</p>
            </el-form-item>
            <el-form-item label="排序号">
              <el-input-number v-model="form.sortOrder" :min="0" :max="100000" style="width: 100%" />
            </el-form-item>
          </div>

          <div class="form-grid">
            <el-form-item label="开始时间（可选）">
              <input v-model="form.startAt" class="datetime-input" type="datetime-local" />
            </el-form-item>
            <el-form-item label="结束时间（可选）">
              <input v-model="form.endAt" class="datetime-input" type="datetime-local" />
            </el-form-item>
          </div>

          <el-form-item>
            <el-checkbox v-model="form.dismissible">允许访客关闭，并按 Banner ID 记录本机关闭状态</el-checkbox>
          </el-form-item>
        </el-form>

        <aside class="banner-preview">
          <div class="banner-preview__head">
            <strong>实时预览</strong>
            <span>{{ form.siteId ? siteLabel(form.siteId) : '全局' }}</span>
          </div>
          <div class="banner-preview__bar" :class="{ 'has-image': previewImage }">
            <img v-if="previewImage" :src="previewImage" alt="" />
            <div class="banner-preview__content">
              <div class="banner-preview__copy">
                <strong>{{ form.title || 'Banner 标题' }}</strong>
                <span>
                  <template v-for="(part, index) in previewParts" :key="index">
                    <strong v-if="part.highlight">{{ part.text }}</strong>
                    <template v-else>{{ part.text }}</template>
                  </template>
                </span>
              </div>
              <span v-if="form.buttonText" class="banner-preview__action">{{ form.buttonText }}</span>
            </div>
            <span v-if="form.dismissible" class="banner-preview__close">&times;</span>
          </div>
          <dl class="banner-preview__meta">
            <div>
              <dt>生效窗口</dt>
              <dd>{{ form.startAt ? form.startAt.replace('T', ' ') : '立即' }} 至 {{ form.endAt ? form.endAt.replace('T', ' ') : '长期' }}</dd>
            </div>
            <div>
              <dt>关闭策略</dt>
              <dd>{{ form.dismissible ? '访客可关闭，本机记住关闭状态' : '常驻展示，不提供关闭按钮' }}</dd>
            </div>
          </dl>
          <p class="banner-preview__hint">预览仅用于检查文案和图片比例，实际宽度会自动铺满对话页顶部。</p>
        </aside>
      </div>

      <template #footer>
        <el-button @click="dialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="submitting" @click="submit">保存 Banner</el-button>
      </template>
    </el-dialog>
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
  gap: 20px;
  margin-bottom: 16px;
}

.admin-page__head h1 {
  font-size: 18px;
  font-weight: 700;
  color: #1f2937;
}

.admin-page__head p {
  max-width: 720px;
  margin-top: 3px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #94a3b8;
}

.admin-page__head code {
  flex: none;
  padding: 5px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  font-size: 11.5px;
  color: #64748b;
}

.admin-alert {
  margin-bottom: 14px;
}

.admin-alert code {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.16);
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__search {
  width: 240px;
}

.admin-toolbar__status {
  width: 130px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.banner-name-cell,
.time-cell {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.banner-name-cell strong {
  overflow: hidden;
  color: #334155;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.banner-name-cell span,
.time-cell span {
  overflow: hidden;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.45;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.muted {
  color: #94a3b8;
  font-size: 12px;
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

.table-foot code,
.form-hint code {
  padding: 1px 4px;
  border-radius: 4px;
  background: rgba(148, 163, 184, 0.18);
  font-size: 12px;
}

.banner-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 330px;
  gap: 24px;
  align-items: start;
}

.form-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 0 14px;
}

.form-hint {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: #94a3b8;
}

.datetime-input {
  width: 100%;
  height: 32px;
  padding: 0 11px;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
  outline: none;
  background: #fff;
  font: inherit;
  font-size: 13px;
  color: #606266;
}

.datetime-input:focus {
  border-color: #409eff;
}

.banner-preview {
  position: sticky;
  top: 0;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
}

.banner-preview__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.banner-preview__head strong {
  color: #334155;
  font-size: 13px;
}

.banner-preview__head span {
  color: #94a3b8;
  font-size: 11.5px;
}

.banner-preview__bar {
  position: relative;
  min-height: 88px;
  overflow: hidden;
  border-radius: 6px;
  background:
    linear-gradient(90deg, rgba(11, 18, 40, 0.96), rgba(26, 58, 92, 0.9)),
    linear-gradient(135deg, #0b1228, #1a3a5c);
}

.banner-preview__bar.has-image {
  background: #111827;
}

.banner-preview__bar > img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.banner-preview__bar.has-image::after {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, rgba(4, 9, 24, 0.8), rgba(4, 9, 24, 0.22));
  content: '';
}

.banner-preview__content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 88px;
  padding: 12px 36px 12px 14px;
}

.banner-preview__copy {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.banner-preview__copy > strong {
  color: #fff;
  font-size: 13px;
}

.banner-preview__copy > span {
  color: rgba(255, 255, 255, 0.78);
  font-size: 11.5px;
  line-height: 1.5;
}

.banner-preview__copy > span strong {
  color: #7ee8d4;
}

.banner-preview__action {
  flex: none;
  padding: 5px 9px;
  border: 1px solid rgba(255, 255, 255, 0.45);
  border-radius: 5px;
  color: #fff;
  font-size: 11px;
}

.banner-preview__close {
  position: absolute;
  top: 8px;
  right: 9px;
  z-index: 2;
  color: rgba(255, 255, 255, 0.75);
  font-size: 16px;
  line-height: 1;
}

.banner-preview__meta {
  display: flex;
  flex-direction: column;
  gap: 9px;
  margin-top: 12px;
}

.banner-preview__meta div {
  display: grid;
  grid-template-columns: 64px minmax(0, 1fr);
  gap: 8px;
}

.banner-preview__meta dt {
  color: #94a3b8;
  font-size: 11.5px;
}

.banner-preview__meta dd {
  color: #475569;
  font-size: 11.5px;
  line-height: 1.55;
}

.banner-preview__hint {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px solid #e2e8f0;
  color: #94a3b8;
  font-size: 11.5px;
  line-height: 1.55;
}

@media (max-width: 1080px) {
  .banner-editor {
    grid-template-columns: 1fr;
  }

  .banner-preview {
    position: static;
  }
}

@media (max-width: 720px) {
  .admin-page {
    padding: 14px;
  }

  .admin-page__head {
    flex-direction: column;
    gap: 8px;
  }

  .admin-toolbar__search,
  .admin-toolbar__status {
    width: 100%;
  }

  .admin-toolbar__spacer {
    display: none;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
