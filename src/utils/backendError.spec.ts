import { describe, expect, it } from 'vitest'
import {
  CONTENT_MODERATION_MESSAGE,
  SERVER_ERROR_MESSAGE,
  INSUFFICIENT_BALANCE_MESSAGE,
  MODEL_UNAVAILABLE_MESSAGE,
  isContentModerationError,
  isInsufficientBalanceError,
  isReloginRequiredError,
  toUserFacingChatError,
  toUserFacingError,
  translateBackendError,
} from './backendError'

describe('isReloginRequiredError', () => {
  it('后端重启后内存口令丢失 → 必须重新登录', () => {
    expect(
      isReloginRequiredError(
        new Error('The New API password of this account is not available; sign in again'),
      ),
    ).toBe(true)
  })

  it('密码未同步 / New API 侧改过密码 → 同样只能重新登录', () => {
    expect(
      isReloginRequiredError(
        'The New API password of this account is not synchronised yet; sign in again',
      ),
    ).toBe(true)
    expect(
      isReloginRequiredError(
        'New API rejected the stored password; sign in again on this site to adopt the new one',
      ),
    ).toBe(true)
  })

  it('428 的「确认账号密码」文案也能识别（用户取消密码弹窗时）', () => {
    expect(
      isReloginRequiredError(
        'The New API password of this account is not held by this server session; confirm the account password to continue',
      ),
    ).toBe(true)
    expect(
      isReloginRequiredError({
        status: 428,
        message: '当前会话需要确认账号密码后才能继续',
      }),
    ).toBe(true)
  })

  it('网络抖动、同步中、余额不足不能被误判成要重新登录', () => {
    expect(isReloginRequiredError('Failed to fetch')).toBe(false)
    expect(
      isReloginRequiredError('The account relay token is being provisioned; retry shortly'),
    ).toBe(false)
    expect(isReloginRequiredError('余额不足，请充值后再试')).toBe(false)
    expect(isReloginRequiredError(null)).toBe(false)
  })
})

describe('isInsufficientBalanceError', () => {
  it('HTTP 402 一律视为余额不足（后端开流前校验余额的约定）', () => {
    expect(isInsufficientBalanceError({ status: 402, message: 'Payment Required' })).toBe(true)
  })

  it('New API 的 insufficient_user_quota 与常见英文原文都能识别', () => {
    expect(isInsufficientBalanceError('insufficient_user_quota')).toBe(true)
    expect(isInsufficientBalanceError({ message: 'insufficient quota' })).toBe(true)
    expect(
      isInsufficientBalanceError('You exceeded your current quota, please check your plan and billing details.'),
    ).toBe(true)
    expect(isInsufficientBalanceError('insufficient account balance')).toBe(true)
  })

  it('中文文案（后端 402 / 已翻译）都能识别', () => {
    expect(isInsufficientBalanceError('余额不足，请充值后再试')).toBe(true)
    expect(isInsufficientBalanceError('账户额度不足')).toBe(true)
    expect(isInsufficientBalanceError('配额已用尽')).toBe(true)
  })

  it('限流、模型不可用不能被误判成余额不足', () => {
    expect(isInsufficientBalanceError('rate limit exceeded, please retry later')).toBe(false)
    expect(isInsufficientBalanceError('Model gpt-image-2 has not been priced')).toBe(false)
    expect(isInsufficientBalanceError('该模型不可用')).toBe(false)
    expect(isInsufficientBalanceError('')).toBe(false)
    expect(isInsufficientBalanceError(null)).toBe(false)
  })
})

describe('余额不足的统一文案', () => {
  it('对话页不再折叠成「调用失败」，而是给出可操作的原因', () => {
    expect(toUserFacingChatError('insufficient_user_quota')).toBe(INSUFFICIENT_BALANCE_MESSAGE)
    expect(toUserFacingChatError(new Error('余额不足'))).toBe(INSUFFICIENT_BALANCE_MESSAGE)
  })

  it('生图/修图即使外层是 502，余额不足仍优先命中', () => {
    const err = Object.assign(new Error('insufficient_user_quota'), { status: 502 })
    expect(toUserFacingError(err)).toBe(INSUFFICIENT_BALANCE_MESSAGE)
  })

  it('网关原文里的余额不足能被剥壳翻译', () => {
    const raw =
      'Image gateway returned HTTP 400: {"error":{"message":"insufficient_user_quota","code":"insufficient_quota"}}'
    expect(translateBackendError(raw)).toBe(INSUFFICIENT_BALANCE_MESSAGE)
  })
})

describe('toUserFacingError', () => {
  it('英文审核提示（外层 502 JSON）→ 统一审核文案', () => {
    const raw =
      'Image editing gateway returned HTTP 400: {"error":{"message":"We\u2019re so sorry, but the prompt may violate our guardrails around nudity, sexuality, or erotic content. If you think we got it wrong, please retry or edit your prompt.","type":"invalid_request_error","param":"","code":"upstream_text_reply"}}'
    expect(toUserFacingError(raw)).toBe(CONTENT_MODERATION_MESSAGE)
  })

  it('葡语审核提示（智能修图样例）→ 统一审核文案', () => {
    const raw =
      '图片编辑失败：Lamentamos, mas o prompt pode violar as nossas proteções relativas a nudez, sexualidade ou conteúdo erótico. Se considerar que se trata de um erro, tente novamente ou edite o seu prompt.'
    expect(toUserFacingError(raw)).toBe(CONTENT_MODERATION_MESSAGE)
  })

  it('中文审核提示 → 统一审核文案', () => {
    const raw =
      'Image editing gateway returned HTTP 400: {"error":{"message":"非常抱歉，该提示可能违反了关于裸露、色情或情色内容的防护限制。如果你认为此判断有误，请重试或修改提示语。","type":"invalid_request_error","param":"","code":"upstream_text_reply"}}'
    expect(toUserFacingError(raw)).toBe(CONTENT_MODERATION_MESSAGE)
  })

  it('视频中转站审核英文 → 统一审核文案', () => {
    expect(toUserFacingError('The prompt violates the content policy of the video model')).toBe(
      CONTENT_MODERATION_MESSAGE,
    )
    expect(toUserFacingError('Input image flagged by safety moderation system')).toBe(
      CONTENT_MODERATION_MESSAGE,
    )
    expect(
      toUserFacingError(
        'Video task failed: {"status":"failed","fail_reason":"Request rejected due to sensitive content"}',
      ),
    ).toBe(CONTENT_MODERATION_MESSAGE)
  })

  it('upstream_text_reply 只是「没出产物」，不能判成审核', () => {
    // 线上真实形态：提示词完全正常（「画一张咖啡店海报，暖色调…」），上游没出图只回了一段
    // 文本，code 是 upstream_text_reply。早先这个 code 被当成审核信号，用户被引导去改提示词、
    // 换参考图，而真正该做的是换模型或重试。
    const raw =
      'Model gateway returned HTTP 400: {"error":{"message":"The model returned a text response instead of an image.","type":"invalid_request_error","param":"","code":"upstream_text_reply"}}'
    expect(isContentModerationError(raw)).toBe(false)
    expect(toUserFacingError(raw, '生成失败')).toBe('生成失败')
  })

  it('报文里只有 code、没有审核词时同样不判审核', () => {
    expect(isContentModerationError('upstream_text_reply')).toBe(false)
    expect(isContentModerationError('Model gateway returned HTTP 400: upstream_text_reply')).toBe(
      false,
    )
  })

  it('非审核的 502 网关错误 → 系统繁忙', () => {
    const raw =
      'Image editing gateway returned HTTP 400: {"error":{"message":"Upstream connection error","type":"api_error","code":"bad_gateway"}}'
    const err = Object.assign(new Error(raw), { status: 502 })
    expect(toUserFacingError(err)).toBe('系统繁忙，请稍后重试')
  })

  it('503 里的中文业务原因要保留，别被通用文案吞掉', () => {
    // 注册失败时后端会说明「为什么建不了号」（New API 没开启 / 已关闭注册），
    // 这是用户唯一能据以行动的信息；吞成「发生错误，请稍后重试」等于什么都没说。
    const business =
      '本机没有启用 New API，暂时无法注册：本站账号需要在 New API 同时建号，请联系管理员开启后再试'
    const err = Object.assign(new Error(business), { status: 503 })
    expect(toUserFacingError(err, '注册失败')).toBe(business)

    // 反过来：认不出的英文 503 收成「系统繁忙」，不要透出上游原文
    const noise = Object.assign(new Error('New API registration failed; try again shortly'), {
      status: 503,
    })
    expect(toUserFacingError(noise, '注册失败')).toBe('系统繁忙，请稍后重试')
  })

  it('模型未定价 → 统一模型不可用短句', () => {
    const raw =
      'Image gateway returned HTTP 400: {"error":{"message":"Model gpt-image-2-4K has not been priced by the administrator","code":"model_price_error"}}'
    expect(toUserFacingError(raw)).toBe(MODEL_UNAVAILABLE_MESSAGE)
  })

  it('未命中的纯英文 → 用 fallback，不透出原文', () => {
    expect(toUserFacingError('Something went totally wrong upstream')).toBe(SERVER_ERROR_MESSAGE)
    expect(toUserFacingError('Something went totally wrong upstream', '生图失败')).toBe('生图失败')
  })

  it('已翻译的中文文案二次处理保持幂等', () => {
    expect(toUserFacingError(CONTENT_MODERATION_MESSAGE)).toBe(CONTENT_MODERATION_MESSAGE)
    expect(isContentModerationError(CONTENT_MODERATION_MESSAGE)).toBe(true)
    expect(toUserFacingError('余额不足，请充值后再试')).toBe('余额不足，请充值后再试')
  })

  it('额度不足优先展示充值提示，不透出 HTTP/JSON', () => {
    const raw =
      'Video generation request returned HTTP 403: {"code":"insufficient_user_quota","message":"Not enough quota left"}'
    expect(toUserFacingError(raw)).toBe(INSUFFICIENT_BALANCE_MESSAGE)
  })

  it('下载 404 / 无结果 URL → 结果获取失败', () => {
    expect(toUserFacingError('Generated video download returned HTTP 404')).toBe('结果获取失败，请重试')
    expect(
      toUserFacingError('Video task succeeded but the response carried no video URL'),
    ).toBe('结果获取失败，请重试')
  })

  it('业务中文 404（模型版本组）保留原文，不被结果获取失败吞掉', () => {
    const err = Object.assign(new Error('模型版本组不存在'), { status: 404 })
    expect(toUserFacingError(err)).toBe('模型版本组不存在')
  })

  it('内网地址 / 上游 422 → 短中文，不透出技术细节', () => {
    expect(
      toUserFacingError('Generated video URL points at a non-public address: 127.0.0.1'),
    ).toBe('系统繁忙，请稍后重试')
    expect(
      toUserFacingError(
        'Video generation request returned HTTP 422: {"error":{"message":"xAI upstream returned status 422","type":"upstream_error"}}',
      ),
    ).toBe(MODEL_UNAVAILABLE_MESSAGE)
  })

  it('密码未同步 → 引导重新登录', () => {
    expect(
      toUserFacingError(
        'The video request could not be submitted: The New API password of this account is not synchronised yet; sign in again',
      ),
    ).toBe('登录状态未同步，请重新登录后再试')
  })

  it('登录凭证错误 / 密码过短 → 中文提示，不透出英文原文', () => {
    expect(toUserFacingError('Incorrect username or password', '登录失败')).toBe('用户名或密码错误')
    const wrong = Object.assign(new Error('Incorrect username or password'), { status: 401 })
    expect(toUserFacingError(wrong, '登录失败')).toBe('用户名或密码错误')
    expect(
      toUserFacingError('password must be between 8 and 128 characters', '登录失败'),
    ).toBe('密码长度需为 8–128 个字符')
  })

  it('登录页 401 泛化文案不能说成会话失效', () => {
    const emptyBody = Object.assign(new Error('请求失败（HTTP 401）'), { status: 401 })
    expect(toUserFacingError(emptyBody, '登录失败')).toBe('用户名或密码错误')
    const unauthorized = Object.assign(new Error('Unauthorized'), { status: 401 })
    expect(toUserFacingError(unauthorized, '登录失败')).toBe('用户名或密码错误')
  })

  it('业务接口 401 仍提示重新登录', () => {
    const expired = Object.assign(new Error('Access token has expired'), { status: 401 })
    expect(toUserFacingError(expired)).toBe('登录已失效，请重新登录')
  })

  it('业务接口 401 已有中文「请先登录」时保留原文，不误说成会话失效', () => {
    const needLogin = Object.assign(new Error('请先登录后再试'), { status: 401 })
    expect(toUserFacingError(needLogin)).toBe('请先登录后再试')
  })

  it('账号禁用 403 保留后端中文', () => {
    const disabled = Object.assign(new Error('账号已被禁用，请联系客服'), { status: 403 })
    expect(toUserFacingError(disabled)).toBe('账号已被禁用，请联系客服')
  })

  it('未识别的英文原文 → 通用失败文案', () => {
    expect(toUserFacingError('stale before status-path fix')).toBe(SERVER_ERROR_MESSAGE)
  })
})
