<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  User,
} from 'lucide-vue-next'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { httpStatusOf } from '@/api/backend'
import { toUserMessage } from '@/utils/backendError'
import { readInternalRedirect, resolveInternalRedirect } from '@/utils/internalRedirect'
import GhostFibersBackground from '@/components/GhostFibersBackground.vue'
import '@/assets/css/auth-gate.css'

const app = useAppStore()
const auth = useAuthStore()
const router = useRouter()
const route = useRoute()

const authLogo = computed(() => app.logoUrl('auth'))
const leaving = ref(false)
const showPassword = ref(false)

/**
 * 「邮箱未验证，无法登录」的内联提示。
 *
 * 后端在 `app.auth.email-verification.login-requires-verified-email=true` 时，对未验证账号
 * 返回 403 + 中文原因。这类错误不是输错密码，用 toast 一闪而过用户会反复重试，
 * 所以单独占一行说明，并给出「去注册并验证」的出口。
 */
const emailUnverifiedNotice = ref('')

const form = reactive({
  username: '',
  password: '',
})

type SubmitPhase = 'idle' | 'loading' | 'success'
const submitPhase = ref<SubmitPhase>('idle')
const busy = computed(() => submitPhase.value !== 'idle')

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

async function submit() {
  if (busy.value) return
  if (!form.username || !form.password) {
    ElMessage.warning('请输入账号和密码')
    return
  }

  emailUnverifiedNotice.value = ''
  submitPhase.value = 'loading'
  try {
    await auth.login(form.username, form.password)
  } catch (e) {
    submitPhase.value = 'idle'
    const message = toUserMessage(e, 'auth')
    // 403 且说的是邮箱：账号被「必须验证邮箱」的策略挡住了，留在页面上说明原因。
    if (httpStatusOf(e) === 403 && /邮箱/.test(message)) {
      emailUnverifiedNotice.value = message
    } else {
      ElMessage.error(message)
    }
    return
  }

  // 令牌已写入：后面跳转失败不能再当成「登录失败」，否则界面会和会话状态拧着。
  submitPhase.value = 'success'
  ElMessage.success('登录成功，正在进入…')
  await wait(650)
  const target = resolveInternalRedirect(route.query.redirect, '/')
  try {
    await router.replace(target)
  } catch {
    if (target !== '/') await router.replace('/')
  }
}

async function openRegister() {
  if (leaving.value || busy.value) return
  leaving.value = true
  await nextTick()
  await wait(280)
  const redirect = readInternalRedirect(route.query.redirect)
  await router.push({
    path: '/register',
    query: redirect ? { redirect } : undefined,
  })
}

onMounted(() => {
  void app.loadNavigationSettings()
})
</script>

<template>
  <div class="auth-gate auth-gate--bare">
    <!--
      背景只留光纤：冷色弥散渐变与三团模糊光斑在这里全部撤掉。
      光纤层 pointer-events: none，压在玻璃卡片之下。
      浅底页面必须 lightMode，否则 dark 模式的加色发光会被白底吃掉。
    -->
    <GhostFibersBackground
      class="auth-gate__fibers"
      glow-color="#4f46e5"
      secondary-color="#8b5cf6"
      :threads="52"
      :density="1.9"
      :thickness="0.5"
      :speed="0.4"
      :flow="0.3"
      :vignette="0.35"
      light-mode
    />

    <main
      class="auth-gate__panel auth-gate__panel--enter-left"
      :class="{ 'auth-gate__panel--leaving': leaving }"
    >
      <header class="auth-gate__header">
        <div class="auth-gate__logo" aria-hidden="true">
          <img :src="authLogo" alt="" width="48" height="48" />
        </div>
        <div class="auth-gate__brand">Aurora AI</div>
        <h1 class="auth-gate__title">登录后开始对话</h1>
      </header>

      <div v-if="emailUnverifiedNotice" class="auth-gate__alert" role="alert">
        <Mail :size="16" :stroke-width="1.9" aria-hidden="true" />
        <div>
          <p>{{ emailUnverifiedNotice }}</p>
          <button type="button" class="auth-gate__alert-link" @click="openRegister">
            去注册并完成邮箱验证
          </button>
        </div>
      </div>

      <form class="auth-gate__form" @submit.prevent="submit">
        <div class="auth-gate__field">
          <label class="auth-gate__label" for="login-username">用户名</label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <User :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="login-username"
              v-model="form.username"
              type="text"
              name="username"
              autocomplete="username"
              placeholder="请输入用户名"
              required
            />
          </div>
        </div>

        <div class="auth-gate__field">
          <label class="auth-gate__label" for="login-password">密码</label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <KeyRound :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="login-password"
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              name="password"
              autocomplete="current-password"
              placeholder="请输入密码"
              required
            />
            <button
              type="button"
              class="auth-gate__eye"
              :class="{ 'is-active': showPassword }"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
            >
              <EyeOff v-if="showPassword" :size="15" :stroke-width="1.8" />
              <Eye v-else :size="15" :stroke-width="1.8" />
            </button>
          </div>
        </div>

        <button type="submit" class="auth-gate__submit" :disabled="busy">
          <template v-if="submitPhase === 'loading'">
            <span>正在登录…</span>
            <span class="auth-gate__submit-icon auth-gate__submit-icon--spin">
              <Loader2 :size="14" :stroke-width="2.4" />
            </span>
          </template>
          <template v-else-if="submitPhase === 'success'">
            <span>登录成功</span>
            <span class="auth-gate__submit-icon">
              <Check :size="14" :stroke-width="2.6" />
            </span>
          </template>
          <template v-else>
            <span>登录</span>
            <span class="auth-gate__submit-icon auth-gate__submit-icon--arrow">
              <ArrowRight :size="14" :stroke-width="2.4" />
            </span>
          </template>
        </button>
      </form>

      <div class="auth-gate__switch">
        <span>还没有账号？</span>
        <button type="button" @click="openRegister">创建账号</button>
      </div>
    </main>
  </div>
</template>
