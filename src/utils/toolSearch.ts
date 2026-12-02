import type { RouteLocationRaw } from 'vue-router'
import type { NavSection } from '@/navigation/navData'
import { chatHomeLocation } from '@/utils/chatNavigation'

/**
 * 头部搜索栏的工具检索
 * =====================
 *
 * 搜索数据源就是左侧栏的 `navSections`（含后台「导航管理」配置的排序与显隐），
 * 因此搜索结果与侧栏完全一致：侧栏看得到的能搜到，侧栏隐藏的搜不到。
 *
 * 只做纯函数，不依赖 store / 路由，方便单测（见 toolSearch.spec.ts）。
 */

export interface ToolSearchEntry {
  /** 侧栏 key，用于取图标 */
  key: string
  name: string
  /** 分组标题（新功能 / AI媒体 …），搜索结果里作为次级说明 */
  section: string
  /** 可跳转目标；为空表示该入口还没做页面 */
  route?: RouteLocationRaw
}

/**
 * 同义词表：用户更常输入的说法（生图 / 抠图 / 幻灯片 …），
 * 不写进侧栏数据，只在这里补充，避免污染导航文案。
 */
const TOOL_ALIASES: Record<string, string[]> = {
  home: ['首页', '主页', '起始页', 'home'],
  astra: ['gt-6', 'gt6', '旗舰模型', '旗舰'],
  chat: ['模型对话', '对话', '聊天', '大模型', 'gpt', 'chat'],
  draw: ['ai绘画', '绘画', '画图', '画画', '绘图', '文生图', '生图', '出图', 'sd', 'mj'],
  agent: ['智能体', '超级智能体', 'agent', '助手'],
  retouch: ['修图', '智能修图', '抠图', '去背景', '消除', 'p图', 'retouch'],
  imggen: ['图片生成', '生图', '文生图', '出图', '画图', '绘图', 'image'],
  stock: ['股票', '股票分析', '行情', '股市', '大盘', 'stock'],
  voice: ['配音', 'ai配音', '语音合成', 'tts', 'voice'],
  canvas: ['画布', 'ai画布', 'canvas', '无限画布'],
  image: ['图片处理', '图片编辑', '改图', '图片', 'image'],
  shop: ['电商', '电商工具', '商品图', '主图', '商品', 'ecommerce', 'shop'],
  edu: ['教育', 'ai教育', '学习', '课程', '辅导', 'education', 'edu'],
  free: ['免费', '免费工具', '工具箱', 'free', 'tools'],
  '3d': ['3d', '建模', '3d建模', '三维', '3d模型', 'model3d'],
  video: ['视频', '视频生成', '短视频', '文生视频', 'video'],
  sound: ['音乐', '音乐生成', '作曲', 'sound', 'music'],
  search: ['搜索', 'ai搜索', '联网搜索', 'search'],
  paper: ['论文', '论文助手', '毕业论文', '降重', '文献', 'thesis', 'paper'],
  audio: ['音频', '音频处理', 'audio'],
  aisound: ['声音', 'ai声音', '音色', '声音克隆', 'voice'],
  doc: ['文档', '文档处理', 'word', 'excel', 'doc'],
}

/** 首页 / 模型对话没有独立 route，点击时回到上次的会话 */
const CHAT_KEYS = new Set(['home', 'chat'])

/**
 * 拼音检索词表（全拼 + 首字母）
 *
 * 侧栏入口是固定的一批 key（后台「导航管理」只调顺序和显隐，不会凭空加新 key），
 * 所以这里手工维护一份小词表就够，不必为二十来个词引一个几百 KB 的拼音词典。
 * 新增侧栏入口时记得补一行，缺了只是搜不到拼音，不影响中文搜索。
 */
const TOOL_PINYIN: Record<string, string[]> = {
  home: ['shouye', 'sy'],
  astra: ['gt6', 'astra'],
  chat: ['moxingduihua', 'duihua', 'mxdh', 'dh'],
  draw: ['aihuihua', 'huihua', 'ahh', 'hh'],
  agent: ['chaojizhinengti', 'zhinengti', 'cjznt', 'znt'],
  retouch: ['zhinengxiutu', 'xiutu', 'znxt', 'xt'],
  imggen: ['tupianshengcheng', 'tupian', 'shengcheng', 'tpsc', 'tp'],
  stock: ['gupiaofenxi', 'gupiao', 'fenxi', 'gpfx', 'gp'],
  voice: ['aipeiyin', 'peiyin', 'apy', 'py'],
  canvas: ['aihuabu', 'huabu', 'ahb', 'hb'],
  image: ['tupianchuli', 'chuli', 'tpcl', 'cl'],
  shop: ['dianshanggongju', 'dianshang', 'gongju', 'dsgj', 'ds'],
  edu: ['aijiaoyu', 'jiaoyu', 'ajy', 'jy'],
  free: ['mianfeigongju', 'mianfei', 'mfgj', 'mf'],
  '3d': ['3djianmo', 'jianmo', 'jm'],
  video: ['shipinshengcheng', 'shipin', 'spsc', 'sp'],
  sound: ['yinle', 'yl'],
  search: ['chaojiaisousuo', 'sousuo', 'cjais', 'ss'],
  paper: ['lunwenzhushou', 'lunwen', 'zhushou', 'lwzs', 'lw'],
  audio: ['yinpinchuli', 'yinpin', 'ypcl', 'yp'],
  aisound: ['aishengyin', 'shengyin', 'asy'],
  doc: ['wendangchuli', 'wendang', 'wdcl', 'wd'],
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[\s\u3000]+/g, '')
}

/** `q` 的字符是否按顺序出现在 `text` 里（松散匹配，容忍跳字） */
function isSubsequence(q: string, text: string): boolean {
  let i = 0
  for (const ch of text) {
    if (ch === q[i]) i += 1
    if (i === q.length) return true
  }
  return false
}

/**
 * 由侧栏分组构建检索索引。
 * 传入的 sections 应当已经过「导航管理」的排序与显隐过滤。
 */
export function buildToolIndex(sections: NavSection[]): ToolSearchEntry[] {
  const entries: ToolSearchEntry[] = []
  for (const section of sections) {
    for (const item of section.items) {
      entries.push({
        key: item.key,
        name: item.name,
        section: section.title,
        route: item.route
          ? item.route
          : CHAT_KEYS.has(item.key)
            ? chatHomeLocation()
            : undefined,
      })
    }
  }
  return entries
}

function scoreEntry(entry: ToolSearchEntry, q: string): number {
  const name = normalize(entry.name)
  let best = 0

  if (name === q) best = 100
  else if (name.startsWith(q)) best = 90
  else if (name.includes(q)) best = 70

  for (const alias of TOOL_ALIASES[entry.key] ?? []) {
    const a = normalize(alias)
    if (a === q) best = Math.max(best, 95)
    else if (a.startsWith(q)) best = Math.max(best, 80)
    else if (a.includes(q)) best = Math.max(best, 62)
  }

  if (best === 0 && normalize(entry.section).includes(q)) best = 30

  // 拼音：全拼模糊（tupian → 图片生成）、首字母（tp、tpsc）
  if (/^[a-z0-9]+$/.test(q)) {
    for (const token of TOOL_PINYIN[entry.key] ?? []) {
      if (token === q) best = Math.max(best, 92)
      else if (token.startsWith(q)) best = Math.max(best, 78)
      else if (q.length >= 2 && token.includes(q)) best = Math.max(best, 58)
    }
  }

  // 松散匹配只对 2 个字以上的查询开放，否则「图」会命中一大片
  if (best === 0 && q.length >= 2) {
    const haystack = normalize(
      [entry.name, ...(TOOL_ALIASES[entry.key] ?? []), entry.section].join(''),
    )
    if (isSubsequence(q, haystack)) best = 20
  }

  return best
}

/**
 * 检索工具。
 *
 * - 空查询：按侧栏顺序返回全部可跳转的入口（供 Ctrl+K 直接浏览）
 * - 有查询：按匹配度降序，同分保持侧栏顺序；可跳转的排在「未上线」之前
 */
export function searchTools(
  index: ToolSearchEntry[],
  rawQuery: string,
  limit = 8,
): ToolSearchEntry[] {
  const q = normalize(rawQuery)

  if (!q) {
    return index.filter((entry) => entry.route).slice(0, limit)
  }

  const scored = index
    .map((entry, order) => ({ entry, order, score: scoreEntry(entry, q) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score
      const aReady = a.entry.route ? 1 : 0
      const bReady = b.entry.route ? 1 : 0
      if (aReady !== bReady) return bReady - aReady
      return a.order - b.order
    })

  return scored.slice(0, limit).map((row) => row.entry)
}
