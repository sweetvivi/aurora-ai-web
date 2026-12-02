/**
 * 个人中心：二级导航与占位约定
 * ============================
 *
 * 静态稿（个人中心 · 账号概览）里的二级导航拆成了子路由，切换时左侧「个人中心」
 * 导航常驻不动，右侧内容随 `<router-view>` 替换：
 *
 * | key        | 名称     | 子路由                  | 数据来源                        |
 * | ---------- | -------- | ----------------------- | ------------------------------- |
 * | profile    | 个人信息 | /user-center            | GET /api/v1/auth/me              |
 * | balance    | 余额     | /user-center/balance    | GET /api/v1/usage/token          |
 * | account    | 我的账号 | /user-center/account    | GET/PUT /api/v1/auth/profile     |
 * | security   | 账号安全 | /user-center/security   | 改密、注销账号                   |
 * | agreements | 协议中心 | /user-center/agreements | 后端暂无接口 → 留空              |
 * | settings   | 其他设置 | /user-center/settings   | 后端暂无接口 → 留空              |
 */

/** 后端暂无对应接口的字段占位（如需完全留白，改成空串即可） */
export const EMPTY_VALUE = '--'

export interface UserCenterNavItem {
  key: string
  name: string
  /** 子路由地址，二级导航按它跳转 / 高亮 */
  to: string
}

export const userCenterNavItems: UserCenterNavItem[] = [
  { key: 'profile', name: '个人信息', to: '/user-center' },
  { key: 'balance', name: '余额', to: '/user-center/balance' },
  { key: 'account', name: '我的账号', to: '/user-center/account' },
  { key: 'security', name: '账号安全', to: '/user-center/security' },
  { key: 'agreements', name: '协议中心', to: '/user-center/agreements' },
  { key: 'settings', name: '其他设置', to: '/user-center/settings' },
]

/** 账号绑定渠道：bound 为 null 表示后端暂无对应接口 */
export interface AccountBinding {
  name: string
  bound: boolean | null
}

/** 快捷功能入口 */
export type QuickActionKey = 'dashboard' | 'upgrade' | 'invoice'
