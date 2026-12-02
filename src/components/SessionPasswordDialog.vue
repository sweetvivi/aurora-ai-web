<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ElDialog } from 'element-plus'
import { AlertCircle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-vue-next'
import { confirmSessionPasswordApi } from '@/api/auth'
import { registerSessionPasswordPrompt } from '@/utils/sessionPasswordPrompt'
import { describeError, ErrorKind } from '@/errors'

/**
 * 全局「确认登录密码」弹窗。
 *
 * 服务端进程重启后，内存里的会话口令会丢失，但访问令牌仍然有效：此时需要以用户本人身份
 * 登录 New API 的接口会返回 428。这里弹一次密码框，确认成功后由 `api/backend.ts` 自动重试
 * 原请求，用户不必退出登录。
 */

const visible = ref(false)
const password = ref('')
const passwordVisible = ref(false)
const error = ref('')
const submitting = ref(false)
const inputRef = ref<HTMLInputElement | null>(null)

let resolvePrompt: ((confirmed: boolean) => void) | null = null

function open(): Promise<boolean> {
  password.value = ''
  passwordVisible.value = false
  error.value = ''
  visible.value = true
  return new Promise<boolean>((resolve) => {
    resolvePrompt = resolve
  })
}

/** 无论确认还是取消都只结算一次；重复调用是安全的。 */
function settle(confirmed: boolean) {
  visible.value = false
  password.value = ''
  passwordVisible.value = false
  error.value = ''
  const resolve = resolvePrompt
  resolvePrompt = null
  resolve?.(confirmed)
}

function readable(value: unknown): string {
  if (!(value instanceof Error) || !value.message) return '操作失败，请稍后重试'
  const message = value.message
  if (/password is incorrect|password length is invalid/i.test(message)) {
    return '密码不正确，请重新输入'
  }
  // 断网与登录失效交给统一归因层，别再在这里维护第二套关键词——措辞要改只能改一处。
  const described = describeError(value)
  if (described.kind === ErrorKind.NETWORK || described.kind === ErrorKind.AUTH_EXPIRED) {
    return described.message
  }
  return message
}

async function submit() {
  if (submitting.value) return
  if (!password.value) {
    error.value = '请输入登录密码'
    focusInput()
    return
  }
  submitting.value = true
  error.value = ''
  try {
    await confirmSessionPasswordApi(password.value)
    settle(true)
  } catch (failure) {
    error.value = readable(failure)
    focusInput()
  } finally {
    submitting.value = false
  }
}

function focusInput() {
  requestAnimationFrame(() => {
    inputRef.value?.focus()
    inputRef.value?.select()
  })
}

// 改动密码就把上一条错误收起来，避免红字一直挂在输入框下面。
watch(password, () => {
  if (error.value) error.value = ''
})

onMounted(() => {
  registerSessionPasswordPrompt(open)
})

onBeforeUnmount(() => {
  registerSessionPasswordPrompt(null)
  // 卸载时把等待中的请求放掉，避免调用方永远挂在 await 上。
  resolvePrompt?.(false)
  resolvePrompt = null
})
</script>

<template>
  <ElDialog
    v-model="visible"
    class="session-password-dialog"
    title="确认登录密码"
    width="min(440px, calc(100vw - 32px))"
    align-center
    append-to-body
    :show-close="!submitting"
    :close-on-click-modal="false"
    :close-on-press-escape="!submitting"
    @opened="focusInput"
    @closed="settle(false)"
  >
    <template #header>
      <div class="sp-head">
        <span class="sp-head__icon" aria-hidden="true">
          <Lock :size="19" :stroke-width="2.1" />
        </span>
        <div class="sp-head__text">
          <h2 class="sp-head__title">确认登录密码</h2>
          <p class="sp-head__subtitle">验证一次即可继续，不会退出登录</p>
        </div>
      </div>
    </template>

    <p class="sp-note">
      <ShieldCheck class="sp-note__icon" :size="15" aria-hidden="true" />
      <span>服务刚刚重启，需要重新确认一次账号密码。密码只用于本次会话，不会保存。</span>
    </p>

    <div class="sp-field" :class="{ 'is-invalid': !!error, 'is-filled': !!password }">
      <Lock class="sp-field__lock" :size="15" aria-hidden="true" />
      <input
        ref="inputRef"
        v-model="password"
        class="sp-field__input"
        :type="passwordVisible ? 'text' : 'password'"
        placeholder="请输入当前账号的登录密码"
        autocomplete="current-password"
        autocapitalize="off"
        spellcheck="false"
        maxlength="128"
        :disabled="submitting"
        :aria-invalid="!!error"
        aria-describedby="session-password-hint"
        @keyup.enter="submit"
      />
      <button
        v-if="password"
        type="button"
        class="sp-field__reveal"
        :aria-label="passwordVisible ? '隐藏密码' : '显示密码'"
        :disabled="submitting"
        @click="passwordVisible = !passwordVisible"
      >
        <EyeOff v-if="passwordVisible" :size="15" aria-hidden="true" />
        <Eye v-else :size="15" aria-hidden="true" />
      </button>
    </div>

    <p v-if="error" id="session-password-hint" class="sp-error" role="alert">
      <AlertCircle :size="14" aria-hidden="true" />
      <span>{{ error }}</span>
    </p>
    <p v-else id="session-password-hint" class="sp-hint">输入后会立即重试刚才的操作。</p>

    <template #footer>
      <div class="sp-actions">
        <button type="button" class="sp-button sp-button--ghost" :disabled="submitting" @click="settle(false)">
          取消
        </button>
        <button type="button" class="sp-button sp-button--primary" :disabled="submitting" @click="submit">
          <span v-if="submitting" class="sp-spinner" aria-hidden="true" />
          {{ submitting ? '验证中' : '确认并继续' }}
        </button>
      </div>
    </template>
  </ElDialog>
</template>

<style scoped>
.sp-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.sp-head__icon {
  display: inline-flex;
  width: 40px;
  height: 40px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 1px solid #dbeafe;
  border-radius: 12px;
  background: #eff6ff;
  color: #2563eb;
}

.sp-head__title {
  margin: 0;
  color: #0f172a;
  font-size: 17px;
  font-weight: 600;
  line-height: 1.35;
}

.sp-head__subtitle {
  margin: 3px 0 0;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.4;
}

.sp-note {
  display: flex;
  gap: 8px;
  margin: 0 0 14px;
  padding: 10px 12px;
  border: 1px solid #eef2f7;
  border-radius: 10px;
  background: #f8fafc;
  color: #64748b;
  font-size: 12px;
  line-height: 1.65;
}

.sp-note__icon {
  flex: none;
  margin-top: 2px;
  color: #3b82f6;
}

.sp-field {
  display: flex;
  align-items: center;
  gap: 9px;
  height: 46px;
  padding: 0 10px 0 13px;
  border: 1px solid #dbe5f1;
  border-radius: 11px;
  background: #ffffff;
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease,
    background-color 0.18s ease;
}

.sp-field:hover:not(.is-invalid) {
  border-color: #c3d4e8;
}

.sp-field:focus-within {
  border-color: #93c5fd;
  box-shadow: 0 0 0 3px rgb(37 99 235 / 10%);
}

.sp-field.is-invalid {
  border-color: #f0a9a9;
  background: #fffafa;
}

.sp-field.is-invalid:focus-within {
  border-color: #e48a8a;
  box-shadow: 0 0 0 3px rgb(185 28 28 / 9%);
}

.sp-field__lock {
  flex: none;
  color: #b6c2d4;
  transition: color 0.18s ease;
}

.sp-field:focus-within .sp-field__lock,
.sp-field.is-filled .sp-field__lock {
  color: #2563eb;
}

.sp-field.is-invalid .sp-field__lock {
  color: #dc7b7b;
}

.sp-field__input {
  width: 100%;
  min-width: 0;
  height: 100%;
  border: 0;
  outline: 0;
  background: transparent;
  color: #0f172a;
  font: inherit;
  font-size: 13.5px;
  letter-spacing: 0.01em;
}

.sp-field__input::placeholder {
  color: #a8b6c8;
}

.sp-field__input:disabled {
  cursor: not-allowed;
}

.sp-field__reveal {
  display: inline-flex;
  width: 28px;
  height: 28px;
  flex: none;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  transition:
    background-color 0.16s ease,
    color 0.16s ease;
}

.sp-field__reveal:hover:not(:disabled) {
  background: #f1f5f9;
  color: #475569;
}

.sp-field__reveal:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.sp-error,
.sp-hint {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 9px 0 0;
  font-size: 12px;
  line-height: 1.55;
}

.sp-error {
  color: #b91c1c;
}

.sp-error svg {
  flex: none;
  margin-top: 1px;
}

.sp-hint {
  padding-left: 1px;
  color: #94a3b8;
}

.sp-actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.sp-button {
  display: inline-flex;
  min-width: 96px;
  height: 40px;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 0 18px;
  border-radius: 10px;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition:
    background-color 0.18s ease,
    border-color 0.18s ease,
    color 0.18s ease;
}

.sp-button:disabled {
  cursor: default;
  opacity: 0.65;
}

.sp-button--ghost {
  border: 1px solid #e2e8f0;
  background: #ffffff;
  color: #475569;
}

.sp-button--ghost:hover:not(:disabled) {
  border-color: #cbd5e1;
  background: #f8fafc;
  color: #1e293b;
}

.sp-button--primary {
  border: 1px solid #2563eb;
  background: #2563eb;
  color: #ffffff;
}

.sp-button--primary:hover:not(:disabled) {
  border-color: #1d4ed8;
  background: #1d4ed8;
}

.sp-spinner {
  width: 13px;
  height: 13px;
  border: 2px solid rgb(255 255 255 / 45%);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: sp-spin 0.7s linear infinite;
}

@keyframes sp-spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 480px) {
  .sp-head__icon {
    width: 36px;
    height: 36px;
    border-radius: 10px;
  }

  .sp-head__title {
    font-size: 16px;
  }

  .sp-actions {
    gap: 9px;
  }

  .sp-button {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 12px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .sp-field,
  .sp-button,
  .sp-field__reveal,
  .sp-field__lock {
    transition: none;
  }

  .sp-spinner {
    animation: none;
  }
}
</style>

<style>
/* dialog 外壳被 teleport 到 body，需要非 scoped 才能命中。 */
.session-password-dialog {
  border-radius: 16px;
  overflow: hidden;
  box-shadow: 0 24px 64px rgb(15 23 42 / 18%);
}

.session-password-dialog .el-dialog__header {
  margin: 0;
  padding: 22px 24px 0;
}

.session-password-dialog .el-dialog__headerbtn {
  top: 16px;
  right: 16px;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  transition: background-color 0.16s ease;
}

.session-password-dialog .el-dialog__headerbtn:hover {
  background: #f1f5f9;
}

.session-password-dialog .el-dialog__headerbtn .el-dialog__close {
  color: #94a3b8;
}

.session-password-dialog .el-dialog__body {
  padding: 16px 24px 0;
  color: #0f172a;
}

.session-password-dialog .el-dialog__footer {
  padding: 20px 24px 20px;
}

@media (max-width: 480px) {
  .session-password-dialog .el-dialog__header {
    padding: 18px 18px 0;
  }

  .session-password-dialog .el-dialog__body {
    padding: 14px 18px 0;
  }

  .session-password-dialog .el-dialog__footer {
    padding: 16px 18px 18px;
  }
}
</style>
