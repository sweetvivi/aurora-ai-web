/**
 * 电商工具接口层
 * ==============
 *
 * 工作台的生成链路只有一条：先把表单参数交给对话模型润色提示词，再以工具调用落到后端
 * 多图合成接口。
 *
 *   POST /api/v1/commerce/tools/{toolKey}/compose/stream
 *        multipart：images（1-4 张，重复字段）+ prompt + 可选 size
 *        SSE：message.delta / tool.call / tool.result / message.completed
 */
import { clearToken } from './auth'
import { INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance } from '@/utils/balanceNotice'
import {
  API_PREFIX,
  ApiError,
  errorCodeOf,
  errorMessageOf,
  fetchWithAuth,
  redirectToLogin,
  requestJson,
  SSE_ACCEPT,
} from './backend'

export interface CommerceHistoryResponse {
  id: number | string
  toolKey: string
  toolLabel: string
  prompt?: string | null
  url: string
  createdAt: string
}

interface CommerceHistoryPage {
  items?: CommerceHistoryResponse[]
  total?: number
  page?: number
  size?: number
}

export async function fetchCommerceHistory(page = 0, size = 20): Promise<CommerceHistoryPage> {
  return requestJson<CommerceHistoryPage>(`/commerce/history?page=${page}&size=${size}`)
}

export async function deleteCommerceHistory(id: string | number): Promise<void> {
  await requestJson<void>(`/commerce/history/${encodeURIComponent(String(id))}`, {
    method: 'DELETE',
  })
}

export async function clearCommerceHistory(): Promise<void> {
  await requestJson<void>('/commerce/history', { method: 'DELETE' })
}

/* ==========================================================================
 * 对话式生成（SSE）
 * ========================================================================== */

export interface ComposeToolCall {
  id: string
  name: string
}

export interface ComposeToolResult {
  id: string
  success: boolean
  /** 受保护地址，展示前需换成 blob */
  images: string[]
  /** 失败原因，成功时为空串 */
  error: string
}

export interface StreamComposeOptions {
  /** 工具的 `value`，即后端 commerce_tools.tool_key */
  toolKey: string
  files: File[]
  prompt: string
  /** 用户可选的额外成片要求，与工具基准提示词分开传递 */
  extra?: string
  size?: string
  /** 表单选项快照，后端写进系统提示词让模型知道用户勾了什么 */
  params?: { label: string; value: string }[]
  signal?: AbortSignal
  /** 模型在出图前后的说明文字 */
  onDelta?: (text: string) => void
  onToolCall?: (call: ComposeToolCall) => void
  onToolResult?: (result: ComposeToolResult) => void
}

export interface StreamComposeResult {
  /** 生成的图片地址，按产生顺序 */
  images: string[]
  /** 模型说明的完整文本 */
  content: string
}

/**
 * 对话式生成：先把表单参数交给模型润色提示词，再以工具调用出图。
 *
 * 事件与智能体对话一致（message.delta / tool.call / tool.result / message.completed），
 * 所以前端可以复用同一套「工具卡片」渲染。
 */
export async function streamComposeTool(opts: StreamComposeOptions): Promise<StreamComposeResult> {
  if (!opts.files.length) throw new Error('请先上传参考图片')
  if (opts.files.length > 4) throw new Error('最多支持 4 张参考图片')

  const form = new FormData()
  for (const file of opts.files) form.append('images', file)
  form.append('prompt', opts.prompt)
  if (opts.extra?.trim()) form.append('extra', opts.extra.trim())
  if (opts.size) form.append('size', opts.size)
  if (opts.params?.length) form.append('params', JSON.stringify(opts.params))

  const response = await fetchWithAuth(
    `${API_PREFIX}/commerce/tools/${encodeURIComponent(opts.toolKey)}/compose/stream`,
    {
      method: 'POST',
      // 不手动设置 Content-Type，交给浏览器生成 multipart boundary
      // Accept 必须带上 application/json：否则 401/403 的 JSON 错误体协商失败会被兜成 500
      headers: { Accept: SSE_ACCEPT },
      body: form,
      signal: opts.signal,
    },
  )

  // 令牌过期会走到这里（旧写法只能拿到一个空的 500，用户看到的是「生成失败」）
  if (response.status === 401) {
    clearToken()
    redirectToLogin()
    throw new ApiError('登录已失效，请重新登录', 401, null, 'AUTH_EXPIRED')
  }

  if (!response.ok) {
    const text = await response.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = text
    }
    const message = errorMessageOf(body, `生成失败（HTTP ${response.status}）`)
    const error = new ApiError(message, response.status, null, errorCodeOf(body))
    // 余额不足：统一弹「去充值」，并让页面拿到可读的原因。
    if (notifyIfInsufficientBalance(error)) {
      error.message = INSUFFICIENT_BALANCE_MESSAGE
    }
    throw error
  }
  if (!response.body) throw new Error('浏览器不支持流式响应')

  const images: string[] = []
  let content = ''
  let toolError = ''
  let eventName = ''
  let buffer = ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')

  /** 流是否自然读完：只有抛错时流才没读尽，需要 cancel 释放连接 */
  let streamEnded = false

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() || ''

      for (const raw of lines) {
        const line = raw.trim()
        if (!line) {
          eventName = ''
          continue
        }
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
          continue
        }
        if (!line.startsWith('data:')) continue
        const dataText = line.slice(5).trim()
        if (!dataText) continue

        let payload: Record<string, unknown>
        try {
          payload = JSON.parse(dataText) as Record<string, unknown>
        } catch {
          continue
        }

        if (eventName === 'message.delta') {
          if (typeof payload.content === 'string' && payload.content) {
            content += payload.content
            opts.onDelta?.(payload.content)
          }
          continue
        }
        if (eventName === 'tool.call') {
          if (typeof payload.id === 'string') {
            opts.onToolCall?.({
              id: payload.id,
              name: typeof payload.name === 'string' ? payload.name : 'compose_image',
            })
          }
          continue
        }
        if (eventName === 'tool.result') {
          const found = toolResultImages(payload.meta)
          if (found.length) images.push(...found)
          const hasImage = found.length > 0
          const success = payload.success === true && hasImage
          const error =
            payload.success === true
              ? hasImage
                ? ''
                : '服务端报告生成成功，但没有返回可展示的图片地址。请检查前后端版本和 SSE 返回结构。'
              : typeof payload.content === 'string' && payload.content
                ? payload.content
                : '图片生成工具执行失败'
          if (!success) toolError = error
          if (typeof payload.id === 'string') {
            opts.onToolResult?.({
              id: payload.id,
              success,
              images: found,
              error,
            })
          }
          continue
        }
        if (eventName === 'message.failed') {
          const failedMessage =
            typeof payload.message === 'string' && payload.message ? payload.message : '生成失败'
          throw new Error(
            notifyIfInsufficientBalance(failedMessage)
              ? INSUFFICIENT_BALANCE_MESSAGE
              : failedMessage,
          )
        }
      }
    }
    streamEnded = true
  } finally {
    if (!streamEnded) {
      // message.failed 抛错与回调抛错都走这里：显式 cancel 释放 body 与底层连接
      void reader.cancel().catch(() => undefined)
    }
  }

  if (!images.length) {
    const reason = toolError || '生成流结束，但没有收到图片结果。请检查后端模型配置或服务日志。'
    throw new Error(notifyIfInsufficientBalance(reason) ? INSUFFICIENT_BALANCE_MESSAGE : reason)
  }
  return { images, content }
}

/** 从 tool.result 的 meta 里取图片地址；meta 是开放结构，异常时按空处理 */
function toolResultImages(meta: unknown): string[] {
  if (!meta || typeof meta !== 'object') return []
  const raw = (meta as { images?: unknown }).images
  if (!Array.isArray(raw)) return []
  const urls: string[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const url = (item as { url?: unknown }).url
    if (typeof url === 'string' && url) urls.push(url)
  }
  return urls
}
