import { describe, expect, it } from 'vitest'
import {
  attachNode,
  canUndoAttach,
  countNodes,
  detachNode,
  type RemovedNode,
} from '@/views/thesis/outline'
import type { ThesisOutlineNode } from '@/api/thesis'

/**
 * 删除 + 撤销 = detach + attach。
 *
 * 这里测的不是「删掉了没有」，而是**能原样放回去**：位置（第几个、挂在谁下面）
 * 必须在摘下时被记住。这也是为什么删除不能简单 `filter` —— 那样虽然删对了，
 * 撤销回来会跑到末尾，用户看到的是「恢复了但顺序乱了」。
 */
const tree = (): ThesisOutlineNode[] => [
  {
    id: 'c1',
    title: '第一章 绪论',
    level: 1,
    children: [
      { id: 's11', title: '1.1 研究背景', level: 2, children: [] },
      {
        id: 's12',
        title: '1.2 研究现状',
        level: 2,
        children: [
          { id: 'i121', title: '1.2.1 国内', level: 3, children: [] },
          { id: 'i122', title: '1.2.2 国外', level: 3, children: [] },
        ],
      },
    ],
  },
  { id: 'c2', title: '第二章 方法', level: 1, children: [] },
]

/** 把树压成「id 的路径串」，用来断言结构完全一致 */
const shape = (nodes: ThesisOutlineNode[]): string[] =>
  nodes.flatMap((node) =>
    node.children.length
      ? [`${node.id}(${shape(node.children).join(',')})`]
      : [node.id],
  )

describe('detachNode', () => {
  it('摘下顶层章节并记住下标', () => {
    const { nodes, removed } = detachNode(tree(), 'c2')
    expect(removed).not.toBeNull()
    expect(removed?.parentId).toBeNull()
    expect(removed?.index).toBe(1)
    expect(nodes.map((node) => node.id)).toEqual(['c1'])
  })

  it('摘下二级小节时带上整棵子树与父节点 id', () => {
    const { nodes, removed } = detachNode(tree(), 's12')
    expect(removed?.parentId).toBe('c1')
    expect(removed?.index).toBe(1)
    // 子树完整跟着走：撤销要恢复的正是「这一整块」
    expect(countNodes(removed ? [removed.node] : [])).toBe(3)
    expect(shape(nodes)).toEqual(['c1(s11)', 'c2'])
  })

  it('id 不存在时原样返回', () => {
    const before = tree()
    const { nodes, removed } = detachNode(before, 'nope')
    expect(removed).toBeNull()
    expect(nodes).toBe(before)
  })
})

describe('attachNode', () => {
  const removeThenRestore = (id: string) => {
    const detached = detachNode(tree(), id)
    const restored = attachNode(detached.nodes, detached.removed as RemovedNode)
    return { detached, restored }
  }

  it('顶层章节按原下标插回', () => {
    const { restored } = removeThenRestore('c2')
    expect(restored.attached).toBe(true)
    expect(restored.nodes.map((node) => node.id)).toEqual(['c1', 'c2'])
  })

  it('二级小节连同子树插回原位置，避免顺序错乱', () => {
    const { restored } = removeThenRestore('s12')
    expect(restored.attached).toBe(true)
    // 不是「追加到末尾」：必须是 s11 之后
    expect(shape(restored.nodes)).toEqual(['c1(s11,s12(i121,i122))', 'c2'])
  })

  it('原父节点已不存在时不硬插到别处', () => {
    const detached = detachNode(tree(), 'i122')
    // 撤销前把整个「1.2 研究现状」也删了
    const afterParentGone = detachNode(detached.nodes, 's12')
    const result = attachNode(afterParentGone.nodes, detached.removed as RemovedNode)
    expect(result.attached).toBe(false)
    expect(countNodes(result.nodes)).toBe(countNodes(afterParentGone.nodes))
  })

  it('下标越界时补到末尾而不是崩掉', () => {
    const removed: RemovedNode = {
      node: { id: 'x', title: '新增章节', level: 1, children: [] },
      parentId: null,
      index: 99,
      siblings: ['a', 'x'],
    }
    const { nodes } = attachNode([{ id: 'a', title: 'A', level: 1, children: [] }], removed)
    expect(nodes.map((node) => node.id)).toEqual(['a', 'x'])
  })
})

describe('detach + attach 往返', () => {
  it('对每一个节点都等于没删过', () => {
    const ids = ['c1', 'c2', 's11', 's12', 'i121', 'i122']
    for (const id of ids) {
      const detached = detachNode(tree(), id)
      const restored = attachNode(detached.nodes, detached.removed as RemovedNode)
      expect(restored.attached, id).toBe(true)
      // 顺序、层级、子节点全都一致 —— 撤销才叫撤销
      expect(shape(restored.nodes), id).toEqual(shape(tree()))
    }
  })
})

describe('canUndoAttach', () => {
  it('父节点还在就允许撤销二级 / 三级', () => {
    const detached = detachNode(tree(), 'i122')
    expect(canUndoAttach(detached.nodes, detached.removed as RemovedNode)).toBe(true)
  })

  it('父节点已被删掉时拒绝撤销（否则节点会换爹）', () => {
    const detached = detachNode(tree(), 'i122')
    const parentGone = detachNode(detached.nodes, 's12')
    expect(canUndoAttach(parentGone.nodes, detached.removed as RemovedNode)).toBe(false)
  })

  it('顶层章节靠原兄弟判断：兄弟还在就是同一棵树', () => {
    const detached = detachNode(tree(), 'c1')
    expect(canUndoAttach(detached.nodes, detached.removed as RemovedNode)).toBe(true)
  })

  it('重新生成后（id 全换、兄弟全不在）拒绝撤销，避免凭空多出一章', () => {
    const detached = detachNode(tree(), 'c1')
    const regenerated: ThesisOutlineNode[] = [
      { id: 'new1', title: '第一章 绪论（新）', level: 1, children: [] },
    ]
    expect(canUndoAttach(regenerated, detached.removed as RemovedNode)).toBe(false)
  })

  it('原本只有一章、删成空态时仍允许撤销', () => {
    const single: ThesisOutlineNode[] = [{ id: 'only', title: '第一章', level: 1, children: [] }]
    const detached = detachNode(single, 'only')
    expect(canUndoAttach(detached.nodes, detached.removed as RemovedNode)).toBe(true)
  })

  it('原本只有一章但当前树已换成别的多章大纲时拒绝', () => {
    const single: ThesisOutlineNode[] = [{ id: 'only', title: '第一章', level: 1, children: [] }]
    const detached = detachNode(single, 'only')
    expect(canUndoAttach(tree(), detached.removed as RemovedNode)).toBe(false)
  })
})