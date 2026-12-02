import {
  API_PREFIX,
  AUTH_SESSION_CHANGED_EVENT,
  authHeaders,
  clearAuthSession,
  errorMessageOf,
  getToken,
  requestJson,
  setAuthSession,
  setToken,
  TOKEN_KEY,
} from './backend'

export { AUTH_SESSION_CHANGED_EVENT, getToken, setAuthSession, setToken, TOKEN_KEY }

export function clearToken() {
  clearAuthSession()
}

export interface UserProfile {
  id: number
  username: string
  nickname: string
  /** 头像地址（后端未设置时为 null） */
  avatarUrl?: string | null
  /** 会员到期时间，为空表示普通用户 */
  vipExpiresAt?: string | null
  /** 账号状态：ACTIVE / DISABLED… */
  status?: string | null
  /** 绑定邮箱，未绑定为 null */
  email?: string | null
  /**
   * 邮箱是否经上游（New API）验证过。
   *
   * 站点自己不发信、不存码，「已验证」的唯一含义是上游接受了那一次注册验证码；
   * `PUT /auth/profile` 改动邮箱时会清回 false —— 自己填的地址不是证明过的地址。
   * 后端未返回该字段时按 false 处理。
   */
  emailVerified?: boolean
  /** 绑定手机号，未绑定为 null */
  phone?: string | null
  /** 注册时间 */
  createdAt?: string | null
}

export interface AuthResult {
  token: string
  expiresAt: string
  refreshToken: string
  refreshExpiresAt: string
  user: UserProfile
}

/**
 * 注册请求。验证码关闭（`app.captcha.enabled=false`）时 captcha 两项可留空。
 *
 * `email` / `emailCode` 是否必填由**上游**决定（`app.auth.email-verification.register-mode`
 * 的 AUTO 跟随 New API 的 `/api/status`），前端无法事先查到，所以这里都可选：
 * 不带时若后端要求，会在 400 里给出「请填写邮箱地址 / 请填写邮箱验证码」，页面据此展开并提示。
 */
export interface RegisterPayload {
  username: string
  password: string
  nickname?: string
  /** 注册邮箱；开启邮箱验证时必填，未开启时落库但不算已验证 */
  email?: string
  /** 邮件里的 6 位数字，由 `sendEmailCodeApi` 触发上游发送 */
  emailCode?: string
  captchaId?: string
  captchaCode?: string
}

/**
 * 邮箱验证码的重发间隔（秒）。
 *
 * 后端对同一邮箱的配额是 `3 次 / 10 分钟`、对同一 IP 是 `10 次 / 10 分钟`，
 * 60 秒只是体验层的节流；真正被限流时以响应里的 `Retry-After` 为准。
 */
export const EMAIL_CODE_RESEND_SECONDS = 60

/**
 * 图形验证码。
 *
 * `image` 已经是 data URL（`data:image/png;base64,...`），可直接作为 img 的 src；
 * `captchaId` 是服务端句柄，注册时原样回传，**答案不在其中**。
 */
export interface CaptchaChallenge {
  captchaId: string
  image: string
  /** 有效期（秒），默认 300 */
  expiresInSeconds: number
}

/* ---------------------- 本机 Java（Spring Boot）契约 ---------------------- */

/** AuthTokenResponse：{tokenType, accessToken, expiresIn, refreshToken, refreshExpiresIn, user} */
interface JavaAuthToken {
  accessToken?: string
  expiresIn?: number
  refreshToken?: string
  refreshExpiresIn?: number
  user?: JavaAuthUser | UserProfile
}

/** AuthUserResponse */
interface JavaAuthUser {
  id?: number | string
  username?: string
  nickname?: string
  avatarUrl?: string | null
  vipExpiresAt?: string | null
  status?: string | null
  email?: string | null
  emailVerified?: boolean | null
  phone?: string | null
  createdAt?: string | null
}

/** 把 Java 的令牌响应换算成前端统一的 AuthResult */
function normalizeUser(
  data: JavaAuthUser | UserProfile | undefined,
  fallbackName: string,
): UserProfile {
  return {
    id: Number(data?.id ?? 0),
    username: data?.username ?? fallbackName,
    nickname: data?.nickname || data?.username || fallbackName,
    avatarUrl: data?.avatarUrl ?? null,
    vipExpiresAt: data?.vipExpiresAt ?? null,
    status: data?.status ?? null,
    email: data?.email ?? null,
    emailVerified: data?.emailVerified === true,
    phone: data?.phone ?? null,
    createdAt: data?.createdAt ?? null,
  }
}

/** 把 Java `{accessToken, expiresIn, user}` 换算成前端统一的 AuthResult。 */
function toAuthResult(data: JavaAuthToken, fallbackName: string): AuthResult {
  const token = data.accessToken
  if (!token) throw new Error('后端未返回访问令牌')
  const now = Date.now()
  const expiresAt = new Date(now + (data.expiresIn ?? 1800) * 1000).toISOString()
  const refreshToken = data.refreshToken || ''
  const refreshExpiresAt = refreshToken
    ? new Date(now + (data.refreshExpiresIn ?? 30 * 24 * 60 * 60) * 1000).toISOString()
    : ''
  return {
    token,
    expiresAt,
    refreshToken,
    refreshExpiresAt,
    user: normalizeUser(data.user, fallbackName),
  }
}

/* ----------------------------- 对外函数 ----------------------------- */

/**
 * 登录。
 * 后端返回 `{accessToken, expiresIn, user}`，这里换算成前端统一的
 * `{token, expiresAt, user}`。
 */
export async function loginApi(username: string, password: string): Promise<AuthResult> {
  const data = await requestJson<JavaAuthToken>('/auth/login', {
    method: 'POST',
    auth: false,
    redirectOnUnauthorized: false,
    body: JSON.stringify({ username, password, clientType: 'web' }),
  })
  return toAuthResult(data, username)
}

/**
 * 确认当前账号的登录密码，把服务端本会话的口令补回去。
 *
 * 其他接口返回 **428** 时调用。登录态本身有效（令牌能用、余额能看），只是服务端进程重启后
 * 内存里不再有这份明文密码，而兑换、首次生成等动作需要以用户本人身份登录 New API。
 * 确认一次即可让原请求重试成功，不需要退出登录。
 *
 * 密码只写入服务端内存，不落库、不回显。
 */
export async function confirmSessionPasswordApi(password: string): Promise<void> {
  await requestJson<null>('/auth/session/password', {
    method: 'POST',
    body: JSON.stringify({ password }),
    // 这个请求自己就是 428 的解药，不能再触发一次密码弹窗。
    promptForSessionPassword: false,
  })
}

/**
 * 取一张注册验证码。
 *
 * 服务端一次提交只校验一个 captchaId，且验证码一次性使用（答错也作废），
 * 所以刷新后必须把旧 id 丢掉再提交，否则拿到的是「已过期」。
 *
 * 后端关闭验证码时该接口返回 404，调用方据此判定「这个后端不需要验证码」。
 */
export async function fetchCaptchaApi(): Promise<CaptchaChallenge> {
  return requestJson<CaptchaChallenge>('/auth/captcha', {
    auth: false,
    redirectOnUnauthorized: false,
  })
}

/**
 * 注册。Java 端规则：用户名 3-20 位字母数字及 _ . - ，密码 8–128 个 Unicode 码点
 * （见后端 PasswordPolicy）。用户名上限 20 与 New API 的 username 校验对齐。
 *
 * 后端开启验证码时（默认开启），必须带上 captchaId 与 captchaCode：验证码一次性使用，
 * 答错或过期都要重新获取（400 + "Captcha is incorrect or has expired…"）。
 *
 * 后端（AUTO 跟随上游）开启邮箱验证时，`email` 与 `emailCode` 都必须给出，否则 400；
 * 邮箱验证码错误同样是 400，但 message 是「邮箱验证码不正确或已过期，请重新获取」。
 */
export async function registerApi(payload: RegisterPayload): Promise<AuthResult> {
  const data = await requestJson<JavaAuthToken>('/auth/register', {
    method: 'POST',
    auth: false,
    redirectOnUnauthorized: false,
    body: JSON.stringify({
      username: payload.username,
      password: payload.password,
      nickname: payload.nickname || '',
      // 空串会被后端 normalize 成 null，这里只在有值时下发，避免把「不填」写成「填了空」。
      email: payload.email?.trim() || undefined,
      emailCode: payload.emailCode?.trim() || undefined,
      captchaId: payload.captchaId || '',
      captchaCode: payload.captchaCode || '',
      clientType: 'web',
    }),
  })
  return toAuthResult(data, payload.username)
}

/**
 * 注册表单能力：页面在渲染前问一次，决定要不要出现邮箱与验证码字段。
 *
 * 「注册是否要求邮箱」由上游 New API 的 `/api/status` 决定，前端自己查不到 —— 没有这个接口，
 * 注册页只能永远显示一个用不上的邮箱框，或者等用户点「获取验证码」失败一次才知道。
 */
export interface RegistrationOptions {
  /** 注册必须带邮箱 + 邮箱验证码（与 `POST /auth/register` 的判定一致） */
  emailVerificationRequired: boolean
  /** 上游能真的发信，即 `/auth/email-code` 不会返回 404 */
  emailCodeAvailable: boolean
  /** 注册需要图形验证码 */
  captchaRequired: boolean
}

/**
 * 取注册表单能力（`GET /auth/registration-options`）。
 *
 * 老后端没有这个接口（404），调用方据此保持「按需展开」的降级路径：先不显示邮箱字段，
 * 注册时后端若报「请填写邮箱地址」再展开。
 */
export async function fetchRegistrationOptionsApi(): Promise<RegistrationOptions> {
  return requestJson<RegistrationOptions>('/auth/registration-options', {
    auth: false,
    redirectOnUnauthorized: false,
  })
}

/**
 * 让上游（New API）给注册邮箱发验证码。成功是 **204 空响应**。
 *
 * 本站不生成、不保存验证码：请求被转发给 New API 的公开接口，邮件由它的 SMTP 寄出，
 * 用户收到的 6 位数字在 `registerApi` 里原样回传，再由上游比对。
 *
 * 状态语义（页面必须分别处理，见 `views/register`）：
 * - `404` 上游未开启邮箱验证 → 隐藏邮箱与验证码字段；
 * - `400` 邮箱格式不正确；`409` 邮箱已被占用；`429` 过于频繁（带 `Retry-After`）；
 * - `503` 上游不可用 / SMTP 未配置。
 */
export async function sendEmailCodeApi(email: string): Promise<void> {
  await requestJson<null>('/auth/email-code', {
    method: 'POST',
    auth: false,
    redirectOnUnauthorized: false,
    body: JSON.stringify({ email }),
  })
}

/** 当前账号。Java 端未登录返回 401 + ApiError，由 requestJson 统一抛错。 */
export async function meApi(): Promise<UserProfile> {
  const data = await requestJson<JavaAuthUser>('/auth/me')
  return normalizeUser(data, '')
}

/** 更新当前账号资料；邮箱或手机号传空字符串表示解除绑定。 */
export async function updateProfileApi(
  nickname: string,
  email: string,
  phone: string,
): Promise<UserProfile> {
  const data = await requestJson<JavaAuthUser>('/auth/profile', {
    method: 'PUT',
    body: JSON.stringify({ nickname, email, phone }),
  })
  return normalizeUser(data, '')
}

/** 上传头像（multipart 字段名 `file`），返回更新后的账号资料。 */
export async function uploadAvatarApi(file: File): Promise<UserProfile> {
  const form = new FormData()
  form.append('file', file)
  const res = await fetch(`${API_PREFIX}/auth/avatar`, {
    method: 'POST',
    headers: authHeaders(),
    body: form,
  })
  const body = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(errorMessageOf(body, `上传头像失败（HTTP ${res.status}）`))
  }
  return normalizeUser(body as JavaAuthUser, '')
}

/** 撤销当前访问令牌所在会话；失败时由调用方决定是否仍清本地态。 */
export async function logoutApi(): Promise<void> {
  await requestJson<null>('/auth/logout', {
    method: 'POST',
    redirectOnUnauthorized: false,
  })
}

/** 修改登录密码。成功后当前会话保留，其他设备上的会话由后端撤销。 */
export async function changePasswordApi(
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  await requestJson<null>('/auth/password', {
    method: 'PUT',
    body: JSON.stringify({ currentPassword, newPassword }),
  })
}

/** 注销账号。确认文字必须与后端固定值完全一致。 */
export async function deleteAccountApi(password: string, confirmation: string): Promise<void> {
  await requestJson<null>('/auth/account', {
    method: 'DELETE',
    body: JSON.stringify({ password, confirmation }),
  })
}

export { errorMessageOf }
