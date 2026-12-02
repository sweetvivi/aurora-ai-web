/**
 * 大纲树工具函数
 * ==============
 *
 * 后端保证层级正确、ID 唯一，这里只做界面需要的事：编号（一 / 1.2 / 1.2.3）、
 * 统计、增删改，以及导出 Word 用的扁平化。
 *
 * 约定：所有变换函数返回新树，不原地修改 —— Vue 的依赖追踪靠引用变化。
 */

import type { ThesisOutlineNode } from '@/api/thesis'
import {
  buildFullTextDocument,
  buildOutlineDocument,
  downloadDocx,
  type CoverOptions,
  type ExportMeta,
  type FullTextExportInput,
} from './docx-export'

let seq = 0
export const newNodeId = () => `n_${Date.now().toString(36)}${(seq++).toString(36)}`

export const cloneNodes = (nodes: ThesisOutlineNode[]): ThesisOutlineNode[] =>
  nodes.map((node) => ({ ...node, children: cloneNodes(node.children) }))

/** 深度优先遍历，回调拿到节点与父节点（顶层父节点为 null） */
export function walk(
  nodes: ThesisOutlineNode[],
  visit: (node: ThesisOutlineNode, parent: ThesisOutlineNode | null) => void,
  parent: ThesisOutlineNode | null = null,
): void {
  for (const node of nodes) {
    visit(node, parent)
    walk(node.children, visit, node)
  }
}

export function countNodes(nodes: ThesisOutlineNode[]): number {
  let total = 0
  walk(nodes, () => {
    total += 1
  })
  return total
}

export function maxDepth(nodes: ThesisOutlineNode[]): number {
  let max = 0
  walk(nodes, (node) => {
    max = Math.max(max, node.level)
  })
  return max
}

const CN_NUMBERS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

/** 生成显示编号：章 → 一，节 → 1.2，目 → 1.2.3 */
export function numbering(nodes: ThesisOutlineNode[]): Map<string, string> {
  const map = new Map<string, string>()

  const loop = (list: ThesisOutlineNode[], prefix: string, level: number) => {
    list.forEach((node, index) => {
      const label = level === 1 ? (CN_NUMBERS[index] ?? String(index + 1)) : `${prefix}${index + 1}`
      map.set(node.id, label)
      loop(node.children, level === 1 ? `${index + 1}.` : `${label}.`, level + 1)
    })
  }
  loop(nodes, '', 1)
  return map
}

export function findNode(nodes: ThesisOutlineNode[], id: string): ThesisOutlineNode | null {
  for (const node of nodes) {
    if (node.id === id) return node
    const hit = findNode(node.children, id)
    if (hit) return hit
  }
  return null
}

export function renameNode(
  nodes: ThesisOutlineNode[],
  id: string,
  title: string,
): ThesisOutlineNode[] {
  return nodes.map((node) =>
    node.id === id
      ? { ...node, title }
      : { ...node, children: renameNode(node.children, id, title) },
  )
}

/** 在某个节点之后插入同级节点 */
export function insertAfter(
  nodes: ThesisOutlineNode[],
  siblingId: string,
  title: string,
): { nodes: ThesisOutlineNode[]; createdId: string } {
  const created: ThesisOutlineNode = { id: newNodeId(), title, level: 1, children: [] }

  const loop = (list: ThesisOutlineNode[]): ThesisOutlineNode[] => {
    const result: ThesisOutlineNode[] = []
    for (const node of list) {
      result.push({ ...node, children: loop(node.children) })
      if (node.id === siblingId) result.push({ ...created, level: node.level })
    }
    return result
  }

  return { nodes: loop(nodes), createdId: created.id }
}

/** 追加子节点，最多三级 */
export function appendChild(
  nodes: ThesisOutlineNode[],
  parentId: string,
  title: string,
): { nodes: ThesisOutlineNode[]; createdId: string } {
  const created: ThesisOutlineNode = { id: newNodeId(), title, level: 1, children: [] }

  const loop = (list: ThesisOutlineNode[]): ThesisOutlineNode[] =>
    list.map((node) => {
      if (node.id === parentId) {
        const level = Math.min(3, node.level + 1) as 1 | 2 | 3
        return { ...node, children: [...node.children, { ...created, level }] }
      }
      return { ...node, children: loop(node.children) }
    })

  return { nodes: loop(nodes), createdId: created.id }
}

/**
 * 被摘下来的节点，连同它原来的位置。
 *
 * 删除在这个页面里没有「保存」这一步可以反悔 —— 改动 1.2 秒后自动落库。
 * 所以界面上必须能撤销；而撤销要原样插回，光有节点本身不够：
 * 还得知道它原来挂在谁下面、排第几个，这两样只有摘下它的那一步才知道。
 */
export interface RemovedNode {
  node: ThesisOutlineNode
  /** 原父节点 id；顶层章节为 null */
  parentId: string | null
  /** 在原父节点 children（或顶层数组）里的下标 */
  index: number
  /**
   * 删除前同级的全部 id（含被删的这个）。
   *
   * 顶层章节没有父节点可以查，撤销时只能靠「原来的兄弟还在不在」判断
   * 自己是不是还在原来那棵树上 —— 见 {@link canUndoAttach}。
   */
  siblings: string[]
}

const clampIndex = (index: number, length: number): number => Math.max(0, Math.min(index, length))

/**
 * 摘下一个节点（连同它的整棵子树），并记下原位置；找不到时原样返回。
 *
 * `parentId` 必须由调用方一路带下去，不能在回溯时补：递归每向上走一层都会
 * 拿到一个「当前节点」，若在那里覆盖 parentId，最外层会把真正的父节点冲掉，
 * 撤销时节点就搬到了别的章下面（实测过：1.2.1 被插回第一章）。
 */
export function detachNode(
  nodes: ThesisOutlineNode[],
  id: string,
  parentId: string | null = null,
): { nodes: ThesisOutlineNode[]; removed: RemovedNode | null } {
  const index = nodes.findIndex((node) => node.id === id)
  if (index >= 0) {
    const node = nodes[index]
    if (!node) return { nodes, removed: null }
    return {
      nodes: nodes.filter((_, i) => i !== index),
      removed: { node, parentId, index, siblings: nodes.map((item) => item.id) },
    }
  }

  for (let i = 0; i < nodes.length; i += 1) {
    const current = nodes[i]
    if (!current) continue
    const hit = detachNode(current.children, id, current.id)
    if (!hit.removed) continue
    const next = [...nodes]
    next[i] = { ...current, children: hit.nodes }
    // id 唯一，找到即可收工，不必继续遍历兄弟
    return { nodes: next, removed: hit.removed }
  }

  return { nodes, removed: null }
}

/**
 * 撤销前先问一句：这棵树还是我删的那棵树吗？
 *
 * 这是撤销最容易悄悄出错的地方。抽屉里的撤销窗口有 8 秒，而这段时间完全够点
 * 一次「重新生成」—— 新大纲的节点 id 全是新的，旧快照插进去就成了「凭空多
 * 出一章」，用户还看不出那是上一次的残留。
 *
 * 二级 / 三级看父节点：父节点还在，说明这条分支还是原来那棵。
 * 顶层没有父节点可查，改看**原来的兄弟**：兄弟全没了只有两种可能 ——
 * 树被整体换掉（拒绝），或用户本来就只有这一章、眼下是空态（允许，
 * 「删光了想反悔」正是最需要撤销的场景）。
 */
export function canUndoAttach(nodes: ThesisOutlineNode[], removed: RemovedNode): boolean {
  if (removed.parentId !== null) return findNode(nodes, removed.parentId) !== null

  const others = removed.siblings.filter((id) => id !== removed.node.id)
  if (!others.length) return nodes.length === 0
  return others.some((id) => nodes.some((node) => node.id === id))
}

/**
 * 把 {@link detachNode} 摘下来的节点按原位置插回。
 *
 * `attached === false` 表示原来的父节点已经不在了（撤销前整章又被删掉、
 * 或大纲被重新生成过）。这时**不要**硬插到别处 —— 那会让节点悄悄搬家。
 */
export function attachNode(
  nodes: ThesisOutlineNode[],
  removed: RemovedNode,
): { nodes: ThesisOutlineNode[]; attached: boolean } {
  if (removed.parentId === null) {
    const next = [...nodes]
    next.splice(clampIndex(removed.index, next.length), 0, removed.node)
    return { nodes: next, attached: true }
  }

  for (let i = 0; i < nodes.length; i += 1) {
    const current = nodes[i]
    if (!current) continue

    if (current.id === removed.parentId) {
      const children = [...current.children]
      children.splice(clampIndex(removed.index, children.length), 0, removed.node)
      const next = [...nodes]
      next[i] = { ...current, children }
      return { nodes: next, attached: true }
    }

    const hit = attachNode(current.children, removed)
    if (!hit.attached) continue
    const next = [...nodes]
    next[i] = { ...current, children: hit.nodes }
    return { nodes: next, attached: true }
  }

  return { nodes, attached: false }
}

/** 新增子节点时给一个带编号的默认标题，省得用户先删「新增小节」四个字 */
export function defaultChildTitle(nodes: ThesisOutlineNode[], parentId: string): string {
  const parent = findNode(nodes, parentId)
  if (!parent) return '新增小节'
  const numbers = numbering(nodes)
  const label = numbers.get(parentId) ?? ''
  const index = parent.children.length + 1
  return parent.level === 1 ? `${label}.${index} 新增研究小节` : `${label}.${index} 新增三级论点`
}

export function defaultSiblingTitle(nodes: ThesisOutlineNode[], id: string): string {
  const target = findNode(nodes, id)
  if (!target) return '新增章节'
  if (target.level === 1) return '新增章节'
  const label = numbering(nodes).get(id) ?? ''
  const parts = label.split('.')
  parts[parts.length - 1] = String(Number(parts[parts.length - 1]) + 1)
  return `${parts.join('.')} 新增平行小节`
}

/* ------------------------------------------------------------------ */
/* 导出 Word：真 .docx（OOXML），不再用 HTML 伪装                        */
/* ------------------------------------------------------------------ */

export type { CoverFields, CoverTemplate } from './cover-templates'
export { COVER_TEMPLATES, DEFAULT_COVER_TEMPLATE, findCoverTemplate } from './cover-templates'
export type { CoverOptions, ExportMeta, FullTextExportInput, SectionContext } from './docx-export'
export { matchOutlineHeading, sectionContextOf } from './docx-export'

/**
 * 导出全文为 .docx。
 *
 * 曾经这里是「拼一段 HTML、存成 .doc」：Word 打开是兼容模式，字体与首行缩进在
 * Word / WPS 之间会飘，上传学校系统还可能被判成非标准文档。现在交给 `docx`
 * 库生成 OOXML，带封面、摘要页、目录域、页码和 A4 页面设置 —— 见 `docx-export.ts`。
 *
 * `cover` 为 null 时不插封面（用户明确选了「不要封面」），此时文档从题名页开始。
 *
 * `result.outline` 决定目录能否出二级条目：正文小节标题是裸短语（后端不让模型编号），
 * 只有对照大纲才认得出哪一行是标题。调用方应当把当前大纲树放进 `result.outline`。
 *
 * 返回 Promise 是因为打包 zip 是异步的；调用方不必 await 也能正常下载。
 */
export function exportFullTextAsWord(
  result: FullTextExportInput,
  meta: ExportMeta,
  cover?: CoverOptions | null,
): Promise<void> {
  const document = buildFullTextDocument(result, meta, cover)
  return downloadDocx(document, `《${result.topic.slice(0, 20)}》论文全文.docx`)
}

/** 导出大纲为 .docx：只有标题树，不插目录（大纲本身就是目录）。 */
export function exportOutlineAsWord(
  nodes: ThesisOutlineNode[],
  meta: ExportMeta,
  cover?: CoverOptions | null,
): Promise<void> {
  const document = buildOutlineDocument(nodes, meta, numbering(nodes), cover)
  return downloadDocx(document, `《${meta.topic.slice(0, 20)}》论文大纲.docx`)
}
