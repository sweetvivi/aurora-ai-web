import { afterEach, describe, expect, it } from 'vitest'

/**
 * 弹窗层叠顺序。
 *
 * <p>这一组测试锁的是一个**用户实际报上来的 bug**：在全文阅读器里点「导出 Word」，
 * 封面弹窗出现在阅读器**后面**，用户只看到阅读器，以为按钮没反应。</p>
 *
 * <p>根因不是 z-index 数字太小，而是**两个弹窗用了同一个数字**。它们都
 * `<Teleport to="body">` 到同一层，层级相同时由 DOM 顺序决定谁在上 ——
 * 而阅读器在模板里声明得比封面弹窗靠后，于是阅读器永远在上面，无论先打开谁。</p>
 *
 * <p>所以这里断言的是**语义**：后打开的一定覆盖先打开的。这个断言与模板顺序无关，
 * 才是正确的约束。</p>
 */
import {
  DIALOG_Z_BASE,
  acquireLayerEntry,
  isTopLayer,
  releaseLayerEntry,
  resetLayersForTest,
} from './dialog-layer'

afterEach(() => {
  resetLayersForTest()
})

describe('acquireLayerEntry', () => {
  it('后打开的层级一定更高', () => {
    const reader = acquireLayerEntry()
    const cover = acquireLayerEntry()

    // 这是 bug 的核心：先开的阅读器，再开的封面弹窗，封面必须更高
    expect(cover.zIndex).toBeGreaterThan(reader.zIndex)
  })

  it('连续打开三个，层级严格递增', () => {
    const a = acquireLayerEntry()
    const b = acquireLayerEntry()
    const c = acquireLayerEntry()

    expect(b.zIndex).toBeGreaterThan(a.zIndex)
    expect(c.zIndex).toBeGreaterThan(b.zIndex)
  })

  it('起始层级高于页面内浮层、低于 Element Plus 的消息与确认框', () => {
    const first = acquireLayerEntry()
    // > 1200（智能编辑）/ 130（侧栏）/ 200（画布）
    expect(first.zIndex).toBeGreaterThan(1200)
    // < 2000：Element Plus 的 ElMessage / ElMessageBox 从 2000 起递增，
    // 弹窗压过去会让「覆盖确认」框被自己的遮罩盖住，用户点不到确认
    expect(first.zIndex).toBeLessThan(2000)
    expect(DIALOG_Z_BASE).toBeLessThan(2000)
  })

  it('关闭后重新打开，新弹窗仍在最上层', () => {
    const reader = acquireLayerEntry()
    const cover = acquireLayerEntry()
    releaseLayerEntry(cover.id)

    // 再开一个（比如换了个模板又点导出）：必须高于仍然开着的阅读器
    const again = acquireLayerEntry()
    expect(again.zIndex).toBeGreaterThan(reader.zIndex)
  })

  it('每个 entry 的 id 唯一', () => {
    const ids = new Set<number>()
    for (let i = 0; i < 10; i += 1) {
      ids.add(acquireLayerEntry().id)
    }
    expect(ids.size).toBe(10)
  })
})

describe('isTopLayer（ESC 归属）', () => {
  it('只有最后打开的那个是顶层', () => {
    const reader = acquireLayerEntry()
    const cover = acquireLayerEntry()

    expect(isTopLayer(cover.id)).toBe(true)
    // 阅读器虽然还开着，但不在最上面，不该响应 ESC
    expect(isTopLayer(reader.id)).toBe(false)
  })

  it('关掉上层后，下层重新成为顶层', () => {
    const reader = acquireLayerEntry()
    const cover = acquireLayerEntry()
    releaseLayerEntry(cover.id)

    expect(isTopLayer(reader.id)).toBe(true)
  })

  it('关掉下层不影响上层的归属', () => {
    const reader = acquireLayerEntry()
    const cover = acquireLayerEntry()
    // 模拟阅读器先被程序关掉（例如切换了 route），封面弹窗还在
    releaseLayerEntry(reader.id)

    expect(isTopLayer(cover.id)).toBe(true)
  })

  it('未知 id / null 一律不是顶层', () => {
    acquireLayerEntry()
    expect(isTopLayer(99999)).toBe(false)
    expect(isTopLayer(null)).toBe(false)
  })
})