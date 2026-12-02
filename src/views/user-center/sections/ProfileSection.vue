<script setup lang="ts">
/**
 * 个人信息
 *
 * 取数：`GET /api/v1/auth/me`（登录态由全局 auth store 维护）
 * - 头像：`POST /api/v1/auth/avatar`
 * - 昵称 / 邮箱 / 手机：`PUT /api/v1/auth/profile`
 * - 积分后端暂无接口 → 头像卡片传 `null` 留空
 *
 * 布局（自上而下）：头像卡片 → 个人资料表单。
 * 「账号概览」与整个「功能快捷卡片」模块（数据看板 / 会员特权 / 开发票）按产品要求
 * 暂时下线，组件与取数逻辑保留在 `components/AccountOverview.vue`、
 * `components/UserQuickActions.vue` 中，需要时改开关或挂回即可。
 */
import { computed, onMounted, reactive, ref, watch } from 'vue'
import {
  AlertCircle,
  CheckCircle2,
  Mail,
  Phone,
  Save,
  UserRound,
} from 'lucide-vue-next'
import { useAuthStore } from '@/stores/auth'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { toUserMessage } from '@/errors'
import UserProfileCard from '../components/UserProfileCard.vue'
import UserQuickActions from '../components/UserQuickActions.vue'
import type { QuickActionKey } from '../data'

const auth = useAuthStore()
const message = useMessage()
const { requireLogin } = useLoginGate()

const user = computed(() => auth.user)
const isVip = computed(() => !!user.value?.vipExpiresAt)

const memberLabel = computed(() => (isVip.value ? '会员' : '普通会员'))

/**
 * 邮箱绑定状态只分三种：未绑定、已绑定但未验证、已验证。
 *
 * 「已验证」的唯一含义是上游（New API）接受过那次注册验证码：本站不发信、不存码，
 * 用户在资料页手填的地址不会被认作已验证，所以这里必须把两者分开显示。
 */
const emailBindingLabel = computed(() => {
  const profile = user.value
  if (!profile?.email) return '邮箱未绑定'
  return profile.emailVerified ? '邮箱已验证' : '邮箱未验证'
})

const emailUnverified = computed(() => !!user.value?.email && !user.value?.emailVerified)

const form = reactive({
  nickname: '',
  email: '',
  phone: '',
})
const saving = ref(false)
const uploadingAvatar = ref(false)
const formError = ref('')
const formSuccess = ref('')
const avatarInputRef = ref<HTMLInputElement | null>(null)

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phonePattern = /^1[3-9]\d{9}$/
const avatarAccept = 'image/png,image/jpeg,image/gif,image/webp,image/bmp'

watch(
  () => auth.user,
  (profile) => {
    if (!profile) return
    form.nickname = profile.nickname || ''
    form.email = profile.email || ''
    form.phone = profile.phone || ''
  },
  { immediate: true },
)

const hasChanges = computed(() => {
  const profile = user.value
  if (!profile) return false
  return (
    form.nickname.trim() !== (profile.nickname || '') ||
    form.email.trim().toLowerCase() !== (profile.email || '').toLowerCase() ||
    form.phone.trim() !== (profile.phone || '')
  )
})

/**
 * 功能快捷卡片模块（数据看板 / 会员特权 / 开发票）总开关。
 * 三个入口的后端都还没有对应接口，产品要求整体隐藏；改回 true 即恢复。
 */
const SHOW_QUICK_ACTIONS = false

/**
 * 「等级：普通会员」标签总开关。
 * 会员体系尚未上线（没有开通链路、没有权益页），等级标签只会让人以为有会员可买，
 * 头像卡片先不展示；等会员真正落地后改回 true 即可恢复。
 */
const SHOW_MEMBER_LEVEL = false

const QUICK_ACTION_LABELS: Record<QuickActionKey, string> = {
  dashboard: '数据看板',
  upgrade: '会员特权',
  invoice: '开发票',
}

function onQuickAction(key: QuickActionKey) {
  message.info(`「${QUICK_ACTION_LABELS[key]}」即将开放，敬请期待`)
}

function readableError(error: unknown): string {
  return toUserMessage(error, 'save')
}

function openAvatarPicker() {
  if (!requireLogin() || uploadingAvatar.value) return
  avatarInputRef.value?.click()
}

async function onAvatarSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    message.error('请选择图片文件')
    return
  }

  uploadingAvatar.value = true
  try {
    await auth.updateAvatar(file)
    message.success('头像已更新')
  } catch (error) {
    message.error(readableError(error))
  } finally {
    uploadingAvatar.value = false
  }
}

async function saveProfile() {
  if (!requireLogin()) return
  if (saving.value || !hasChanges.value) return
  formError.value = ''
  formSuccess.value = ''

  const nickname = form.nickname.trim()
  const email = form.email.trim().toLowerCase()
  const phone = form.phone.trim()

  if (!nickname) {
    formError.value = '请输入昵称'
    return
  }
  if (nickname.length > 128) {
    formError.value = '昵称不能超过 128 个字符'
    return
  }
  if (email && !emailPattern.test(email)) {
    formError.value = '请输入正确的邮箱地址'
    return
  }
  if (phone && !phonePattern.test(phone)) {
    formError.value = '请输入 11 位中国大陆手机号'
    return
  }

  saving.value = true
  try {
    await auth.updateProfile(nickname, email, phone)
    formSuccess.value = '个人资料已保存'
  } catch (error) {
    formError.value = readableError(error)
  } finally {
    saving.value = false
  }
}

onMounted(() => {
  if (auth.isLoggedIn && !auth.bootstrapped) void auth.fetchProfile()
})
</script>

<template>
  <main class="main-content">
    <input
      ref="avatarInputRef"
      class="avatar-file-input"
      type="file"
      :accept="avatarAccept"
      @change="onAvatarSelected"
    />

    <!-- 页面标题：与余额 / 我的账号 / 账号安全保持同一层级，切换时内容起点不跳动 -->
    <div class="page-heading">
      <div>
        <h1>个人信息</h1>
        <p>管理头像、昵称与账号绑定信息</p>
      </div>
    </div>

    <UserProfileCard
      :avatar-url="user?.avatarUrl"
      :display-name="user?.nickname || user?.username || ''"
      :username="user?.username || ''"
      :member-label="memberLabel"
      :show-level="SHOW_MEMBER_LEVEL"
      :points="null"
      :uploading="uploadingAvatar"
      @change-avatar="openAvatarPicker"
    />

    <section class="profile-panel" aria-labelledby="profile-edit-title">
      <div class="panel-heading">
        <span class="panel-icon"><UserRound :size="18" aria-hidden="true" /></span>
        <div>
          <h2 id="profile-edit-title">个人资料</h2>
          <p>修改昵称、邮箱和手机号，保存后立即同步到当前账号。</p>
        </div>
      </div>

      <div class="identity-row">
        <div>
          <span class="identity-label">登录名</span>
          <strong>{{ user?.username || '--' }}</strong>
        </div>
        <div class="binding-summary" aria-label="账号绑定状态">
          <span
            :class="{
              'is-bound': !!user?.email && user?.emailVerified,
              'is-warn': emailUnverified,
            }"
          >
            <Mail :size="13" aria-hidden="true" />
            {{ emailBindingLabel }}
          </span>
          <span :class="{ 'is-bound': !!user?.phone }">
            <Phone :size="13" aria-hidden="true" />
            手机{{ user?.phone ? '已绑定' : '未绑定' }}
          </span>
        </div>
      </div>

      <form class="profile-form" novalidate @submit.prevent="saveProfile">
        <label class="field">
          <span>昵称</span>
          <div class="input-control">
            <UserRound :size="16" aria-hidden="true" />
            <input
              v-model="form.nickname"
              type="text"
              autocomplete="nickname"
              maxlength="128"
              placeholder="请输入昵称"
              :disabled="saving"
            />
          </div>
        </label>

        <div class="contact-grid">
          <label class="field">
            <span>绑定邮箱</span>
            <div class="input-control">
              <Mail :size="16" aria-hidden="true" />
              <input
                v-model="form.email"
                type="email"
                autocomplete="email"
                maxlength="255"
                placeholder="name@example.com"
                :disabled="saving"
              />
            </div>
            <small class="field-hint">
              {{
                emailUnverified
                  ? '该邮箱尚未完成验证，登录要求验证邮箱时会被拒绝'
                  : '修改邮箱会清除验证状态，需重新走注册流程验证'
              }}
            </small>
          </label>

          <label class="field">
            <span>绑定手机</span>
            <div class="input-control">
              <Phone :size="16" aria-hidden="true" />
              <input
                v-model="form.phone"
                type="tel"
                autocomplete="tel"
                inputmode="numeric"
                maxlength="11"
                placeholder="请输入 11 位手机号"
                :disabled="saving"
              />
            </div>
          </label>
        </div>

        <div class="form-footer">
          <p>邮箱或手机号留空保存，即可解除对应绑定。</p>
          <button
            type="submit"
            class="primary-button"
            :disabled="saving || (auth.isLoggedIn && !hasChanges)"
          >
            <Save :size="15" aria-hidden="true" />
            {{ saving ? '保存中' : '保存资料' }}
          </button>
        </div>
      </form>

      <div v-if="formError" class="form-message is-error" role="alert">
        <AlertCircle :size="16" aria-hidden="true" />
        <span>{{ formError }}</span>
      </div>
      <div v-if="formSuccess" class="form-message is-success" role="status">
        <CheckCircle2 :size="17" aria-hidden="true" />
        <span>{{ formSuccess }}</span>
      </div>
    </section>

    <!-- 功能快捷卡片（数据看板 / 会员特权 / 开发票）：整体下线，恢复时把 SHOW_QUICK_ACTIONS 改成 true -->
    <UserQuickActions v-if="SHOW_QUICK_ACTIONS" :show-dashboard="false" @open="onQuickAction" />
  </main>
</template>

<style scoped>
.main-content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.avatar-file-input {
  display: none;
}

/* 与其它个人中心子页统一的标题规范（22px 主标题 + 12px 说明） */
.page-heading h1 {
  margin: 0;
  color: #0f172a;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
}

.page-heading p {
  margin: 7px 0 0;
  color: #94a3b8;
  font-size: 12px;
}

.profile-panel {
  padding: 22px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

.panel-heading {
  display: flex;
  align-items: flex-start;
  gap: 12px;
}

.panel-icon {
  width: 38px;
  height: 38px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: #eff6ff;
  color: #2563eb;
}

.panel-heading h2 {
  margin: 0;
  color: #0f172a;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
}

.panel-heading p {
  margin: 4px 0 0;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.6;
}

.identity-row {
  margin-top: 18px;
  padding: 14px 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  border-top: 1px solid #f1f5f9;
  border-bottom: 1px solid #f1f5f9;
}

.identity-label {
  display: block;
  margin-bottom: 4px;
  color: #94a3b8;
  font-size: 11px;
}

.identity-row strong {
  color: #0f172a;
  font-size: 14px;
  font-weight: 600;
}

.binding-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.binding-summary span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 999px;
  background: #f8fafc;
  color: #94a3b8;
  font-size: 11px;
}

.binding-summary span.is-bound {
  background: #eff6ff;
  color: #2563eb;
}

/* 已绑定但未验证：既不是「未绑定」的灰，也不是已验证的蓝，单独一档提示用户去补 */
.binding-summary span.is-warn {
  background: #fffbeb;
  color: #b45309;
}

.field-hint {
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.5;
}

.profile-form {
  margin-top: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.field > span {
  color: #475569;
  font-size: 12px;
  font-weight: 600;
}

.input-control {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #ffffff;
  color: #94a3b8;
}

.input-control:focus-within {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.12);
}

.input-control input {
  flex: 1;
  min-width: 0;
  height: 40px;
  border: 0;
  outline: none;
  background: transparent;
  color: #0f172a;
  font-size: 13px;
}

.contact-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.form-footer p {
  margin: 0;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.5;
}

.primary-button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 8px;
  background: #2563eb;
  color: #ffffff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.primary-button:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.form-message {
  margin-top: 14px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.5;
}

.form-message.is-error {
  background: #fef2f2;
  color: #b91c1c;
}

.form-message.is-success {
  background: #ecfdf5;
  color: #047857;
}

@media (max-width: 720px) {
  .identity-row,
  .form-footer {
    flex-direction: column;
    align-items: flex-start;
  }

  .contact-grid {
    grid-template-columns: 1fr;
  }
}
</style>
