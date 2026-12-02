<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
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
  Smile,
  User,
} from 'lucide-vue-next'
import { useAppStore } from '@/stores/app'
import { useAuthStore } from '@/stores/auth'
import { httpStatusOf, retryAfterSecondsOfError } from '@/api/backend'
import { EMAIL_CODE_RESEND_SECONDS, fetchCaptchaApi, fetchRegistrationOptionsApi, sendEmailCodeApi } from '@/api/auth'
import { toUserMessage } from '@/utils/backendError'
import { readInternalRedirect, resolveInternalRedirect } from '@/utils/internalRedirect'
import LightTunnelBackground from '@/components/LightTunnelBackground.vue'
import '@/assets/css/auth-gate.css'

const app = useAppStore()
const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const authLogo = computed(() => app.logoUrl('auth'))
const loading = ref(false)
const succeeded = ref(false)
const leaving = ref(false)
const showPassword = ref(false)
const showConfirmPassword = ref(false)

/**
 * 用户名上限 20 位：它同时是 New API 的用户名，New API 侧 username 校验为 max=20。
 * 前端放宽会先放过 21-25 位输入，再被后端 400 拒掉，用户很难理解，所以两边对齐。
 */
const USERNAME_MIN = 3
const USERNAME_MAX = 20
const USERNAME_PATTERN = new RegExp(`^[A-Za-z0-9_.-]{${USERNAME_MIN},${USERNAME_MAX}}$`)
const USERNAME_RULE_TEXT = `${USERNAME_MIN}–${USERNAME_MAX} 位字母数字与 _ . -`

/** 409 既可能是本站占用，也可能是 New API 侧占用，对用户是同一件事，统一文案。 */
const USERNAME_TAKEN_MESSAGE = '用户名已被占用，请换一个'
const EMAIL_TAKEN_MESSAGE = '该邮箱已被其他账号绑定，请换一个'
const CAPTCHA_WRONG_MESSAGE = '验证码不正确或已过期，请重新输入'
const TOO_MANY_ATTEMPTS_MESSAGE = '操作过于频繁，请稍后再试'

/** 邮箱只做形态校验，真正的可用性由上游发信与注册时的验证码比对决定。 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const form = reactive({
  username: '',
  nickname: '',
  email: '',
  emailCode: '',
  password: '',
  confirmPassword: '',
})

/** 从后端 400 文案反推出的「本平台要求邮箱验证」标记，用于把邮箱字段标成必填。 */
const emailRequired = ref(false)

/**
 * 邮箱验证码状态。
 *
 * - `supported`：**默认 false，先不渲染**。是否要求邮箱由上游决定，页面自己查不到，
 *   所以先按「不需要」渲染，只有 `GET /auth/registration-options` 明确说上游能发信/要求邮箱时
 *   才出现这两个字段。老后端没有这个接口（404）时同样保持隐藏 —— 真需要邮箱的话，注册会返回
 *   「请填写邮箱地址」，`absorbEmailRequirement()` 再把字段展开，代价只是多一次提交；
 * - `countdown`：重发倒计时。优先用响应里的 `Retry-After`（后端对 IP 与邮箱分别限流），
 *   没有该头时才退回 60 秒的体验节流；
 * - `sentTo`：已发码的地址。改了邮箱必须重新发，否则会把旧地址收到的码提交给新地址。
 */
const emailCode = reactive({
  sending: false,
  countdown: 0,
  supported: false,
  sentTo: '',
})

let countdownTimer: number | undefined

function stopCountdown() {
  if (countdownTimer !== undefined) {
    window.clearInterval(countdownTimer)
    countdownTimer = undefined
  }
}

/** 从 `seconds` 开始倒数；重复调用会重置为一个新的倒计时。 */
function startCountdown(seconds: number) {
  stopCountdown()
  emailCode.countdown = Math.max(1, Math.round(seconds))
  countdownTimer = window.setInterval(() => {
    emailCode.countdown -= 1
    if (emailCode.countdown <= 0) stopCountdown()
  }, 1000)
}

onBeforeUnmount(stopCountdown)

const emailCodeButtonText = computed(() => {
  if (emailCode.sending) return '发送中…'
  if (emailCode.countdown > 0) return `${emailCode.countdown}s 后重发`
  return emailCode.sentTo ? '重新发送' : '获取验证码'
})

const emailCodeButtonDisabled = computed(() => emailCode.sending || emailCode.countdown > 0)

/**
 * 验证码状态。
 *
 * - `supported=false` 表示验证码已关闭（`app.captcha.enabled=false` → 404），此时整块隐藏、提交不带验证码；
 * - `failed` 表示这次取图失败（网络或 5xx），图片位置显示「点击重试」，并且不允许带着空 id 提交，
 *   否则用户会拿到一个后端 400「Captcha is required」，看不出是自己没填。
 */
const captcha = reactive({
  id: '',
  image: '',
  code: '',
  loading: false,
  failed: false,
  supported: true,
})

type SubmitPhase = 'idle' | 'loading' | 'success'
const submitPhase = ref<SubmitPhase>('idle')

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms)
  })
}

function redirectAfterAuth() {
  return resolveInternalRedirect(route.query.redirect, '/')
}

/**
 * 取一张新验证码。
 *
 * 服务端的验证码是一次性的：提交失败后它已经被消费或被判过期，所以任何一次失败提交之后都要
 * 重新取图，并清空输入，否则用户会对着旧图反复输入同样的字符。
 */
async function refreshCaptcha() {
  if (!captcha.supported || captcha.loading) return
  captcha.loading = true
  captcha.failed = false
  try {
    const challenge = await fetchCaptchaApi()
    captcha.id = challenge.captchaId
    captcha.image = challenge.image
    captcha.code = ''
  } catch (error) {
    // 404 = 验证码关闭（app.captcha.enabled=false），退化为原表单而不是卡死注册。
    if (httpStatusOf(error) === 404) {
      captcha.supported = false
      captcha.id = ''
      captcha.image = ''
      return
    }
    captcha.id = ''
    captcha.image = ''
    captcha.failed = true
  } finally {
    captcha.loading = false
  }
}

/**
 * 渲染前问一次这个部署的注册契约：要不要邮箱、要不要图形验证码。
 *
 * 问不到（老后端 / 网络失败 / 超时）就维持「不显示邮箱字段」——把这个部署用不上的字段藏起来，
 * 比让每个用户先看到一个永远点不出结果的邮箱框要好。真的需要时，注册返回的
 * 「请填写邮箱地址」会把字段展开。
 */
async function loadRegistrationOptions() {
  try {
    const options = await fetchRegistrationOptionsApi()
    emailRequired.value = options.emailVerificationRequired
    // ON 与上游不一致时（要求邮箱但发不出码）仍然显示：用户至少能看到并要求管理员修配置。
    emailCode.supported = options.emailCodeAvailable || options.emailVerificationRequired
  } catch {
    // 保持隐藏，等注册时的 400 兜底。
  }
}

/*
 * 三个请求并发：图形验证码要立刻出图，不能被 registration-options 拖慢（后者第一次可能要去
 * 上游读状态）；站点 Logo 配置同样独立。三者互不依赖。
 */
onMounted(() => {
  void app.loadNavigationSettings()
  void loadRegistrationOptions()
  void refreshCaptcha()
})

/**
 * 请上游发一封注册验证码。
 *
 * 字段只在 `registration-options` 说上游能发信时才渲染，所以正常情况下走不到 404；
 * 一旦走到（上游刚被关掉），静默收起即可 —— 这不是用户的错，没必要弹一个错误提示，
 * 他的注册流程仍然可以继续（邮箱不再被要求）。
 */
async function requestEmailCode() {
  if (emailCode.sending || emailCode.countdown > 0) return

  const email = form.email.trim()
  if (!email) {
    ElMessage.warning('请先填写邮箱地址')
    return
  }
  if (!EMAIL_PATTERN.test(email)) {
    ElMessage.warning('请输入正确的邮箱地址')
    return
  }

  emailCode.sending = true
  try {
    await sendEmailCodeApi(email)
    emailCode.sentTo = email
    startCountdown(EMAIL_CODE_RESEND_SECONDS)
    ElMessage.success(`验证码已发送至 ${email}，请查收 6 位数字`)
  } catch (error) {
    const status = httpStatusOf(error)
    if (status === 404) {
      // 上游未开启邮箱验证：字段收起，已填内容清掉，避免带着无用的邮箱去注册。
      emailCode.supported = false
      emailRequired.value = false
      emailCode.sentTo = ''
      form.email = ''
      form.emailCode = ''
      stopCountdown()
      emailCode.countdown = 0
      return
    }
    if (status === 409) {
      ElMessage.warning(EMAIL_TAKEN_MESSAGE)
      return
    }
    if (status === 429) {
      // 后端同时按 IP 与邮箱限流，Retry-After 才是真实恢复时间，60 秒只是兜底。
      startCountdown(retryAfterSecondsOfError(error) ?? EMAIL_CODE_RESEND_SECONDS)
      ElMessage.warning(TOO_MANY_ATTEMPTS_MESSAGE)
      return
    }
    ElMessage.error(toUserMessage(error, 'register'))
  } finally {
    emailCode.sending = false
  }
}

/** 改邮箱后旧验证码不再有效：清掉已发记录，提示重新获取。 */
function onEmailChanged() {
  if (!emailCode.sentTo) return
  if (form.email.trim() === emailCode.sentTo) return
  emailCode.sentTo = ''
  form.emailCode = ''
}

/**
 * 注册失败提示：409 要区分用户名还是邮箱被占用（后端 message 里带「邮箱」）；
 * 429 是来源 IP 的注册/取图/发码限流 —— 有 `Retry-After` 就告诉用户还要等多久；
 * 图形验证码类错误后端给的是英文，统一换成中文；邮箱相关的中文提示原样透出。
 */
function registerErrorMessage(error: unknown) {
  const status = httpStatusOf(error)
  const message = error instanceof Error && error.message ? error.message : ''
  if (status === 409) return /邮箱/.test(message) ? EMAIL_TAKEN_MESSAGE : USERNAME_TAKEN_MESSAGE
  if (status === 429) {
    const retry = retryAfterSecondsOfError(error)
    return retry ? `操作过于频繁，请 ${retry} 秒后再试` : TOO_MANY_ATTEMPTS_MESSAGE
  }
  if (/captcha/i.test(message)) {
    return message.includes('required') ? '请先完成验证码' : CAPTCHA_WRONG_MESSAGE
  }
  // 用 register 而不是 auth：auth 的兜底是「登录失败」，注册页显示那个纯属答非所问。
  return toUserMessage(error, 'register')
}

/**
 * 后端要求邮箱、但表单没给时的补偿。
 *
 * 是否必填由上游 `/api/status` 决定（AUTO 模式），前端事先查不到，只能从 400 的文案反推。
 * 一旦确认，就把邮箱字段标为必填并清掉已失效的验证码，避免用户反复提交同一份表单。
 */
function absorbEmailRequirement(error: unknown) {
  const message = error instanceof Error ? error.message : ''
  if (/请填写邮箱地址|请填写邮箱验证码|邮箱验证码不正确|该邮箱已/.test(message)) {
    emailRequired.value = true
  }
  if (/请填写邮箱地址/.test(message)) emailCode.supported = true
  // 验证码一次消费（无论对错），留着旧的只会让用户以为还能用。
  if (/邮箱验证码/.test(message)) {
    form.emailCode = ''
    emailCode.sentTo = ''
  }
}

async function submit() {
  if (loading.value || succeeded.value) return

  const username = form.username.trim()
  const nickname = form.nickname.trim()
  const email = form.email.trim()
  const emailCodeValue = form.emailCode.trim()

  if (!username || !form.password) {
    ElMessage.warning('请输入用户名和密码')
    return
  }
  if (!USERNAME_PATTERN.test(username)) {
    ElMessage.warning(`用户名需为 ${USERNAME_RULE_TEXT}`)
    return
  }
  if (form.password.length < 8 || form.password.length > 128) {
    ElMessage.warning('密码长度需为 8–128 位')
    return
  }
  if (form.password !== form.confirmPassword) {
    ElMessage.warning('两次输入的密码不一致')
    return
  }
  if (nickname.length > 64) {
    ElMessage.warning('昵称不能超过 64 个字符')
    return
  }
  if (emailCode.supported) {
    if (email && !EMAIL_PATTERN.test(email)) {
      ElMessage.warning('请输入正确的邮箱地址')
      return
    }
    if (emailRequired.value && !email) {
      ElMessage.warning('该平台要求邮箱验证，请填写邮箱')
      return
    }
    if (emailCodeValue && !email) {
      ElMessage.warning('请先填写邮箱地址')
      return
    }
    if (email && !emailCodeValue) {
      ElMessage.warning('请输入邮箱验证码，或点击「获取验证码」')
      return
    }
    if (emailCode.sentTo && email && emailCode.sentTo !== email) {
      ElMessage.warning('邮箱已修改，请重新获取验证码')
      return
    }
  }
  if (captcha.supported) {
    if (!captcha.id) {
      ElMessage.warning(captcha.failed ? '验证码加载失败，请点击图片重试' : '验证码加载中，请稍候')
      if (captcha.failed) void refreshCaptcha()
      return
    }
    if (!captcha.code.trim()) {
      ElMessage.warning('请输入验证码')
      return
    }
  }

  loading.value = true
  submitPhase.value = 'loading'
  try {
    await auth.register({
      username,
      password: form.password,
      nickname,
      // 上游未开启邮箱验证时整块隐藏，不能把「隐藏」当成「已填」发出去。
      email: emailCode.supported ? email || undefined : undefined,
      emailCode: emailCode.supported ? emailCodeValue || undefined : undefined,
      captchaId: captcha.supported ? captcha.id : undefined,
      captchaCode: captcha.supported ? captcha.code.trim() : undefined,
    })
  } catch (error) {
    submitPhase.value = 'idle'
    absorbEmailRequirement(error)
    ElMessage.error(registerErrorMessage(error))
    // 验证码已经消费或过期，失败后立刻换一张，避免用户拿旧图反复试。
    if (captcha.supported) void refreshCaptcha()
    return
  } finally {
    if (!succeeded.value) loading.value = false
  }

  // 令牌已写入：跳转失败不能再当成注册失败。
  succeeded.value = true
  submitPhase.value = 'success'
  stopCountdown()
  ElMessage.success('注册成功，正在进入…')
  await wait(650)
  const target = redirectAfterAuth()
  try {
    await router.replace(target)
  } catch {
    if (target !== '/') await router.replace('/')
  }
}

async function openLogin() {
  if (leaving.value || loading.value) return
  leaving.value = true
  await nextTick()
  await wait(280)
  const redirect = readInternalRedirect(route.query.redirect)
  await router.push({
    path: '/login',
    query: redirect ? { redirect } : undefined,
  })
}
</script>

<template>
  <div class="auth-gate auth-gate--bare">
    <!--
      背景只留光隧道：冷色弥散渐变与三团模糊光斑都撤掉。
      浅底页面必须 lightMode，dark 模式的加色光会被白底吃掉。
    -->
    <LightTunnelBackground
      class="auth-gate__fibers"
      cable-color="#4338ca"
      pulse-color="#8b5cf6"
      tunnel-color="#6366f1"
      :tunnel-opacity="0.14"
      :cable-count="64"
      :thickness="0.3"
      :pulse-density="0.55"
      :speed="0.12"
      :fade-near="0.7"
      :fade-far="2.1"
      light-mode
    />

    <main
      class="auth-gate__panel auth-gate__panel--enter"
      :class="{ 'auth-gate__panel--leaving-right': leaving }"
    >
      <header class="auth-gate__header">
        <div class="auth-gate__logo" aria-hidden="true">
          <img :src="authLogo" alt="" width="48" height="48" />
        </div>
        <div class="auth-gate__brand">Aurora AI Platform</div>
        <h1 class="auth-gate__title">创建账号</h1>
      </header>

      <form class="auth-gate__form" @submit.prevent="submit">
        <div class="auth-gate__field">
          <label class="auth-gate__label" for="reg-username">用户名</label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <User :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="reg-username"
              v-model="form.username"
              type="text"
              name="username"
              autocomplete="username"
              :maxlength="USERNAME_MAX"
              placeholder="请输入用户名"
              required
            />
          </div>
        </div>

        <div class="auth-gate__field">
          <label class="auth-gate__label" for="reg-nickname">昵称（可选）</label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <Smile :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="reg-nickname"
              v-model="form.nickname"
              type="text"
              name="nickname"
              autocomplete="nickname"
              maxlength="64"
              placeholder="用于页面展示"
            />
          </div>
        </div>

        <div v-if="emailCode.supported" class="auth-gate__field">
          <label class="auth-gate__label" for="reg-email">
            邮箱<span v-if="emailRequired" class="auth-gate__required">必填</span>
          </label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <Mail :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="reg-email"
              v-model="form.email"
              type="email"
              name="email"
              autocomplete="email"
              maxlength="255"
              spellcheck="false"
              placeholder="用于接收注册验证码"
              @input="onEmailChanged"
            />
          </div>
          <div class="auth-gate__hint">
            {{ emailRequired ? '该平台要求邮箱验证，请先获取验证码' : '选填；填写后需完成验证码校验' }}
          </div>
        </div>

        <div v-if="emailCode.supported" class="auth-gate__field">
          <label class="auth-gate__label" for="reg-email-code">邮箱验证码</label>
          <div class="auth-gate__code">
            <div class="auth-gate__control">
              <span class="auth-gate__control-icon">
                <KeyRound :size="15" :stroke-width="1.8" />
              </span>
              <input
                id="reg-email-code"
                v-model="form.emailCode"
                type="text"
                name="emailCode"
                autocomplete="one-time-code"
                inputmode="numeric"
                maxlength="6"
                spellcheck="false"
                placeholder="邮件里的 6 位数字"
              />
            </div>
            <button
              type="button"
              class="auth-gate__code-btn"
              :disabled="emailCodeButtonDisabled"
              @click="requestEmailCode"
            >
              {{ emailCodeButtonText }}
            </button>
          </div>
          <div class="auth-gate__hint">
            10 分钟内有效；没收到请查看垃圾邮件
          </div>
        </div>

        <div class="auth-gate__field">
          <label class="auth-gate__label" for="reg-password">密码</label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <KeyRound :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="reg-password"
              v-model="form.password"
              :type="showPassword ? 'text' : 'password'"
              name="password"
              autocomplete="new-password"
              maxlength="128"
              placeholder="至少 8 位"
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

        <div class="auth-gate__field">
          <label class="auth-gate__label" for="reg-confirm-password">确认密码</label>
          <div class="auth-gate__control">
            <span class="auth-gate__control-icon">
              <KeyRound :size="15" :stroke-width="1.8" />
            </span>
            <input
              id="reg-confirm-password"
              v-model="form.confirmPassword"
              :type="showConfirmPassword ? 'text' : 'password'"
              name="confirmPassword"
              autocomplete="new-password"
              maxlength="128"
              placeholder="请再次输入密码"
              required
            />
            <button
              type="button"
              class="auth-gate__eye"
              :class="{ 'is-active': showConfirmPassword }"
              :aria-label="showConfirmPassword ? '隐藏密码' : '显示密码'"
              @click="showConfirmPassword = !showConfirmPassword"
            >
              <EyeOff v-if="showConfirmPassword" :size="15" :stroke-width="1.8" />
              <Eye v-else :size="15" :stroke-width="1.8" />
            </button>
          </div>
        </div>

        <div v-if="captcha.supported" class="auth-gate__field">
          <label class="auth-gate__label" for="reg-captcha">验证码</label>
          <div class="auth-gate__captcha">
            <div class="auth-gate__control">
              <input
                id="reg-captcha"
                v-model="captcha.code"
                type="text"
                name="captcha"
                autocomplete="off"
                maxlength="8"
                spellcheck="false"
                placeholder="请输入右侧字符"
              />
            </div>
            <button
              type="button"
              class="auth-gate__captcha-image"
              :disabled="captcha.loading"
              :aria-label="captcha.image ? '看不清？点击换一张' : '点击重新加载验证码'"
              :title="captcha.image ? '看不清？点击换一张' : '点击重新加载'"
              @click="refreshCaptcha"
            >
              <img v-if="captcha.image" :src="captcha.image" alt="图形验证码" />
              <span v-else>{{ captcha.loading ? '加载中…' : '点击重试' }}</span>
            </button>
          </div>
          <div class="auth-gate__hint">不区分大小写；看不清可点击图片换一张</div>
        </div>

        <button
          type="submit"
          class="auth-gate__submit"
          :disabled="loading || succeeded"
        >
          <template v-if="submitPhase === 'loading'">
            <span>创建中…</span>
            <span class="auth-gate__submit-icon auth-gate__submit-icon--spin">
              <Loader2 :size="14" :stroke-width="2.4" />
            </span>
          </template>
          <template v-else-if="submitPhase === 'success'">
            <span>创建成功</span>
            <span class="auth-gate__submit-icon">
              <Check :size="14" :stroke-width="2.6" />
            </span>
          </template>
          <template v-else>
            <span>注册并进入</span>
            <span class="auth-gate__submit-icon auth-gate__submit-icon--arrow">
              <ArrowRight :size="14" :stroke-width="2.4" />
            </span>
          </template>
        </button>
      </form>

      <div class="auth-gate__switch">
        <span>已有账号？</span>
        <button type="button" @click="openLogin">立即登录</button>
      </div>
    </main>
  </div>
</template>
