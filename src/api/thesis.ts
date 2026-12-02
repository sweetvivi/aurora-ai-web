/**
 * 论文助手接口层
 * ==============
 *
 * 对接后端 `com.hub.backend.modules.thesis`（契约见 backend/docs/thesis-api.md）。
 *
 * 这一层不自己拼 fetch：统一走 `backend.ts` 的 `requestJson`，因此
 * Bearer 令牌、401 跳登录、Java 裸 DTO 的解析都与站点其它页面完全一致。
 */

import { API_PREFIX, ApiError, errorCodeOf, errorMessageOf, getToken, requestJson } from './backend'
import { INSUFFICIENT_BALANCE_MESSAGE } from '@/utils/backendError'
import { notifyIfInsufficientBalance } from '@/utils/balanceNotice'

/**
 * 发流用的 fetch：只把浏览器的英文网络错误换成中文。
 *
 * <p>SSE 不能走 `requestJson`（它要读完整个响应体），所以这里单独包一层。
 * 中断（用户关掉进度弹窗）原样抛出，不能被当成网络故障 —— 调用方靠 `AbortError`
 * 判断「是用户取消」，换成中文错误会让它以为生成失败了。</p>
 */
async function fetchOrChineseError(input: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(input, init)
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error
    }
    throw new Error('网络连接失败，请检查网络后重试')
  }
}

/** 学历层次：8 档，字符串直接是展示名 */
export interface EducationOption {
  label: string
  tier: string
  defaultDepth: number
  defaultWords: number
}

export interface OutlineDepthOption {
  value: 2 | 3
  label: string
  description: string
}

export interface PaperTypeOption {
  label: string
  shortLabel: string
  description: string
  tier: string
  /**
   * 关键字提示：这类文本包含哪些主要部分，同时说明生成结果的样式。
   * 后端可能因版本差异不返回，前端做了兜底。
   */
  keywords?: string[]
}

export interface DisciplineOption {
  name: string
  majors: string[]
}

export interface WordOption {
  value: number
  label: string
  hint: string
}

/** 可选的对话模型；空数组表示服务端没配上游 key，只能用模板 */
/** 可选模型；与站点 `/models/families` 同一套分组与能力标记 */
export interface ThesisModelOption {
  key: string
  label: string
  company: string
  /** 家族 key，用于按厂商分组 */
  familyKey: string
  /** 家族展示名 */
  familyLabel: string
  /** chat / image … */
  capability: string
  /** 是否支持推理链 */
  thinking: boolean
  description: string
  /** 「思考」「视觉」「工具」「免费」这类标签，来自后端真实能力字段 */
  tags: string[]
  /** 是否为该家族的默认变体 */
  isDefault: boolean
}

export interface ThesisCatalog {
  educations: EducationOption[]
  outlineDepths: OutlineDepthOption[]
  paperTypes: PaperTypeOption[]
  disciplines: DisciplineOption[]
  wordOptions: WordOption[]
  /** 服务端能否真的调到模型 */
  modelEnabled: boolean
  models: ThesisModelOption[]
}

export interface ThesisOutlineNode {
  id: string
  title: string
  level: 1 | 2 | 3
  children: ThesisOutlineNode[]
}

export interface OutlinePayload {
  topic: string
  educationLevel: string
  paperType: string
  outlineDepth: 2 | 3
  discipline: string
  major: string
  targetWords: number
  referenceEnabled: boolean
  attachmentsEnabled: boolean
  dataModelEnabled: boolean
  /** 是否用真实模型生成；服务端没配 key 时即使传 true 也会回落模板 */
  useModel: boolean
  /** 模型 key，useModel 时生效 */
  model: string
}

/** 生成结果：mode 告诉客户端标题到底来自模型还是模板 */
export interface ThesisOutlineResult {
  outline: ThesisOutlineNode[]
  mode: 'MODEL' | 'TEMPLATE'
  model: string | null
}

export interface ThesisDocument extends Omit<OutlinePayload, 'useModel' | 'model'> {
  id: number
  tier: string
  status: 'OUTLINE' | 'GENERATING' | 'COMPLETED'
  outlineVersion: number
  nodeCount: number
  estimatedWords: number
  /** 是否已保存过全文，决定「查看全文」能不能点 */
  hasFullText: boolean
  fullTextWordCount: number
  fullTextGeneratedAt: string | null
  outline: ThesisOutlineNode[]
  createdAt: string
  updatedAt: string
}

export interface ThesisDocumentSummary {
  id: number
  topic: string
  educationLevel: string
  paperType: string | null
  outlineDepth: number
  disciplineMajor: string
  targetWords: number
  status: string
  outlineVersion: number
  /** 是否已保存过全文 */
  hasFullText: boolean
  fullTextWordCount: number
  /** 全文生成时间；早于 updatedAt 说明大纲在那之后又被改过 */
  fullTextGeneratedAt: string | null
  updatedAt: string
}

export interface TopicOptimizeResult {
  original: string
  optimized: string
  reason: string
}

export interface PageResponse<T> {
  items: T[]
  total: number
  page: number
  size: number
}

/* -------------------------------- 接口 -------------------------------- */

/** 表单选项：公开接口，游客也能取，用于首屏渲染学历 / 大纲 / 字数 */
export function fetchThesisCatalog(): Promise<ThesisCatalog> {
  return requestJson<ThesisCatalog>('/thesis/catalog', { auth: false })
}

/** AI 优化题目：规则改写，返回结果与一句改动说明 */
export function optimizeThesisTopic(topic: string, major: string): Promise<TopicOptimizeResult> {
  return requestJson<TopicOptimizeResult>('/thesis/outlines/optimize', {
    method: 'POST',
    body: JSON.stringify({ topic, major }),
  })
}

/** 生成大纲：不落库，可无限次调用；游客可用（模型模式需要登录） */
export function generateThesisOutline(payload: OutlinePayload): Promise<ThesisOutlineResult> {
  return requestJson<ThesisOutlineResult>('/thesis/outlines', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

/** 保存为稿件：需要登录 */
export function createThesisDocument(payload: OutlinePayload): Promise<ThesisDocument> {
  return requestJson<ThesisDocument>('/thesis/documents', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export function listThesisDocuments(
  page = 0,
  size = 20,
  keyword = '',
): Promise<PageResponse<ThesisDocumentSummary>> {
  const query = new URLSearchParams({ page: String(page), size: String(size) })
  if (keyword.trim()) query.set('keyword', keyword.trim())
  return requestJson<PageResponse<ThesisDocumentSummary>>(`/thesis/documents?${query}`)
}

export function getThesisDocument(id: number): Promise<ThesisDocument> {
  return requestJson<ThesisDocument>(`/thesis/documents/${id}`)
}

/**
 * 读取稿件里已保存的全文。
 *
 * 生成全文时带了 `documentId`，服务端就会把整份结果存回稿件；这里取回来重新打开阅读器。
 * 稿件只有大纲时返回 404，界面据此提示「先打开大纲再生成全文」。
 */
export function getThesisFullText(id: number): Promise<FullTextResult> {
  return requestJson<FullTextResult>(`/thesis/documents/${id}/full-text`)
}

/** 整树覆盖保存：改名 / 加小节 / 删节点都由前端改好树后一次提交 */
export function saveThesisOutline(
  id: number,
  outline: ThesisOutlineNode[],
  extra?: { topic?: string; targetWords?: number },
): Promise<ThesisDocument> {
  return requestJson<ThesisDocument>(`/thesis/documents/${id}/outline`, {
    method: 'PUT',
    body: JSON.stringify({ outline, ...extra }),
  })
}

export function deleteThesisDocument(id: number): Promise<void> {
  return requestJson<void>(`/thesis/documents/${id}`, { method: 'DELETE' })
}

/* ------------------------------- 全文生成 ------------------------------- */

/** 一节的正文；references 为服务端核验过的文献，正文里的 [n] 与之对应 */
export interface FullTextSection {
  title: string
  level: number
  content: string
}

export interface FullTextReference {
  index: number
  citation: string
  title: string
  doi: string
}

export interface FullTextResult {
  topic: string
  model: string
  sections: FullTextSection[]
  references: FullTextReference[]
  /** 文献来源与筛选口径，界面需如实展示，不能写成「知网」 */
  referenceSource: string
  /** 正文字数（不含附录、参考文献与致谢） */
  wordCount: number
  /** 用户填写的目标字数；服务端保证 wordCount 不超过它的 110% */
  targetWords: number
  totalTokens: number
  /**
   * 中英文摘要与关键词。
   *
   * 后端契约是「空字符串表示未生成」，但**旧稿件反序列化后可能拿到 null**
   * （摘要字段是后加的，库里存的 JSON 里根本没有这些键）。所以类型上允许 null，
   * 读取时一律走下面的 `abstractOf()` 归一，避免 `.split()` 直接抛错白屏。
   */
  abstractZh: string | null
  keywordsZh: string | null
  abstractEn: string | null
  keywordsEn: string | null
}

/** 摘要四项归一成非空字符串（null 视为未生成）。 */
export function abstractOf(result: FullTextResult | null): {
  zh: string
  keywordsZh: string
  en: string
  keywordsEn: string
} {
  return {
    zh: result?.abstractZh ?? '',
    keywordsZh: result?.keywordsZh ?? '',
    en: result?.abstractEn ?? '',
    keywordsEn: result?.keywordsEn ?? '',
  }
}

/** 摘要四项是否齐全（用来决定阅读器里显示「生成摘要」还是「重新生成」） */
export function hasAbstract(result: FullTextResult | null): boolean {
  const abstract = abstractOf(result)
  return Boolean(abstract.zh.trim() || abstract.en.trim())
}

export interface FullTextPayload {
  documentId?: number | null
  topic: string
  educationLevel: string
  paperType: string
  discipline: string
  major: string
  outlineDepth: 2 | 3
  targetWords: number
  referenceEnabled: boolean
  attachmentsEnabled: boolean
  dataModelEnabled: boolean
  material?: string
  /**
   * 上传的参考资料附件 ID（来自 `POST /api/v1/files`）。
   * 服务端会抽取正文拼进章节提示词；这是附件在论文模块里的唯一用途（不再外发 PPT）。
   */
  materialFileIds?: number[]
  outline: ThesisOutlineNode[]
  model?: string
}

export interface FullTextProgress {
  index: number
  total: number
  title: string
}

/**
 * 收尾阶段的进度标题，与服务端 `ThesisFullTextGenerator.FINAL_POLISHING_TITLE` 一致。
 *
 * 章节全部写完后，服务端要把超配的章节收回目标字数，这一步还会再调几次模型。
 * 它不产生新的章节，所以单独用一条标题告诉用户「还在跑」；进度条此时已满，
 * 前端据此不在按章公式上倒退一格。
 */
export const FINAL_POLISHING_TITLE = '最终整合中'

/**
 * 生成全文，逐章接收进度。
 *
 * 用 fetch + ReadableStream 而不是 EventSource：EventSource 只支持 GET，
 * 而这里要把整份表单和大纲 POST 过去。SSE 的解析按行处理 `event:` / `data:` 两行一组，
 * 与服务端 `SseEmitter` 的输出格式一一对应。
 *
 * @param onProgress 每章开始前回调一次
 * @param signal     用于取消；用户关掉弹窗时应中止请求，否则后端会继续烧 token
 */
export async function generateFullTextStream(
  payload: FullTextPayload,
  onProgress: (progress: FullTextProgress) => void,
  signal?: AbortSignal,
): Promise<FullTextResult> {
  const token = getToken()
  const res = await fetchOrChineseError(`${API_PREFIX}/thesis/full-text/stream`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(payload),
    signal,
  })

  if (!res.ok) {
    const text = await res.text().catch(() => '')
    const body = text ? safeJson(text) : null
    const message = errorMessageOf(body, `生成失败（HTTP ${res.status}）`)
    const error = new ApiError(message, res.status, null, errorCodeOf(body))
    // 余额不足由后端在开流前校验（402）。这类错误必须原样告诉用户「去充值」，
    // 不能被页面的「生成失败，请稍后重试」盖掉。
    if (notifyIfInsufficientBalance(error)) {
      error.message = INSUFFICIENT_BALANCE_MESSAGE
    }
    throw error
  }
  if (!res.body) throw new Error('当前环境不支持流式响应')

  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let result: FullTextResult | null = null
  let failure: string | null = null

  /** 流是否自然读完：只有抛错时流才没读尽，需要 cancel 释放连接 */
  let streamEnded = false

  // SSE 帧以空行分隔；chunk 边界可能把一帧切成两半，所以只在完整的空行处消费。
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let boundary = buffer.indexOf('\n\n')
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary)
        buffer = buffer.slice(boundary + 2)

        let event = 'message'
        const dataLines: string[] = []
        for (const line of frame.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim()
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim())
        }
        const raw = dataLines.join('\n')
        if (raw) {
          const parsed = safeJson(raw)
          if (event === 'progress' && parsed) onProgress(parsed as FullTextProgress)
          else if (event === 'result' && parsed) result = parsed as FullTextResult
          else if (event === 'error') {
            failure = (parsed as { message?: string })?.message || '生成失败'
          }
        }
        boundary = buffer.indexOf('\n\n')
      }
    }
    streamEnded = true
  } finally {
    if (!streamEnded) {
      // onProgress 抛错等提前退出路径：显式 cancel 释放 body 与底层连接
      void reader.cancel().catch(() => undefined)
    }
  }

  if (failure) {
    // 流内 error 帧同样可能是余额不足（开流后才校验的后端），一并归一。
    throw new Error(
      notifyIfInsufficientBalance(failure) ? INSUFFICIENT_BALANCE_MESSAGE : failure,
    )
  }
  if (!result) throw new Error('生成中断，未收到完整结果')
  return result
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/* ------------------------------- 摘要补生成 ------------------------------- */

/**
 * 为已生成的全文补写中英文摘要。
 *
 * 两种场景：功能上线前的旧稿件、以及摘要那次调用失败的稿件。两种情况都不该让用户
 * 重新花钱生成整篇 —— 正文就在服务端库里，只重跑最后那一步。
 *
 * 会顺带刷新稿件里存的全文，所以返回的就是补好摘要的完整结果。
 * 计费与全文生成同一口径（余额不足抛 402），因此这里也要做「去充值」归一。
 */
export async function regenerateThesisAbstract(
  documentId: number,
  model?: string,
): Promise<FullTextResult> {
  try {
    return await requestJson<FullTextResult>(`/thesis/documents/${documentId}/abstract`, {
      method: 'POST',
      body: JSON.stringify({ model: model || undefined }),
    })
  } catch (error) {
    // 摘要调不通时，把「余额不足」原样抛出去，别让页面上的通用文案盖掉充值指引
    const message = errorMessageOf(error, '生成摘要失败，请稍后重试')
    if (notifyIfInsufficientBalance({ message })) {
      throw new Error(INSUFFICIENT_BALANCE_MESSAGE)
    }
    throw new Error(message)
  }
}

/* --------------------------- 复用后端既有接口 --------------------------- */

/**
 * 上传参考资料（`POST /api/v1/files`，站点文件模块）。
 *
 * 论文页的「资料输入」原来只在前端保留文件名做预览，什么都没真的传上去。
 * 这里接真实接口，拿到 `fileId` 后随全文请求的 `materialFileIds` 一起提交，
 * 由后端抽取正文作为章节写作上下文（PPT 生成已从论文模块移除）。
 *
 * 后端白名单只有 png/jpg/webp/pdf/txt/md/csv 这些，**没有 docx/doc**：Word 稿要先另存为 PDF。
 * 这条限制在界面上写清楚，不让用户传完才发现被拒。
 */
export interface UploadedFileRef {
  id: number
  originalName: string
  mimeType: string
  extension: string
  sizeBytes: number
  status: string
  url: string
}

/**
 * 各 Office 扩展名对应的规范 MIME。
 *
 * 浏览器给的 `File.type` 可靠性因系统和浏览器而异：`.docx` 常被标成
 * `application/octet-stream`（Windows 未装 Office 时尤其如此），而后端会以
 * 「Unsupported content type: 'application/octet-stream'」直接 400 拒绝。
 * 这里按扩展名兜底纠正，避免用户选对格式却传不上去。
 */
const OFFICE_MIME: Record<string, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
}

export async function uploadThesisMaterial(file: File): Promise<UploadedFileRef> {
  const ext = (file.name.split('.').pop() || '').toLowerCase()
  const typed = OFFICE_MIME[ext]
  // 只有当浏览器给的类型不可用（空 / octet-stream）时才纠正，不覆盖浏览器已有的准确判断
  const needsFix = typed && (!file.type || file.type === 'application/octet-stream')
  const payload = needsFix ? new File([file], file.name, { type: typed }) : file

  const form = new FormData()
  form.append('file', payload)
  return requestJson<UploadedFileRef>('/files', { method: 'POST', body: form })
}
