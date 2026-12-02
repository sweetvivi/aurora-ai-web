/**
 * 「超级智能体」栏目 —— 静态配置 + 视图模型
 * ==========================================
 *
 * 数据本身来自后端接口（见 `@/api/agent`），这里只保留：
 * - 顶部 Tab、热门搜索词等静态文案；
 * - 分类图标映射、头像配色等纯展示规则；
 * - `Agent`（接口模型）→ `AgentItem`（卡片视图模型）的映射函数。
 */

import type { Agent, AgentCategory as ApiAgentCategory } from '@/api/agent'

/** 顶部 Tab：官方智能体 / 我创建的 / 我收藏的 */
export interface AgentTab {
  key: 'official' | 'mine' | 'fav'
  label: string
  icon: string
}

export const agentTabs: AgentTab[] = [
  { key: 'official', label: '官方智能体', icon: 'ri-star-fill' },
  { key: 'mine', label: '我创建的', icon: 'ri-edit-line' },
  { key: 'fav', label: '我收藏的', icon: 'ri-star-line' },
]

/**
 * 左侧分类（后端 `GET /agents/categories` 不返回计数，
 * 所以 count 可能为空，模板里按需隐藏）。
 */
export interface AgentCategory {
  /** 'all' 或后端 categoryKey */
  key: string
  /** 后端分类 ID，'全部' 为 undefined */
  id?: number
  name: string
  icon?: string
  count?: number
}

/** 分类 key → remixicon 名字，未命中时用默认图标 */
const CATEGORY_ICONS: Record<string, string> = {
  'ai-education': 'ri-graduation-cap-line',
  'super-ai-education': 'ri-graduation-cap-line',
  'graphics-image-processing': 'ri-image-edit-line',
  'ai-commerce': 'ri-shopping-bag-3-line',
  programming: 'ri-code-box-line',
  'cloud-devops': 'ri-cloud-line',
  'data-ai': 'ri-bar-chart-box-line',
  'business-product': 'ri-briefcase-line',
  'security-quality': 'ri-shield-check-line',
  'mobile-game': 'ri-smartphone-line',
  'chinese-agents': 'ri-translate-2',
}

const DEFAULT_CATEGORY_ICON = 'ri-apps-2-line'

/** 把后端分类数组转成导航项（前面补一个「全部」） */
export function toCategoryNav(categories: ApiAgentCategory[]): AgentCategory[] {
  const nav: AgentCategory[] = categories.map((category) => ({
    key: category.key,
    id: category.id,
    name: category.name,
    icon: CATEGORY_ICONS[category.key] || DEFAULT_CATEGORY_ICON,
  }))
  return [{ key: 'all', name: '全部', icon: undefined }, ...nav]
}

/** 卡片视图模型（由接口 Agent 映射而来） */
export interface AgentItem {
  /** 路由标识，优先用 sn（聊天接口需要 sn） */
  id: string
  /** 数字主键，收藏/详情接口用得到 */
  agentId: number
  sn: string
  name: string
  /** 头像格里显示的内容：图片地址 / emoji / remixicon 类名 */
  avatar: string
  /** image = 渲染 iconUrl 图片；icon = remixicon 类名；text = 直接渲染 */
  avatarKind: 'image' | 'icon' | 'text'
  /** 头像格的背景与文字色 */
  avatarClass: string
  rating: number
  views: number
  desc: string
  tags: string[]
  /** 所属分类 key */
  category: string
  /** 领域页使用的二级分类，如升学备考、教师工具 */
  childCategory: string
  favorite: boolean
  favoriteCount: number
  interactionMode: 'chat' | 'form' | 'commerce'
}

/** 无图标时按分类/ID 轮换的配色，避免整屏同色 */
const AVATAR_CLASSES = [
  'bg-emerald-500 text-white text-lg font-bold',
  'bg-sky-500 text-white text-lg font-bold',
  'bg-indigo-500 text-white text-lg font-bold',
  'bg-amber-500 text-white text-lg font-bold',
  'bg-rose-500 text-white text-lg font-bold',
  'bg-teal-600 text-white text-lg font-bold',
  'bg-fuchsia-500 text-white text-lg font-bold',
  'bg-slate-700 text-white text-lg font-bold',
]

/** 接口 Agent → 卡片视图模型 */
export function toAgentItem(agent: Agent): AgentItem {
  const hasIcon = !!agent.iconUrl
  return {
    id: agent.sn || String(agent.id),
    agentId: agent.id,
    sn: agent.sn,
    name: agent.name,
    avatar: hasIcon ? agent.iconUrl : agent.name.slice(0, 1),
    avatarKind: hasIcon ? 'image' : 'text',
    avatarClass: hasIcon ? 'bg-gray-100' : AVATAR_CLASSES[agent.id % AVATAR_CLASSES.length]!,
    rating: agent.score,
    views: agent.seeCount,
    desc: agent.description,
    tags: agent.tags,
    category: agent.categoryName,
    childCategory: agent.childClassify,
    favorite: agent.favorite,
    favoriteCount: agent.favoriteCount,
    interactionMode: agent.linkedToolKey ? 'commerce' : agent.uiConfig?.enabled ? 'form' : 'chat',
  }
}

/** 热门搜索词（点击即填入搜索框） */
export const hotSearches = ['写作', '代码', '数据分析', '图像', '翻译']
