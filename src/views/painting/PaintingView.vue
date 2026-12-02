<script setup lang="ts">
/**
 * 绘画（Draw Studio）子页面
 * ========================
 *
 * 页面结构 1:1 沿用设计稿（Tailwind 原子类 + remixicon），只做两件事：
 * 1. 把设计稿里的静态控件接成真实交互（输入、上传、模型/比例/张数选择、生成、删除、下载）；
 * 2. 对接 `http://localhost:18080`（见 .env.development 的 VITE_PROXY_TARGET）的现有接口。
 *
 * 已对接：
 * - POST   /api/v1/conversations            建会话（作品容器）
 * - POST   /api/v1/conversations/{id}/messages  记一条用户消息
 * - POST   /api/v1/images/generations       生成图片
 * - GET    /api/v1/models                   图像模型目录（modelType=IMAGE）
 * - GET    /api/v1/conversations            作品列表（标题前缀 `AI绘画：`）
 * - GET    /api/v1/files                    图片附件（作品图片本体）
 * - POST   /api/v1/files                    参考图上传
 * - DELETE /api/v1/files/{id}               删除单张图片
 * - GET    /api/v1/auth/me                  顶栏头像 / 会员身份
 *
 * 后端尚未提供的接口见 docs/drawStudioApi.md，页面上以提示文案兜底。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import ImageLightbox from '@/components/ImageLightbox.vue'
import ParticleBackground from '@/components/ParticleBackground.vue'
import { useMessage } from '@/composables/useMessage'
import { useLoginGate } from '@/composables/useLoginGate'
import { SHOW_POINTS } from '@/utils/billing'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { useAuthStore } from '@/stores/auth'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import { useShellTheme } from '@/composables/useShellTheme'
// 深色主题：栏目页公共层（token / 原子类）+ 本页自带 class 的覆盖
import '@/assets/css/page-dark.css'
import './painting-dark.css'
import { downloadMediaFile, fetchMediaBlob } from '@/utils/protectedMedia'
import { dedupeWorkItems, workItemKey } from '@/utils/workItemKey'
import { chatHomeLocation } from '@/utils/chatNavigation'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import { httpStatusOf } from '@/api/backend'
import {
  createPainting,
  fetchPaintingGallery,
  fetchPaintingModels,
  removePaintingImage,
  uploadPaintingAsset,
  type PaintingGalleryItem,
} from '@/api/painting'
import { fetchFileUsages } from '@/api/imageWorks'
import { summarizeFileUsages, usageNoticeNode } from '@/utils/fileUsageNotice'
import { generateCanvasImage } from '@/api/aiCanvas'
import {
  INFLIGHT_MAX_WAIT_MS,
  forgetInflight,
  paintingJob,
  setPaintingJobOwner,
  readInflight,
  rememberInflight,
} from '@/views/painting/paintingJob'
import { paintingDraft, setPaintingDraftOwner, type PaintingReference } from '@/views/painting/paintingDraft'
import { fetchCommerceCatalog } from '@/api/commerce'
import { syncImagesToCanvasLibrary } from '@/utils/canvasAssetSync'
import type { CommerceCategory, CommerceTool } from '@/views/e-commerce/data'
import { DEFAULT_TOOL, TOOL_MATRIX, isToolReady, resolveToolClick } from './toolSupport'
import PaintingToolLibrary from './PaintingToolLibrary.vue'
import PaintingToolRunner from './PaintingToolRunner.vue'

const message = useMessage()
const router = useRouter()
const auth = useAuthStore()
const media = useProtectedMedia()
const { requireLogin } = useLoginGate()

/**
 * 深色主题（极夜）
 * ================
 * 开关在顶栏右上角（AppTopBar 内建），状态存 localStorage，全站共用；
 * 这里只读它的结果，深色时给根节点挂 `draw-studio--dark`，
 * 具体配色见同目录 painting-dark.css。
 *
 * 页面本体是设计稿的 Tailwind 原子类，默认就是浅色，所以浅色时什么都不用加 ——
 * 只有深色需要覆盖，条件类比「两种主题各写一套」少一半维护量。
 */
const { isDark } = useShellTheme()

/**
 * 粒子背景在深色下要换一套参数：
 * - `lightMode` 关闭，否则引擎会把粒子色压成墨色（那是给白底画的）；
 * - 颜色换成低饱和的荧光青 / 蓝，深色留白里才看得见。
 */
const particleColors = computed(() =>
  isDark.value ? ['#2dd4bf', '#38bdf8', '#94a3b8'] : ['#0f766e', '#475569', '#94a3b8'],
)

/**
 * 页内左栏（「边界AI平台绘图」那一栏）暂时隐藏。
 * 它里面的模型列表、工具分组都还是设计稿的占位内容，点进去没有实际功能区，
 * 留着只会让人以为左边能选东西。代码整块保留，等这些入口有真实能力了把这里改回 true。
 */
const SHOW_PAINTING_SIDEBAR = false

/**
 * 次级导航栏（做电商 / 做视频 / 拍写真 / 搞设计 + 右侧「创作中心」提示）。
 * 这四个入口点击只提示「功能开发中」，没有真实能力，整栏先隐藏；
 * 代码保留，对应功能上线后把这里改回 true 即可恢复。
 */
const SHOW_PAINTING_QUICK_NAV = false

/**
 * 页尾「与绘画无关」的区块（AI 视频卡片、电商与宣传）。
 * 视频归「AI 视频」独立页、商品套图属于电商工作台，放在绘画页只会把人带去别的模块，
 * 所以整块先隐藏；代码保留，需要时把这里改回 true。
 */
const SHOW_PAINTING_EXTRAS = false

/* ============================ 生成参数 ============================ */

interface ModelOption {
  /** 展示名（与设计稿文案一致） */
  label: string
  /** 公开目录返回的图像版本组 modelKey */
  modelKey: string
  points: number
  desc: string
  free: boolean
}

const modelOptions = ref<ModelOption[]>([])

interface RatioOption {
  label: string
  size: string
  width: number
  height: number
}

/**
 * 比例档位。`size` 是要传给上游的像素尺寸，`width`/`height` 同时用于参考图裁剪，
 * 所以三者必须自洽——下拉里画的方块形状也是按 width/height 真实算出来的。
 *
 * 选值规则：比例尽量精确（偏差 0%）、宽高都能被 16 整除（主流扩散模型按 8/16 下采样，
 * 不整除会边缘糊）、单边不超过 1536（再大不少模型会拒或超时）、面积落在 0.9–1.1MP。
 * 唯一例外是沿用的 3:2 / 2:3，见下方注释。
 *
 * 数组顺序 = 菜单顺序（智能比例 → 横版 → 方形 → 竖版），分组见 {@link ratioGroups}：
 * 横竖混排在一格里，用户得逐个读标签才知道哪个是竖的，分组后形状本身就是提示。
 */
const ratioOptions: RatioOption[] = [
  { label: '智能比例', size: 'auto', width: 1024, height: 1024 },
  // 横版：由宽到窄
  { label: '21:9', size: '1344x576', width: 1344, height: 576 }, // 宽银幕 / 头图
  { label: '2:1', size: '1344x672', width: 1344, height: 672 }, // banner / 店招
  { label: '16:9', size: '1344x768', width: 1344, height: 768 }, // 视频封面 / 横屏
  { label: '3:2', size: '1280x832', width: 1280, height: 832 }, // 相机横构图（沿用，实际 1.538）
  { label: '4:3', size: '1152x864', width: 1152, height: 864 }, // 相机横构图 / 微博
  { label: '5:4', size: '1120x896', width: 1120, height: 896 }, // 商品方图 / 印刷
  // 方形
  { label: '1:1', size: '1024x1024', width: 1024, height: 1024 }, // 主图 / 头像 / 朋友圈
  // 竖版：由方到长
  { label: '4:5', size: '896x1120', width: 896, height: 1120 }, // 小红书 / IG 竖版
  { label: '3:4', size: '864x1152', width: 864, height: 1152 }, // 小红书 / 淘宝主图
  { label: '2:3', size: '832x1280', width: 832, height: 1280 }, // 相机竖构图（沿用，实际 0.65）
  { label: '9:16', size: '768x1344', width: 768, height: 1344 }, // 短封面 / 手机全屏
  { label: '1:2', size: '672x1344', width: 672, height: 1344 }, // 长竖图 / 手机壁纸
]

/**
 * 菜单里的比例方块，按横/方/竖分组，组内按宽高比排好序（横版由宽到窄、竖版由方到长）。
 *
 * 分组和排序都是算出来的而不是手写的：以后往 `ratioOptions` 里加 7:5 之类的档位，
 * 它会自己落到对应分组并插到正确位置，不用再回来改模板。
 */
const ratioGroups = computed(() => {
  const visual = ratioOptions
    .map((item, index) => ({ item, index, aspect: item.width / item.height }))
    .filter(({ item }) => item.size !== 'auto')
  return [
    {
      key: 'landscape',
      title: '横版',
      items: visual
        .filter(({ item }) => item.width > item.height)
        .sort((a, b) => b.aspect - a.aspect),
    },
    {
      key: 'square',
      title: '方形',
      items: visual.filter(({ item }) => item.width === item.height),
    },
    {
      key: 'portrait',
      title: '竖版',
      items: visual
        .filter(({ item }) => item.width < item.height)
        .sort((a, b) => b.aspect - a.aspect),
    },
  ].filter((group) => group.items.length > 0)
})

const countOptions = [1, 2, 3, 4]

/** 侧栏「模型」入口（与设计稿一致）：能切模型的直接切，其余提示接口缺失 */
interface SidebarModel {
  key: string
  name: string
  icon: string
  color: string
  tag?: string
  /** 对应的生成模型 key；有值时点击即切换模型 */
  modelKey?: string
}

const sidebarModelVisuals = [
  { icon: 'ri-magic-line', color: 'text-amber-500' },
  { icon: 'ri-palette-line', color: 'text-pink-500' },
  { icon: 'ri-space-ship-line', color: 'text-purple-500' },
  { icon: 'ri-image-2-line', color: 'text-cyan-500' },
]
const sidebarUtilityModels: SidebarModel[] = [
  {
    key: 'seedance',
    name: 'Seedance 2.0',
    icon: 'ri-movie-2-line',
    color: 'text-emerald-500',
    tag: 'new',
  },
  { key: 'edit', name: '动动嘴P图', icon: 'ri-scissors-cut-line', color: 'text-amber-500' },
  {
    key: 'comic',
    name: '漫画创作',
    icon: 'ri-book-read-line',
    color: 'text-indigo-500',
    tag: 'new',
  },
  {
    key: 'enhance',
    name: 'AI图片画质增强',
    icon: 'ri-sparkling-2-line',
    color: 'text-teal-500',
    tag: 'new',
  },
]
const sidebarModels = computed<SidebarModel[]>(() => [
  ...modelOptions.value.map((item, index) => {
    const visual = sidebarModelVisuals[index % sidebarModelVisuals.length]!
    return {
      key: item.modelKey,
      name: item.label,
      icon: visual.icon,
      color: visual.color,
      tag: item.free ? 'free' : undefined,
      modelKey: item.modelKey,
    }
  }),
  ...sidebarUtilityModels,
])

/** 侧栏「图片创作工具」下的分组（与设计稿一致） */
const sidebarToolGroups = [
  {
    key: 'core',
    title: '核心功能',
    wrap: 'pt-2',
    list: 'space-y-0.5',
    items: [
      { name: '图片处理', icon: 'ri-magic-line', color: 'text-teal-500' },
      { name: '图片修复', icon: 'ri-tools-line', color: 'text-teal-500' },
      { name: '智能抠图', icon: 'ri-scissors-line', color: 'text-teal-500' },
      { name: '人像处理', icon: 'ri-emotion-happy-line', color: 'text-teal-500' },
      { name: '场景优化', icon: 'ri-landscape-line', color: 'text-teal-500' },
    ],
  },
  {
    key: 'edit',
    title: '编辑与优化',
    wrap: 'pt-2',
    list: 'space-y-0.5',
    items: [
      { name: '风格转换', icon: 'ri-palette-line', color: 'text-blue-500' },
      { name: '色彩调整', icon: 'ri-contrast-2-line', color: 'text-blue-500' },
      { name: '细节优化', icon: 'ri-focus-3-line', color: 'text-blue-500' },
      { name: '特效处理', icon: 'ri-brush-3-line', color: 'text-blue-500' },
    ],
  },
  {
    key: 'lab',
    title: '创意实验室',
    wrap: 'pt-2',
    list: 'space-y-0.5',
    items: [
      { name: '创意设计', icon: 'ri-lightbulb-line', color: 'text-emerald-500' },
      { name: '图片融合', icon: 'ri-stack-line', color: 'text-emerald-500' },
      { name: '智能识别', icon: 'ri-eye-line', color: 'text-emerald-500' },
      { name: '批量处理', icon: 'ri-file-copy-2-line', color: 'text-emerald-500' },
      { name: '其他', icon: 'ri-more-fill', color: 'text-emerald-500' },
    ],
  },
  {
    key: 'more',
    title: '更多工具',
    wrap: 'pt-2 pb-6',
    list: '',
    items: [
      { name: '全部', icon: 'ri-apps-line', color: 'text-teal-600' },
      { name: '全部模型', icon: 'ri-grid-fill', color: 'text-teal-600' },
    ],
  },
]

/**
 * 输入区状态由模块级 `paintingDraft` 托管：切到别的栏目会卸载本页，挂在实例上的
 * 描述、参考图和参数都会没，回来时用户看不到自己刚提交了什么（生成其实还在跑）。
 * 这里包成 computed，只为让原有的 `prompt.value = …` 写法保持不变。
 */
const prompt = computed({
  get: () => paintingDraft.prompt,
  set: (value: string) => {
    paintingDraft.prompt = value
  },
})
// 本页只做图片；"视频"只在次级导航与能力卡片上作为跳转入口（见 goToVideoGeneration），
// 工具条上不再有图片/视频二选一，所以这里没有视频态需要维护。
const selectedTool = ref(DEFAULT_TOOL)
const modelIndex = computed({
  get: () => {
    const key = paintingDraft.modelKey
    if (!key) return 0
    const index = modelOptions.value.findIndex((item) => item.modelKey === key)
    return index >= 0 ? index : 0
  },
  set: (value: number) => {
    paintingDraft.modelKey = modelOptions.value[value]?.modelKey || ''
  },
})
const ratioIndex = computed({
  get: () => paintingDraft.ratioIndex,
  set: (value: number) => {
    paintingDraft.ratioIndex = value
  },
})
const selectedCount = computed({
  get: () => paintingDraft.count,
  set: (value: number) => {
    paintingDraft.count = value
  },
})
/**
 * 是否正在生成。状态放在模块级单例里：组件被卸载（切到别的栏目）后再回来，
 * 按钮的「生成中…」和结果区骨架都还能恢复，不需要等生成完刷新。
 */
const submitting = computed(() => paintingJob.busy)
const uploading = ref(false)

/**
 * 生成成功的一次性脉冲。
 *
 * <p>失败和成功走的是同一个 try，所以这个态**不能**写在 finally 里 —— 那会让失败也「庆祝」
 * 一次。只有在确认真的出了图之后，才显式调用 `triggerGeneratePulse()`。</p>
 */
const generatePulse = ref(false)
let pulseTimer: number | undefined

function triggerGeneratePulse() {
  // 先落回 false、下一帧再置 true：连续两次成功时 class 才有「重新加上」的过程，
  // 否则第二次点动画不会重播。
  generatePulse.value = false
  void nextTick(() => {
    generatePulse.value = true
    window.clearTimeout(pulseTimer)
    pulseTimer = window.setTimeout(() => {
      generatePulse.value = false
    }, 320)
  })
}

const selectedModel = computed(() => modelOptions.value[modelIndex.value])
const selectedRatio = computed(() => ratioOptions[ratioIndex.value] ?? ratioOptions[0]!)
const selectedModelLabel = computed(() => selectedModel.value?.label || '暂无可用模型')
const selectedModelDesc = computed(() => selectedModel.value?.desc || '请稍后重试或联系管理员')
const consumePointsText = computed(() =>
  selectedModel.value ? modelPointsText(selectedModel.value) : '暂不可用',
)

function modelPointsText(model: ModelOption): string {
  if (!SHOW_POINTS) return ''
  if (model.free) return '免费'
  return model.points > 0 ? `${model.points} 积分` : '按实际用量'
}

/** 下拉面板（模型 / 比例 / 张数）当前展开项 */
const openMenu = ref<'' | 'model' | 'ratio' | 'count'>('')
function toggleMenu(name: 'model' | 'ratio' | 'count') {
  openMenu.value = openMenu.value === name ? '' : name
}
function closeMenu() {
  openMenu.value = ''
}

/**
 * 点选工具后的三种走向，见 `toolSupport.ts`：
 * 1. 能直接生成 → 切换生成方式；
 * 2. 只是提示词模板 → 把模板填进输入框，用户改完就能生成；
 * 3. 都还没有 → 只提示，**不改变当前生成方式**（顶掉「文生图」会让整页卡成
 *    「选什么都不能生成」），提交时还有一道 `isToolReady` 兜底。
 */
function setTool(name: string) {
  const { select, promptText, notice } = resolveToolClick(name)
  if (select) {
    selectedTool.value = select
    return
  }
  if (promptText) {
    // 覆盖是故意的：模板是一整段完整描述，和用户写了一半的句子拼在一起反而更糟。
    // 但要说清是「替换」而不是「追加」，否则用户会以为自己的文字还在。
    const replaced = prompt.value.trim().length > 0
    prompt.value = promptText
    message.success(
      replaced ? `已用「${name.trim()}」的模板替换原来的提示词` : (notice ?? '已填入提示词模板'),
    )
    focusPrompt()
    return
  }
  if (notice) message.info(notice)
}

/* ============================ 参考图上传 ============================ */

const MAX_REFERENCES = 4
const fileInput = ref<HTMLInputElement | null>(null)
const references = computed<PaintingReference[]>({
  get: () => paintingDraft.references,
  set: (value: PaintingReference[]) => {
    paintingDraft.references = value
  },
})

/**
 * 拖拽高亮。
 *
 * <p>不用 dragenter/dragleave 配深度计数：那样只要漏掉一次 leave（拖到浏览器外松手、
 * 按 Esc 取消、拖出窗口），高亮就会永久卡住，而且很难复现。这里改成
 * 「dragover 持续点亮 + dragleave 且指针真的离开容器才熄灭」——dragover 在指针停留期间
 * 每帧都触发，状态被意外清掉也能立刻自愈。</p>
 */
const composerEl = ref<HTMLElement | null>(null)
const dragActive = ref(false)

/** 拖选中的文字进来也会触发 dragover，但松手什么都不会发生，点亮高亮等于骗用户 */
function acceptsFileDrag(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

function onDragOver(event: DragEvent) {
  if (!acceptsFileDrag(event)) return
  dragActive.value = true
}

function onDragLeave(event: DragEvent) {
  const next = event.relatedTarget as Node | null
  if (next && composerEl.value?.contains(next)) return
  dragActive.value = false
}

/** 拖到已满时不能还说「松开即可添加」，那会让人以为刚才那张没进去 */
const dropHintText = computed(() =>
  references.value.length >= MAX_REFERENCES
    ? '参考图已满，先移除一张再拖入'
    : '松开即可添加为参考图',
)
const uploadLabel = computed(() =>
  references.value.length ? `${references.value.length}/${MAX_REFERENCES}` : '参考图',
)

function pickFile() {
  if (!requireLogin()) return
  if (references.value.length >= MAX_REFERENCES) {
    message.info(`最多添加 ${MAX_REFERENCES} 张参考图`)
    return
  }
  fileInput.value?.click()
}

function createReferenceId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

async function uploadFiles(files: File[]) {
  if (!requireLogin()) return
  if (uploading.value) {
    message.info('参考图正在上传，请稍候')
    return
  }
  const available = MAX_REFERENCES - references.value.length
  if (available <= 0) {
    message.info(`最多添加 ${MAX_REFERENCES} 张参考图`)
    return
  }
  const images = files.filter((file) => file.type.startsWith('image/')).slice(0, available)
  if (!images.length) return
  if (files.filter((file) => file.type.startsWith('image/')).length > available) {
    message.info(`最多添加 ${MAX_REFERENCES} 张参考图`)
  }

  uploading.value = true
  let uploadedCount = 0
  let failedName = ''
  try {
    for (const file of images) {
      const reference: PaintingReference = {
        id: createReferenceId(),
        file,
        previewUrl: URL.createObjectURL(file),
        fileName: file.name,
        uploaded: null,
      }
      references.value = [...references.value, reference]
      try {
        const image = await uploadPaintingAsset(file)
        const stillAttached = references.value.some((item) => item.id === reference.id)
        if (!stillAttached) {
          if (image.fileId !== null) void removePaintingImage(image.fileId).catch(() => undefined)
          continue
        }
        references.value = references.value.map((item) =>
          item.id === reference.id ? { ...item, uploaded: image } : item,
        )
        uploadedCount += 1
      } catch {
        failedName ||= file.name
        references.value = references.value.filter((item) => item.id !== reference.id)
        URL.revokeObjectURL(reference.previewUrl)
      }
    }
    if (uploadedCount) {
      selectedTool.value = '参考图重绘'
      message.success(`已添加 ${uploadedCount} 张参考图，生成时会一起提交`)
    }
    if (failedName) {
      message.error(`「${failedName}」上传失败，请重试`)
    }
  } finally {
    uploading.value = false
  }
}

function removeReference(id: string) {
  if (submitting.value) {
    message.info('图片生成中，暂时不能移除参考图')
    return
  }
  const reference = references.value.find((item) => item.id === id)
  if (!reference) return
  if (paintingDraft.autoReferenceId === id) paintingDraft.autoReferenceId = null
  references.value = references.value.filter((item) => item.id !== id)
  URL.revokeObjectURL(reference.previewUrl)
  if (reference.uploaded?.fileId !== null && reference.uploaded?.fileId !== undefined) {
    void removePaintingImage(reference.uploaded.fileId).catch(() => undefined)
  }
}

async function applyContinuousReference(url: string, owner: string, runId: number) {
  const isCurrent = () => paintingDraft.continuousReference && auth.isLoggedIn && String(auth.user?.id) === owner && paintingJob.runId === runId
  const oldId = paintingDraft.autoReferenceId
  if (!isCurrent()) return
  if (references.value.length >= MAX_REFERENCES && !references.value.some((r) => r.id === oldId)) {
    message.warning('参考图已满，无法自动添加最新作品')
    return
  }
  try {
    const blob = await fetchMediaBlob(url)
    if (!isCurrent()) return
    const file = new File([blob], 'generated-reference.png', { type: blob.type || 'image/png' })
    const uploaded = await uploadPaintingAsset(file)
    if (!isCurrent()) return
    const old = references.value.find((r) => r.id === oldId)
    if (old) {
      references.value = references.value.filter((r) => r.id !== oldId)
      URL.revokeObjectURL(old.previewUrl)
      if (old.uploaded?.fileId != null) void removePaintingImage(old.uploaded.fileId).catch(() => undefined)
    }
    if (references.value.length >= MAX_REFERENCES) return
    const id = createReferenceId()
    references.value = [...references.value, { id, file, fileName: file.name, previewUrl: URL.createObjectURL(file), uploaded }]
    paintingDraft.autoReferenceId = id
    selectedTool.value = '参考图重绘'
  } catch {
    message.warning('最新作品未能自动添加为参考图，请手动添加')
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  void uploadFiles(files)
}

function onPaste(event: ClipboardEvent) {
  const files = Array.from(event.clipboardData?.files ?? [])
  if (!files.length) return
  event.preventDefault()
  void uploadFiles(files)
}

function onDrop(event: DragEvent) {
  dragActive.value = false
  const files = Array.from(event.dataTransfer?.files ?? [])
  if (!files.length) return
  void uploadFiles(files)
}

/* ============================ 生成结果 ============================ */

/** 每页作品数：一页装满 5 列 × 5 行左右，翻页次数不会太碎 */
const GALLERY_PAGE_SIZE = 24
const results = ref<PaintingGalleryItem[]>([])
const loadingGallery = ref(false)
const loadingMoreGallery = ref(false)
const galleryPage = ref(0)
const hasMoreGallery = ref(false)
const resultsEl = ref<HTMLElement | null>(null)

/**
 * 结果图的放大预览地址（空 = 不显示灯箱）。
 *
 * <p>生成出来的图只有 1:1 缩略，细节（文字、手部、商品 logo）看不出来，而「下载下来再看」是
 * 一个很不合理的第二步。每个结果卡片共用一个灯箱实例，地址存在这里、由卡片点击写入。</p>
 */
const previewKey = ref('')
const previewItems = computed(() => results.value.filter((item) => Boolean(media.displayUrl(item.url))))
const previewIndex = computed(() => previewItems.value.findIndex((item) => resultKey(item) === previewKey.value))
const previewItem = computed(() => previewItems.value[previewIndex.value])
function movePreview(delta: number) {
  const next = previewItems.value[previewIndex.value + delta]
  if (next) previewKey.value = resultKey(next)
}
watch(previewItems, () => {
  if (previewKey.value && previewIndex.value < 0) previewKey.value = ''
})
watch(() => [auth.isLoggedIn, auth.user?.id] as const, () => { previewKey.value = '' }, { flush: 'sync' })

function scrollToResults() {
  resultsEl.value?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

/**
 * 结果卡片的稳定 key。
 *
 * <p>只认附件 ID（或归一化地址），**不带时间**：乐观条目和服务端条目的 `createdAt`
 * 不是同一个字符串（`Instant` 走 UTC 带 Z，`LocalDateTime` 是本地无 Z），
 * 带上就等于没去重 —— 生成完切页回来会看到两张同图（见 `@/utils/workItemKey`）。</p>
 */
function resultKey(item: PaintingGalleryItem): string {
  return workItemKey(item)
}

/** 页面是否还在：生成可能在用户切走之后才结束，那时不能再往已卸载的 ref 里写 */
let pageAlive = false

/**
 * 页面是不是正在被卸载（刷新 / 关标签）。
 *
 * <p>刷新会把那条同步长请求掐断，`finally` 照样会跑。如果这时顺手把快照清了，
 * 「刷新后接回任务」就永远等不到东西——而刷新恰恰是它唯一要服务的场景。</p>
 */
let pageUnloading = false
function markPageUnloading() {
  pageUnloading = true
}

/**
 * 把一次生成的结果交给页面。
 *
 * <p>统一先进 `paintingJob.pending`，再由「当前挂着的那个页面」的 watch 领走（见
 * {@link drainPendingResults}）：生成可能在上一个组件实例的闭包里才结束，直接写本实例的
 * `results` 会写进一个已经不渲染的 ref，用户切回来就看不到。</p>
 */
function deliverResults(items: PaintingGalleryItem[], ownerId: string, runId: number) {
  if (!items.length) return
  if (!auth.isLoggedIn || String(auth.user?.id) !== ownerId) return
  if (paintingJob.ownerId !== ownerId || paintingJob.runId !== runId) return
  paintingJob.pendingOwnerId = ownerId
  paintingJob.pending = [...items, ...paintingJob.pending]
}

/** 回到页面时补上「离开期间生成好的」结果；服务端列表已收录的按附件 ID 去重 */
function drainPendingResults() {
  const ownerId = auth.isLoggedIn ? String(auth.user?.id) : null
  if (!ownerId || paintingJob.pendingOwnerId !== ownerId) {
    paintingJob.pending = []
    paintingJob.pendingOwnerId = null
    return
  }
  const queued = paintingJob.pending.splice(0)
  paintingJob.pendingOwnerId = null
  if (!queued.length) return
  const fresh = dedupeWorkItems(results.value, queued)
  if (!fresh.length) return
  results.value = [...fresh, ...results.value]
  void media.loadMany(fresh.map((item) => item.url))
}

// 生成可能在别的页面里结束：结果一进队列就立刻领走，不必等用户切页回来
watch(
  () => paintingJob.pending.length,
  () => drainPendingResults(),
)

/** 刷新后接回上一次生成用的轮询句柄 */
let inflightTimer: ReturnType<typeof setInterval> | undefined
/** 恢复轮询的间隔：出图是秒级到分钟级，4 秒一次足够，也不会给列表接口添负担 */
const INFLIGHT_POLL_MS = 4000

function stopInflightPolling() {
  if (inflightTimer) clearInterval(inflightTimer)
  inflightTimer = undefined
}

/** 提交那一刻已在列表里的 fileId，供「参考图重绘」这条没有会话的路径在刷新后认出新图 */
function snapshotFileIds(): number[] {
  return results.value
    .map((item) => item.fileId)
    .filter((id): id is number => typeof id === 'number' && id > 0)
}

/**
 * 刷新后接回刷新前那次生成。
 *
 * <p>为什么不能重发请求：`POST /images/generations` 是同步长请求，刷新只是断开了浏览器这端，
 * 服务端仍在生成并会把图落库。重发等于让用户为同一张图付两次钱。
 *
 * <p>所以这里什么都不发，只做两件事：把骨架恢复出来（让用户知道「还在跑」），
 * 然后盯着快照里的那个会话 id，等它的新图出现在作品列表里。
 */
function resumeInflightJob() {
  // 内存里已经有一个在跑（切页回来就是这种情况），别再起一个轮询
  if (paintingJob.busy) return
  // 未登录时作品列表本来就取不到，恢复出来只会是个转不停的骨架
  if (!auth.isLoggedIn) return
  const info = readInflight(auth.user?.id)
  if (!info) return

  paintingJob.ownerId = info.ownerId
  const runId = ++paintingJob.runId
  paintingJob.busy = true
  paintingJob.startedAt = info.startedAt
  paintingJob.pendingCount = info.pendingCount

  const tick = async () => {
    if (paintingJob.runId !== runId || paintingJob.ownerId !== info.ownerId) return
    try {
      const page = await fetchPaintingGallery(0, 24)
      if (paintingJob.runId !== runId || String(auth.user?.id) !== info.ownerId) return
      // 文生图挂在自己的会话下，按会话 id 认；参考图重绘没有会话，按「提交时还没有的 fileId」认
      const known = new Set(info.knownFileIds)
      // 留 3 秒余量抵掉前后端时钟差与图片上传耗时，避免刚好卡在边界上的那张被漏掉
      const notBefore = info.startedAt - 3000
      const arrived =
        info.conversationId > 0
          ? page.items.filter((item) => item.conversationId === info.conversationId)
          : page.items.filter((item) => {
              if (typeof item.fileId !== 'number' || item.fileId <= 0) return false
              if (known.has(item.fileId)) return false
              // 提交时列表是空的（刚进页面就点生成）就没有基线可比，退回按时间认：
              // 只收提交之后出现的那几张，否则会把历史作品全当成这次的结果插进来
              const at = Date.parse(item.createdAt)
              return !Number.isFinite(at) || at >= notBefore
            })
      if (arrived.length) {
        stopInflightPolling()
        forgetInflight()
        paintingJob.busy = false
        deliverResults(arrived, info.ownerId, runId)
        message.success(`刷新前的生成已完成，共 ${arrived.length} 张`)
        return
      }
    } catch (error) {
      if (paintingJob.runId !== runId || String(auth.user?.id) !== info.ownerId) return
      // 鉴权失效再轮询也没用：停下但保留快照，重新登录后进页面还能接回来
      const status = httpStatusOf(error)
      if (status === 401 || status === 403) {
        stopInflightPolling()
        if (paintingJob.runId === runId) paintingJob.busy = false
        return
      }
      // 其余（网络抖动、5xx）不打断：单次失败就放弃会让结果永远回不来，下一轮再试
    }
    if (Date.now() - info.startedAt > INFLIGHT_MAX_WAIT_MS) {
      stopInflightPolling()
      forgetInflight()
        if (paintingJob.runId === runId) paintingJob.busy = false
      message.warning('刷新前的生成仍未返回，结果可在历史记录里查看')
    }
  }

  void tick()
  inflightTimer = setInterval(() => void tick(), INFLIGHT_POLL_MS)
}

/** 正在进行的单卡操作（下载 / 复制 / 删除），用来给图标即时反馈 */
const actingResult = ref<Record<string, 'download' | 'copy' | 'delete'>>({})
/** 刚刚完成的操作，短暂显示对勾 */
const doneResult = ref<Record<string, 'download' | 'copy'>>({})

function setActing(key: string, action: 'download' | 'copy' | 'delete' | '') {
  const next = { ...actingResult.value }
  if (action) next[key] = action
  else delete next[key]
  actingResult.value = next
}

function flashDone(key: string, action: 'download' | 'copy') {
  doneResult.value = { ...doneResult.value, [key]: action }
  window.setTimeout(() => {
    const next = { ...doneResult.value }
    delete next[key]
    doneResult.value = next
  }, 1400)
}

/**
 * 结果区渲染槽位：生成中的骨架 + 已有作品。
 *
 * <p>骨架数量跟这次要出的张数对齐（带参考图时按参考图数估），最多 4 张 ——
 * 原来只放一张「生成中」占位卡，用户看不出这次要出几张，出图时页面还会抖一下。</p>
 *
 * <p>`order` 是交错淡入的序号，封顶 8：一次加载 24 张时若按真实序号排，
 * 最后一张要等一秒多才出现，反而像卡住了。</p>
 */
type ResultSlot =
  | { kind: 'pending'; key: string }
  | { kind: 'item'; key: string; order: number; item: PaintingGalleryItem }

const resultSlots = computed<ResultSlot[]>(() => {
  const slots: ResultSlot[] = []
  if (submitting.value) {
    // 骨架数量读的是「提交时的张数」而非当前表单：切页回来时表单可能已经重置
    const pending = Math.min(Math.max(paintingJob.pendingCount, 1), 4)
    for (let index = 0; index < pending; index += 1) {
      slots.push({ kind: 'pending', key: `pending-${index}` })
    }
  }
  results.value.forEach((item, index) => {
    slots.push({ kind: 'item', key: resultKey(item), order: Math.min(index, 8), item })
  })
  return slots
})

/** 作品列表 = 会话（作品） + 附件（图片），后端没有独立作品表 */
async function loadGallery() {
  loadingGallery.value = true
  try {
    const page = await fetchPaintingGallery(0, GALLERY_PAGE_SIZE)
    results.value = page.items
    galleryPage.value = 0
    hasMoreGallery.value = page.hasMore
    void media.loadMany(page.items.map((item) => item.url))
  } catch {
    // 未登录 / 后端未启动时不打断页面，生成时再给出明确报错
  } finally {
    loadingGallery.value = false
  }
}

/**
 * 加载更早的作品。
 *
 * 以前只取第一页 60 张，第 61 张起在页面上「凭空消失」；后端一直是分页的，缺的只是这个入口。
 * 新生成的作品会插到列表最前，导致同一张图跨页出现，所以合并时按附件 ID 去重。
 */
async function loadMoreGallery() {
  if (loadingMoreGallery.value || !hasMoreGallery.value) return
  loadingMoreGallery.value = true
  try {
    const nextPage = galleryPage.value + 1
    const page = await fetchPaintingGallery(nextPage, GALLERY_PAGE_SIZE)
    const fresh = dedupeWorkItems(results.value, page.items)
    results.value = [...results.value, ...fresh]
    galleryPage.value = nextPage
    hasMoreGallery.value = page.hasMore
    void media.loadMany(fresh.map((item) => item.url))
  } catch (error) {
    message.error(toUserMessage(error, 'load'))
  } finally {
    loadingMoreGallery.value = false
  }
}

/** 全站统一用户可读失败文案（后端为主，此处兜底） */
function describeError(error: unknown): string {
  return toUserMessage(error, 'generate')
}

function fileIdOf(url: string): number | null {
  const match = url.match(/\/files\/(\d+)\/content(?:[?#]|$)/)
  const fileId = Number(match?.[1] ?? 0)
  return fileId > 0 ? fileId : null
}

/**
 * 结果卡片的悬浮提示：上游改写提示词时，把「实际使用的那句」一并显示。
 *
 * <p>支持提示词改写的网关（如 DALL·E 3）会返回 `revised_prompt`，真正驱动出图的是它而
 * 不是输入框里的原文；GPT Image 系列不返回这个字段，所以提示只在有值时才出现。用户写
 * 「数字 9」却拿到一张风景时，先看这里就能区分「上游把提示词改了」还是「我们发错了内容」。</p>
 */
function promptHint(item: PaintingGalleryItem): string {
  const original = (item.prompt || '').trim()
  const revised = (item.revisedPrompt || '').trim()
  if (!revised || revised === original) return original
  return `${original}\n\n上游实际使用：${revised}`
}

async function generateReferencedImages(
  requestPrompt: string,
  modelKey: string,
): Promise<{ urls: string[]; failedCount: number }> {
  const images = references.value.map((reference) => reference.file)
  const aspectRatio = selectedRatio.value.size === 'auto' ? undefined : selectedRatio.value.label
  const requests = Array.from({ length: selectedCount.value }, () =>
    generateCanvasImage({
      prompt: requestPrompt,
      imageModel: modelKey,
      aspectRatio,
      resolution: '1K',
      images,
      // 画布接口被本页复用做「参考图重绘」，不声明来源会被记成 canvas 产物，
      // 于是切页回来 `/files?source=painting` 里找不到它（作品凭空消失）。
      source: 'painting',
    }),
  )
  const settled = await Promise.allSettled(requests)
  const urls: string[] = []
  let firstError: unknown

  for (const result of settled) {
    if (result.status === 'fulfilled') {
      urls.push(result.value.url)
    } else {
      firstError ??= result.reason
    }
  }
  if (!urls.length) {
    throw firstError instanceof Error ? firstError : new Error('参考图生成失败')
  }
  return { urls, failedCount: settled.length - urls.length }
}

async function submitGeneration() {
  if (!requireLogin()) return
  const requestOwnerId = String(auth.user?.id ?? '')
  if (!requestOwnerId) return
  const model = selectedModel.value
  if (!modelOptions.value.length) {
    message.warning('暂无可用模型，请联系管理员检查模型版本组配置')
    return
  }
  if (!model) {
    message.warning('请先选择图片模型')
    return
  }
  if (uploading.value) {
    message.info('参考图正在上传，请稍候再生成')
    return
  }
  const text = prompt.value.trim()
  if (!text) {
    message.warning('请描述想生成的画面')
    return
  }
  if (!isToolReady(selectedTool.value)) {
    // 关键的一行 return：不拦下来就会按文生图真实提交，用户以为在做专用处理。
    message.warning(`「${selectedTool.value}」即将上线，请先切换到「文生图」或「参考图重绘」`)
    return
  }

  paintingJob.busy = true
  paintingJob.ownerId = requestOwnerId
  const runId = ++paintingJob.runId
  paintingJob.startedAt = Date.now()
  paintingJob.pendingCount = Math.min(Math.max(selectedCount.value, 1), 4)
  /*
   * 先落一份「待定」快照：会话 id 要等 /conversations 回来才有，但用户完全可能在那之前
   * 就刷新——没有这份，最早的那几秒刷新等于什么都没记。拿到会话后 onConversation
   * 会用带 id 的版本覆盖它。
   */
  rememberInflight({
    ownerId: requestOwnerId,
    conversationId: 0,
    startedAt: paintingJob.startedAt,
    pendingCount: paintingJob.pendingCount,
    prompt: text,
    knownFileIds: snapshotFileIds(),
  })
  // 本轮真正出图的张数：0 表示「任务建了但没图」，那种情况不该有成功脉冲。
  let produced = 0
  // 本轮是否拿到了明确结论。刷新/断网时连接被掐断、没有任何 HTTP 状态，
  // 那种情况不能算「结束」——服务端可能还在画，快照要留给下一次加载接回。
  let settled = true
  try {
    if (references.value.length) {
      const generated = await generateReferencedImages(text, model.modelKey)
      const createdAt = new Date().toISOString()
      const created = generated.urls.map<PaintingGalleryItem>((url) => {
        const fileId = fileIdOf(url)
        return {
          fileId,
          url,
          owned: fileId !== null,
          mimeType: 'image/png',
          assetType: 'edit_result',
          revisedPrompt: text,
          prompt: text,
          conversationId: 0,
          createdAt,
        }
      })
      deliverResults(created, requestOwnerId, runId)
      // 出图成功后顺手补进 AI 画布素材库（失败静默，不影响出图）
      if (String(auth.user?.id) === requestOwnerId && paintingJob.runId === runId) {
        void syncImagesToCanvasLibrary(
          created.map((item) => item.url),
          { prompt: text, model: model.modelKey, label: 'AI 绘画' },
        )
      }
      produced = created.length
      if (created.length) await applyContinuousReference(created[created.length - 1]!.url, requestOwnerId, runId)
      if (generated.failedCount) {
        message.warning(
          `已生成 ${created.length} 张，另有 ${generated.failedCount} 张失败，可稍后重试`,
        )
      } else {
        message.success(`已使用 ${references.value.length} 张参考图生成 ${created.length} 张图片`)
      }
    } else {
      const painting = await createPainting(
        {
          prompt: text,
          model: model.modelKey,
          size: selectedRatio.value.size,
          width: selectedRatio.value.width,
          height: selectedRatio.value.height,
          count: selectedCount.value,
        },
        {
          isCurrentOwner: () => String(auth.user?.id ?? '') === requestOwnerId && paintingJob.runId === runId,
          /*
           * 会话一建好就把快照落进 sessionStorage。
           * 这次生图是同步长请求，刷新会把浏览器这端断开而服务端照常跑完，
           * 只有提前记住会话 id，刷新后才知道该盯哪个会话的新图（见 resumeInflightJob）。
           */
          onConversation: (id) =>
            rememberInflight({
              ownerId: requestOwnerId,
              conversationId: id,
              startedAt: paintingJob.startedAt,
              pendingCount: paintingJob.pendingCount,
              prompt: text,
              knownFileIds: snapshotFileIds(),
            }),
        },
      )
      if (!painting.images.length) {
        message.warning('生成结果暂不可用，请稍后重试')
      } else {
        if (String(auth.user?.id) !== requestOwnerId || paintingJob.runId !== runId) return
        deliverResults(
          painting.images.map((image) => ({
            ...image,
            prompt: painting.prompt,
            conversationId: painting.id,
            createdAt: painting.createdAt,
          })),
          requestOwnerId,
          runId,
        )
        void syncImagesToCanvasLibrary(
          painting.images.map((image) => image.url),
          { prompt: painting.prompt, model: model.modelKey, label: 'AI 绘画' },
        )
        produced = painting.images.length
        await applyContinuousReference(painting.images[painting.images.length - 1]!.url, requestOwnerId, runId)
        /*
         * 同一批图返回了多个模型名，说明网关在多个渠道之间轮询；不同渠道对 size 的支持
         * 和提示词遵循度并不一致，这正是「这批发 21:9、下一张变 16:9」的典型来源。
         * 单独提示出来，免得继续按「前端偶发丢比例」排查。
         */
        const notes: string[] = []
        if (painting.servedModels.length > 1) {
          notes.push(`本批由多个模型产出（${painting.servedModels.join(' / ')}），比例或风格可能不一致`)
        }
        if (painting.failedCount > 0) {
          notes.push(`另有 ${painting.failedCount} 张未确认`)
        }
        if (notes.length) {
          message.warning(`已生成 ${painting.images.length} 张：${notes.join('；')}`)
        } else {
          message.success(`已生成 ${painting.images.length} 张图片`)
        }
      }
    }
    // 组件已卸载：结果已经进 paintingJob.pending，别再去动表单和滚动位置
    if (!pageAlive) return
    prompt.value = ''
    await nextTick()
    scrollToResults()
    if (produced > 0) triggerGeneratePulse()
  } catch (error) {
    // 没有 HTTP 状态说明连接是被掐断的（刷新 / 断网），不是服务端给出的失败结论
    settled = httpStatusOf(error) !== null
    message.error(describeError(error))
  } finally {
      if (paintingJob.runId === runId) paintingJob.busy = false
    /*
     * 有结论才清快照。刷新/关页面时这条请求是被卸载掐断的，不是「失败了」——
     * 清掉的话下一次加载就没东西可接，而刷新恰恰是快照唯一要服务的场景。
     */
    // pagehide 标记是双保险：个别场景下事件顺序可能晚于 finally
    if (paintingJob.runId === runId) {
      paintingJob.busy = false
      if (settled && !pageUnloading) forgetInflight()
    }
  }
}

async function deleteResult(item: PaintingGalleryItem) {
  if (!requireLogin()) return
  if (item.fileId === null) {
    message.warning('该图片由上游直链返回，无法删除')
    return
  }
  const fileId = item.fileId
  const key = resultKey(item)
  // 请求期间禁用图标：双击会连发两个 DELETE，第二个必然 404 弹一条莫名其妙的报错
  if (actingResult.value[key]) return

  // 删除不可逆，而这个附件可能还被电商历史、AI 对话、画布素材引用着。
  // 没有引用时保持原来的一键删除，不额外加一层确认去打断用户。
  const summary = summarizeFileUsages(await fetchFileUsages([fileId]).catch(() => []))
  const notice = usageNoticeNode(summary, '这张图')
  if (notice) {
    try {
      await ElMessageBox.confirm(notice, '这张图还在别处使用', {
        type: 'warning',
        confirmButtonText: '仍然删除',
        cancelButtonText: '取消',
      })
    } catch {
      return
    }
  }

  setActing(key, 'delete')
  try {
    await removePaintingImage(fileId)
    results.value = results.value.filter((entry) => entry.fileId !== fileId)
    message.success('已删除')
  } catch (error) {
    message.error(toUserMessage(error, 'delete'))
  } finally {
    setActing(key, '')
  }
}

async function downloadResult(item: PaintingGalleryItem) {
  if (!requireLogin()) return
  const key = resultKey(item)
  if (actingResult.value[key]) return
  setActing(key, 'download')
  try {
    await downloadMediaFile(item.url, `draw-${item.fileId ?? Date.now()}.png`)
    flashDone(key, 'download')
  } catch {
    message.error('图片下载失败，请确认登录状态后重试')
  } finally {
    setActing(key, '')
  }
}

/**
 * 复制提示词。
 *
 * <p>卡片上原本只有下载和删除。想拿同一段描述再画一次，只能从卡片上那一行被
 * 截断的文字里手动选 —— 而提示词经常是几十字，截断后根本选不全。</p>
 */
async function copyResultPrompt(item: PaintingGalleryItem) {
  const text = item.prompt?.trim()
  if (!text) {
    message.info('这条作品没有可复制的提示词')
    return
  }
  const key = resultKey(item)
  if (actingResult.value[key]) return
  setActing(key, 'copy')
  try {
    await navigator.clipboard.writeText(text)
    flashDone(key, 'copy')
  } catch {
    // 非 HTTPS 或浏览器拒绝授权时 writeText 会直接抛，不能静默失败
    message.warning('浏览器不允许写入剪贴板，请手动选择文字复制')
  } finally {
    setActing(key, '')
  }
}

/* ============================ 页面交互 ============================ */

const sidebarQuery = ref('')
const headerQuery = ref('')
const toolsOpen = ref(true)
const promptEl = ref<HTMLTextAreaElement | null>(null)

function matches(name: string) {
  const key = sidebarQuery.value.trim().toLowerCase()
  return !key || name.toLowerCase().includes(key)
}

/** 侧栏工具：按搜索词过滤；全部被过滤掉的分组不渲染 */
const sidebarGroups = computed(() =>
  sidebarToolGroups
    .map((group) => ({ ...group, items: group.items.filter((item) => matches(item.name)) }))
    .filter((group) => group.items.length > 0),
)

const matrixGroups = computed(() => {
  const key = headerQuery.value.trim().toLowerCase()
  if (!key) return TOOL_MATRIX
  return TOOL_MATRIX
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => item.name.toLowerCase().includes(key) || item.desc.toLowerCase().includes(key),
      ),
    }))
    .filter((group) => group.items.length > 0)
})

/** 回到顶部输入框，方便选中工具后直接写提示词 */
function focusPrompt() {
  window.scrollTo({ top: 0, behavior: 'smooth' })
  nextTick(() => promptEl.value?.focus())
}

/**
 * 输入法正在选词时按下的 Enter 属于「上屏」，不能当成提交。
 *
 * <p>`keyCode === 229` 是兜底：部分浏览器（Safari、旧版 Chrome）在 compositionend
 * 之后才派发 keydown，那一刻 `isComposing` 已经是 false，只看它会把用户刚打完的
 * 拼音直接提交出去。</p>
 */
function isComposingEnter(event: KeyboardEvent): boolean {
  return event.isComposing || event.keyCode === 229
}

/**
 * 提示词输入框的快捷键：**Enter 立即生成，Ctrl / Cmd + Enter 换行**。
 *
 * <p>为什么换行要改成组合键：这个框的主用途是「写完就出图」，回车是最顺手的提交
 * 动作；多行断句是少数情况，用组合键表达更划算。</p>
 *
 * <p>Shift / Alt + Enter 不拦，交给浏览器原生换行——这两个组合用户本来就按成了
 * 「换行」，拦下来反而会让多行提示词写不出来。</p>
 */
function onPromptKeydown(event: KeyboardEvent) {
  if (isComposingEnter(event)) return
  // Shift / Alt + Enter：保持原生换行
  if (event.shiftKey || event.altKey) return

  event.preventDefault()

  if (event.ctrlKey || event.metaKey) {
    insertPromptLineBreak()
    return
  }

  // 生成中不重复提交（按钮此时是 disabled，键盘也得跟着失效）；空提示词直接忽略，
  // 免得随手按一下回车就弹一句「请描述想生成的画面」
  if (submitting.value) return
  if (!prompt.value.trim()) return
  void submitGeneration()
}

/**
 * 在光标处插入换行。
 *
 * <p>Ctrl+Enter 已经被 `preventDefault` 掉了，浏览器不会再自己补 `\n`，所以这里
 * 手动改值并把光标移到换行之后，否则连按两次会一直插在开头。</p>
 */
function insertPromptLineBreak() {
  const el = promptEl.value
  const value = prompt.value
  if (!el) {
    prompt.value = `${value}\n`
    return
  }
  const start = el.selectionStart ?? value.length
  const end = el.selectionEnd ?? start
  prompt.value = `${value.slice(0, start)}\n${value.slice(end)}`
  void nextTick(() => {
    const caret = start + 1
    el.focus()
    el.setSelectionRange(caret, caret)
  })
}

function goHome() {
  router.push(chatHomeLocation())
}

function goGallery() {
  if (!results.value.length) {
    message.info('暂无作品')
    return
  }
  scrollToResults()
}

async function loadModels() {
  try {
    const models = await fetchPaintingModels({ force: true })
    // 优先用草稿里记住的模型：切页回来时列表还没加载，selectedModel 一定是空的
    const currentKey = paintingDraft.modelKey || selectedModel.value?.modelKey || ''
    if (!models.length) {
      modelOptions.value = []
      modelIndex.value = 0
      return
    }
    modelOptions.value = models.map((item) => ({
      label: item.modelName,
      modelKey: item.modelKey,
      points: item.consumePoints,
      desc: item.description || item.company || '图像版本组',
      free: item.free,
    }))
    const index = modelOptions.value.findIndex((item) => item.modelKey === currentKey)
    modelIndex.value = index >= 0 ? index : 0
    if (currentKey && index < 0) {
      message.info('原图片模型已不可用，请重新选择')
    }
  } catch (error) {
    modelOptions.value = []
    modelIndex.value = 0
    message.error(toUserMessage(error, 'load'))
  }
}

/**
 * 侧栏模型入口 → 切换图像模型。
 * 侧栏当前整体隐藏（见 `SHOW_PAINTING_SIDEBAR`），这几个没有 `modelKey` 的入口
 * 只在将来打开侧栏时才会被点到；到那时它们应当各自跳到对应页面
 * （视频页 / 智能修图页），而不是留一句「接口暂未提供」。
 */
function pickSidebarModel(item: SidebarModel) {
  if (item.modelKey !== undefined) {
    setModelByKey(item.modelKey)
    return
  }
  message.info(`「${item.name}」即将上线`)
}

function setModelByKey(modelKey: string) {
  const index = modelOptions.value.findIndex((item) => item.modelKey === modelKey)
  if (index >= 0) {
    modelIndex.value = index
    message.success(`已切换模型：${modelOptions.value[index]!.label}`)
  }
}

function chooseModel(index: number) {
  modelIndex.value = index
  closeMenu()
}

function chooseRatio(index: number) {
  ratioIndex.value = index
  closeMenu()
}

/**
 * 比例方块的展示尺寸：把 width/height 等比缩放进 `box` 见方的框里。
 *
 * <p>直接写死每个比例的宽高会漏掉「改一个数字忘了改另一个」，这里按真实比例算，
 * 21:9 自然画成扁条、9:16 画成竖条，加新比例时只改表、不用碰样式。</p>
 */
function ratioShapeStyle(option: RatioOption, box = 26): Record<string, string> {
  if (option.size === 'auto' || !option.width || !option.height) {
    return { width: `${Math.round(box * 0.62)}px`, height: `${Math.round(box * 0.62)}px` }
  }
  const ratio = option.width / option.height
  const width = ratio >= 1 ? box : Math.max(5, Math.round(box * ratio))
  const height = ratio >= 1 ? Math.max(5, Math.round(box / ratio)) : box
  return { width: `${Math.round(width)}px`, height: `${height}px` }
}

function chooseCount(value: number) {
  selectedCount.value = value
  closeMenu()
}

/**
 * 视频不走本页：这里只有文生图/图生图两种提交方式，`genMode = 'video'` 唯一的效果
 * 是在点生成时弹一句「接口暂未提供」。视频有自己的一整页（模型、时长、首尾帧都在那边），
 * 所以"切到视频"直接把人送到那儿，而不是留一个永远点不出结果的空壳模式。
 */
function goToVideoGeneration() {
  void router.push('/video-generation')
}

/** 顶栏「做电商」：电商工具有自己的整页工作台，这里只负责把人送过去。 */
function goToECommerce() {
  void router.push('/e-commerce')
}

/* ============================ 图片创作工具库 ============================ */

/**
 * 工具库是**同一 URL 下的一个视图**，不是新页面：参考站（ai1foo）点「智能抠图」这类
 * 卡片就是把主区原地换成工具库，左栏分类、右栏工具卡片。独立路由要额外处理
 * 「直接访问没有目录数据」的加载态与返回路径，收益不大。
 *
 * 数据来自 `GET /commerce/catalog?scene=painting`：与电商工具同一张表，靠 scene 分开。
 */
const libraryOpen = ref(false)
const libraryLoading = ref(false)
const libraryError = ref('')
const libraryCategories = ref<CommerceCategory[]>([])
const activeCategory = ref('')
const activeLibraryTool = ref<CommerceTool | null>(null)
/** 目录基本不变，同一次访问内只拉一次；切工具不会重新请求 */
let libraryLoaded = false

/**
 * 工具库 ↔ 单个工具表单的切换方向。
 *
 * <p>进表单从右侧推入、返回时从左侧回来，和浏览器的前进/后退方向一致；
 * 恒定同一侧滑动会让「返回」看起来也像「又往里进了一层」。</p>
 */
const librarySwapDirection = ref<'in' | 'out'>('in')

watch(activeLibraryTool, (next) => {
  librarySwapDirection.value = next ? 'in' : 'out'
})

async function loadLibrary(): Promise<void> {
  if (libraryLoaded || libraryLoading.value) return
  libraryLoading.value = true
  libraryError.value = ''
  try {
    const categories = await fetchCommerceCatalog('painting')
    libraryCategories.value = categories
    // 矩阵卡片带过来的分类名来自前端常量，工具库的分类名来自后端数据，两者会漂移
    // （分类改名、整类下架）。对不上时若保持不动，右栏就是一片空白——看起来像没加载出来。
    // 这里回落到第一个分类并说明一句，用户至少知道自己进了哪儿。
    const labels = new Set(categories.map((item) => item.label))
    if (!activeCategory.value || !labels.has(activeCategory.value)) {
      const missing = activeCategory.value
      activeCategory.value = categories[0]?.label ?? ''
      if (missing && activeCategory.value) {
        ElMessage.info(`「${missing}」暂时没有可用工具，已切到其他分类`)
      }
    }
    libraryLoaded = true
  } catch (error) {
    libraryError.value = toUserMessage(error, 'load')
  } finally {
    libraryLoading.value = false
  }
}

/** `category` 只在矩阵条目能对上后端分类时传，对不上就停在默认分类 */
function openToolLibrary(category?: string) {
  if (category) activeCategory.value = category
  libraryOpen.value = true
  activeLibraryTool.value = null
  void loadLibrary()
}

function closeToolLibrary() {
  libraryOpen.value = false
  activeLibraryTool.value = null
  // 工具库的产出落在 attachments（source=painting），作品广场读的就是它。
  // 回来时重拉一次，否则刚生成的图要刷新页面才出现。
  void loadGallery()
}

/**
 * 矩阵卡片点击。
 *
 * 有 `library` 的进工具库（那里有真正的表单与专用提示词），没有的仍然走
 * `setTool` 填模板——模板不是终点，只是这类需求的临时下限。
 */
function onMatrixTool(tool: { name: string; library?: string }) {
  if (tool.library) {
    openToolLibrary(tool.library)
    return
  }
  setTool(tool.name)
}

/* ============================ 生命周期 ============================ */

onMounted(async () => {
  pageAlive = true
  document.addEventListener('click', closeMenu)
  window.addEventListener('pagehide', markPageUnloading)
  await auth.ensurePublicSession()
  const ownerId = auth.isLoggedIn ? auth.user?.id ?? null : null
  setPaintingDraftOwner(ownerId)
  setPaintingJobOwner(ownerId)
  await loadModels()
  if (auth.isLoggedIn) await loadGallery()
  // 离开期间生成好的作品：服务端列表可能还没把它收进这一页（刚完成那几秒），这里补上
  drainPendingResults()
  // 刷新前还挂着的那次生成：恢复骨架并开始盯结果（必须在 loadGallery 之后，
  // 这样第一轮就能拿最新列表，服务端已完成时会立刻收工）
  resumeInflightJob()
  watch(
    () => auth.user?.id,
    (userId) => {
      const nextOwner = auth.isLoggedIn && userId != null ? userId : null
      setPaintingDraftOwner(nextOwner)
      setPaintingJobOwner(nextOwner)
      if (!nextOwner) {
        results.value = []
        stopInflightPolling()
      }
    },
  )
})

onBeforeUnmount(() => {
  pageAlive = false
  document.removeEventListener('click', closeMenu)
  window.removeEventListener('pagehide', markPageUnloading)
  window.clearTimeout(pulseTimer)
  // 只停轮询，不清 sessionStorage：切页时那条请求仍在服务端跑，
  // 刷新后还得靠快照把它认回来
  stopInflightPolling()
  // 这里刻意不 revoke 参考图的预览地址：输入区草稿是跨页的（paintingDraft），
  // 回来还要用它显示缩略图。真正移除一张图时（removeReference）才回收。
})
</script>

<template>
  <div
    class="draw-studio flex flex-col h-full min-h-0 overflow-hidden bg-[#f7f8fa] text-[#1e293b] text-[14px] antialiased font-sans"
    :class="{ 'draw-studio--dark': isDark, 'page-dark': isDark }"
  >
    <!--
      底层常驻粒子背景。绝对定位 + z-index: -1，压在页面底色之上、所有内容之下，
      只在卡片之间的留白里露出，不拦任何点击（见 ParticleBackground.vue）。
    -->
    <ParticleBackground :light-mode="!isDark" :particle-colors="particleColors" />

    <!-- ============ 顶栏：全站统一实现（搜索即工具库筛选词） ============ -->
    <AppTopBar v-model:search="headerQuery" />

    <!-- ============ 下方：页内左栏 + 内容区 ============ -->
    <div class="flex flex-1 min-h-0">
      <!-- 左侧侧边栏（暂时隐藏，见 SHOW_PAINTING_SIDEBAR） -->
      <aside
        v-if="SHOW_PAINTING_SIDEBAR"
        class="w-[240px] bg-white border-r border-[#eaecf0] flex flex-col flex-shrink-0 z-20"
      >
        <!-- 侧边栏头部 -->
        <div class="h-16 px-4 flex items-center justify-between border-b border-[#f1f3f7]">
          <div class="flex items-center space-x-2">
            <div
              class="w-8 h-8 rounded-lg bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center text-white"
            >
              <i class="ri-brush-line text-base"></i>
            </div>
            <div class="leading-tight">
              <div class="font-bold text-[14px] text-gray-900 tracking-tight">AI平台绘图</div>
              <div class="text-[11px] text-gray-400">Draw Studio</div>
            </div>
          </div>
          <button class="text-gray-400 hover:text-gray-600" type="button" title="侧栏">
            <i class="ri-side-bar-line text-lg"></i>
          </button>
        </div>

        <!-- 侧边栏搜索框 -->
        <div class="px-3.5 pt-3.5 pb-1.5">
          <div class="relative flex items-center">
            <i class="ri-search-line absolute left-3 text-gray-400 text-sm"></i>
            <input
              v-model="sidebarQuery"
              type="text"
              placeholder="搜索工具..."
              class="w-full pl-9 pr-3 py-2 text-sm bg-[#f4f5f8] rounded-lg border border-transparent focus:border-blue-500 focus:bg-white outline-none transition-all placeholder-gray-400"
            />
          </div>
        </div>

        <!-- 侧边栏导航滚动区 -->
        <div class="flex-1 overflow-y-auto px-2.5 py-2.5 space-y-1">
          <!-- 基础导航项 -->
          <a
            href="javascript:;"
            class="flex items-center px-3 py-2.5 rounded-lg text-gray-600 hover:bg-[#f1f4f9] group"
            @click.prevent="goHome"
          >
            <i class="ri-home-4-line mr-3 text-lg text-blue-500"></i>
            <span class="font-medium text-sm">首页</span>
          </a>
          <a
            href="javascript:;"
            class="flex items-center px-3 py-2.5 rounded-lg text-gray-600 hover:bg-[#f1f4f9] group"
            @click.prevent="goGallery"
          >
            <i class="ri-gallery-line mr-3 text-lg text-emerald-500"></i>
            <span class="font-medium text-sm">作品广场</span>
          </a>

          <div class="my-2.5 border-t border-gray-100"></div>

          <!-- 模型选项 -->
          <a
            v-for="item in sidebarModels"
            :key="item.key"
            href="javascript:;"
            class="flex items-center justify-between px-3 py-2.5 rounded-lg text-gray-600 hover:bg-[#f1f4f9]"
            @click.prevent="pickSidebarModel(item)"
          >
            <div class="flex items-center">
              <i :class="[item.icon, item.color, 'mr-3', 'text-lg']"></i>
              <span class="text-sm">{{ item.name }}</span>
            </div>
            <span
              v-if="item.tag"
              class="px-2 py-0.5 text-[10px] bg-orange-100 text-orange-600 rounded font-medium"
              >{{ item.tag }}</span
            >
          </a>

          <!-- 核心分类折叠栏 -->
          <div class="pt-4 pb-1.5">
            <div class="text-xs text-gray-400 font-medium px-3 mb-2">AI创作</div>
            <div
              class="flex items-center justify-between px-3 py-2 rounded-lg text-gray-700 bg-gray-50 cursor-pointer"
              @click="toolsOpen = !toolsOpen"
            >
              <div class="flex items-center">
                <i class="ri-tools-line mr-2.5 text-teal-600 text-sm"></i>
                <span class="text-sm font-medium">图片创作工具</span>
              </div>
              <i
                :class="[
                  toolsOpen ? 'ri-arrow-down-s-line' : 'ri-arrow-right-s-line',
                  'text-sm',
                  'text-gray-400',
                ]"
              ></i>
            </div>
          </div>

          <!-- 子菜单：按搜索词过滤后的工具分组 -->
          <template v-if="toolsOpen">
            <div v-for="group in sidebarGroups" :key="group.key" :class="group.wrap">
              <div class="text-[11px] text-gray-400 px-3 mb-1.5">{{ group.title }}</div>
              <div :class="group.list">
                <a
                  v-for="tool in group.items"
                  :key="tool.name"
                  href="javascript:;"
                  class="flex items-center px-3 py-1.5 rounded-md text-[13px] text-gray-600 hover:bg-gray-100"
                  @click.prevent="setTool(tool.name)"
                >
                  <i :class="[tool.icon, tool.color, 'mr-2.5', 'text-sm']"></i>{{ tool.name }}
                </a>
              </div>
            </div>
          </template>
        </div>
      </aside>

      <!-- ==================== 右侧内容区 ==================== -->
      <div class="flex-1 flex flex-col min-h-0">
        <!-- 次级导航栏：与顶栏分离的一栏（做电商 / 做视频 / 拍写真 / 搞设计，见 SHOW_PAINTING_QUICK_NAV） -->
        <div
          v-if="SHOW_PAINTING_QUICK_NAV"
          class="h-16 bg-white border-b border-[#eaecf0] px-7 flex items-center justify-between flex-shrink-0 z-10"
        >
          <!-- 功能下拉导航 -->
          <nav class="hidden md:flex items-center space-x-8">
            <button
              class="flex items-center space-x-1.5 text-sm text-gray-700 hover:text-blue-600 font-medium"
              type="button"
              @click="goToECommerce"
            >
              <span class="text-amber-500">🛍️</span>
              <span>做电商</span>
              <i class="ri-arrow-right-up-line text-gray-400"></i>
            </button>
            <button
              class="flex items-center space-x-1.5 text-sm text-gray-700 hover:text-blue-600 font-medium"
              type="button"
              @click="goToVideoGeneration"
            >
              <span class="text-blue-500">📹</span>
              <span>做视频</span>
              <i class="ri-arrow-right-up-line text-gray-400"></i>
            </button>
          </nav>

          <!-- 右侧提示 -->
          <span class="text-xs text-gray-400 font-normal"
            ># 创作中心</span
          >
        </div>

        <!-- 页面核心内容滚动容器 -->
        <main
          :class="
            libraryOpen
              ? 'flex-1 flex min-h-0 px-6 py-6 max-w-[1760px] w-full mx-auto'
              : 'flex-1 overflow-y-auto px-6 py-6 space-y-8 max-w-[1760px] w-full mx-auto'
          "
        >
          <!-- ============ 工具库 / 单工具面板（同 URL 切视图，见 openToolLibrary） ============ -->
          <template v-if="libraryOpen">
            <Transition :name="`library-${librarySwapDirection}`" mode="out-in">
              <PaintingToolRunner
                v-if="activeLibraryTool"
                key="runner"
                :tool="activeLibraryTool"
                class="w-full min-h-0"
                @back="activeLibraryTool = null"
              />
              <PaintingToolLibrary
                v-else
                key="library"
                class="w-full min-h-0 overflow-y-auto"
                :categories="libraryCategories"
                :active-category="activeCategory"
                :loading="libraryLoading"
                :error-text="libraryError"
                @back="closeToolLibrary"
                @select-category="activeCategory = $event"
                @pick="activeLibraryTool = $event"
              />
            </Transition>
          </template>

          <template v-else>
          <!-- ================= 顶端主 AI 生成器区域 ================= -->
          <section class="flex flex-col items-center">
            <!-- 标语 -->
            <h1 class="text-3xl font-bold text-gray-900 tracking-tight mb-2">
              描述想法，AI 帮你生成
            </h1>
            <p class="text-sm text-gray-400 mb-5">选择模型和比例，快速进入图片创作</p>

            <!-- 输入框主容器 -->
            <div
              ref="composerEl"
              class="draw-composer w-full max-w-5xl bg-white rounded-2xl border border-gray-200/90 p-5"
              :class="{ 'is-dragging': dragActive }"
              @dragover.prevent="onDragOver"
              @dragleave="onDragLeave"
              @drop.prevent="onDrop"
            >
              <!-- 拖拽提示层：pointer-events:none 是必须的，否则 drop 事件落在提示层上、收不到文件 -->
              <Transition name="drop-hint">
                <div v-if="dragActive" class="drop-hint" aria-hidden="true">
                  <i class="ri-image-add-line"></i>
                  <span>{{ dropHintText }}</span>
                </div>
              </Transition>
              <!-- 上半部：上传 + 文本域 -->
              <div class="flex items-start space-x-4 mb-3">
                <input
                  ref="fileInput"
                  type="file"
                  accept="image/*"
                  multiple
                  class="hidden"
                  @change="onFileChange"
                />
                <button
                  class="w-20 h-20 rounded-2xl bg-gray-50 border border-dashed border-gray-300 hover:border-gray-400 flex flex-col items-center justify-center text-gray-500 hover:text-gray-700 flex-shrink-0 transition"
                  type="button"
                  @click="pickFile"
                >
                  <i
                    :class="[
                      uploading ? 'ri-loader-4-line animate-spin' : 'ri-upload-2-line',
                      'text-xl',
                      'mb-1',
                    ]"
                  ></i>
                  <span class="text-xs font-medium">{{ uploadLabel }}</span>
                </button>
                <!-- 文本输入框 -->
                <div class="flex-1">
                  <!-- Enter 直接生成，Ctrl/Cmd + Enter 换行；输入法选词中的 Enter 不算提交 -->
                  <textarea
                    ref="promptEl"
                    v-model="prompt"
                    placeholder="描述画面，Enter 立即生成，Ctrl+Enter 换行；可粘贴或拖拽上传参考图"
                    class="w-full h-20 p-2 text-sm text-gray-700 bg-transparent resize-none outline-none border-0 placeholder-gray-400"
                    @paste="onPaste"
                    @keydown.enter="onPromptKeydown"
                  ></textarea>
                </div>
              </div>

              <!-- 参考图队列：每张都可独立移除，并随生成请求一起上传 -->
              <div v-if="references.length" class="reference-strip mb-4">
                <div class="reference-strip-head">
                  <div class="flex items-center gap-2">
                    <span class="text-xs font-semibold text-slate-700">参考图</span>
                    <span class="reference-count"
                      >{{ references.length }}/{{ MAX_REFERENCES }}</span
                    >
                  </div>
                  <span v-if="uploading" class="reference-status">
                    <i class="ri-loader-4-line animate-spin"></i>
                    正在添加
                  </span>
                  <span v-else class="reference-status is-ready">
                    <i class="ri-check-line"></i>
                    已加入
                  </span>
                </div>

                <TransitionGroup tag="div" name="reference" class="reference-track">
                  <div
                    v-for="reference in references"
                    :key="reference.id"
                    class="reference-item"
                    :title="reference.fileName"
                  >
                    <div class="reference-thumb">
                      <img :src="reference.previewUrl" :alt="reference.fileName" />
                      <span v-if="!reference.uploaded" class="reference-uploading">
                        <i class="ri-loader-4-line animate-spin"></i>
                        <small>添加中</small>
                      </span>
                      <span v-else class="reference-ready" aria-hidden="true">
                        <i class="ri-check-line"></i>
                      </span>
                      <button
                        type="button"
                        class="reference-remove"
                        :disabled="submitting"
                        :aria-label="`移除参考图 ${reference.fileName}`"
                        :title="`移除 ${reference.fileName}`"
                        @click.stop="removeReference(reference.id)"
                      >
                        <i class="ri-close-line"></i>
                      </button>
                    </div>
                    <span class="reference-name">{{ reference.fileName }}</span>
                  </div>
                  <button
                    v-if="references.length < MAX_REFERENCES"
                    key="reference-add"
                    type="button"
                    class="reference-add"
                    title="继续添加参考图"
                    @click="pickFile"
                  >
                    <i class="ri-add-line"></i>
                    <span>继续添加</span>
                  </button>
                </TransitionGroup>
              </div>

              <!-- 下半部：模式选择与生成按钮 -->
              <div
                class="flex flex-wrap items-center justify-between border-t border-gray-100 pt-4 gap-3"
              >
                <!-- 参数筛选器 -->
                <div class="flex flex-wrap items-center gap-y-2 space-x-2.5">
                  <!-- 模型选择下拉 -->
                  <div class="relative">
                    <button
                      class="flex items-center space-x-1.5 px-3.5 py-2 text-sm bg-gray-50 hover:bg-gray-100 rounded-lg border border-gray-200 text-gray-700"
                      type="button"
                      @click.stop="toggleMenu('model')"
                    >
                      <span>{{ selectedModelLabel }}</span>
                      <i
                        class="ri-arrow-down-s-line text-gray-400 text-xs inline-block transition-transform duration-200"
                        :class="{ 'rotate-180': openMenu === 'model' }"
                      ></i>
                    </button>
                    <Transition name="draw-pop">
                      <div
                        v-if="openMenu === 'model'"
                        class="draw-pop absolute left-0 top-full mt-1 z-30 w-56 bg-white border border-gray-200 rounded-lg shadow-lg p-1.5"
                      >
                        <div v-if="!modelOptions.length" class="px-3 py-2 text-sm text-gray-400">
                          暂无可用模型
                        </div>
                        <button
                          v-for="(item, index) in modelOptions"
                          :key="item.label"
                          type="button"
                          class="flex w-full items-center justify-between px-3 py-2 rounded-md text-sm"
                          :class="
                            index === modelIndex
                              ? 'bg-emerald-50 text-emerald-600 font-medium'
                              : 'text-gray-600 hover:bg-gray-50'
                          "
                          @click.stop="chooseModel(index)"
                        >
                          <span>{{ item.label }}</span>
                          <span class="text-xs text-gray-400">{{ modelPointsText(item) }}</span>
                        </button>
                      </div>
                    </Transition>
                  </div>

                  <!-- 比例下拉：方块可视化，形状按真实比例绘制 -->
                  <div class="relative">
                    <button
                      class="flex items-center space-x-1.5 px-3.5 py-2 text-sm bg-gray-50 hover:bg-gray-100 rounded-lg border border-gray-200 text-gray-700"
                      type="button"
                      :title="`画面比例 ${selectedRatio.label}`"
                      @click.stop="toggleMenu('ratio')"
                    >
                      <i
                        v-if="selectedRatio.size === 'auto'"
                        class="ri-magic-line text-[13px] text-gray-500"
                      ></i>
                      <span
                        v-else
                        class="ratio-shape ratio-shape--sm"
                        :style="ratioShapeStyle(selectedRatio, 13)"
                      ></span>
                      <span>{{ selectedRatio.label }}</span>
                      <i
                        class="ri-arrow-down-s-line text-gray-400 text-xs inline-block transition-transform duration-200"
                        :class="{ 'rotate-180': openMenu === 'ratio' }"
                      ></i>
                    </button>
                    <Transition name="draw-pop">
                      <div
                        v-if="openMenu === 'ratio'"
                        class="draw-pop absolute left-0 top-full mt-1 z-30 max-h-[70vh] w-[288px] overflow-y-auto overscroll-contain bg-white border border-gray-200 rounded-xl shadow-lg p-2"
                      >
                        <!-- 智能比例：不锁形状，由模型按提示词决定 -->
                        <button
                          type="button"
                          class="mb-1.5 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm"
                          :class="
                            ratioIndex === 0
                              ? 'bg-emerald-50 text-emerald-600 font-medium'
                              : 'text-gray-600 hover:bg-gray-50'
                          "
                          title="不指定比例，由模型按提示词决定"
                          @click.stop="chooseRatio(0)"
                        >
                          <i class="ri-magic-line text-[15px]"></i>
                          <span>智能比例</span>
                          <span
                            class="ml-auto text-xs"
                            :class="ratioIndex === 0 ? 'text-emerald-500' : 'text-gray-400'"
                            >由模型决定</span
                          >
                        </button>
                        <div
                          v-for="group in ratioGroups"
                          :key="group.key"
                          class="mt-2 first:mt-0"
                        >
                          <div class="mb-1 px-0.5 text-[11px] text-gray-400">{{ group.title }}</div>
                          <div class="grid grid-cols-4 gap-1.5">
                            <button
                              v-for="entry in group.items"
                              :key="entry.item.label"
                              type="button"
                              class="ratio-tile"
                              :class="{ 'is-active': entry.index === ratioIndex }"
                              :title="`${entry.item.label} · ${entry.item.size}`"
                              @click.stop="chooseRatio(entry.index)"
                            >
                              <span
                                class="ratio-shape"
                                :style="ratioShapeStyle(entry.item, 24)"
                              ></span>
                              <span class="ratio-tile-label">{{ entry.item.label }}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </Transition>
                  </div>

                  <!-- 张数下拉 -->
                  <div class="relative">
                    <button
                      class="flex items-center space-x-1.5 px-3.5 py-2 text-sm bg-gray-50 hover:bg-gray-100 rounded-lg border border-gray-200 text-gray-700"
                      type="button"
                      @click.stop="toggleMenu('count')"
                    >
                      <span class="count-label">
                        <span class="count-value">
                          <Transition name="count-roll" mode="out-in">
                            <span :key="selectedCount">{{ selectedCount }}</span>
                          </Transition>
                        </span>
                        <span>张</span>
                      </span>
                      <i
                        class="ri-arrow-down-s-line text-gray-400 text-xs inline-block transition-transform duration-200"
                        :class="{ 'rotate-180': openMenu === 'count' }"
                      ></i>
                    </button>
                    <Transition name="draw-pop">
                      <div
                        v-if="openMenu === 'count'"
                        class="draw-pop absolute left-0 top-full mt-1 z-30 w-28 bg-white border border-gray-200 rounded-lg shadow-lg p-1.5"
                      >
                        <button
                          v-for="item in countOptions"
                          :key="item"
                          type="button"
                          class="flex w-full items-center justify-between px-3 py-2 rounded-md text-sm"
                          :class="
                            item === selectedCount
                              ? 'bg-emerald-50 text-emerald-600 font-medium'
                              : 'text-gray-600 hover:bg-gray-50'
                          "
                          @click.stop="chooseCount(item)"
                        >
                          <span>{{ item }} 张</span>
                        </button>
                      </div>
                    </Transition>
                  </div>
                  <button type="button" role="switch" :aria-checked="paintingDraft.continuousReference" :class="paintingDraft.continuousReference ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-gray-50 text-gray-600 border-gray-200'" class="px-3 py-2 text-sm rounded-lg border" title="开启后将最后一张生成图片自动添加为下次参考图，不会自动再次生成" @click="paintingDraft.continuousReference = !paintingDraft.continuousReference">
                    <i class="ri-loop-right-line" aria-hidden="true"></i> 连续生图
                  </button>
                </div>

                <!-- 右侧消耗积分与立即生成（积分体系未落地，数字先隐藏） -->
                <div class="flex items-center space-x-3">
                  <span v-if="SHOW_POINTS" class="text-sm text-gray-400 flex items-center">
                    <i class="ri-square-line mr-1.5 text-xs"></i> {{ consumePointsText }}
                  </span>
                  <button
                    class="generate-btn inline-flex items-center justify-center gap-2 bg-[#111827] text-white hover:bg-black px-6 py-2.5 rounded-xl text-sm font-medium transition shadow-sm"
                    type="button"
                    :disabled="submitting"
                    :class="[
                      submitting ? 'cursor-not-allowed' : '',
                      { 'is-running': submitting, 'is-success': generatePulse },
                    ]"
                    @click="submitGeneration"
                  >
                    <span
                      v-if="submitting"
                      class="app-loading-spinner app-loading-spinner--small"
                      aria-hidden="true"
                    ></span>
                    {{ submitting ? '生成中…' : '立即生成' }}
                  </button>
                </div>
              </div>
            </div>

            <!-- 提示文本 -->
            <p class="text-xs text-gray-400 mt-3.5 flex items-center">
              当前模型：{{ selectedModelLabel }} · {{ selectedModelDesc }}
            </p>
          </section>

          <!-- ================= 生成结果（后端作品记录：会话 + 附件） ================= -->
          <section v-if="results.length || submitting" ref="resultsEl" class="scroll-mt-6">
            <div class="flex items-center justify-between mb-4">
              <div class="flex items-center space-x-1.5">
                <div class="w-1.5 h-4 bg-gray-400 rounded-full"></div>
                <h2 class="text-lg font-bold text-gray-900">生成结果</h2>
                <span class="text-xs text-gray-500">图片保留 7 天，请及时下载保存</span>
                <span v-if="loadingGallery" class="app-loading-label text-xs text-gray-400">
                  <span
                    class="app-loading-spinner app-loading-spinner--small"
                    aria-hidden="true"
                  ></span>
                  同步中…
                </span>
              </div>
              <span class="text-xs text-gray-400">
                已加载 {{ results.length }} 张<template v-if="hasMoreGallery"
                  >，还有更早的作品</template
                >
              </span>
            </div>
            <TransitionGroup
              tag="div"
              name="result"
              class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5"
            >
              <div
                v-for="slot in resultSlots"
                :key="slot.key"
                :style="slot.kind === 'item' ? { '--i': slot.order } : undefined"
              >
                <!-- 生成中：按本次张数铺骨架，出图时不会因为「一张变四张」再抖一次 -->
                <div v-if="slot.kind === 'pending'" class="result-skeleton" aria-hidden="true">
                  <div class="result-skeleton__art">
                    <span class="result-skeleton__sheen"></span>
                  </div>
                  <div class="result-skeleton__line"></div>
                </div>
                <div
                  v-else-if="slot.kind === 'item'"
                  class="bg-white rounded-2xl border border-gray-100 p-2.5 card-hover group relative"
                >
                  <div class="result-thumb">
                    <img
                      v-if="media.displayUrl(slot.item.url)"
                      :src="media.displayUrl(slot.item.url)"
                      :alt="slot.item.prompt"
                      loading="lazy"
                      title="点击查看大图"
                      class="w-full aspect-square object-cover bg-gray-50 cursor-zoom-in"
                      @click="previewKey = resultKey(slot.item)"
                    />
                    <div
                      v-else
                      class="w-full aspect-square bg-gray-50 flex items-center justify-center text-gray-300"
                    >
                      <i class="ri-image-line text-2xl"></i>
                    </div>
                  </div>
                  <div class="flex items-center justify-between mt-2.5 px-1 gap-2">
                    <span class="text-xs text-gray-500 truncate" :title="promptHint(slot.item)">{{
                      slot.item.prompt || 'AI 绘画'
                    }}</span>
                    <div class="flex items-center space-x-1.5 flex-shrink-0">
                      <button
                        type="button"
                        class="result-action hover:text-emerald-600"
                        :class="{ 'is-done': doneResult[slot.key] === 'copy' }"
                        :disabled="Boolean(actingResult[slot.key])"
                        :title="doneResult[slot.key] === 'copy' ? '已复制提示词' : '复制提示词'"
                        :aria-label="`复制提示词：${slot.item.prompt || 'AI 绘画'}`"
                        @click="copyResultPrompt(slot.item)"
                      >
                        <i
                          class="text-base"
                          :class="
                            actingResult[slot.key] === 'copy'
                              ? 'ri-loader-4-line animate-spin'
                              : doneResult[slot.key] === 'copy'
                                ? 'ri-check-line'
                                : 'ri-file-copy-line'
                          "
                        ></i>
                      </button>
                      <button
                        type="button"
                        class="result-action hover:text-blue-600"
                        :class="{ 'is-done': doneResult[slot.key] === 'download' }"
                        :disabled="Boolean(actingResult[slot.key])"
                        :title="doneResult[slot.key] === 'download' ? '已保存' : '下载'"
                        aria-label="下载图片"
                        @click="downloadResult(slot.item)"
                      >
                        <i
                          class="text-base"
                          :class="
                            actingResult[slot.key] === 'download'
                              ? 'ri-loader-4-line animate-spin'
                              : doneResult[slot.key] === 'download'
                                ? 'ri-check-line'
                                : 'ri-download-2-line'
                          "
                        ></i>
                      </button>
                      <button
                        type="button"
                        class="result-action hover:text-red-500"
                        :disabled="Boolean(actingResult[slot.key])"
                        title="删除"
                        aria-label="删除这张图片"
                        @click="deleteResult(slot.item)"
                      >
                        <i
                          class="text-base"
                          :class="
                            actingResult[slot.key] === 'delete'
                              ? 'ri-loader-4-line animate-spin'
                              : 'ri-delete-bin-6-line'
                          "
                        ></i>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </TransitionGroup>

            <div v-if="hasMoreGallery" class="flex justify-center mt-5">
              <button
                type="button"
                class="inline-flex items-center px-4 py-2 text-sm text-gray-600 bg-white border border-gray-200 rounded-full hover:border-blue-300 hover:text-blue-600 disabled:opacity-60 disabled:cursor-not-allowed"
                :disabled="loadingMoreGallery"
                @click="loadMoreGallery"
              >
                <i v-if="loadingMoreGallery" class="ri-loader-4-line animate-spin mr-1"></i>
                {{ loadingMoreGallery ? '加载中…' : '加载更多作品' }}
              </button>
            </div>

            <ImageLightbox v-if="previewItem" :url="media.displayUrl(previewItem.url)" :alt="previewItem.prompt" :index="previewIndex" :total="previewItems.length" :has-more="hasMoreGallery" @previous="movePreview(-1)" @next="movePreview(1)" @close="previewKey = ''" />
          </section>

          <!-- ================= 第一部分：选择创作类型 ================= -->
          <section>
            <h2 class="text-lg font-bold text-gray-900 mb-4">选择创作类型</h2>
            <div
              class="grid grid-cols-1 gap-3.5"
              :class="SHOW_PAINTING_EXTRAS ? 'md:grid-cols-3' : 'md:grid-cols-2'"
            >
              <!-- 卡片 1: AI绘图 -->
              <div
                class="bg-white rounded-2xl border border-gray-100 p-5 card-hover flex flex-col justify-between cursor-pointer"
                @click="focusPrompt"
              >
                <div>
                  <div class="flex items-center space-x-3 mb-2">
                    <div
                      class="w-11 h-11 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center text-xl"
                    >
                      <i class="ri-palette-fill"></i>
                    </div>
                    <div>
                      <h3 class="font-bold text-base text-gray-900">AI绘图</h3>
                      <p class="text-xs text-gray-400">从文字、参考图到高质量画面生成</p>
                    </div>
                  </div>
                </div>
                <div class="flex flex-wrap gap-2 mt-4">
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('文生图')"
                    >文生图</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('图片重绘')"
                    >图片重绘</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('参考图')"
                    >参考图</span
                  >
                </div>
              </div>

              <!-- 卡片 2: AI视频（与绘画无关，先隐藏，见 SHOW_PAINTING_EXTRAS） -->
              <div
                v-if="SHOW_PAINTING_EXTRAS"
                class="bg-white rounded-2xl border border-gray-100 p-5 card-hover flex flex-col justify-between cursor-pointer"
                @click="goToVideoGeneration"
              >
                <div>
                  <div class="flex items-center space-x-3 mb-2">
                    <div
                      class="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center text-xl"
                    >
                      <i class="ri-video-chat-fill"></i>
                    </div>
                    <div>
                      <h3 class="font-bold text-base text-gray-900">AI视频</h3>
                      <p class="text-xs text-gray-400">让图片动起来，生成产品短片和创意镜头</p>
                    </div>
                  </div>
                </div>
                <div class="flex flex-wrap gap-2 mt-4">
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="goToVideoGeneration"
                    >图生视频</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="goToVideoGeneration"
                    >文生视频</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="goToVideoGeneration"
                    >视频特效</span
                  >
                </div>
              </div>

              <!-- 卡片 3: 图片编辑 -->
              <div
                class="bg-white rounded-2xl border border-gray-100 p-5 card-hover flex flex-col justify-between cursor-pointer"
                @click="focusPrompt"
              >
                <div>
                  <div class="flex items-center space-x-3 mb-2">
                    <div
                      class="w-11 h-11 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center text-xl"
                    >
                      <i class="ri-magic-fill"></i>
                    </div>
                    <div>
                      <h3 class="font-bold text-base text-gray-900">图片编辑</h3>
                      <p class="text-xs text-gray-400">抠图、扩图、擦除、修复等常用处理</p>
                    </div>
                  </div>
                </div>
                <div class="flex flex-wrap gap-2 mt-4">
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('图片放大')"
                    >图片放大</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('AI扩图')"
                    >AI扩图</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('万物消除')"
                    >万物消除</span
                  >
                  <span
                    class="px-3 py-1.5 bg-gray-50 hover:bg-gray-100 rounded-md text-xs text-gray-600 cursor-pointer"
                    @click.stop="setTool('一键抠图')"
                    >一键抠图</span
                  >
                </div>
              </div>
            </div>
          </section>

          <!-- ================= 第二部分：电商与宣传（与绘画无关，先隐藏） ================= -->
          <section v-if="SHOW_PAINTING_EXTRAS">
            <div class="mb-4">
              <h2 class="text-lg font-bold text-gray-900">电商与宣传</h2>
              <p class="text-xs text-gray-400 mt-0.5">
                商品图和宣传视频单独放在这里，适合从商品素材快速进入商业生产流程。
              </p>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <!-- 电商商品套图 -->
              <div
                class="bg-white rounded-2xl border border-gray-100 p-5 card-hover flex items-center justify-between overflow-hidden relative"
              >
                <div class="flex flex-col justify-between h-full pr-4 max-w-[320px]">
                  <div>
                    <div
                      class="w-10 h-10 rounded-lg bg-amber-100/60 text-amber-600 flex items-center justify-center text-lg mb-3"
                    >
                      <i class="ri-shopping-bag-2-fill"></i>
                    </div>
                    <h3 class="font-bold text-base text-gray-900 mb-1.5">AI商品套图</h3>
                    <p class="text-xs text-gray-500 leading-relaxed">
                      上传商品图，一键生成多张专业主图、详情页和投放素材。
                    </p>
                  </div>
                  <div class="mt-6">
                    <button
                      class="px-4 py-2 bg-gray-100 text-gray-400 rounded-lg text-sm font-medium cursor-not-allowed"
                      type="button"
                      disabled
                    >
                      即将上线
                    </button>
                  </div>
                </div>
                <!-- 右侧样例预览图：使用本地图标组合，避免首屏请求外部图片 -->
                <div
                  class="flex-shrink-0 flex items-center space-x-2 p-1.5 bg-gray-50 rounded-xl border border-gray-100"
                >
                  <div
                    class="w-28 h-36 flex items-center justify-center rounded-lg shadow-sm bg-gradient-to-br from-amber-100 via-orange-100 to-stone-200"
                    aria-hidden="true"
                  >
                    <i class="ri-sofa-line text-4xl text-amber-700"></i>
                  </div>
                  <div class="flex flex-col space-y-1.5">
                    <div
                      class="w-16 h-[69px] flex items-center justify-center rounded-md shadow-xs bg-gradient-to-br from-sky-100 to-slate-200"
                      aria-hidden="true"
                    >
                      <i class="ri-armchair-line text-2xl text-sky-700"></i>
                    </div>
                    <div
                      class="w-16 h-[69px] flex items-center justify-center rounded-md shadow-xs bg-gradient-to-br from-emerald-100 to-teal-200"
                      aria-hidden="true"
                    >
                      <i class="ri-armchair-line text-2xl text-emerald-700"></i>
                    </div>
                  </div>
                </div>
              </div>

              <!-- 产品宣传视频 -->
              <div
                class="bg-white rounded-2xl border border-gray-100 p-5 card-hover flex items-center justify-between overflow-hidden relative"
              >
                <div class="flex flex-col justify-between h-full pr-4 max-w-[320px]">
                  <div>
                    <div
                      class="w-10 h-10 rounded-lg bg-blue-100/60 text-blue-600 flex items-center justify-center text-lg mb-3"
                    >
                      <i class="ri-video-fill"></i>
                    </div>
                    <h3 class="font-bold text-base text-gray-900 mb-1.5">产品宣传视频</h3>
                    <p class="text-xs text-gray-500 leading-relaxed">
                      从商品图片生成动态短片，适合电商详情、社媒和投放场景。
                    </p>
                  </div>
                  <div class="mt-6">
                    <button
                      class="px-4 py-2 bg-[#047857] text-white hover:bg-emerald-800 rounded-lg text-sm font-medium shadow-xs transition"
                      type="button"
                      @click="goToVideoGeneration"
                    >
                      生成视频
                    </button>
                  </div>
                </div>
                <!-- 右侧视频封面带播放按键 -->
                <div
                  class="flex-shrink-0 relative rounded-xl overflow-hidden shadow-sm group cursor-pointer border border-gray-100"
                  @click="goToVideoGeneration"
                >
                  <img
                    src="/twitcanva/workflow-sample-1.png"
                    alt="AI 创意工作流预览"
                    class="w-48 h-36 object-cover transition duration-300 group-hover:scale-105"
                  />
                  <div class="absolute inset-0 bg-black/20 flex items-center justify-center">
                    <div
                      class="w-10 h-10 rounded-full bg-black/50 backdrop-blur text-white flex items-center justify-center text-base pl-0.5 group-hover:bg-black/70"
                    >
                      <i class="ri-play-fill"></i>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <!-- ================= 第三部分：图片创作 (详细工具矩阵) ================= -->
          <section class="pb-12">
            <div class="flex items-center justify-between mb-4">
              <div>
                <h2 class="text-lg font-bold text-gray-900">图片创作</h2>
                <p class="text-xs text-gray-400 mt-1">全部图片处理工具，按分类快速进入对应功能。</p>
              </div>
              <button
                class="px-4 py-2 bg-white border border-gray-200 hover:border-gray-300 rounded-lg text-sm font-medium text-gray-700 transition"
                type="button"
                @click="openToolLibrary()"
              >
                查看全部工具
              </button>
            </div>

            <div class="space-y-5">
              <div v-for="group in matrixGroups" :key="group.key">
                <div class="flex items-center space-x-2 mb-3">
                  <div class="w-1.5 h-4 rounded-full" :class="group.bar"></div>
                  <span class="text-sm font-bold text-gray-800">{{ group.title }}</span>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3.5">
                  <div
                    v-for="tool in group.items"
                    :key="tool.name"
                    class="bg-white rounded-xl border border-gray-100 p-4 flex flex-col items-center justify-center text-center card-hover cursor-pointer"
                    @click="onMatrixTool(tool)"
                  >
                    <div
                      class="w-11 h-11 rounded-xl flex items-center justify-center text-xl mb-2.5"
                      :class="group.iconBox"
                    >
                      <i :class="tool.icon"></i>
                    </div>
                    <div class="font-bold text-sm text-gray-900">{{ tool.name }}</div>
                    <div v-if="tool.desc" class="text-xs text-gray-400 mt-1">{{ tool.desc }}</div>
                  </div>
                </div>
              </div>
            </div>
          </section>
          </template>
        </main>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 展开标签（模型 / 比例 / 张数）的下拉面板：自上而下展开动画 */
.draw-pop {
  transform-origin: top;
  will-change: transform, opacity;
}
.draw-pop-enter-active,
.draw-pop-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.4, 0, 0.2, 1);
}
.draw-pop-enter-from,
.draw-pop-leave-to {
  opacity: 0;
  transform: translateY(-6px) scale(0.96);
}

/*
 * 比例方块：形状由行内 style 按 width/height 算出，这里只管描边与配色。
 * 用 currentColor 描边，选中态换文字色就够了，不用为每个比例单独写一套颜色。
 */
.ratio-shape {
  display: block;
  flex-shrink: 0;
  border: 1.5px solid currentColor;
  border-radius: 3px;
  background: #fff;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

/* 触发按钮里的小方块：比菜单里的细一档，不抢文字 */
.ratio-shape--sm {
  border-width: 1px;
  border-radius: 2px;
  background: transparent;
  color: #9ca3af;
}

.ratio-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 64px;
  border: 1px solid #eef1f6;
  border-radius: 10px;
  color: #6b7280;
  font-size: 12px;
  line-height: 1;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    color 0.15s ease;
}

.ratio-tile:hover {
  border-color: #d5dde8;
  background: #f8fafc;
  color: #111827;
}

.ratio-tile.is-active {
  border-color: #10b981;
  background: #ecfdf5;
  color: #059669;
  font-weight: 600;
}

.ratio-tile.is-active .ratio-shape {
  background: #d1fae5;
}

.ratio-tile-label {
  letter-spacing: 0.01em;
}

/* 提示词输入栏（对话栏）：软阴影浮起 + 边框降到几乎不可见（不带黑边），
   与对话页 .composer 的观感保持一致 */
.draw-composer {
  position: relative; /* 拖拽提示层要贴在这块上面 */
  border-color: rgba(0, 0, 0, 0.06);
  box-shadow: 0 4px 24px rgba(15, 23, 42, 0.1);
  transition:
    border-color 0.18s ease,
    box-shadow 0.18s ease;
}

.draw-composer.is-dragging {
  border-color: #2dd4bf;
  box-shadow:
    0 0 0 3px rgba(45, 212, 191, 0.18),
    0 4px 24px rgba(15, 23, 42, 0.12);
}

/* 拖拽提示层：盖住整块输入区，但不吃鼠标事件（否则 drop 收不到文件） */
.drop-hint {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  border: 1px dashed #2dd4bf;
  border-radius: inherit;
  background: rgba(240, 253, 250, 0.86);
  color: #0f766e;
  font-size: 13px;
  font-weight: 600;
  pointer-events: none;
  backdrop-filter: blur(2px);
}

.drop-hint i {
  font-size: 18px;
}

.drop-hint-enter-active,
.drop-hint-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.18s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.drop-hint-enter-from,
.drop-hint-leave-to {
  opacity: 0;
  transform: scale(0.985);
}

.reference-strip {
  padding: 11px 13px 12px;
  border: 1px solid #edf0f4;
  border-radius: 16px;
  background: #f8fafc;
}

.reference-strip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 10px;
}

.reference-count {
  padding: 1px 7px;
  border-radius: 999px;
  background: #e8edf3;
  color: #64748b;
  font-size: 10px;
  line-height: 18px;
  font-weight: 700;
}

.reference-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: #0f766e;
  font-size: 11px;
}

.reference-status.is-ready {
  color: #64748b;
}

.reference-track {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 10px;
}

.reference-item {
  display: flex;
  width: 76px;
  flex: 0 0 76px;
  flex-direction: column;
  gap: 5px;
}

.reference-thumb {
  position: relative;
  width: 76px;
  height: 76px;
  overflow: visible;
  border: 1px solid #dbe2ea;
  border-radius: 16px;
  background: #eef2f6;
  box-shadow:
    0 2px 5px rgba(15, 23, 42, 0.05),
    0 9px 20px rgba(15, 23, 42, 0.08);
  transition:
    border-color 0.2s ease,
    box-shadow 0.2s ease,
    transform 0.2s ease;
}

.reference-thumb:hover {
  border-color: #5eead4;
  box-shadow:
    0 0 0 3px rgba(45, 212, 191, 0.12),
    0 10px 24px rgba(15, 23, 42, 0.12);
  transform: translateY(-2px);
}

.reference-thumb img {
  display: block;
  width: 100%;
  height: 100%;
  border-radius: 15px;
  object-fit: cover;
  transition: transform 0.28s cubic-bezier(0.2, 0.75, 0.3, 1);
}

.reference-thumb:hover img {
  transform: scale(1.035);
}

.reference-uploading {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 3px;
  border-radius: 15px;
  background: rgba(15, 23, 42, 0.46);
  color: #fff;
  font-size: 17px;
  backdrop-filter: blur(2px);
}

.reference-uploading small {
  font-size: 9px;
  letter-spacing: 0.04em;
}

.reference-ready {
  position: absolute;
  bottom: 5px;
  left: 5px;
  display: inline-flex;
  width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  border: 2px solid rgba(255, 255, 255, 0.92);
  border-radius: 999px;
  background: #0d9488;
  color: #fff;
  font-size: 10px;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.2);
}

.reference-name {
  width: 100%;
  overflow: hidden;
  color: #64748b;
  font-size: 10px;
  line-height: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reference-remove {
  position: absolute;
  top: -6px;
  right: -6px;
  z-index: 2;
  display: flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  border: 2px solid #fff;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.92);
  color: #fff;
  font-size: 14px;
  line-height: 1;
  box-shadow: 0 3px 8px rgba(15, 23, 42, 0.24);
  transition:
    background 0.16s ease,
    transform 0.16s ease,
    opacity 0.16s ease;
}

.reference-remove:hover {
  background: #e11d48;
  transform: scale(1.1);
}

.reference-remove:disabled {
  cursor: not-allowed;
  opacity: 0.45;
}

.reference-add {
  display: flex;
  width: 76px;
  height: 76px;
  flex: 0 0 76px;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 4px;
  border: 1px dashed #cbd5e1;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.78);
  color: #94a3b8;
  font-size: 20px;
  transition:
    border-color 0.16s ease,
    color 0.16s ease,
    background 0.16s ease,
    transform 0.16s ease;
}

.reference-add span {
  font-size: 9px;
  line-height: 12px;
}

.reference-add:hover {
  border-color: #14b8a6;
  background: #fff;
  color: #0f766e;
  transform: translateY(-2px);
}

.reference-enter-active,
.reference-leave-active {
  transition:
    opacity 0.2s ease,
    transform 0.24s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.reference-enter-from,
.reference-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.9);
}

.reference-leave-active {
  pointer-events: none;
}

.reference-move {
  transition: transform 0.24s ease;
}

/* ---------------------------- 张数数字滚动 ---------------------------- */

.count-label {
  display: inline-flex;
  align-items: baseline;
  gap: 2px;
}

.count-value {
  /* out-in 模式下旧数字先走、新数字后到，中间有一帧空档；
     min-width + 等宽数字撑住宽度，按钮才不会在 1→4、4→10 时抖一下 */
  display: inline-block;
  min-width: 1ch;
  text-align: center;
  font-variant-numeric: tabular-nums;
}

.count-roll-enter-active,
.count-roll-leave-active {
  transition:
    opacity 0.12s ease,
    transform 0.14s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.count-roll-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.count-roll-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

/* -------------------------- 生成按钮的进度高光 -------------------------- */

/*
 * 沿按钮边缘跑一圈的青色光带。
 *
 * `@property` 让 --generate-angle 成为可插值的角度，conic-gradient 才转得起来；
 * 不支持的浏览器只会看到不动的静态环，不影响「生成中」这个判断。
 * 双层 mask 相减，只留下 1px 内容盒描边 —— 所以它是「走边」，不是盖一层底色。
 */
@property --generate-angle {
  syntax: '<angle>';
  inherits: false;
  initial-value: 0deg;
}

.generate-btn {
  position: relative;
  isolation: isolate;
}

.generate-btn.is-running,
.generate-btn.is-running:hover {
  /*
   * 只压文字亮度，不动底色：
   * - 整块 opacity 会把边缘光带一起压暗，而那是「还在跑」的持续信号；
   * - 换成更浅的灰当「禁用色」方向是反的（#374151 比 #111827 更亮），
   *   而且提交结束会闪一下。
   */
  color: rgba(255, 255, 255, 0.72);
  cursor: not-allowed;
}

.generate-btn::after {
  content: '';
  position: absolute;
  inset: 0;
  padding: 1.5px;
  border-radius: inherit;
  background: conic-gradient(
    from var(--generate-angle),
    rgba(94, 234, 212, 0) 0deg,
    rgba(94, 234, 212, 0.75) 30deg,
    #a7f3d0 75deg,
    #ffffff 95deg,
    rgba(94, 234, 212, 0.75) 115deg,
    rgba(94, 234, 212, 0) 165deg,
    rgba(94, 234, 212, 0) 360deg
  );
  -webkit-mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask:
    linear-gradient(#000 0 0) content-box,
    linear-gradient(#000 0 0);
  mask-composite: exclude;
  opacity: 0;
  pointer-events: none;
  /* 1.5px 的环在深色底上偏细，补一点外发光让它「亮起来」而不是「贴条胶带」 */
  filter: drop-shadow(0 0 3px rgba(94, 234, 212, 0.55));
}

.generate-btn.is-running::after {
  opacity: 1;
  animation: generate-ring 1.5s linear infinite;
}

@keyframes generate-ring {
  to {
    --generate-angle: 360deg;
  }
}

/* 成功脉冲：1 → 1.03 → 1，幅度小到不像是误触 */
.generate-btn.is-success {
  animation: generate-pulse 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}

@keyframes generate-pulse {
  0% {
    transform: scale(1);
  }
  45% {
    transform: scale(1.03);
  }
  100% {
    transform: scale(1);
  }
}

/* -------------------------- 工具库 ↔ 工具表单 -------------------------- */

/*
 * 进表单从右侧推入、返回时从左侧回来，与前进/后退的方向一致。
 * 恒定同一侧滑动会让「返回」也像「又往里进了一层」。
 */
.library-in-enter-active,
.library-out-enter-active {
  transition:
    opacity 0.18s ease,
    transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.library-in-leave-active,
.library-out-leave-active {
  transition:
    opacity 0.1s ease,
    transform 0.12s ease;
}

.library-in-enter-from {
  opacity: 0;
  transform: translateX(16px);
}

.library-in-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}

.library-out-enter-from {
  opacity: 0;
  transform: translateX(-16px);
}

.library-out-leave-to {
  opacity: 0;
  transform: translateX(10px);
}

/* ---------------------------- 结果卡片 ---------------------------- */

/*
 * 交错淡入：`--i` 由模板按卡片序号写入，封顶 8。
 * 用 transition-delay 而不是逐个写 animation，是为了让 leave / move 共用同一条曲线 ——
 * 删掉一张时其余卡片是「滑过去」，不会跳一下。
 */
.result-enter-active {
  transition:
    opacity 0.26s ease,
    transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
  transition-delay: calc(var(--i, 0) * 42ms);
}

.result-leave-active {
  transition:
    opacity 0.18s ease,
    transform 0.2s ease;
}

.result-enter-from,
.result-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.98);
}

.result-move {
  transition: transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1);
}

/* 图片只在自身容器里放大，卡片本身只上浮 2px（见 .card-hover），避免大幅位移 */
.result-thumb {
  overflow: hidden;
  border-radius: 0.75rem;
  /*
   * 这里刻意**不加**出图揭示（blur → 清晰）。
   * 试过一版：卡片本身已有 TransitionGroup 的 opacity + translateY + scale 入场，
   * 再叠一层 blur，24 张同时从糊到清，整片看起来像没加载完，比不做还差。
   * 出图的"落点"交给入场动画和骨架扫光就够了。
   */
}

.result-thumb img {
  border-radius: 0.75rem;
  transition: transform 0.35s cubic-bezier(0.2, 0.8, 0.2, 1);
}

.card-hover:hover .result-thumb img {
  transform: scale(1.04);
}

/* 卡片右下角图标：默认灰，hover 变色，操作完成后短暂显示对勾 */
.result-action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #9ca3af;
  transition:
    color 0.16s ease,
    transform 0.16s ease;
}

.result-action:hover:not(:disabled) {
  transform: translateY(-1px);
}

.result-action:disabled {
  cursor: default;
}

.result-action.is-done {
  color: #10b981;
}

/* --------------------------- 生成中的骨架 --------------------------- */

.result-skeleton {
  padding: 0.625rem;
  border: 1px solid #eef2f6;
  border-radius: 1rem;
  background: #fff;
}

.result-skeleton__art {
  position: relative;
  overflow: hidden;
  aspect-ratio: 1 / 1;
  border-radius: 0.75rem;
  background: #f1f5f9;
}

/* 品牌色微光横扫：比整块闪烁低调，也不会被误读成「加载失败」的灰块 */
.result-skeleton__sheen {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    100deg,
    rgba(45, 212, 191, 0) 20%,
    rgba(45, 212, 191, 0.16) 45%,
    rgba(45, 212, 191, 0.26) 50%,
    rgba(45, 212, 191, 0.16) 55%,
    rgba(45, 212, 191, 0) 80%
  );
  transform: translateX(-100%);
  animation: result-sheen 1.5s ease-in-out infinite;
}

.result-skeleton__line {
  width: 58%;
  height: 0.6rem;
  margin-top: 0.625rem;
  border-radius: 999px;
  background: #f1f5f9;
}

@keyframes result-sheen {
  to {
    transform: translateX(100%);
  }
}

/* ------------------------ 「视频」入口已从工具条移除 ------------------------ */

@media (prefers-reduced-motion: reduce) {
  .reference-enter-active,
  .reference-leave-active,
  .reference-move,
  .reference-thumb,
  .reference-thumb img,
  .reference-add,
  .drop-hint-enter-active,
  .drop-hint-leave-active,
  .count-roll-enter-active,
  .count-roll-leave-active,
  .result-enter-active,
  .result-leave-active,
  .result-move,
  .result-thumb img,
  .library-in-enter-active,
  .library-in-leave-active,
  .library-out-enter-active,
  .library-out-leave-active {
    transition: none;
  }

  .result-skeleton__sheen {
    /* 关掉扫光后保留一层浅品牌色，否则骨架退化成一块灰 */
    animation: none;
    background: rgba(45, 212, 191, 0.1);
    transform: none;
  }

  .generate-btn.is-running::after {
    animation: none;
    /* 关掉环绕动画后仍留一圈静态高光，否则「生成中」只剩文字在变 */
    background: #5eead4;
    opacity: 0.55;
  }

  .generate-btn.is-success {
    animation: none;
  }
}

/*
 * 粒子背景层用 `z-index: -1`，需要父级建立堆叠上下文，否则负层级会逃到全局、
 * 跑到页面底色下面（粒子直接看不见）。isolation 只是建上下文，不改任何布局。
 */
.draw-studio {
  position: relative;
  isolation: isolate;
}

/* 隐藏本页所有滚动条（不影响滚动能力） */
.draw-studio,
.draw-studio * {
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.draw-studio ::-webkit-scrollbar {
  width: 0;
  height: 0;
  display: none;
}

.custom-shadow {
  box-shadow:
    0 1px 3px 0 rgba(0, 0, 0, 0.02),
    0 1px 2px 0 rgba(0, 0, 0, 0.03);
}
.card-hover {
  transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}
.card-hover:hover {
  transform: translateY(-2px);
  box-shadow:
    0 10px 15px -3px rgba(0, 0, 0, 0.05),
    0 4px 6px -2px rgba(0, 0, 0, 0.02);
  border-color: #cbd5e1;
}
</style>
