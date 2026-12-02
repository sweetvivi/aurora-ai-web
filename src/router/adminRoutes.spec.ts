import { describe, expect, it } from 'vitest'
import routes from './routes'

/**
 * 管理端把「电商工具」和「绘画工具」拆成了两个页面（原来是一个页面靠场景下拉切）。
 *
 * 这两条路由写错的代价不小：props 少写场景 → 两个页面看到的都是电商那 56 个；
 * 指向同一个组件 → 切换时 Vue 复用它、`onMounted` 不触发，列表停在上一套数据上。
 * 所以这里锁的是「结构」，不是渲染结果。
 */
const adminChildren = () => routes.find((route) => route.path === '/admin')?.children ?? []
const findChild = (path: string) => adminChildren().find((route) => route.path === path)

describe('管理端工具页', () => {
  it('把电商与绘画拆成两个页面，各自固定场景', () => {
    const commerce = findChild('commerce')
    const painting = findChild('painting-tools')

    expect(commerce?.props).toEqual({ fixedScene: 'commerce' })
    expect(painting?.name).toBe('AdminPaintingTools')
    expect(painting?.props).toMatchObject({ fixedScene: 'painting' })
  })

  it('两个页面不是同一个组件定义', () => {
    // 同组件复用会让路由切换时实例被复用：props 变了但 onMounted 不跑，
    // 列表会停在上一套数据上，看起来像「切过去没生效」。
    expect(typeof findChild('painting-tools')?.component).toBe('function')
    expect(findChild('painting-tools')?.component).not.toBe(findChild('commerce')?.component)
  })

  it('管理端路径不重复', () => {
    const paths = adminChildren().map((route) => route.path)
    expect(paths.length).toBe(new Set(paths).size)
  })

  it('超级智能体页面写清了它管的是全部智能体', () => {
    // 菜单项叫「超级智能体」，但页面里的列表包含各角色智能体；
    // 标题把范围写小，运营会以为别处还有一页。
    const agents = findChild('agents')
    expect(agents?.props).toMatchObject({ pageTitle: '超级智能体' })
    const description = (agents?.props as { pageDescription?: string } | undefined)?.pageDescription
    expect(description).toContain('全部智能体')
  })
})
