import { describe, expect, it } from 'vitest'
import {
  ErrorAction,
  ErrorKind,
  ErrorScene,
  describeError,
  errorSearchText,
  isContentModerationError,
  isModelUnavailableError,
  isReloginRequiredError,
  toUserFacingChatError,
  toUserMessage,
} from './index'

function withStatus(message: string, status: number, retryAfterSeconds?: number) {
  return Object.assign(new Error(message), {
    status,
    ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
  })
}

describe('describeError · 分类', () => {
  it('402 → 充值，动作是去充值', () => {
    const d = describeError(withStatus('Payment Required', 402))
    expect(d.kind).toBe(ErrorKind.RECHARGE)
    expect(d.action).toBe(ErrorAction.RECHARGE)
  })

  it('上游把额度不足包成 502 也能认出来', () => {
    const d = describeError(withStatus('insufficient_user_quota', 502))
    expect(d.kind).toBe(ErrorKind.RECHARGE)
  })

  it('401 → 重新登录；登录页的 401 → 账号密码错', () => {
    expect(describeError(withStatus('Access token has expired', 401)).kind).toBe(
      ErrorKind.AUTH_EXPIRED,
    )
    const onLoginPage = describeError(withStatus('请求失败（HTTP 401）', 401), {
      scene: ErrorScene.auth,
    })
    expect(onLoginPage.kind).toBe(ErrorKind.INVALID_INPUT)
    expect(onLoginPage.message).toBe('用户名或密码错误')

    // 旧后端把登录失败也标成 AUTH_EXPIRED：登录页仍不能说「登录已失效」
    const legacyLogin = describeError(
      Object.assign(new Error('Incorrect username or password'), {
        status: 401,
        code: 'AUTH_EXPIRED',
      }),
      { scene: ErrorScene.auth },
    )
    expect(legacyLogin.kind).toBe(ErrorKind.INVALID_INPUT)
    expect(legacyLogin.message).toBe('用户名或密码错误')
  })

  it('403 → 无权限，动作是找管理员（重登没用）', () => {
    const d = describeError(withStatus('账号已被禁用，请联系客服', 403))
    expect(d.kind).toBe(ErrorKind.FORBIDDEN)
    expect(d.action).toBe(ErrorAction.CONTACT_ADMIN)
    expect(d.message).toBe('账号已被禁用，请联系客服')
  })

  it('428 → 确认密码', () => {
    const d = describeError(withStatus('当前会话需要确认账号密码后才能继续', 428))
    expect(d.kind).toBe(ErrorKind.CONFIRM_PASSWORD)
    expect(d.message).toBe('当前会话需要确认账号密码后才能继续')
  })

  it('历史英文：邮箱/手机占用与当前密码错误翻成中文', () => {
    expect(describeError('Email is already bound').message).toBe('该邮箱已被其他账号绑定')
    expect(describeError('Phone is already bound').message).toBe('该手机号已被其他账号绑定')
    expect(describeError('Current password is incorrect').message).toBe('当前密码不正确')
  })

  it('429 → 限流，动作是等待，文案带秒数', () => {
    const d = describeError(withStatus('too many registration attempts', 429, 1500))
    expect(d.kind).toBe(ErrorKind.RATE_LIMITED)
    expect(d.action).toBe(ErrorAction.WAIT)
    expect(d.retryAfterSeconds).toBe(1500)
    expect(d.message).toBe('请求过于频繁，请 1500 秒后再试')
  })

  it('没有 Retry-After 时用通用限流文案', () => {
    expect(describeError(withStatus('rate limit exceeded', 429)).message).toBe(
      '请求过于频繁，请稍后再试',
    )
  })

  it('内容审核 → 改提示词', () => {
    const d = describeError('The prompt violates the content policy of the video model')
    expect(d.kind).toBe(ErrorKind.CONTENT_BLOCKED)
    expect(d.action).toBe(ErrorAction.EDIT_PROMPT)
  })

  it('上游失败 → 重试；裸 502/504 给系统繁忙', () => {
    const d = describeError(withStatus('Upstream connection error', 502))
    expect(d.kind).toBe(ErrorKind.UPSTREAM_FAILED)
    expect(d.action).toBe(ErrorAction.RETRY)
    expect(d.message).toBe('系统繁忙，请稍后重试')
  })
})

describe('describeError · 不误判', () => {
  it('account blocked 是账号问题，不是内容审核', () => {
    expect(isContentModerationError('your account has been blocked')).toBe(false)
    expect(describeError(withStatus('your account has been blocked', 403)).kind).toBe(
      ErrorKind.FORBIDDEN,
    )
  })

  it('request rejected 是参数问题，不是内容审核', () => {
    expect(isContentModerationError('request rejected: invalid token')).toBe(false)
  })

  it('upstream_text_reply 只表示没出产物，不能判审核', () => {
    expect(isContentModerationError('upstream_text_reply')).toBe(false)
    expect(describeError(withStatus('upstream_text_reply', 400)).kind).toBe(ErrorKind.UNKNOWN)
  })

  it('限流、模型未定价不会被判成余额不足', () => {
    expect(describeError('rate limit exceeded').kind).toBe(ErrorKind.RATE_LIMITED)
    expect(describeError('Model gpt-image-2 has not been priced').kind).toBe(
      ErrorKind.UPSTREAM_FAILED,
    )
  })
})

describe('describeError · 场景与透传', () => {
  it('未知原因失败按场景给语境', () => {
    expect(describeError('Something went totally wrong', { scene: ErrorScene.delete }).message).toBe(
      '删除失败',
    )
    expect(describeError('Something went totally wrong', { scene: ErrorScene.generate }).message).toBe(
      '生成失败',
    )
  })

  it('没给场景时用通用兜底', () => {
    expect(describeError('Something went totally wrong').message).toBe('操作失败，请稍后重试')
  })

  it('后端已给中文业务句时原样透出，不被场景文案覆盖', () => {
    const business = '本机没有启用 New API，暂时无法注册：请联系管理员开启后再试'
    expect(describeError(withStatus(business, 503), { scene: ErrorScene.auth }).message).toBe(
      business,
    )
  })

  it('已翻译文案二次处理保持幂等', () => {
    const once = toUserMessage('The prompt violates the content policy', ErrorScene.generate)
    expect(toUserMessage(once, ErrorScene.generate)).toBe(once)
  })

  it('空错误直接给场景兜底', () => {
    expect(toUserMessage('', ErrorScene.upload)).toBe('上传失败')
  })
})

describe('describeError · 业务码', () => {
  function withCode(code: string, message = 'upstream said something', status = 502) {
    return Object.assign(new Error(message), { status, code })
  }

  it('码直接定分类与动作，不看状态码', () => {
    const blocked = describeError(withCode('CONTENT_BLOCKED', 'whatever'))
    expect(blocked.kind).toBe(ErrorKind.CONTENT_BLOCKED)
    expect(blocked.action).toBe(ErrorAction.EDIT_PROMPT)

    expect(describeError(withCode('INSUFFICIENT_QUOTA')).kind).toBe(ErrorKind.RECHARGE)
    expect(describeError(withCode('AUTH_EXPIRED', 'x', 400)).kind).toBe(ErrorKind.AUTH_EXPIRED)
    expect(describeError(withCode('FORBIDDEN')).kind).toBe(ErrorKind.FORBIDDEN)
  })

  it('上游细分码落到同一 kind，但保留各自的说法', () => {
    const model = describeError(withCode('MODEL_UNAVAILABLE'))
    expect(model.kind).toBe(ErrorKind.UPSTREAM_FAILED)
    expect(model.message).toBe('该模型暂不可用，请换模型或稍后重试')

    const timeout = describeError(withCode('TIMEOUT'))
    expect(timeout.kind).toBe(ErrorKind.UPSTREAM_FAILED)
    expect(timeout.message).toBe('生成超时，请稍后重试')

    const missing = describeError(withCode('RESULT_MISSING'))
    expect(missing.message).toBe('结果获取失败，请重试')
  })

  it('限流码带 retryAfter 时拼秒数', () => {
    const raw = Object.assign(new Error('slow down'), {
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 30,
    })
    expect(describeError(raw).message).toBe('请求过于频繁，请 30 秒后再试')
  })

  it('码优先于文本：报文里的泛词不能再把模型失败改判成审核', () => {
    // 这正是线上踩过的坑——正常提示词被模型拒出图，报文里带了 safety / blocked
    const raw = withCode('MODEL_UNAVAILABLE', 'request blocked by safety guardrails')
    const d = describeError(raw)
    expect(d.kind).toBe(ErrorKind.UPSTREAM_FAILED)
    expect(d.message).not.toContain('审核')
  })

  it('码命中时优先透出后端的中文业务句', () => {
    const business = '该稿件还没有生成全文'
    expect(describeError(withCode('INVALID_INPUT', business, 400)).message).toBe(business)
  })

  it('旧后端的数字码查不到，回落到文本匹配', () => {
    const legacy = Object.assign(new Error('内容未通过审核，请修改提示词'), {
      status: 400,
      code: '400',
    })
    expect(describeError(legacy).kind).toBe(ErrorKind.CONTENT_BLOCKED)
  })

  it('UNKNOWN 码仍按场景补语境', () => {
    expect(describeError(withCode('UNKNOWN'), { scene: ErrorScene.save }).message).toBe('保存失败')
  })
})

describe('网络失败：断网与本地超时', () => {
  it('fetch 断网归为 NETWORK，不再落到场景兜底', () => {
    const d = describeError(new TypeError('Failed to fetch'), { scene: ErrorScene.save })
    expect(d.kind).toBe(ErrorKind.NETWORK)
    expect(d.message).toBe('网络连接失败，请检查网络后重试')
    expect(d.action).toBe(ErrorAction.RETRY)
  })

  it('本地请求超时同样归 NETWORK', () => {
    const d = describeError(new Error('请求超时，请检查网络后重试'), { scene: ErrorScene.load })
    expect(d.kind).toBe(ErrorKind.NETWORK)
  })

  it('各浏览器的断网文案都能识别', () => {
    const texts = [
      'NetworkError when attempting to fetch resource.',
      'Load failed',
      'Network request failed',
      'net::ERR_NETWORK_CHANGED',
      'net::ERR_INTERNET_DISCONNECTED',
    ]
    for (const text of texts) {
      expect(describeError(text, { scene: ErrorScene.save }).kind).toBe(ErrorKind.NETWORK)
    }
  })

  it('上游真实耗时仍走生成超时，不被网络吞掉', () => {
    expect(
      describeError(new Error('timeout of 60000ms exceeded'), { scene: ErrorScene.generate })
        .message,
    ).toBe('生成超时，请稍后重试')
  })
})

describe('脏数据与状态码兜底', () => {
  it('413 / 415 没有业务码时也要点明原因', () => {
    expect(
      describeError({ message: 'Payload Too Large', status: 413 }, { scene: ErrorScene.upload })
        .message,
    ).toBe('文件过大，请压缩后重试')
    expect(
      describeError({ message: 'Unsupported Media Type', status: 415 }, { scene: ErrorScene.upload })
        .message,
    ).toBe('文件格式不支持，请换一个文件')
  })

  it('技术壳不再原样透出给用户', () => {
    const d = describeError('请求失败（HTTP 500）', { scene: ErrorScene.load })
    expect(d.message).toBe('加载失败')
    expect(d.message).not.toContain('HTTP')
  })

  it('无效场景不会产出 undefined', () => {
    const d = describeError(null, { scene: 'not-a-scene' as never })
    expect(d.message).toBe('操作失败，请稍后重试')
  })
})

describe('注册场景与登录场景分开', () => {
  it('注册页兜底说注册失败，不是登录失败', () => {
    expect(describeError(null, { scene: ErrorScene.register }).message).toBe('注册失败')
    expect(describeError(null, { scene: ErrorScene.auth }).message).toBe('登录失败')
  })
})

describe('业务码不参与文本', () => {
  function withCode(code: string, message: string, status = 502) {
    return Object.assign(new Error(message), { status, code })
  }

  it('码不会被拼进搜索文本', () => {
    const text = errorSearchText(withCode('CONTENT_BLOCKED', '模型没有返回结果', 400))
    expect(text).toBe('模型没有返回结果')
    expect(text).not.toContain('CONTENT_BLOCKED')
  })

  it('中文业务句不会带着码一起显示给用户', () => {
    // 码若混进文本，会被当成「中文业务句」原样透出，界面上出现「…CONTENT_BLOCKED」
    const message = toUserMessage(withCode('CONTENT_BLOCKED', '模型没有返回结果', 400))
    expect(message).toBe('模型没有返回结果')
    expect(message).not.toContain('CONTENT_BLOCKED')
  })

  it('判定函数认码，即使正则里的裸词早已剔除', () => {
    // blocked 已从审核特征表移除，纯文本判不出来；能判出来只可能是因为认了码
    expect(isContentModerationError('request blocked')).toBe(false)
    expect(isContentModerationError(withCode('CONTENT_BLOCKED', 'request blocked', 400))).toBe(true)

    expect(isModelUnavailableError('nothing useful here')).toBe(false)
    expect(isModelUnavailableError(withCode('MODEL_UNAVAILABLE', 'nothing useful here', 502))).toBe(
      true,
    )

    expect(isReloginRequiredError('something else')).toBe(false)
    expect(isReloginRequiredError(withCode('LOGIN_SYNC_REQUIRED', 'something else', 400))).toBe(
      true,
    )
  })

  it('视频中转站 risk_control / prohibited material 仍判审核', () => {
    const risk =
      'Generation blocked: risk_control triggered for prohibited material'
    expect(isContentModerationError(risk)).toBe(true)
    expect(describeError(risk).kind).toBe(ErrorKind.CONTENT_BLOCKED)
    expect(describeError(risk).message).toContain('内容未通过审核')
  })
})

describe('对话失败文案：后端兜底句不给用户看', () => {
  it('「请求参数有误」这类壳子会被换成人话', () => {
    // 后端把字段校验统一归一成这句话，原样进气泡只会让用户怀疑自己说错了什么
    const message = toUserFacingChatError('请求参数有误')
    expect(message).not.toContain('请求参数有误')
    expect(message).toContain('精简')
  })

  it('历史落库的 title 校验原文也不再外泄', () => {
    const message = toUserFacingChatError('title must be at most 255 characters')
    expect(message).not.toContain('title must be')
    expect(message).toContain('精简')
  })

  it('真正的中文业务句仍然原样保留', () => {
    expect(toUserFacingChatError('该稿件还没有生成全文')).toBe('该稿件还没有生成全文')
  })
})
