<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Loader2, ShieldCheck, Sparkles, Wallet, Wand2, Zap } from 'lucide-vue-next'

import ThesisForm from './components/ThesisForm.vue'
import ThesisSteps from './components/ThesisSteps.vue'
import ThesisHero from './components/ThesisHero.vue'
import ThesisDecor from './components/ThesisDecor.vue'
import PaperTypeCard from './components/PaperTypeCard.vue'
import SourceCard from './components/SourceCard.vue'
import OutlineDrawer from './components/OutlineDrawer.vue'
import GeneratingDialog from './components/GeneratingDialog.vue'
import FullTextProgress from './components/FullTextProgress.vue'
import FullTextReader from './components/FullTextReader.vue'
import FullTextBillingDialog from './components/FullTextBillingDialog.vue'
import OrdersDialog from './components/OrdersDialog.vue'
import CoverDialog from './components/CoverDialog.vue'
import BaseDialog from './components/BaseDialog.vue'
import AppTopBar from '@/components/layout/AppTopBar.vue'

import {
  createThesisDocument,
  fetchThesisCatalog,
  FINAL_POLISHING_TITLE,
  generateFullTextStream,
  generateThesisOutline,
  getThesisDocument,
  getThesisFullText,
  optimizeThesisTopic,
  regenerateThesisAbstract,
  saveThesisOutline,
  type FullTextProgress as FullTextProgressState,
  type FullTextResult,
  type ThesisDocument,
  type UploadedFileRef,
  type OutlinePayload,
  type ThesisCatalog,
  type ThesisOutlineNode,
} from '@/api/thesis'
import { isInsufficientBalanceError, toUserMessage } from '@/utils/backendError'
import {
  showErrorUnlessInsufficientBalance,
  showFacingErrorUnlessInsufficientBalance,
} from '@/utils/errorToast'
import { getTokenUsage } from '@/api/usage'
import { usageMoney, useBalanceCurrency } from '@/composables/useBalanceCurrency'
import type { MoneyAmount } from '@/utils/money'
import { useAuthStore } from '@/stores/auth'
import { cloneNodes, countNodes, exportFullTextAsWord, exportOutlineAsWord } from './outline'
import type { CoverFields, CoverImage } from './cover-templates'
import './thesis.css'

/**
 * 论文助手页面
 *
 * 挂在该站点的导航「近期热门 → 论文助手」下（key=paper），
 * 由 ToolsShell 提供左侧全局导航，本页面只负责工具台本身：
 * 表单 280 + 步骤条 + 主区（标题 / 类型 / 资料输入 / CTA / 展示区）。
 *
 * 状态全部来自后端：
 *   GET  /thesis/catalog     表单选项（学历 8 档 / 大纲 2 档 / 13 种类型 / 8 档字数）
 *   POST /thesis/outlines    免费生成，不落库
 *   POST /thesis/documents   首次自动保存时建稿
 *   PUT  /thesis/documents/{id}/outline   之后每次自动保存都整树覆盖
 */
const router = useRouter()
const auth = useAuthStore()

const catalog = ref<ThesisCatalog | null>(null)
const catalogError = ref('')
const loadingCatalog = ref(true)

/** 表单初值在 catalog 到手后按第一条选项填充，避免出现空下拉 */
const form = ref<OutlinePayload>({
  topic: '',
  educationLevel: '本科在读',
  paperType: '论文助手',
  outlineDepth: 3,
  discipline: '工学',
  major: '计算机科学与技术',
  targetWords: 10000,
  referenceEnabled: true,
  attachmentsEnabled: true,
  dataModelEnabled: false,
  // 默认走模板：免费、秒回，也是没配上游 key 时唯一可用的引擎
  useModel: false,
  model: '',
})

const outline = ref<ThesisOutlineNode[]>([])
const documentId = ref<number | null>(null)

/**
 * 自动保存状态机。
 *
 * 大纲不再有「保存稿件」按钮：改名、增删小节、换题目之后到点自动写库，
 * 用户只管编辑。状态必须一直可见 —— 自动保存最怕的是失败得无声无息，
 * 所以 error 态会留住原因并提供「重试」。
 */
type SaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error'
const saveState = ref<SaveState>('idle')
const saveError = ref('')
const savedAt = ref<string | null>(null)

/** 自动保存防抖：编辑大纲时不必每敲一个字就写一次库 */
const AUTO_SAVE_DELAY = 1200
let autoSaveTimer: number | null = null
/** 服务端已保存内容的指纹；与当前内容不一致才需要再写一次 */
let savedSignature = ''
/** 保存过程中又有新改动：这一轮结束后补一次，避免最后一次编辑被漏掉 */
let autoSaveQueued = false
/** 「我的稿件」刷新计数：每保存成功 +1，弹窗开着时据此重新拉列表 */
const draftsRevision = ref(0)
const generating = ref(false)
const generateStep = ref(0)
const optimizing = ref(false)
const generatedCount = ref(0)
/**
 * 上一次实际使用的引擎，用于抽屉标题与提示。
 *
 * null 表示「本次会话还没生成过大纲」—— 打开旧稿件时不能凭空说是模板生成的，
 * 否则用户一进来就看到一条与事实不符的黄条。
 */
const lastMode = ref<'MODEL' | 'TEMPLATE' | null>(null)

/**
 * 选了 AI 模型、但服务端回落的模板：在抽屉里常驻一条提示。
 *
 * 生成完成时已经弹过 `ElMessage.warning`，但它三秒就消失；用户回头再看这份大纲，
 * 如果不留痕，就会以为标题是模型写的。
 */
const modelFellBack = computed(
  () => form.value.useModel && lastMode.value === 'TEMPLATE' && outline.value.length > 0,
)
const material = ref('')

/** 顶栏搜索框关键词（搜索本身由顶栏内建的全局工具检索负责） */
const headerQuery = ref('')

/**
 * 当前账号的可用余额（美元 / 人民币双口径）。
 *
 * 计费走统一口径：全文、大纲、对话都从这一份余额里按 token 扣。
 * 用户应当在点按钮之前看到还剩多少 —— 否则只会在报错里才知道额度不够。
 * 查不到余额（未登录、网关未配置）时不显示，也不打扰用户。
 *
 * 美元由 quota 现算（与 New API 后台同一条除法），人民币用后端算好的字段；
 * 页面上显示哪一种跟随余额页的币种偏好。
 */
const balance = ref<MoneyAmount | null>(null)
const balanceLoading = ref(false)
/** 中继令牌不限额时 totalAvailable 恒为 0，不能据此判定「没钱」。 */
const unlimitedQuota = ref(false)
const { format: formatBalance, label: balanceCurrencyLabel } = useBalanceCurrency()

async function loadBalance() {
  if (!auth.isLoggedIn) {
    balance.value = null
    unlimitedQuota.value = false
    return
  }
  balanceLoading.value = true
  try {
    const usage = await getTokenUsage()
    balance.value = usageMoney(usage)?.available ?? null
    unlimitedQuota.value = usage.unlimitedQuota
  } catch {
    // 余额只是辅助信息，取不到就不显示，不能因此挡住正常使用
    balance.value = null
    unlimitedQuota.value = false
  } finally {
    balanceLoading.value = false
  }
}

const fullTextUnlocked = ref(false)

/** 全文生成：进度、结果、取消句柄 */
const fullTextOpen = ref(false)
const fullTextProgress = ref<FullTextProgressState | null>(null)
const fullTextFinished = ref(0)
const fullTextTotal = ref(0)
const fullTextResult = ref<FullTextResult | null>(null)
const readerOpen = ref(false)

/**
 * 论文模块只做论文：不含答辩 PPT。
 * 附件上传后仍保留在文件模块里，作为全文生成的上下文来源，不再外发给 PPT 服务。
 */
const materialFile = ref<UploadedFileRef | null>(null)

let fullTextAbort: AbortController | null = null

const drawerOpen = ref(false)
const generatingOpen = ref(false)
const upgradeOpen = ref(false)
const ordersOpen = ref(false)

/**
 * 导出封面设置。
 *
 * `coverOpen` 是弹窗开关，`coverTarget` 记住这次导出的是「全文」还是「大纲」——
 * 两个按钮共用同一个弹窗，但不共用同一份导出函数。`coverBusy` 在打包期间禁用按钮：
 * 三百页的文档打包要一两秒，连点会下载出两份文件。
 */
const coverOpen = ref(false)
const coverTarget = ref<'full' | 'outline'>('full')
const coverBusy = ref(false)

/** 补生成摘要：进行中禁用按钮，避免连点重复扣费 */
const abstractBusy = ref(false)

const formRef = ref<InstanceType<typeof ThesisForm> | null>(null)

/**
 * 内容指纹：大纲树 + 题目 + 目标字数。
 *
 * 后两个随 PUT 一起提交，所以换题目也算"内容变了"，需要再写一次库。
 */
function contentSignature(): string {
  return JSON.stringify({
    topic: form.value.topic,
    targetWords: form.value.targetWords,
    outline: outline.value,
  })
}

const step = computed(() => {
  if (fullTextUnlocked.value) return 3
  if (outline.value.length > 0) return 2
  if (form.value.topic.trim()) return 1
  return 0
})

const drawerLabel = computed(() => {
  const depth = form.value.outlineDepth === 2 ? '二级大纲' : '三级大纲'
  return `${form.value.educationLevel} · ${form.value.discipline}/${form.value.major} · ${depth} · ${form.value.targetWords.toLocaleString()} 字`
})

/** 当前引擎的可读描述，供资料卡展示 */
const engineLabel = computed(() => {
  if (!form.value.useModel) return ''
  const selected = catalog.value?.models.find((m) => m.key === form.value.model)
  if (selected) return `AI 模型 · ${selected.label}`
  return form.value.model ? `AI 模型 · ${form.value.model}` : 'AI 模型 · 默认模型'
})

/**
 * 真正由模型写的章数。
 *
 * 参考文献与致谢由服务端从核验清单组装，不消耗 token，所以不进「预计调用章数」；
 * 附录 A 是模型写的，算在内。
 */
const fullTextChapters = computed(
  () =>
    outline.value.filter(
      (node) => !node.title.includes('参考文献') && !node.title.includes('致谢'),
    ).length,
)

const trustItems = computed(() => [
  { icon: ShieldCheck, text: '数据加密传输' },
  { icon: Zap, text: '极速解析引擎' },
  {
    icon: Sparkles,
    text: catalog.value?.modelEnabled ? '已接入真实模型' : '大纲阶段免费',
  },
])

onMounted(async () => {
  try {
    const data = await fetchThesisCatalog()
    catalog.value = data
    const education = data.educations.find((e) => e.label === form.value.educationLevel) ?? data.educations[0]
    const discipline = data.disciplines[0]
    form.value = {
      ...form.value,
      educationLevel: education?.label ?? form.value.educationLevel,
      outlineDepth: education?.defaultDepth === 2 ? 2 : 3,
      targetWords: education?.defaultWords ?? form.value.targetWords,
      paperType: data.paperTypes[0]?.label ?? form.value.paperType,
      discipline: discipline?.name ?? form.value.discipline,
      major: discipline?.majors[0] ?? form.value.major,
      // 预选后端标记的默认变体，与站点「模型对话」的默认模型保持一致；
      // 用户自己选过的值不覆盖（只在还是空串时填）。
      model: form.value.model || data.models.find((m) => m.isDefault)?.key || '',
    }
  } catch (error) {
    catalogError.value = toUserMessage(error, 'load')
  } finally {
    loadingCatalog.value = false
  }
  void loadBalance()
})

/** 「数据模型与代码」只作用于下一次生成，不是对现有大纲的即时操作 —— 明说一句。 */
watch(
  () => form.value.dataModelEnabled,
  (enabled) => {
    if (!outline.value.length) return
    const hasAppendix = outline.value.some(
      (node) =>
        node.title.includes('附录') &&
        (node.title.includes('代码') || node.title.includes('数据模型')),
    )
    if (enabled && !hasAppendix) {
      ElMessage.info('已勾选「数据模型与代码」，重新生成大纲后附录会出现在参考文献之前')
    } else if (!enabled && hasAppendix) {
      ElMessage.info('已取消勾选，重新生成大纲后附录会被移除')
    }
  },
)

/** AI 优化题目：后端按学科词库改写，返回一句改动说明 */
async function optimize() {
  if (optimizing.value) return
  optimizing.value = true
  try {
    const result = await optimizeThesisTopic(form.value.topic, form.value.major)
    form.value.topic = result.optimized.slice(0, 60)
    formRef.value?.flash()
    ElMessage.success(result.reason)
  } catch (error) {
    showFacingErrorUnlessInsufficientBalance(error, '题目优化失败，请稍后重试')
  } finally {
    optimizing.value = false
  }
}

/**
 * 生成大纲
 *
 * 后端是模板引擎，返回是毫秒级；这里把三步推演铺开约 1.2 秒。
 * 请求在动画第二步就发出，用户看到的是进度，不是等待。
 */
async function generate() {
  if (generating.value) return
  if (!form.value.topic.trim()) {
    ElMessage.warning('请先填写论文题目，或点「AI 优化题目」自动生成一个')
    return
  }
  generating.value = true
  generatingOpen.value = true
  generateStep.value = 0

  // 三步各 420ms；后端是毫秒级返回，所以必须等动画走完再关弹窗，
  // 否则弹窗只闪 0.4s，用户看到的是一帧跳变而不是进度。
  const STEP_MS = 420
  const timer = window.setInterval(() => {
    if (generateStep.value < 2) generateStep.value += 1
  }, STEP_MS)
  const animation = new Promise((resolve) => window.setTimeout(resolve, STEP_MS * 3))
  // 重新生成期间先清空：上一次的引擎结论不代表这一次
  lastMode.value = null

  try {
    const result = await generateThesisOutline(form.value)
    const nodes = cloneNodes(result.outline)
    await animation
    generateStep.value = 2
    await new Promise((resolve) => window.setTimeout(resolve, 260))

    outline.value = nodes
    lastMode.value = result.mode
    // 新大纲还没进库：解绑旧稿件，让自动保存新建一份，
    // 而不是把上一份稿件的标题覆盖成新的（那样「我的稿件」里就少了一份记录）
    documentId.value = null
    savedSignature = ''
    savedAt.value = null
    saveState.value = 'idle'
    generatedCount.value += 1
    generatingOpen.value = false
    drawerOpen.value = true
    if (result.mode === 'MODEL') {
      ElMessage.success(`AI 模型生成完成（${result.model ?? '默认模型'}）：共 ${countNodes(nodes)} 个标题节点`)
    } else if (form.value.useModel) {
      // 选了模型却拿到模板，有两种完全不同的原因，报同一句话会把用户引向错误的排查方向：
      // 服务端根本没配 key（连请求都没发出去）vs 发出去了但上游失败。
      const configured = catalog.value?.modelEnabled === true
      ElMessage.warning(
        configured
          ? `模型调用未成功，已自动回落模板：共 ${countNodes(nodes)} 个标题节点`
          : `全文生成暂不可用，已用模板生成：共 ${countNodes(nodes)} 个标题节点`,
      )
    } else {
      ElMessage.success(`大纲生成完成：共 ${countNodes(nodes)} 个标题节点`)
    }
  } catch (error) {
    showErrorUnlessInsufficientBalance(error, 'generate')
  } finally {
    window.clearInterval(timer)
    generating.value = false
    generatingOpen.value = false
  }
}

function cancelGenerate() {
  generatingOpen.value = false
  generating.value = false
  ElMessage.info('已取消本次大纲生成')
}

/**
 * 排一次自动保存。
 *
 * 触发源：大纲树被改动（改名 / 增小节 / 删节点）、题目或目标字数变化、
 * 以及刚生成完一份新大纲。防抖 1.2 秒，连续编辑只落一次库。
 *
 * 与库里内容一致时直接标成 saved，不写库 —— 打开旧稿件会走这条分支，
 * 否则光是看一眼就把版本号顶上去了。
 */
function scheduleAutoSave(delay = AUTO_SAVE_DELAY) {
  if (!auth.isLoggedIn) return
  if (!outline.value.length || !form.value.topic.trim()) return
  if (contentSignature() === savedSignature) {
    saveState.value = 'saved'
    return
  }
  if (autoSaveTimer !== null) window.clearTimeout(autoSaveTimer)
  saveState.value = 'pending'
  autoSaveTimer = window.setTimeout(() => {
    autoSaveTimer = null
    void runAutoSave()
  }, delay)
}

/**
 * 真正写库：没有稿件就先建一份，再整树覆盖；已有稿件直接 PUT。
 *
 * 首次保存必然是两个请求（POST 只收表单，大纲走 PUT 整树覆盖），
 * 所以「我的稿件」里看到的永远是用户手上这份大纲，而不是建稿时的模板。
 */
async function runAutoSave(): Promise<void> {
  if (!auth.isLoggedIn || !outline.value.length || !form.value.topic.trim()) return
  if (contentSignature() === savedSignature) {
    saveState.value = 'saved'
    return
  }
  // 上一轮还在路上：记下来，等它结束时补一次，而不是并发两个 PUT
  if (saveState.value === 'saving') {
    autoSaveQueued = true
    return
  }

  saveState.value = 'saving'
  saveError.value = ''
  try {
    if (documentId.value === null) {
      const created = await createThesisDocument(form.value)
      documentId.value = created.id
    }
    const saved = await saveThesisOutline(documentId.value, outline.value, {
      topic: form.value.topic,
      targetWords: form.value.targetWords,
    })
    savedSignature = contentSignature()
    savedAt.value = new Date(saved.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })
    saveState.value = 'saved'
    // 让「我的稿件」知道有新内容，弹窗开着就重新拉一次
    draftsRevision.value += 1
  } catch (error) {
    saveError.value = toUserMessage(error, 'save')
    saveState.value = 'error'
  } finally {
    if (autoSaveQueued) {
      autoSaveQueued = false
      // 保存期间又有改动：稍后补一次。若再次失败会停在 error，不会无限重试
      window.setTimeout(() => void runAutoSave(), 300)
    }
  }
}

/** 手动重试：错误提示上的那个按钮，不算「手动保存」的替代品 */
function retryAutoSave() {
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
  void runAutoSave()
}

/** 未登录时抽屉里那个「登录后自动保存」：把人送到登录页，回来还在论文页 */
function goLogin() {
  void router.push({ path: '/login', query: { redirect: '/thesis' } })
}

/**
 * 内容一变就排队保存。
 *
 * 用指纹而不是 deep watch：JSON 字符串相等即视为「没改」，省掉一次无意义的 PUT。
 */
watch(
  () => contentSignature(),
  () => scheduleAutoSave(),
)

/**
 * 「导出 Word」的入口：先让用户确认封面，再真正打包。
 *
 * 为什么不再直接下载：国内交稿普遍要求学校指定的封面，此前导出的文档从题名页开始，
 * 学生还得自己拿 Word 排一个 —— 而排版正是他们最容易出错的地方。
 * 这一步不涉及 AI，是纯粹的排版投入产出比。
 */
function exportWord() {
  if (!outline.value.length) {
    ElMessage.warning('当前没有可导出的大纲内容')
    return
  }
  coverTarget.value = 'outline'
  coverOpen.value = true
}

/** 阅读器里的「导出 Word」：同样先过封面设置。 */
function exportFullText() {
  if (!fullTextResult.value) return
  coverTarget.value = 'full'
  coverOpen.value = true
}

/**
 * 补生成中英文摘要。
 *
 * 两种用户会走到这里：打开的是功能上线前生成的老稿件（库里没有摘要字段），
 * 或者上次摘要那次调用失败了。两种情况正文都在服务端，只需重跑「写摘要」一步。
 *
 * 需要 documentId：摘要是按稿件补的。没有稿件就说明这份全文只活在前端内存里
 * （游客或未保存），此时只能提示用户先保存大纲再生成全文。
 */
async function regenerateAbstract() {
  if (abstractBusy.value) return
  const id = documentId.value
  if (!id) {
    ElMessage.warning('摘要补生成需要先保存稿件：请先保存大纲，再生成全文')
    return
  }
  abstractBusy.value = true
  try {
    const updated = await regenerateThesisAbstract(id, form.value.model || undefined)
    fullTextResult.value = updated
    ElMessage.success('中英文摘要已生成，导出 Word 时会出现摘要页')
    // 摘要也要花钱，顺手刷新余额
    void loadBalance()
  } catch (error) {
    showErrorUnlessInsufficientBalance(error, 'generate')
  } finally {
    abstractBusy.value = false
  }
}

/** 封面弹窗确认后真正打包。cover 为 null 表示用户选择不插封面。 */
async function confirmExport(
  cover: { templateId: string; fields: CoverFields; image?: CoverImage | null } | null,
) {
  coverBusy.value = true
  try {
    if (coverTarget.value === 'outline') {
      await exportOutlineAsWord(
        outline.value,
        {
          topic: form.value.topic,
          tierLabel: `${form.value.educationLevel} · ${form.value.outlineDepth === 2 ? '二级大纲' : '三级大纲'}`,
          discipline: form.value.discipline,
          major: form.value.major,
          targetWords: form.value.targetWords,
        },
        cover,
      )
      ElMessage.success(
        cover
          ? '已导出 .docx 大纲（含封面），Word / WPS 直接打开即可'
          : '已导出 .docx 大纲，Word / WPS 直接打开即可',
      )
    } else {
      const result = fullTextResult.value
      if (!result) {
        ElMessage.warning('全文还没有生成，无法导出')
        return
      }
      await exportFullTextAsWord(
        {
          ...result,
          // 大纲决定目录能否出二级条目：正文里的小节标题是裸短语，
          // 只有对照大纲才认得出哪一行是标题、属于第几章第几节。
          outline: outline.value,
        },
        {
          topic: result.topic,
          tierLabel: `${form.value.educationLevel} · ${form.value.outlineDepth === 2 ? '二级大纲' : '三级大纲'}`,
          discipline: form.value.discipline,
          major: form.value.major,
          targetWords: form.value.targetWords,
        },
        cover,
      )
      // 摘要是否齐全直接说出来：缺摘要的稿子交上去会被退回，用户需要知道
      const hasAbstract = Boolean(
        (result.abstractZh ?? '').trim() || (result.abstractEn ?? '').trim(),
      )
      ElMessage.success(
        hasAbstract
          ? '已导出 .docx 全文（含封面、中英文摘要、带页码的目录）'
          : '已导出 .docx 全文。注意：这篇还没有中英文摘要，可在阅读器里点「生成摘要」后重新导出',
      )
    }
    coverOpen.value = false
  } catch (error) {
    // 打包失败不能静默：用户以为文件已经在下载，实际什么都没拿到
    showErrorUnlessInsufficientBalance(error, 'export')
  } finally {
    coverBusy.value = false
  }
}

/**
 * 把一份已保存的稿件载回工作台。
 *
 * 表单、大纲、documentId 三者必须一起对齐：只载大纲不载 documentId，
 * 下一次自动保存会新建一份副本；只载表单不载大纲，用户会以为稿件丢了。
 */
function applyDocument(doc: ThesisDocument) {
  form.value = {
    ...form.value,
    topic: doc.topic,
    educationLevel: doc.educationLevel,
    paperType: doc.paperType ?? form.value.paperType,
    outlineDepth: doc.outlineDepth === 2 ? 2 : 3,
    discipline: doc.discipline,
    major: doc.major,
    targetWords: doc.targetWords,
    referenceEnabled: doc.referenceEnabled,
    attachmentsEnabled: doc.attachmentsEnabled,
    dataModelEnabled: doc.dataModelEnabled,
  }
  const nodes = cloneNodes(doc.outline)
  outline.value = nodes
  documentId.value = doc.id
  // 旧稿件不记录自己是怎么生成的（模板 / 模型），不要替它下结论
  lastMode.value = null
  savedAt.value = new Date(doc.updatedAt).toLocaleTimeString('zh-CN', { hour12: false })
  // 库里存的就是这份内容：把指纹对齐，避免「打开旧稿件」立刻触发一次回写
  savedSignature = contentSignature()
  saveState.value = 'saved'
  saveError.value = ''
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer)
    autoSaveTimer = null
  }
}

/** 「我的稿件」里点开一条：读大纲继续编辑，或直接打开已保存的全文。 */
async function openSaved(id: number, mode: 'outline' | 'fulltext') {
  try {
    if (mode === 'fulltext') {
      // 正文与稿件一起取：导出 Word 的页眉要用这份稿件的学历 / 专业 / 目标字数，
      // 不能沿用工作台上当前那份表单的值。
      const [doc, result] = await Promise.all([getThesisDocument(id), getThesisFullText(id)])
      applyDocument(doc)
      fullTextResult.value = result
      fullTextUnlocked.value = true
      ordersOpen.value = false
      readerOpen.value = true
      return
    }
    const doc = await getThesisDocument(id)
    applyDocument(doc)
    ordersOpen.value = false
    drawerOpen.value = true
    ElMessage.success(`已打开《${doc.topic}》，可继续编辑或重新生成`)
  } catch (error) {
    if (mode === 'fulltext') {
      // 只有大纲的稿件没有全文（404）；退回打开大纲，总比点了没反应好
      try {
        const doc = await getThesisDocument(id)
        applyDocument(doc)
        ordersOpen.value = false
        drawerOpen.value = true
        ElMessage.warning('这份稿件还没有保存的全文，已帮你打开大纲')
        return
      } catch {
        /* 统一走下面的错误提示 */
      }
    }
    showErrorUnlessInsufficientBalance(error, 'load')
  }
}

/**
 * 我的稿件里删掉的正是工作台上这份：解绑 documentId。
 *
 * 不立刻重建 —— 用户刚点了删除，界面上一秒后又冒出一条同名稿件会很怪。
 * 继续编辑时自动保存会新建一份，这才是他要的。
 */
function onDraftDeleted(id: number) {
  if (documentId.value !== id) return
  documentId.value = null
  savedAt.value = null
  savedSignature = ''
  saveState.value = 'idle'
  ElMessage.info('该稿件已删除；当前大纲仍在页面上，继续编辑会自动另存为新稿件')
}

/**
 * 目标稿件里已经存着的那篇全文（没有就返回 null）。
 *
 * 以服务端为准而不是本地标记：换标签页、刚打开旧稿件、上次生成在别处完成，
 * 本地的 `fullTextResult` 都可能是空的，但稿库里确实躺着一篇。
 */
async function existingFullTextOf(): Promise<{ wordCount: number; generatedAt: string | null } | null> {
  if (documentId.value === null) return null
  try {
    const doc = await getThesisDocument(documentId.value)
    if (!doc.hasFullText) return null
    return { wordCount: doc.fullTextWordCount, generatedAt: doc.fullTextGeneratedAt }
  } catch {
    // 稿件可能刚被删：查不到就不拦，真有问题生成时后端会给准确报错
    return null
  }
}

/**
 * 同一份稿件已经有一篇全文时先问一句。
 *
 * 覆盖是不可逆的：新的一篇写进去，上一篇就没了，而生成要花真金白银的 token。
 * 所以放在计费弹窗**之前**问 —— 先让用户决定「要不要覆盖」，再谈「要花多少钱」。
 */
async function confirmOverwriteExistingFullText(): Promise<boolean> {
  const existing = await existingFullTextOf()
  if (!existing) return true
  const when = existing.generatedAt
    ? new Date(existing.generatedAt).toLocaleString('zh-CN', { hour12: false })
    : ''
  try {
    await ElMessageBox.confirm(
      `这份稿件里已经有一篇 ${existing.wordCount.toLocaleString()} 字的全文${when ? `（${when} 生成）` : ''}。` +
        '重新生成会用新的一篇覆盖它，上一篇不会保留，也无法恢复。',
      '会覆盖上一篇全文',
      {
        type: 'warning',
        confirmButtonText: '覆盖并重新生成',
        cancelButtonText: '先不生成',
        confirmButtonClass: 'el-button--danger',
      },
    )
    return true
  } catch {
    return false
  }
}

async function openUpgrade() {
  if (!auth.isLoggedIn) {
    ElMessage.warning('生成全文按 token 计费，需要先登录')
    void router.push({ path: '/login', query: { redirect: '/thesis' } })
    return
  }
  // 没有上游 key 时先拦住：让用户填完表单、等完计费弹窗、再看到「不可用」是最差的做法。
  if (catalog.value?.modelEnabled === false) {
    ElMessage.warning('全文生成暂不可用，请稍后重试；大纲功能不受影响')
    return
  }
  // 同一份稿件的第二次全文：先说清覆盖，用户点头才继续
  if (!(await confirmOverwriteExistingFullText())) {
    ElMessage.info('已取消，上一篇全文没有改动')
    return
  }
  upgradeOpen.value = true
  // 每次打开都重新取一次余额：上一次生成刚扣过费，缓存的数字会误导用户判断够不够。
  void loadBalance()
}

/** 余额不足时直接去用户中心充值，不把用户丢回首页自己找。 */
function goRecharge() {
  upgradeOpen.value = false
  void router.push('/user-center/balance')
}

/**
 * 确认开始后真正生成全文。
 *
 * 与大纲不同，全文没有模板回落：模板能排标题但写不了正文，所以这里失败就是失败，
 * 要把原因原样告诉用户（缺大纲 / 没配模型 / 余额不足 / 上游超时），而不是给一段占位文字。
 *
 * 计费由后端统一处理：服务端在开流之前用当前账号的中继令牌校验余额（余额为零返回 402），
 * 前端不再做任何本地定价或「解锁」标记。
 */
async function confirmGenerate() {
  upgradeOpen.value = false

  if (!outline.value.length) {
    ElMessage.warning('请先生成大纲，全文需要按大纲逐章撰写')
    return
  }

  fullTextUnlocked.value = true
  fullTextResult.value = null
  fullTextProgress.value = null
  fullTextFinished.value = 0
  // 章节总数 = 真正要写的章数（去掉参考文献与致谢，它们由服务端组装）
  fullTextTotal.value = fullTextChapters.value
  fullTextOpen.value = true

  fullTextAbort = new AbortController()
  try {
    const result = await generateFullTextStream(
      {
        documentId: documentId.value,
        topic: form.value.topic,
        educationLevel: form.value.educationLevel,
        paperType: form.value.paperType,
        discipline: form.value.discipline,
        major: form.value.major,
        outlineDepth: form.value.outlineDepth,
        targetWords: form.value.targetWords,
        referenceEnabled: form.value.referenceEnabled,
        attachmentsEnabled: form.value.attachmentsEnabled,
        dataModelEnabled: form.value.dataModelEnabled,
        material: material.value,
        materialFileIds: materialFile.value ? [materialFile.value.id] : undefined,
        outline: outline.value,
        model: form.value.model,
      },
      (progress) => {
        fullTextProgress.value = progress
        if (progress.total) fullTextTotal.value = progress.total
        // 收尾阶段（「最终整合中」）不是新的一章开始，它的 index 就是 total：
        // 按章推进的公式会把已完成数退回一格，进度条从 100% 掉下来。这里直接顶满，
        // 章节写完了就是写完了，收尾只换标题、不倒退。
        const done = progress.title === FINAL_POLISHING_TITLE
          ? progress.total || fullTextTotal.value
          : progress.index - 1
        fullTextFinished.value = Math.max(fullTextFinished.value, done, 0)
      },
      fullTextAbort.signal,
    )

    fullTextFinished.value = fullTextTotal.value
    fullTextResult.value = result
    fullTextOpen.value = false
    readerOpen.value = true
    // 生成消耗了额度，顺手把余额刷新一下，用户回到页面看到的就是最新值
    void loadBalance()

    const refs = result.references.length
    const target = result.targetWords
    const percent = target ? Math.round((result.wordCount / target) * 100) : 0
    // 后端的承诺是「不超过目标 110%」；把偏差直接说出来，用户才知道还需不需要手动删减
    const sizeNote = target ? `（目标 ${target.toLocaleString()} 字，${percent}%）` : ''
    ElMessage.success(
      `全文生成完成：${result.wordCount.toLocaleString()} 字${sizeNote}${refs ? `，${refs} 篇参考文献` : ''}`,
    )
    if (target && result.wordCount > target * 1.1) {
      ElMessage.warning('正文字数仍超出目标的 10%，建议在阅读器里删减最长的两章后再导出')
    }
    if (form.value.referenceEnabled && !refs) {
      ElMessage.warning('本次没有取到可核验的文献，参考文献一节留了占位说明')
    }
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') {
      ElMessage.info('已中止全文生成')
    } else if (catalog.value?.modelEnabled === false) {
      // 明确区分「没配 key」和「上游出错」：前者用户无能为力，只能等后台接入，
      // 说成「生成失败请重试」会让人反复点。
      ElMessage.error('全文生成暂不可用，请稍后重试；大纲仍可正常生成')
    } else {
      // 余额不足：全局「去充值」已弹，这里只刷新余额；其余走普通 toast
      if (isInsufficientBalanceError(error)) void loadBalance()
      showErrorUnlessInsufficientBalance(error, 'generate')
    }
    fullTextOpen.value = false
  } finally {
    fullTextAbort = null
  }
}

/** 关掉进度窗口等于中止请求：后端按 token 计费，不能让它在后台继续跑。 */
function cancelFullText() {
  fullTextAbort?.abort()
  fullTextAbort = null
  fullTextOpen.value = false
}

onBeforeUnmount(() => {
  // 离开页面时中止在跑的生成，避免它继续消耗额度。
  fullTextAbort?.abort()
  // 还有没落库的改动：立刻补一次。请求已经发出后组件销毁不影响它完成。
  if (autoSaveTimer !== null) {
    window.clearTimeout(autoSaveTimer)
    autoSaveTimer = null
    void runAutoSave()
  }
})

function usePaste(text: string) {
  material.value = text
  ElMessage.success(`已接收 ${text.length} 字材料，将作为全文生成时的上下文`)
}
</script>

<template>
  <div class="thesis-shell">
    <!-- 顶栏：全站统一实现（搜索 + 通知 / 帮助 / 设置 / 账号）。
         论文页原先是自绘步骤条，现与其它栏目一致，步骤条留在内容区。 -->
    <AppTopBar v-model:search="headerQuery" />

    <div class="thesis-page">
    <ThesisForm
      ref="formRef"
      v-model="form"
      :catalog="catalog"
      :loading="loadingCatalog"
      :generating="generating"
      :optimizing="optimizing"
      :model-enabled="catalog?.modelEnabled ?? false"
      :models="catalog?.models ?? []"
      @generate="generate"
      @optimize="optimize"
    />

    <div class="thesis-main">
      <!-- 装饰层：纯 CSS + 手写 SVG，压在内容底下（pointer-events: none） -->
      <ThesisDecor />

      <ThesisSteps :current="step" :topic="form.topic" />

      <div class="thesis-scroll">
        <div class="thesis-inner">
          <ThesisHero :generated-count="generatedCount" :depth="form.outlineDepth" />

          <PaperTypeCard
            :types="catalog?.paperTypes ?? []"
            :selected="form.paperType"
            @pick="(label: string) => (form.paperType = label)"
          />

          <SourceCard
            :topic="form.topic"
            :use-model="form.useModel"
            :model-key="form.model"
            :model-enabled="catalog?.modelEnabled ?? false"
            :models="catalog?.models ?? []"
            @fill-topic="(t: string) => (form.topic = t)"
            @paste-text="usePaste"
            @update:use-model="(value: boolean) => (form.useModel = value)"
            @update:model-key="(value: string) => (form.model = value)"
            @uploaded="(file) => (materialFile = file)"
            @removed="materialFile = null"
          />

          <div v-if="catalogError" class="thesis-error">{{ catalogError }} —— 请确认后端已启动。</div>

          <div class="thesis-cta-row">
            <button
              class="thesis-cta"
              type="button"
              :disabled="!form.topic.trim() || generating"
              @click="generate"
            >
              <Loader2 v-if="generating" :size="16" class="thesis-spin" />
              <Wand2 v-else :size="16" />
              立即生成大纲
            </button>
          </div>

          <div class="thesis-trust">
            <span v-for="item in trustItems" :key="item.text" class="thesis-trust__item">
              <component :is="item.icon" :size="13" />
              {{ item.text }}
            </span>
            <span v-if="material" class="thesis-trust__item" style="color: #059669">
              已附加 {{ material.length }} 字材料
            </span>
            <button
              v-if="auth.isLoggedIn"
              class="thesis-trust__item thesis-trust__balance"
              type="button"
              :title="
                unlimitedQuota
                  ? '当前额度不限额，仍按实际 token 记账'
                  : balance === null
                    ? '余额暂不可用'
                    : `当前账号可用额度（${balanceCurrencyLabel}，按 token 计费、按实际用量扣减）`
              "
              @click="loadBalance"
            >
              <Wallet :size="13" />
              <template v-if="balanceLoading">余额查询中…</template>
              <!-- 不限额令牌的 total_available 恒为 0，据实写「不限额」而不是显示 0 或负数 -->
              <template v-else-if="unlimitedQuota">额度不限额</template>
              <template v-else-if="balance !== null"> 余额 {{ formatBalance(balance) }} </template>
              <template v-else>余额 --</template>
            </button>
            <button class="thesis-trust__link" type="button" @click="ordersOpen = true">
              我的稿件
            </button>
          </div>
        </div>
      </div>
    </div>

    <OutlineDrawer
      :open="drawerOpen"
      :nodes="outline"
      :label="drawerLabel"
      :save-state="auth.isLoggedIn ? saveState : 'offline'"
      :saved-at="savedAt"
      :save-error="saveError"
      :target-words="form.targetWords"
      :model-fallback="modelFellBack"
      @close="drawerOpen = false"
      @change="(nodes: ThesisOutlineNode[]) => (outline = nodes)"
      @export-word="exportWord"
      @retry="retryAutoSave"
      @login="goLogin"
      @upgrade="openUpgrade"
    />

    <BaseDialog :open="generatingOpen" width="440px" :closable="false" @close="cancelGenerate">
      <GeneratingDialog
        :step="generateStep"
        :total="3"
        :topic="form.topic"
        :label="form.educationLevel"
        :depth="form.outlineDepth"
        @cancel="cancelGenerate"
      />
    </BaseDialog>

    <BaseDialog :open="upgradeOpen" width="440px" @close="upgradeOpen = false">
      <FullTextBillingDialog
        :tier-label="`${form.educationLevel} · ${form.outlineDepth === 2 ? '二级大纲' : '三级大纲'}`"
        :target-words="form.targetWords"
        :chapters="fullTextChapters"
        :model-label="engineLabel || `AI 模型 · ${catalog?.models[0]?.label ?? '默认模型'}`"
        :balance="balance"
        :balance-loading="balanceLoading"
        :unlimited-quota="unlimitedQuota"
        :reference-enabled="form.referenceEnabled"
        @close="upgradeOpen = false"
        @generate="confirmGenerate"
        @recharge="goRecharge"
      />
    </BaseDialog>

    <BaseDialog :open="fullTextOpen" width="420px" @close="cancelFullText">
      <FullTextProgress
        :progress="fullTextProgress"
        :finished="fullTextFinished"
        :total="fullTextTotal"
        :topic="form.topic"
        :engine-label="engineLabel || `AI 模型 · ${catalog?.models[0]?.label ?? '默认模型'}`"
        :reference-enabled="form.referenceEnabled"
        @cancel="cancelFullText"
      />
    </BaseDialog>

    <BaseDialog :open="coverOpen" width="560px" @close="coverOpen = false">
      <CoverDialog
        :open="coverOpen"
        :topic="form.topic"
        :major="form.major"
        :busy="coverBusy"
        @close="coverOpen = false"
        @confirm="confirmExport"
      />
    </BaseDialog>

    <BaseDialog :open="readerOpen" width="min(1080px, 94vw)" fill @close="readerOpen = false">
      <FullTextReader
        v-if="fullTextResult"
        :result="fullTextResult"
        :abstract-busy="abstractBusy"
        @close="readerOpen = false"
        @export-word="exportFullText"
        @regenerate-abstract="regenerateAbstract"
      />
    </BaseDialog>

      <BaseDialog :open="ordersOpen" width="520px" @close="ordersOpen = false">
        <OrdersDialog
          :open="ordersOpen"
          :refresh-key="draftsRevision"
          @open-document="openSaved"
          @deleted="onDraftDeleted"
        />
      </BaseDialog>
    </div>
  </div>
</template>

<style scoped>
.thesis-error {
  border: 1px solid #fecdd3;
  border-radius: 8px;
  background: #fff1f2;
  padding: 10px 14px;
  font-size: 12px;
  color: #be123c;
}

.thesis-trust__link {
  border: 0;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--th-primary, #1677ff);
  cursor: pointer;
}

/* 余额按钮：外观沿用信任栏的文字项，只是可点（点击重新查询） */
.thesis-trust__balance {
  border: 0;
  background: transparent;
  padding: 0;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: #0f766e;
  cursor: pointer;
}

.thesis-trust__balance:hover {
  text-decoration: underline;
}

.thesis-trust__link:hover {
  text-decoration: underline;
}

.thesis-spin {
  animation: thesis-spin 0.9s linear infinite;
}

@keyframes thesis-spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
