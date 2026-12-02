<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Check, Copy, Eye, FileText, Loader2, Search, Trash2 } from 'lucide-vue-next'
import { deleteThesisDocument, listThesisDocuments, type ThesisDocumentSummary } from '@/api/thesis'
import { toUserMessage } from '@/utils/backendError'

/**
 * 我的稿件
 *
 * 直接读 `GET /thesis/documents`，未登录返回 401，这里给一句明确提示而不是空列表 ——
 * 空列表会让用户以为「我的稿件丢了」。
 *
 * 稿件是自动保存进来的：大纲每改一次，1.2 秒后落一次库，这里就会多一条记录。
 * `refreshKey` 由工作台在每次保存成功后 +1，弹窗开着时据此重新拉列表，
 * 用户不必关掉再打开才能看到刚存下的那份。
 */
const props = defineProps<{ open: boolean; refreshKey?: number }>()

const emit = defineEmits<{
  openDocument: [id: number, mode: 'outline' | 'fulltext']
  /** 删除成功后通知父级：如果删的正是工作台上那份，就把 documentId 清掉 */
  deleted: [id: number]
}>()

const keyword = ref('')
const loading = ref(false)
const loaded = ref(false)
const error = ref('')
const page = ref(0)
const size = 10
const total = ref(0)
const items = ref<ThesisDocumentSummary[]>([])
const copiedId = ref<number | null>(null)

const pages = computed(() => Math.max(1, Math.ceil(total.value / size)))

const STATUS_TEXT: Record<string, { text: string; color: string; bg: string }> = {
  OUTLINE: { text: '大纲已生成', color: '#059669', bg: '#ecfdf5' },
  GENERATING: { text: '全文生成中', color: '#d97706', bg: '#fffbeb' },
  COMPLETED: { text: '全文已保存', color: '#1d4ed8', bg: '#eff6ff' },
}

const orderCode = (id: number) => `TA${String(id).padStart(8, '0')}`

/** 正文比大纲旧：说明生成之后又改过大纲，提示一句，别让用户以为看到的是最新的 */
function outlineChangedAfterFullText(item: ThesisDocumentSummary): boolean {
  return !!item.fullTextGeneratedAt && item.fullTextGeneratedAt < item.updatedAt
}

async function search(reset = true) {
  if (reset) page.value = 0
  loading.value = true
  error.value = ''
  try {
    const result = await listThesisDocuments(page.value, size, keyword.value)
    items.value = result.items
    total.value = result.total
    loaded.value = true
  } catch (err) {
    error.value = toUserMessage(err, 'load')
  } finally {
    loading.value = false
  }
}

function goPage(delta: number) {
  const next = page.value + delta
  if (next < 0 || next >= pages.value) return
  page.value = next
  void search(false)
}

async function copyOrder(item: ThesisDocumentSummary) {
  const code = orderCode(item.id)
  try {
    await navigator.clipboard.writeText(code)
    copiedId.value = item.id
    window.setTimeout(() => (copiedId.value = null), 1500)
  } catch {
    /* 剪贴板不可用时静默：订单号已经在页面上可见 */
  }
}

const deletingId = ref<number | null>(null)

/**
 * 删除稿件。
 *
 * 后端是软删除（数据留 24 小时用于审计），但界面上必须当成真删除说清楚 —— 用户点完就再也
 * 看不到它了，含糊其辞只会让人不敢点或者误删。
 */
function confirmDelete(item: ThesisDocumentSummary) {
  ElMessageBox.confirm(
    `「${item.topic}」的大纲${item.hasFullText ? '与已保存的全文' : ''}将一并删除，列表里不再显示。确认删除？`,
    '删除稿件',
    { type: 'warning', confirmButtonText: '确认删除', cancelButtonText: '取消' },
  )
    .then(() => remove(item))
    .catch(() => undefined)
}

async function remove(item: ThesisDocumentSummary) {
  deletingId.value = item.id
  try {
    await deleteThesisDocument(item.id)
    emit('deleted', item.id)
    ElMessage.success('稿件已删除')
    // 删掉本页最后一条时回退一页，否则会停在空白页上
    if (items.value.length === 1 && page.value > 0) {
      page.value -= 1
    }
    await search(false)
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
  } finally {
    deletingId.value = null
  }
}

/**
 * 弹窗是 `v-if` 渲染的：组件挂载那一刻 open 已经是 true，watch 不会自己触发一次，
 * 所以必须 immediate —— 否则第一次打开永远停在空列表上。
 */
watch(
  () => props.open,
  (open) => {
    if (open) void search(true)
  },
  { immediate: true },
)

/** 工作台刚自动保存成功：弹窗开着就重拉一次，新稿件/新时间立刻出现 */
watch(
  () => props.refreshKey,
  () => {
    if (props.open) void search(true)
  },
)
</script>

<template>
  <div class="thesis-orders">
    <h3 class="thesis-orders__title">我的稿件</h3>
    <p class="thesis-orders__sub">
      只显示当前账号的稿件，编辑大纲时自动保存：打开大纲可继续编辑，查看全文直接读已保存的正文
    </p>

    <div class="thesis-orders__search">
      <div class="thesis-orders__input-wrap">
        <Search :size="14" color="#94a3b8" />
        <input
          v-model="keyword"
          class="thesis-orders__input"
          placeholder="按论文题目搜索"
          @keydown.enter="search(true)"
        />
      </div>
      <button class="thesis-orders__search-btn" type="button" @click="search(true)">
        <Loader2 v-if="loading" :size="14" class="spin" />
        <span v-else>查询</span>
      </button>
    </div>

    <div class="thesis-orders__list">
      <div v-if="loading && !loaded" class="thesis-orders__skeletons">
        <div v-for="n in 3" :key="n" class="thesis-orders__skeleton" />
      </div>

      <div v-else-if="error" class="thesis-orders__error">
        <p class="thesis-orders__error-title">{{ error }}</p>
        <p class="thesis-orders__error-desc">登录后即可查看本人的稿件记录</p>
      </div>

      <div v-else-if="loaded && items.length === 0" class="thesis-orders__empty">
        <FileText :size="28" color="#cbd5e1" />
        <p class="thesis-orders__empty-title">还没有稿件</p>
        <p class="thesis-orders__empty-desc">生成大纲后会自动保存到这里，不需要手动点保存</p>
      </div>
      <div v-for="item in items" :key="item.id" class="thesis-orders__item">
        <div class="thesis-orders__item-head">
          <span class="thesis-orders__code">{{ orderCode(item.id) }}</span>
          <span
            class="thesis-orders__status"
            :style="{
              color: STATUS_TEXT[item.status]?.color ?? '#64748b',
              background: STATUS_TEXT[item.status]?.bg ?? '#f1f5f9',
            }"
          >
            {{ STATUS_TEXT[item.status]?.text ?? item.status }}
          </span>
        </div>
        <p class="thesis-orders__topic">《{{ item.topic }}》</p>
        <div class="thesis-orders__meta">
          <span>{{ item.educationLevel }}</span>
          <span v-if="item.paperType">· {{ item.paperType }}</span>
          <span>· {{ item.disciplineMajor }}</span>
          <span>· {{ item.targetWords.toLocaleString() }} 字</span>
          <span>· {{ item.outlineDepth === 2 ? '二级' : '三级' }} v{{ item.outlineVersion }}</span>
          <span v-if="item.hasFullText" class="thesis-orders__words">
            · 正文 {{ item.fullTextWordCount.toLocaleString() }} 字
          </span>
          <span class="thesis-orders__time">
            {{ new Date(item.updatedAt).toLocaleString('zh-CN', { hour12: false }) }}
          </span>
        </div>
        <p v-if="outlineChangedAfterFullText(item)" class="thesis-orders__stale">
          正文生成于大纲最近一次修改之前，如需同步请重新生成全文
        </p>
        <div class="thesis-orders__actions">
          <button
            class="thesis-orders__open"
            type="button"
            @click="emit('openDocument', item.id, 'outline')"
          >
            <FileText :size="12" />
            打开大纲
          </button>
          <button
            v-if="item.hasFullText"
            class="thesis-orders__open thesis-orders__open--primary"
            type="button"
            @click="emit('openDocument', item.id, 'fulltext')"
          >
            <Eye :size="12" />
            查看全文
          </button>
          <button
            class="thesis-orders__copy"
            type="button"
            :title="`复制订单号 ${orderCode(item.id)}`"
            @click="copyOrder(item)"
          >
            <component :is="copiedId === item.id ? Check : Copy" :size="12" />
            {{ copiedId === item.id ? '已复制' : '订单号' }}
          </button>
          <button
            class="thesis-orders__delete"
            type="button"
            title="删除这份稿件"
            :disabled="deletingId === item.id"
            @click="confirmDelete(item)"
          >
            <Loader2 v-if="deletingId === item.id" :size="12" class="spin" />
            <Trash2 v-else :size="12" />
          </button>
        </div>
      </div>
    </div>

    <div v-if="loaded && total > size" class="thesis-orders__pager">
      <span>共 {{ total }} 条 · 第 {{ page + 1 }} / {{ pages }} 页</span>
      <div class="thesis-orders__pager-btns">
        <button type="button" :disabled="page === 0" @click="goPage(-1)">上一页</button>
        <button type="button" :disabled="page + 1 >= pages" @click="goPage(1)">下一页</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.thesis-orders {
  padding: 20px 22px 22px;
}

.thesis-orders__title {
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-orders__sub {
  margin-top: 3px;
  font-size: 11.5px;
  color: #94a3b8;
}

.thesis-orders__search {
  display: flex;
  gap: 8px;
  margin-top: 14px;
}

.thesis-orders__input-wrap {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 8px;
  border: 1px solid #e8ecf2;
  border-radius: 10px;
  background: #f8fafc;
  padding: 0 12px;
  transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
}

.thesis-orders__input-wrap:focus-within {
  border-color: var(--th-primary, #1677ff);
  background: #fff;
  box-shadow: 0 0 0 3px rgba(22, 119, 255, 0.1);
}

.thesis-orders__input {
  flex: 1;
  border: 0;
  background: transparent;
  padding: 9px 0;
  font-family: inherit;
  font-size: 13px;
  color: #1e293b;
  outline: none;
}

.thesis-orders__search-btn {
  flex: 0 0 auto;
  border: 0;
  border-radius: 10px;
  background: var(--th-primary, #1677ff);
  padding: 0 16px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  cursor: pointer;
}

.thesis-orders__search-btn:hover {
  background: var(--app-color-primary-hover, #4096ff);
}

.thesis-orders__list {
  margin-top: 14px;
  display: flex;
  max-height: 46vh;
  flex-direction: column;
  gap: 8px;
  overflow-y: auto;
}

.thesis-orders__skeletons {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.thesis-orders__skeleton {
  height: 84px;
  border-radius: 10px;
  background: #f1f5f9;
  animation: thesis-pulse 1.4s ease-in-out infinite;
}

.thesis-orders__error,
.thesis-orders__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  border: 1px dashed #e2e8f0;
  border-radius: 10px;
  padding: 32px 16px;
  text-align: center;
}

.thesis-orders__error {
  border-style: solid;
  border-color: #fde68a;
  background: #fffbeb;
}

.thesis-orders__error-title {
  font-size: 13px;
  font-weight: 600;
  color: #b45309;
}

.thesis-orders__error-desc,
.thesis-orders__empty-desc {
  font-size: 11.5px;
  color: #94a3b8;
}

.thesis-orders__empty-title {
  margin-top: 4px;
  font-size: 13px;
  font-weight: 600;
  color: #475569;
}

.thesis-orders__item {
  border: 1px solid #e8ecf2;
  border-radius: 10px;
  background: #fff;
  padding: 12px 14px;
  transition: border-color 0.15s;
}

.thesis-orders__item:hover {
  border-color: #cbd5e1;
}

.thesis-orders__item-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.thesis-orders__code {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-orders__status {
  border-radius: 4px;
  padding: 2px 6px;
  font-size: 10px;
  font-weight: 700;
}

.thesis-orders__topic {
  margin-top: 5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
}

.thesis-orders__meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 5px;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-orders__time {
  margin-left: auto;
}

.thesis-orders__words {
  color: #1d4ed8;
}

.thesis-orders__stale {
  margin-top: 6px;
  border-radius: 5px;
  background: #fffbeb;
  padding: 4px 8px;
  font-size: 10.5px;
  color: #b45309;
}

.thesis-orders__actions {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
}

.thesis-orders__open {
  display: inline-flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 1px solid #dbe3ec;
  border-radius: 7px;
  background: #fff;
  padding: 6px 0;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
  transition: border-color 0.15s, color 0.15s, background 0.15s;
}

.thesis-orders__open:hover {
  border-color: #bfdbfe;
  background: #f8fbff;
  color: #1d4ed8;
}

.thesis-orders__open--primary {
  border-color: #2563eb;
  background: #2563eb;
  color: #fff;
}

.thesis-orders__open--primary:hover {
  background: #1d4ed8;
  color: #fff;
}

.thesis-orders__copy {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  background: #fff;
  padding: 6px 9px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #94a3b8;
  cursor: pointer;
  transition: background 0.15s;
}

.thesis-orders__copy:hover {
  background: #f8fafc;
  color: #475569;
}

.thesis-orders__delete {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  background: #fff;
  padding: 6px 8px;
  color: #94a3b8;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s, color 0.15s;
}

.thesis-orders__delete:hover:not(:disabled) {
  border-color: #fecdd3;
  background: #fff1f2;
  color: #e11d48;
}

.thesis-orders__delete:disabled {
  cursor: wait;
  opacity: 0.6;
}

.thesis-orders__pager {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 12px;
  font-size: 11.5px;
  color: #94a3b8;
}

.thesis-orders__pager-btns {
  display: flex;
  gap: 8px;
}

.thesis-orders__pager-btns button {
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  background: #fff;
  padding: 4px 12px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
}

.thesis-orders__pager-btns button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.spin {
  animation: thesis-spin 0.9s linear infinite;
}

@keyframes thesis-spin {
  to { transform: rotate(360deg); }
}

@keyframes thesis-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.5; }
}
</style>
