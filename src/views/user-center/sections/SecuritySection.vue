<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  LockKeyhole,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-vue-next'
import { changePasswordApi, deleteAccountApi } from '@/api/auth'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { useAuthStore } from '@/stores/auth'
import { toUserMessage } from '@/errors'

const auth = useAuthStore()
const message = useMessage()
const router = useRouter()
const { requireLogin } = useLoginGate()

const passwordForm = reactive({
  currentPassword: '',
  newPassword: '',
  confirmation: '',
})
const passwordError = ref('')
const passwordSuccess = ref('')
const changingPassword = ref(false)

const deleteDialogOpen = ref(false)
const deleteForm = reactive({
  password: '',
  confirmation: '',
})
const deleteError = ref('')
const deletingAccount = ref(false)
const deletePasswordInput = ref<HTMLInputElement | null>(null)

/** 与后端 PasswordPolicy（8–128 个 Unicode 码点）对齐。 */
function passwordValidationError(password: string): string {
  if (password.length < 8 || password.length > 128) {
    return '新密码需要 8–128 个字符'
  }
  return ''
}

function readableError(error: unknown, fallback: string): string {
  const message = toUserMessage(error, 'save')
  // 未知失败时保留页面语境（改密 / 注销），避免只剩「保存失败」
  if (message === '保存失败' || message === '操作失败，请稍后重试') return fallback
  return message
}

async function submitPassword() {
  if (changingPassword.value) return
  if (!requireLogin()) return
  passwordError.value = ''
  passwordSuccess.value = ''

  if (!passwordForm.currentPassword) {
    passwordError.value = '请输入当前密码'
    return
  }
  const validationError = passwordValidationError(passwordForm.newPassword)
  if (validationError) {
    passwordError.value = validationError
    return
  }
  if (passwordForm.newPassword !== passwordForm.confirmation) {
    passwordError.value = '两次输入的新密码不一致'
    return
  }
  if (passwordForm.currentPassword === passwordForm.newPassword) {
    passwordError.value = '新密码不能与当前密码相同'
    return
  }

  changingPassword.value = true
  try {
    await changePasswordApi(passwordForm.currentPassword, passwordForm.newPassword)
    passwordForm.currentPassword = ''
    passwordForm.newPassword = ''
    passwordForm.confirmation = ''
    passwordSuccess.value = '密码已修改，其他设备已退出登录'
  } catch (error) {
    passwordError.value = readableError(error, '密码修改失败，请稍后重试')
  } finally {
    changingPassword.value = false
  }
}

async function openDeleteDialog() {
  if (!requireLogin()) return
  deleteForm.password = ''
  deleteForm.confirmation = ''
  deleteError.value = ''
  deleteDialogOpen.value = true
  await nextTick()
  deletePasswordInput.value?.focus()
}

function closeDeleteDialog() {
  if (deletingAccount.value) return
  deleteDialogOpen.value = false
}

async function submitAccountDeletion() {
  if (deletingAccount.value) return
  if (!requireLogin()) return
  deleteError.value = ''

  if (!deleteForm.password) {
    deleteError.value = '请输入当前密码'
    return
  }
  if (deleteForm.confirmation !== '注销账号') {
    deleteError.value = '请输入“注销账号”完成确认'
    return
  }

  deletingAccount.value = true
  try {
    await deleteAccountApi(deleteForm.password, deleteForm.confirmation)
    deleteDialogOpen.value = false
    await auth.logout()
    message.success('账号已注销')
    await router.replace('/')
  } catch (error) {
    deleteError.value = readableError(error, '账号注销失败，请稍后重试')
  } finally {
    deletingAccount.value = false
  }
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && deleteDialogOpen.value) closeDeleteDialog()
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<template>
  <main class="main-content">
    <div class="page-heading">
      <div>
        <h1>账号安全</h1>
        <p>管理登录密码、账号状态与注销操作</p>
      </div>
    </div>

    <section class="account-panel" aria-labelledby="password-title">
      <div class="panel-heading">
        <span class="panel-icon password"><KeyRound :size="18" aria-hidden="true" /></span>
        <div>
          <h2 id="password-title">修改密码</h2>
          <p>修改后当前设备保持登录，其他设备将退出登录。</p>
        </div>
      </div>

      <form class="password-form" novalidate @submit.prevent="submitPassword">
        <label class="field">
          <span>当前密码</span>
          <input
            v-model="passwordForm.currentPassword"
            type="password"
            autocomplete="current-password"
            maxlength="128"
            placeholder="请输入当前密码"
            :disabled="changingPassword"
          />
        </label>

        <label class="field">
          <span>新密码</span>
          <input
            v-model="passwordForm.newPassword"
            type="password"
            autocomplete="new-password"
            maxlength="128"
            placeholder="8–128 个字符"
            :disabled="changingPassword"
          />
        </label>

        <label class="field">
          <span>确认新密码</span>
          <input
            v-model="passwordForm.confirmation"
            type="password"
            autocomplete="new-password"
            maxlength="128"
            placeholder="再次输入新密码"
            :disabled="changingPassword"
          />
        </label>

        <div class="form-footer">
          <p>密码长度需为 8–128 个字符。</p>
          <button type="submit" class="primary-button" :disabled="changingPassword">
            <LockKeyhole :size="15" aria-hidden="true" />
            {{ changingPassword ? '修改中' : '修改密码' }}
          </button>
        </div>
      </form>

      <div v-if="passwordError" class="form-message is-error" role="alert">
        <AlertCircle :size="16" aria-hidden="true" />
        <span>{{ passwordError }}</span>
      </div>
      <div v-if="passwordSuccess" class="form-message is-success" role="status">
        <CheckCircle2 :size="17" aria-hidden="true" />
        <span>{{ passwordSuccess }}</span>
      </div>
    </section>

    <section class="account-panel danger-panel" aria-labelledby="delete-title">
      <div class="panel-heading">
        <span class="panel-icon danger"><ShieldAlert :size="18" aria-hidden="true" /></span>
        <div>
          <h2 id="delete-title">注销账号</h2>
          <p>永久停用当前账号，并清除密码、邮箱、手机号、头像和昵称。</p>
        </div>
      </div>

      <div class="danger-action">
        <p>注销后账号无法恢复，历史业务数据将按合规要求保留。</p>
        <button type="button" class="danger-button" @click="openDeleteDialog">
          <Trash2 :size="15" aria-hidden="true" />
          注销账号
        </button>
      </div>
    </section>

    <Teleport to="body">
      <div
        v-if="deleteDialogOpen"
        class="dialog-backdrop"
        role="presentation"
        @mousedown.self="closeDeleteDialog"
      >
        <section
          class="delete-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-dialog-title"
          aria-describedby="delete-dialog-description"
        >
          <button
            type="button"
            class="dialog-close"
            aria-label="关闭"
            :disabled="deletingAccount"
            @click="closeDeleteDialog"
          >
            <X :size="18" />
          </button>

          <div class="dialog-heading">
            <span class="panel-icon danger"><ShieldAlert :size="19" aria-hidden="true" /></span>
            <div>
              <h2 id="delete-dialog-title">确认注销账号</h2>
              <p id="delete-dialog-description">此操作不可撤销，请完成身份确认。</p>
            </div>
          </div>

          <form class="delete-form" novalidate @submit.prevent="submitAccountDeletion">
            <label class="field">
              <span>当前密码</span>
              <input
                ref="deletePasswordInput"
                v-model="deleteForm.password"
                type="password"
                autocomplete="current-password"
                maxlength="128"
                placeholder="请输入当前密码"
                :disabled="deletingAccount"
              />
            </label>

            <label class="field">
              <span>确认文字</span>
              <input
                v-model="deleteForm.confirmation"
                type="text"
                autocomplete="off"
                maxlength="32"
                placeholder="请输入：注销账号"
                :disabled="deletingAccount"
              />
            </label>

            <div v-if="deleteError" class="form-message is-error" role="alert">
              <AlertCircle :size="16" aria-hidden="true" />
              <span>{{ deleteError }}</span>
            </div>

            <div class="dialog-actions">
              <button
                type="button"
                class="secondary-button"
                :disabled="deletingAccount"
                @click="closeDeleteDialog"
              >
                取消
              </button>
              <button type="submit" class="danger-button" :disabled="deletingAccount">
                <Trash2 :size="15" aria-hidden="true" />
                {{ deletingAccount ? '注销中' : '确认注销' }}
              </button>
            </div>
          </form>
        </section>
      </div>
    </Teleport>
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
  border-radius: 10px;
  background: #ffffff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.03);
}

.panel-heading,
.dialog-heading {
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
}

.panel-icon.password {
  background: #eff6ff;
  color: #2563eb;
}

.panel-icon.danger {
  background: #fff1f2;
  color: #dc2626;
}

.panel-heading h2,
.dialog-heading h2 {
  margin: 0;
  color: #0f172a;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.35;
}

.panel-heading p,
.dialog-heading p {
  margin: 4px 0 0;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.6;
}

.password-form {
  margin-top: 20px;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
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

.field input {
  width: 100%;
  height: 40px;
  min-width: 0;
  padding: 0 12px;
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

.field input:focus {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.08);
}

.field input::placeholder {
  color: #94a3b8;
}

.field input:disabled {
  background: #f8fafc;
  color: #94a3b8;
}

.form-footer {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.form-footer p {
  margin: 0;
  color: #94a3b8;
  font-size: 10px;
}

.primary-button,
.secondary-button,
.danger-button {
  min-height: 36px;
  padding: 0 14px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  border-radius: 8px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition:
    border-color 0.18s ease,
    background-color 0.18s ease,
    color 0.18s ease;
}

.primary-button {
  border: 1px solid #2563eb;
  background: #2563eb;
  color: #ffffff;
}

.primary-button:hover:not(:disabled) {
  border-color: #1d4ed8;
  background: #1d4ed8;
}

.secondary-button {
  border: 1px solid #dbe5f1;
  background: #ffffff;
  color: #475569;
}

.secondary-button:hover:not(:disabled) {
  border-color: #bfdbfe;
  background: #f8fbff;
  color: #1d4ed8;
}

.danger-button {
  border: 1px solid #dc2626;
  background: #dc2626;
  color: #ffffff;
}

.danger-button:hover:not(:disabled) {
  border-color: #b91c1c;
  background: #b91c1c;
}

.primary-button:disabled,
.secondary-button:disabled,
.danger-button:disabled {
  border-color: #cbd5e1;
  background: #cbd5e1;
  color: #ffffff;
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

.danger-panel {
  border-color: #fecdd3;
}

.danger-action {
  margin-top: 18px;
  padding-top: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  border-top: 1px solid #f1f5f9;
}

.danger-action p {
  margin: 0;
  color: #64748b;
  font-size: 11px;
  line-height: 1.6;
}

.dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  padding: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(15, 23, 42, 0.42);
  backdrop-filter: blur(2px);
}

.delete-dialog {
  position: relative;
  width: min(100%, 480px);
  max-height: calc(100vh - 40px);
  overflow-y: auto;
  padding: 24px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #ffffff;
  box-shadow: 0 24px 70px rgba(15, 23, 42, 0.2);
}

.dialog-close {
  position: absolute;
  top: 14px;
  right: 14px;
  width: 32px;
  height: 32px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}

.dialog-close:hover:not(:disabled) {
  background: #f1f5f9;
  color: #0f172a;
}

.dialog-close:disabled {
  cursor: default;
  opacity: 0.5;
}

.dialog-heading {
  padding-right: 32px;
}

.delete-form {
  margin-top: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.dialog-actions {
  margin-top: 4px;
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

@media (max-width: 900px) {
  .password-form {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 620px) {
  .account-panel {
    padding: 18px 16px;
  }

  .form-footer,
  .danger-action {
    align-items: flex-start;
    flex-direction: column;
  }

  .form-footer .primary-button,
  .danger-action .danger-button {
    width: 100%;
  }

  .dialog-backdrop {
    align-items: flex-end;
    padding: 12px;
  }

  .delete-dialog {
    max-height: calc(100vh - 24px);
    padding: 20px 16px;
  }

  .dialog-actions {
    display: grid;
    grid-template-columns: 1fr 1fr;
  }
}

@media (prefers-reduced-motion: reduce) {
  .field input,
  .primary-button,
  .secondary-button,
  .danger-button {
    transition: none;
  }
}
</style>
