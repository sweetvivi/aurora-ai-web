<script setup lang="ts">
/**
 * 意见反馈
 * ========
 *
 * 入口：左侧栏「意见反馈」，就在「当前余额」上面（见 chat/components/SideNav.vue）。
 * 从哪个页面点进来会带上 `?from=/原路径`，提交时一并写入 `pageUrl`，方便复现问题。
 *
 * 游客也能提交：反馈的大半价值来自「卡在登录门口用不了」的那批人，
 * 所以这里不挂登录门，只把账号信息作为可选补充（后端带队令牌时自动记录）。
 */
import { computed, ref } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import {
  AlertCircle,
  ArrowRight,
  Bug,
  CheckCircle2,
  CreditCard,
  Lightbulb,
  Loader2,
  MessageSquareText,
  Send,
} from 'lucide-vue-next'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { submitFeedback, type FeedbackCategory, type FeedbackReceipt } from '@/api/feedback'
import { httpStatusOf } from '@/api/backend'
import { useAuthStore } from '@/stores/auth'
import { toUserMessage } from '@/errors'
import { useSupportPanel } from '@/composables/useSupportPanel'

const route = useRoute()
const auth = useAuthStore()
const { openSupportPanel } = useSupportPanel()

const MIN_LENGTH = 10
const MAX_LENGTH = 2000

interface CategoryOption {
  value: FeedbackCategory
  label: string
  hint: string
  icon: typeof Lightbulb
}

const featureOption: CategoryOption = {
  value: 'FEATURE',
  label: '功能建议',
  hint: '希望增加或改进什么',
  icon: Lightbulb,
}

const categories: CategoryOption[] = [
  featureOption,
  { value: 'BUG', label: '问题反馈', hint: '报错、卡住、结果不对', icon: Bug },
  { value: 'BILLING', label: '付费与余额', hint: '充值、扣费、兑换码', icon: CreditCard },
  { value: 'OTHER', label: '其他', hint: '说不清归哪类的都放这里', icon: MessageSquareText },
]

const category = ref<FeedbackCategory>('FEATURE')
const content = ref('')
const contact = ref(auth.user?.email ?? '')
const submitting = ref(false)
const errorMessage = ref('')
const receipt = ref<FeedbackReceipt | null>(null)

/** 侧栏跳转时带上的来源页面；直接访问 /feedback 时为空。 */
const fromPath = computed(() => {
  const raw = route.query.from
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string') return ''
  // 只接受站内路径，避免把外部地址当成来源写进库里。
  return value.startsWith('/') && !value.startsWith('/feedback') ? value.slice(0, 512) : ''
})

const trimmedContent = computed(() => content.value.trim())
const remaining = computed(() => MAX_LENGTH - content.value.length)
const canSubmit = computed(
  () => !submitting.value && trimmedContent.value.length >= MIN_LENGTH,
)

const activeCategory = computed(
  () => categories.find((item) => item.value === category.value) ?? featureOption,
)

function readableError(cause: unknown): string {
  if (httpStatusOf(cause) === 409 || httpStatusOf(cause) === 429) {
    return '提交有点频繁，请稍后再试'
  }
  const message = toUserMessage(cause, 'save')
  if (message === '保存失败' || message === '操作失败，请稍后重试') {
    return '提交失败，请稍后重试'
  }
  return message
}

async function submit() {
  if (!canSubmit.value) return
  submitting.value = true
  errorMessage.value = ''
  try {
    receipt.value = await submitFeedback({
      category: category.value,
      content: trimmedContent.value,
      contact: contact.value.trim() || undefined,
      pageUrl: fromPath.value || undefined,
    })
    content.value = ''
  } catch (cause) {
    errorMessage.value = readableError(cause)
  } finally {
    submitting.value = false
  }
}

function writeAnother() {
  receipt.value = null
  errorMessage.value = ''
  content.value = ''
}

const submittedAtText = computed(() => {
  if (!receipt.value?.createdAt) return ''
  const date = new Date(receipt.value.createdAt)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
})
</script>

<template>
  <div class="feedback-page">
    <AppTopBar />

    <main class="feedback-body">
      <div class="feedback-wrap">
        <header class="feedback-head">
          <span class="feedback-head__icon" aria-hidden="true">
            <MessageSquareText :size="20" :stroke-width="1.9" />
          </span>
          <div class="feedback-head__copy">
            <h1>意见反馈</h1>
            <p>用着别扭的地方、想要的功能、算不清的扣费，都可以写在这里。</p>
          </div>
        </header>

        <div class="feedback-grid">
          <!-- 已收到：把表单换成回执，避免用户以为没提交上去又写一遍 -->
          <section v-if="receipt" class="feedback-card is-done" aria-live="polite">
            <span class="done-icon" aria-hidden="true"><CheckCircle2 :size="30" :stroke-width="1.8" /></span>
            <h2>已经收到你的反馈</h2>
            <p class="done-desc">
              编号 <strong>#{{ receipt.id }}</strong>
              <template v-if="submittedAtText">· 提交于 {{ submittedAtText }}</template>
            </p>
            <p class="done-hint">
              我们会在工作日 24 小时内处理。如果留了联系方式，需要补充信息时可能会直接联系你。
            </p>
            <div class="done-actions">
              <button type="button" class="btn-primary" @click="writeAnother">再写一条</button>
              <RouterLink class="btn-ghost" to="/user-center/balance">
                去看余额
                <ArrowRight :size="14" :stroke-width="2" aria-hidden="true" />
              </RouterLink>
            </div>
          </section>

          <section v-else class="feedback-card">
            <div class="field">
              <span class="field-label">反馈类型</span>
              <div class="type-row" role="radiogroup" aria-label="反馈类型">
                <button
                  v-for="item in categories"
                  :key="item.value"
                  type="button"
                  role="radio"
                  class="type-chip"
                  :class="{ active: category === item.value }"
                  :aria-checked="category === item.value"
                  @click="category = item.value"
                >
                  <component :is="item.icon" :size="15" :stroke-width="1.9" aria-hidden="true" />
                  <span class="type-chip__text">
                    <strong>{{ item.label }}</strong>
                    <small>{{ item.hint }}</small>
                  </span>
                </button>
              </div>
            </div>

            <div class="field">
              <label class="field-label" for="feedback-content">
                详细描述
                <span class="field-label__meta">{{ content.length }} / {{ MAX_LENGTH }}</span>
              </label>
              <textarea
                id="feedback-content"
                v-model="content"
                class="field-textarea"
                :maxlength="MAX_LENGTH"
                rows="7"
                :placeholder="`例如：在「${activeCategory.label}」这里，我做了…，结果…，我希望…`"
                :disabled="submitting"
              ></textarea>
              <p class="field-hint">
                越具体越好：哪个页面、点了什么、期望的结果和实际的结果。至少 {{ MIN_LENGTH }} 个字。
                <template v-if="fromPath">已自动记录来源页面 <code>{{ fromPath }}</code>。</template>
              </p>
            </div>

            <div class="field">
              <label class="field-label" for="feedback-contact">
                联系方式
                <span class="field-label__meta">选填</span>
              </label>
              <input
                id="feedback-contact"
                v-model="contact"
                class="field-input"
                type="text"
                maxlength="120"
                autocomplete="off"
                placeholder="邮箱 / QQ / 微信，方便我们回你一句"
                :disabled="submitting"
              />
            </div>

            <p v-if="errorMessage" class="form-error" role="alert">
              <AlertCircle :size="15" aria-hidden="true" />
              <span>{{ errorMessage }}</span>
            </p>

            <div class="form-actions">
              <button
                type="button"
                class="btn-primary"
                :disabled="!canSubmit"
                @click="submit"
              >
                <Loader2 v-if="submitting" :size="15" class="spin" aria-hidden="true" />
                <Send v-else :size="15" aria-hidden="true" />
                {{ submitting ? '提交中' : '提交反馈' }}
              </button>
              <span v-if="remaining <= 100" class="actions-note">还能写 {{ remaining }} 个字</span>
              <span v-else class="actions-note">提交后会生成编号，可凭编号追问进度</span>
            </div>
          </section>

          <aside class="feedback-side">
            <div class="side-card">
              <h2>多久能看到回复</h2>
              <p>工作日 24 小时内处理；涉及扣费和账号的问题会优先看。</p>
            </div>
            <div class="side-card">
              <h2>想先自己看看</h2>
              <ul class="side-links">
                <li>
                  <RouterLink to="/user-center/balance">
                    余额与兑换码
                    <ArrowRight :size="13" aria-hidden="true" />
                  </RouterLink>
                </li>
                <li>
                  <RouterLink to="/notifications">
                    消息通知
                    <ArrowRight :size="13" aria-hidden="true" />
                  </RouterLink>
                </li>
              </ul>
            </div>
            <div class="side-card side-card--contact">
              <h2>需要人工帮忙</h2>
              <p>扣费、账号、生成失败这类问题，直接找人工更快。</p>
              <button type="button" class="side-contact" @click="openSupportPanel">
                <MessageSquareText :size="13" aria-hidden="true" />
                联系我们
              </button>
            </div>
          </aside>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.feedback-page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  background: #ffffff;
  color: #334155;
}

.feedback-body {
  flex: 1;
  padding: 24px 32px 40px;
}

.feedback-wrap {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
}

.feedback-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 20px;
}

.feedback-head__icon {
  width: 40px;
  height: 40px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 10px;
  background: #eff6ff;
  color: #2563eb;
}

.feedback-head__copy h1 {
  margin: 0;
  color: #0f172a;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
}

.feedback-head__copy p {
  margin: 6px 0 0;
  color: #94a3b8;
  font-size: 12px;
}

.feedback-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 268px;
  gap: 16px;
  align-items: start;
}

.feedback-card {
  min-width: 0;
  padding: 20px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

.field {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.field-label {
  display: flex;
  align-items: baseline;
  gap: 8px;
  color: #334155;
  font-size: 13px;
  font-weight: 600;
}

.field-label__meta {
  margin-left: auto;
  color: #94a3b8;
  font-size: 11px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.type-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.type-chip {
  min-width: 0;
  padding: 9px 11px;
  display: flex;
  align-items: center;
  gap: 9px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #ffffff;
  color: #64748b;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background-color 0.16s ease,
    color 0.16s ease;
}

.type-chip:hover {
  border-color: #bfdbfe;
  background: #f8fbff;
}

.type-chip.active {
  border-color: #93c5fd;
  background: #eff6ff;
  color: #1d4ed8;
}

.type-chip > svg {
  flex: none;
  color: #94a3b8;
}

.type-chip.active > svg {
  color: #2563eb;
}

.type-chip__text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.type-chip__text strong {
  font-size: 12px;
  font-weight: 600;
}

.type-chip__text small {
  overflow: hidden;
  color: #94a3b8;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.field-textarea,
.field-input {
  width: 100%;
  min-width: 0;
  border: 1px solid #dbe5f1;
  border-radius: 9px;
  background: #ffffff;
  color: #0f172a;
  font: inherit;
  font-size: 13px;
  line-height: 1.65;
  outline: 0;
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.field-textarea {
  padding: 11px 12px;
  resize: vertical;
  min-height: 148px;
}

.field-input {
  height: 40px;
  padding: 0 12px;
}

.field-textarea::placeholder,
.field-input::placeholder {
  color: #b6c2d2;
}

.field-textarea:focus,
.field-input:focus {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.08);
}

.field-hint {
  margin: 0;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.6;
}

.field-hint code {
  padding: 1px 4px;
  border-radius: 4px;
  background: #f1f5f9;
  color: #475569;
  font-size: 10px;
  overflow-wrap: anywhere;
}

.form-error {
  margin: 0;
  padding: 8px 10px;
  display: flex;
  align-items: flex-start;
  gap: 7px;
  border-radius: 8px;
  background: #fff7f7;
  color: #b91c1c;
  font-size: 12px;
  line-height: 1.5;
}

.form-error svg {
  flex: none;
  margin-top: 1px;
}

.form-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.btn-primary {
  min-width: 112px;
  height: 38px;
  padding: 0 16px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid #2563eb;
  border-radius: 8px;
  background: #2563eb;
  color: #ffffff;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    border-color 0.16s ease;
}

.btn-primary:hover:not(:disabled) {
  border-color: #1d4ed8;
  background: #1d4ed8;
}

.btn-primary:disabled {
  border-color: #cbd5e1;
  background: #cbd5e1;
  cursor: default;
}

.btn-ghost {
  height: 38px;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  background: #ffffff;
  color: #475569;
  font-size: 13px;
  text-decoration: none;
  transition:
    border-color 0.16s ease,
    color 0.16s ease,
    background-color 0.16s ease;
}

.btn-ghost:hover {
  border-color: #bfdbfe;
  background: #f8fbff;
  color: #1d4ed8;
}

.actions-note {
  color: #94a3b8;
  font-size: 11px;
}

.spin {
  animation: feedback-spin 0.9s linear infinite;
}

@keyframes feedback-spin {
  to {
    transform: rotate(360deg);
  }
}

/* ── 已提交回执 ── */
.feedback-card.is-done {
  align-items: flex-start;
  gap: 10px;
  padding: 28px 24px;
}

.done-icon {
  width: 48px;
  height: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: #f0fdf4;
  color: #16a34a;
}

.is-done h2 {
  margin: 6px 0 0;
  color: #0f172a;
  font-size: 17px;
  font-weight: 700;
}

.done-desc {
  margin: 0;
  color: #475569;
  font-size: 12px;
}

.done-desc strong {
  font-variant-numeric: tabular-nums;
}

.done-hint {
  margin: 0;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.7;
}

.done-actions {
  margin-top: 8px;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

/* ── 右侧说明卡 ── */
.feedback-side {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.side-card {
  padding: 16px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #f8fafc;
}

.side-card h2 {
  margin: 0;
  color: #334155;
  font-size: 13px;
  font-weight: 600;
}

.side-card p {
  margin: 7px 0 0;
  color: #64748b;
  font-size: 11px;
  line-height: 1.7;
}

.side-links {
  margin: 8px 0 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.side-links a {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #2563eb;
  font-size: 12px;
  text-decoration: none;
}

.side-links a:hover {
  text-decoration: underline;
}

/* 「联系我们」：从全局右下角悬浮按钮挪进来，避免遮住各页底部操作区 */
.side-contact {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 12px;
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  background: #2563eb;
  color: #fff;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: background 0.18s ease;
}

.side-contact:hover {
  background: #1d4ed8;
}

.side-contact:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 2px;
}

@media (max-width: 900px) {
  .feedback-body {
    padding: 18px 16px 32px;
  }

  .feedback-grid {
    grid-template-columns: minmax(0, 1fr);
  }

  .feedback-side {
    flex-direction: row;
    flex-wrap: wrap;
  }

  .side-card {
    flex: 1 1 220px;
  }
}

@media (max-width: 560px) {
  .feedback-head__copy h1 {
    font-size: 19px;
  }

  .type-row {
    grid-template-columns: minmax(0, 1fr);
  }

  .feedback-card {
    padding: 16px;
  }

  .btn-primary,
  .btn-ghost {
    width: 100%;
    justify-content: center;
  }
}

@media (prefers-reduced-motion: reduce) {
  .type-chip,
  .field-textarea,
  .field-input,
  .btn-primary,
  .btn-ghost {
    transition: none;
  }

  .spin {
    animation: none;
  }
}
</style>
