import { defineStore } from 'pinia'
import { ref } from 'vue'
import { fetchWithAuth, httpStatusOf } from '@/api/backend'
import { composeImages, retouch, type ChatContentPart, type ChatMessage } from '@/api/smartEditing'
import { createImageTask } from '@/api/imageGeneration'
import { streamChat, type ChatContentPart as ChatMsgContentPart, type ChatMsg } from '@/api/chat'
import { resolveMediaUrl } from '@/utils/mediaUrl'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'

/**
 * 智能修图 · 后台任务
 * ================
 *
 * 为什么需要这个 store：`SmartEditEditorView.vue`（`/smart-editing`）挂在一个没有
 * `keep-alive` 的 `<router-view>` 里，一修图就是「识图分析（流式）+ 出图（几十秒）」两步，
 * 用户在等待时切去看别的页面，组件就被卸载了：
 *
 *   - `sending` / `pendingPhase` / 秒表都挂在组件实例上，随卸载一起消失；
 *   - `runRetouch` 里 `await` 回来的结果 push 进的是**已销毁实例**的 `messages`，
 *     界面上看不到，也不会再触发持久化（unmount 时清了定时器）；
 *   - 再回到页面时 `restoreSession()` 读到的是「发起前」的 localStorage 快照，
 *     于是用户看到的就是「任务凭空消失、图也没了」。
 *
 * 做法与 `stores/imageGeneration.ts` 一致：把「正在跑的那一轮修图」提升为全局单例。
 * 请求本身（`/retouch`、`/compose`、`/images/generations`）不依赖组件，触发后就一直跑到底，
 * 结果写进 `result`；页面重新挂载时消费这份结果，把分析 / 提示词 / 成图补回对话和画布。
 * 结果同时落一份 localStorage，刷新页面也能补回来（URL 都是服务器附件地址，不会失效）。
 *
 * 注意边界：这里只负责「跑任务 + 产出一份结果」，画布摆放（`appendResult`）、
 * 消息气泡、模型目录刷新仍然是页面的事 —— 那些都需要组件实例里的响应式状态。
 */

/** 识图分析用的系统提示词（原样搬自页面，保持提示词口径不变） */
const CHAT_SYSTEM = [
  '你是AI修图助手。用户上传了一张图片并提出修改要求。',
  '请先用一两句话分析修改要点，然后必须另起一行输出：',
  '【生图提示词】+ 一段完整的中文画面描述。',
  '提示词要求：保留原图的主体、构图与风格特征，把用户的修改要求融合进去，',
  '形成可供文生图模型重新绘制整张图的完整描述（不要只写修改点）。',
  '除这两部分外不要输出其他内容。',
].join('\n')

/** 清晰度档位 → 文生图尺寸（与页面、图片生成保持一致） */
const DPI_SIZES: Record<string, string> = {
  '1k': '1024x1024',
  '2k': '2048x2048',
  '4k': '4096x4096',
}

/** 未消费结果的暂存键：页面不在场时先落盘，回来再取 */
const LS_KEY_RESULT = 'se:task:result:v1'

export interface SmartEditTaskImage {
  url: string
  attachmentId?: number
}

export interface SmartEditTaskInput {
  /** 当前账号标识（游客为 anon），用于避免换账号后看到别人的结果 */
  ownerId: string
  /** 本轮对话快照，含刚追加的那条 user 消息 */
  messages: ChatMessage[]
  /** 本轮用户要求（已 trim） */
  prompt: string
  /** 已换成服务器地址的输入图；为空则退回文生图 */
  images: SmartEditTaskImage[]
  /** 图像模型 key（目录 key，不是上游路由名） */
  model: string
  /** 清晰度档位，如 1k/2k/4k */
  size: string
  /** 识图模型 key，空则跳过分析直接出图 */
  chatModel: string
  /** 文生图兜底模型 key（无输入图时使用） */
  textModelKey?: string
  /** 发起时选中的画布图层，结果回来后摆到它旁边 */
  sourceImageId?: string
}

export interface SmartEditTaskResult {
  id: string
  ownerId: string
  /** 已剥离【生图提示词】段、且不与用户原文重复的分析文字 */
  analysis: string
  /** 实际用于出图的提示词 */
  prompt: string
  urls: string[]
  error: string
  errorStatus: number | null
  /** true = 整轮失败（不追加任何卡片，只在对话区提示）；false = 出图失败但保留提示词卡片 */
  fatal: boolean
  /** 识图模型已失效，页面需要清空并重新拉目录 */
  chatModelInvalid: boolean
  sourceImageId?: string
  finishedAt: number
}

function isPlatformAttachmentUrl(url: string) {
  return /\/api\/v1\/files\/\d+\/content/i.test(url)
}

function isServerImageUrl(url: string) {
  return /^https?:\/\//i.test(url) || isPlatformAttachmentUrl(url)
}

function attachmentIdFromUrl(url: string): number | undefined {
  const raw = url.match(/\/files\/(\d+)\/content/i)?.[1]
  if (!raw) return undefined
  const id = Number(raw)
  return Number.isSafeInteger(id) && id > 0 ? id : undefined
}

function messageText(item: ChatMessage) {
  if (typeof item.content === 'string') return item.content
  return item.content
    .filter((part) => part.type === 'text')
    .map((part) => part.text || '')
    .join('\n')
}

/**
 * 历史消息里可能残留 `blob:` / `data:` 地址（旧版本写进过记录，或加载旧项目时带回），
 * 后端下载参考图只接受 http(s) 与平台附件地址，这里先剔掉，避免整轮请求被判非法。
 */
function sanitizeUserContent(item: ChatMessage): string | ChatContentPart[] {
  if (typeof item.content === 'string') return item.content
  const parts: ChatContentPart[] = []
  for (const part of item.content) {
    if (part.type === 'text' && part.text) {
      parts.push({ type: 'text', text: part.text })
      continue
    }
    const url = part.type === 'image_url' ? part.image_url?.url : ''
    if (url && isServerImageUrl(url)) {
      parts.push({ type: 'image_url', image_url: { url } })
    }
  }
  if (parts.length === 1 && parts[0]!.type === 'text') return parts[0]!.text!
  return parts
}

/** 发给 `/retouch` 的对话历史：助手消息只回传文字，避免把上一轮成图当成新的编辑源 */
function retouchPayloadOf(messages: ChatMessage[]) {
  return messages
    .filter((item) => item.role === 'user' || item.role === 'assistant')
    .map((item) => ({
      role: item.role as 'user' | 'assistant',
      content: item.role === 'assistant' ? messageText(item) : sanitizeUserContent(item),
      timestamp: item.timestamp,
    }))
}

/** 后端 content 目前就是回显用户提示词，这种重复文案不展示 */
function isPromptEcho(content: string, prompt: string) {
  const echoed = content.trim()
  const source = prompt.trim()
  if (!echoed) return true
  if (!source) return false
  return echoed === source || echoed.includes(source) || source.includes(echoed)
}

function failText(action: string, error: unknown) {
  let detail = toUserFacingError(error, '请稍后重试')
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`
  return `${action}失败：${detail}`
}

function extractErrorMessage(raw: string): string {
  if (!raw) return raw
  // 兜底必须是业务名，不能是 raw 本身：后者等于「识别不了就把原文吐给用户」，
  // 与这个函数「不暴露原始 JSON / 外文」的约定正好相反。
  let detail = toUserMessage(raw, 'generate')
  if (detail.length > 300) detail = `${detail.slice(0, 300)}…`
  return detail
}

/** 结果图层要拿二进制交给 `/compose`，平台附件需要带鉴权头 */
async function readImageBlob(url: string): Promise<Blob> {
  const res =
    url.startsWith('/') || isPlatformAttachmentUrl(url)
      ? await fetchWithAuth(url)
      : await fetch(url)
  if (!res.ok) throw new Error(`图片读取失败（HTTP ${res.status}）`)
  return res.blob()
}

export const useSmartEditTaskStore = defineStore('smartEditTask', () => {
  /** 是否有任务在跑（页面卸载也在跑，所以不能放组件里） */
  const busy = ref(false)
  /** 当前阶段：analyze = 识图分析；generate = 正在出图 */
  const phase = ref<'analyze' | 'generate'>('analyze')
  /** 任务开始时间戳，页面用它续算「已等待 N 秒」 */
  const startedAt = ref(0)
  /** 未消费的结果，页面挂载/任务完成时取走 */
  const result = ref<SmartEditTaskResult | null>(null)
  let currentId = ''

  function persistResult(value: SmartEditTaskResult) {
    try {
      localStorage.setItem(LS_KEY_RESULT, JSON.stringify(value))
    } catch {
      /* 存储满 / 隐私模式：结果还在内存里，页面在场时仍能消费 */
    }
  }

  function restore(ownerId: string): boolean {
    if (result.value) {
      if (result.value.ownerId === ownerId) return true
      clear()
      return false
    }
    try {
      const raw = localStorage.getItem(LS_KEY_RESULT)
      if (!raw) return false
      const parsed = JSON.parse(raw) as SmartEditTaskResult
      if (!parsed || typeof parsed.id !== 'string') {
        localStorage.removeItem(LS_KEY_RESULT)
        return false
      }
      // 换账号后不展示上一个账号的成图；单槽结果不能安全地跨账号保留。
      if (parsed.ownerId !== ownerId) {
        localStorage.removeItem(LS_KEY_RESULT)
        return false
      }
      result.value = parsed
      return true
    } catch {
      localStorage.removeItem(LS_KEY_RESULT)
      return false
    }
  }

  /** Drop the in-memory result and invalidate any in-flight task after logout/account switch. */
  function clear() {
    currentId = ''
    busy.value = false
    result.value = null
    try {
      localStorage.removeItem(LS_KEY_RESULT)
    } catch {
      /* 忽略 */
    }
  }

  /** 取走结果（只消费一次），页面据此补对话卡片与画布图层 */
  function consume(): SmartEditTaskResult | null {
    const value = result.value
    result.value = null
    try {
      localStorage.removeItem(LS_KEY_RESULT)
    } catch {
      /* 忽略 */
    }
    return value
  }

  function finish(value: SmartEditTaskResult) {
    // 同一时间只允许一轮任务；被更新的任务顶掉时丢弃旧结果
    if (currentId !== value.id) return
    busy.value = false
    result.value = value
    persistResult(value)
  }

  /**
   * 启动一轮修图。返回 false 表示上一轮还在跑。
   *
   * 刻意不返回 Promise：调用方（页面）可能在任务结束前就被卸载，等待它的 Promise
   * 没有意义，还会让 `await` 之后的代码落到已销毁的实例上。任务进度一律通过
   * `busy` / `phase` / `result` 观察。
   */
  function start(input: SmartEditTaskInput): boolean {
    if (busy.value) return false
    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    currentId = id
    result.value = null
    try {
      localStorage.removeItem(LS_KEY_RESULT)
    } catch {
      /* 忽略 */
    }
    busy.value = true
    phase.value = 'analyze'
    startedAt.value = Date.now()
    // 拷贝一份入参：页面可能在任务结束前就卸载/改写这些响应式数组，
    // 后台请求必须只依赖发起那一刻的快照。
    void execute({ ...input, images: [...input.images], messages: [...input.messages] }, id)
    return true
  }

  async function execute(input: SmartEditTaskInput, id: string) {
    let analysis = ''
    let genPrompt = ''
    let urls: string[] = []
    let error = ''
    let errorStatus: number | null = null
    let fatal = false
    let chatModelInvalid = false

    try {
      const images = input.images.filter((item) => item.url)
      const useVision = Boolean(input.chatModel) && images.length > 0

      if (useVision) {
        const attachmentIds = images
          .map((item) => item.attachmentId ?? attachmentIdFromUrl(item.url))
          .filter((value): value is number => typeof value === 'number' && value > 0)
        const userContent: ChatMsgContentPart[] = [
          {
            type: 'text',
            text: `修改要求：${input.prompt}\n请按系统要求输出分析与【生图提示词】。`,
          },
        ]
        images.forEach((item) =>
          userContent.push({
            type: 'image_url',
            image_url: { url: resolveMediaUrl(item.url) },
          }),
        )
        const analyzeUser: ChatMsg = {
          role: 'user',
          content: userContent,
          ...(attachmentIds.length ? { attachmentIds } : {}),
        }
        try {
          await streamChat({
            model: input.chatModel,
            messages: [{ role: 'system', content: CHAT_SYSTEM }, analyzeUser],
            onDelta: (text) => {
              analysis += text
            },
          })
        } catch (err) {
          // 识图失败不再自动发第二次模型请求，直接用用户原文出图
          analysis = ''
          const status = httpStatusOf(err)
          if (status === 400 || status === 404) chatModelInvalid = true
        }
      }

      const matched = analysis.match(/【生图提示词】\s*([\s\S]+)/)
      genPrompt = (matched?.[1] ?? analysis).trim().slice(0, 900) || input.prompt

      if (currentId === id) phase.value = 'generate'

      if (images.length === 1) {
        try {
          const edited = await retouch({
            messages: retouchPayloadOf(input.messages),
            // 传目录里的 modelKey：后端只用它查本地目录，再自己换成上游路由名
            model: input.model,
            size: input.size || undefined,
          })
          urls = edited.images.map((item) => item.url).filter(Boolean)
          if (!urls.length) error = '图片编辑未返回结果，请稍后重试'
        } catch (err) {
          error = failText('图片编辑', err)
          errorStatus = httpStatusOf(err)
        }
      } else if (images.length > 1) {
        try {
          const blobs = await Promise.all(images.map((item) => readImageBlob(item.url)))
          urls = [
            await composeImages({
              images: blobs,
              prompt: genPrompt,
              model: input.model,
              size: DPI_SIZES[input.size.trim().toLowerCase()] ?? '1024x1024',
            }),
          ]
        } catch (err) {
          error = failText('多图编辑', err)
          errorStatus = httpStatusOf(err)
        }
      } else {
        if (!input.textModelKey) throw new Error('暂无可用模型，请刷新模型目录后重试')
        const task = await createImageTask({
          prompt: genPrompt,
          model: input.model,
          size: DPI_SIZES[input.size.trim().toLowerCase()] ?? '1024x1024',
          count: 1,
        })
        urls = task.images.map((item) => item.url).filter(Boolean)
        if (task.status === 'failed' || !urls.length) {
          error = extractErrorMessage(task.errorMessage || '生图失败，请稍后重试')
          errorStatus = task.errorStatus ?? null
        }
      }
    } catch (err) {
      // 走到这里说明整轮没法继续（没有模型、请求参数非法等），不追加任何卡片
      fatal = true
      error = failText('修图对话', err)
      errorStatus = httpStatusOf(err)
    }

    const analysisText = analysis.replace(/【生图提示词】[\s\S]*/, '').trim()
    finish({
      id,
      ownerId: input.ownerId,
      analysis: isPromptEcho(analysisText, input.prompt) ? '' : analysisText,
      prompt: genPrompt,
      urls,
      error,
      errorStatus,
      fatal,
      chatModelInvalid,
      sourceImageId: input.sourceImageId,
      finishedAt: Date.now(),
    })
  }

  return { busy, phase, startedAt, result, start, restore, clear, consume }
})
