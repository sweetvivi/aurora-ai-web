<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertCircle,
  CheckCircle2,
  LogOut,
  Mail,
  Phone,
  Save,
  UserRound,
} from 'lucide-vue-next'
import { useLoginGate } from '@/composables/useLoginGate'
import { useAuthStore } from '@/stores/auth'
import { toUserMessage } from '@/errors'

const auth = useAuthStore()
const router = useRouter()
const { requireLogin } = useLoginGate()
const user = computed(() => auth.user)

const form = reactive({
  nickname: '',
  email: '',
  phone: '',
})
const saving = ref(false)
const formError = ref('')
const formSuccess = ref('')

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const phonePattern = /^1[3-9]\d{9}$/

/**
 * 「已验证」= 上游（New API）接受过注册验证码。本站不发信也不存码，
 * 资料页手填的邮箱只会被落库，不会变成已验证，所以这里必须把未验证单独标出来，
 * 否则用户会以为换绑完就能通过「登录要求已验证邮箱」的策略。
 */
const emailBindingLabel = computed(() => {
  const profile = user.value
  if (!profile?.email) return '邮箱未绑定'
  return profile.emailVerified ? '邮箱已验证' : '邮箱未验证'
})

const emailUnverified = computed(() => !!user.value?.email && !user.value?.emailVerified)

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

function readableError(error: unknown): string {
  const message = toUserMessage(error, 'save')
  if (message === '保存失败' || message === '操作失败，请稍后重试') {
    return '资料保存失败，请稍后重试'
  }
  return message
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
    formSuccess.value = '账号资料已保存'
  } catch (error) {
    formError.value = readableError(error)
  } finally {
    saving.value = false
  }
}

async function logout() {
  await auth.logout()
  form.nickname = ''
  form.email = ''
  form.phone = ''
  formError.value = ''
  formSuccess.value = ''
  await router.replace('/')
}

onMounted(() => {
  if (auth.isLoggedIn && !auth.bootstrapped) void auth.fetchProfile()
})
</script>

<template>
  <main class="main-content">
    <div class="page-heading">
      <div>
        <h1>我的账号</h1>
        <p>管理昵称、邮箱和手机号等账号资料</p>
      </div>
    </div>

    <section class="account-panel" aria-labelledby="profile-title">
      <div class="panel-heading">
        <span class="panel-icon"><UserRound :size="18" aria-hidden="true" /></span>
        <div>
          <h2 id="profile-title">账号资料</h2>
          <p>修改后会立即同步到当前账号。</p>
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
          <p>邮箱或手机号留空保存，即可解除对应绑定。绑定信息在同一站点内不可重复。</p>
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

    <section v-if="auth.isLoggedIn" class="account-panel logout-panel" aria-labelledby="logout-title">
      <div class="panel-heading">
        <span class="panel-icon logout"><LogOut :size="18" aria-hidden="true" /></span>
        <div>
          <h2 id="logout-title">退出登录</h2>
          <p>退出当前账号，不会删除账号资料或历史数据。</p>
        </div>
      </div>
      <div class="logout-action">
        <p>在公共设备上使用后，建议及时退出登录。</p>
        <button type="button" class="logout-button" @click="logout">
          <LogOut :size="15" aria-hidden="true" />
          退出登录
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.main-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  /* 与个人信息 / 余额页同为 20px，切换时卡片间距不跳 */
  gap: 20px;
}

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

.account-panel {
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

.panel-icon.logout {
  background: #fff7ed;
  color: #c2410c;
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
  gap: 18px;
  border-top: 1px solid #f1f5f9;
  border-bottom: 1px solid #f1f5f9;
}

.identity-row > div:first-child {
  min-width: 0;
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.identity-label {
  color: #94a3b8;
  font-size: 11px;
}

.identity-row strong {
  overflow: hidden;
  color: #334155;
  font-size: 13px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.binding-summary {
  flex: none;
  display: flex;
  gap: 8px;
}

.binding-summary span {
  min-height: 26px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border-radius: 6px;
  background: #f8fafc;
  color: #94a3b8;
  font-size: 11px;
}

.binding-summary span.is-bound {
  background: #f0fdf4;
  color: #15803d;
}

/* 已绑定但未验证：与已验证的绿、未绑定的灰都不同，提示还需要走一次验证 */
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
  margin-top: 20px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.contact-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.field {
  min-width: 0;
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
  position: relative;
}

.input-control svg {
  position: absolute;
  top: 50%;
  left: 12px;
  z-index: 1;
  color: #94a3b8;
  pointer-events: none;
  transform: translateY(-50%);
}

.input-control input {
  width: 100%;
  height: 42px;
  min-width: 0;
  padding: 0 12px 0 38px;
  border: 1px solid #dbe5f1;
  border-radius: 8px;
  outline: 0;
  background: #ffffff;
  color: #0f172a;
  font: inherit;
  font-size: 13px;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.input-control input:focus {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.08);
}

.input-control input::placeholder {
  color: #94a3b8;
}

.input-control input:disabled {
  background: #f8fafc;
  color: #94a3b8;
}

.form-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
}

.form-footer p {
  margin: 0;
  color: #94a3b8;
  font-size: 10px;
  line-height: 1.6;
}

.primary-button {
  min-height: 38px;
  padding: 0 16px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid #2563eb;
  border-radius: 8px;
  background: #2563eb;
  color: #ffffff;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease;
}

.primary-button:hover:not(:disabled) {
  border-color: #1d4ed8;
  background: #1d4ed8;
}

.primary-button:disabled {
  border-color: #cbd5e1;
  background: #cbd5e1;
  cursor: default;
}

.form-message {
  min-height: 36px;
  margin-top: 14px;
  padding: 8px 10px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border-radius: 8px;
  font-size: 11px;
  line-height: 1.55;
}

.form-message svg {
  flex: none;
  margin-top: 1px;
}

.form-message.is-error {
  background: #fff7f7;
  color: #b91c1c;
}

.form-message.is-success {
  background: #f0fdf4;
  color: #15803d;
}

.logout-panel {
  border-color: #fed7aa;
}

.logout-action {
  margin-top: 18px;
  padding-top: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  border-top: 1px solid #f1f5f9;
}

.logout-action p {
  margin: 0;
  color: #64748b;
  font-size: 11px;
  line-height: 1.6;
}

.logout-button {
  min-height: 36px;
  padding: 0 14px;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border: 1px solid #ea580c;
  border-radius: 8px;
  background: #ffffff;
  color: #c2410c;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    color 0.18s ease;
}

.logout-button:hover {
  border-color: #c2410c;
  background: #fff7ed;
  color: #9a3412;
}

@media (max-width: 760px) {
  .contact-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 620px) {
  .account-panel {
    padding: 18px 16px;
  }

  .identity-row,
  .form-footer,
  .logout-action {
    align-items: flex-start;
    flex-direction: column;
  }

  .binding-summary {
    flex-wrap: wrap;
  }

  .form-footer .primary-button {
    width: 100%;
  }

  .logout-button {
    width: 100%;
  }
}

@media (prefers-reduced-motion: reduce) {
  .input-control input,
  .primary-button,
  .logout-button {
    transition: none;
  }
}
</style>
