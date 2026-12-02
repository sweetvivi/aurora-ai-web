/**
 * 弹窗层级栈
 * ==========
 *
 * 站内弹窗（论文页的封面、阅读器、计费、订单……）都用 `<Teleport to="body">`
 * 挂到 body 下，层级只由 `z-index` 决定，而**同级的元素看 DOM 顺序**。
 *
 * 这就是「封面弹窗被全文阅读器盖住」的根因：两者都是 1900，阅读器在模板里
 * 声明得更靠后，于是阅读器永远在上面 —— 无论先打开谁。
 *
 * 只把数字调大解决不了问题：调成 2000 会盖住 Element Plus 的确认框，
 * 调成 3000 又会盖住站内其它浮层，而且下次再加一个弹窗同样的事故会重演。
 *
 * 正确的模型是**层叠栈**：谁最后打开，谁在最上面。
 * 这里维护一个计数器，弹窗打开时领一个号，关闭时归还。
 * 号越小越靠下，因此后打开的（号大的）自然在上层。
 */

/** 层叠基准：高于站内页面内浮层（最高 1200），低于 Element Plus 的 2000 基数。 */
export const DIALOG_Z_BASE = 1900

/**
 * 同时可叠的弹窗上限。
 *
 * 每层 +1。超过这个数量说明有弹窗没正确归还号码（内存泄漏式地堆栈），
 * 那时回绕到基准值重来，宁可层级打乱也不要让 z-index 无限增长
 * （CSS z-index 极大值在某些浏览器里会被截断）。
 */
const MAX_LAYERS = 40

let counter = 0

/**
 * 领一个层级号（内部实现，外部请用 {@link acquireLayerEntry}）。
 *
 * 不导出：只领号不入栈，会让 ESC 归属判断失效。
 */
function acquireLayer(): number {
  if (counter >= MAX_LAYERS) {
    counter = 0
  }
  counter += 1
  return DIALOG_Z_BASE + counter
}

/**
 * 归还层级号（内部实现，外部请用 {@link releaseLayerEntry}）。
 */
function releaseLayer(): void {
  if (counter > 0) {
    counter -= 1
  }
}

/* ------------------------------------------------------------------ */
/* 键盘事件归属                                                        */
/* ------------------------------------------------------------------ */

/**
 * 当前最上层的弹窗 id。
 *
 * 每个打开的弹窗都往 document 上挂了 ESC 监听（`addEventListener('keydown')`）。
 * 弹性弹窗叠在一起时（阅读器 + 封面弹窗），按一下 ESC，**两个监听都会触发**，
 * 于是两个弹窗一起关掉 —— 用户只是想退掉上面那个，结果连阅读器也没了。
 *
 * 所以维护一个「谁在最上面」的标记，只有它响应 ESC。关闭时若自己正是最上层，
 * 就把标记交还给栈里剩下的那个（后进先出）。
 */
const layerStack: number[] = []
let layerSeq = 0

/**
 * 领取一个唯一 id，并压入层叠栈。
 *
 * @returns `{ zIndex, id }`：`zIndex` 给样式，`id` 用于判断 ESC 是否该自己响应
 */
export function acquireLayerEntry(): { zIndex: number; id: number } {
  const zIndex = acquireLayer()
  layerSeq += 1
  layerStack.push(layerSeq)
  return { zIndex, id: layerSeq }
}

/** 归还：从层叠栈里移除自己。 */
export function releaseLayerEntry(id: number): void {
  const at = layerStack.lastIndexOf(id)
  if (at >= 0) layerStack.splice(at, 1)
}

/** 自己是不是当前最上层的弹窗（决定 ESC 该不该自己处理）。 */
export function isTopLayer(id: number | null): boolean {
  if (id === null || !layerStack.length) return false
  return layerStack[layerStack.length - 1] === id
}

/** 仅测试用：把计数器复位，避免用例之间互相影响。 */
export function resetLayersForTest(): void {
  counter = 0
  scrollLocks = 0
  layerStack.length = 0
  layerSeq = 0
}

/* ------------------------------------------------------------------ */
/* 滚动锁                                                              */
/* ------------------------------------------------------------------ */

/**
 * 当前有多少个弹窗开着。
 *
 * 原先每个弹窗打开时都 `document.body.style.overflow = 'hidden'`，关闭时都
 * `= ''`。两个弹窗同时存在时（阅读器 + 封面弹窗），关掉**其中一个**就会
 * 把滚动锁全部解开 —— 另一个还开着，背后的页面却开始滚了。
 *
 * 用计数代替布尔：只有计数归零才真正解锁。
 */
let scrollLocks = 0

/** 弹窗打开时加锁（幂等：重复加锁只算一次，由弹窗自己保证不重复调用）。 */
export function lockScroll(): void {
  if (typeof document === 'undefined') return
  scrollLocks += 1
  if (scrollLocks === 1) {
    document.body.style.overflow = 'hidden'
  }
}

/** 弹窗关闭时解锁；计数归零才恢复页面滚动。 */
export function unlockScroll(): void {
  if (typeof document === 'undefined') return
  if (scrollLocks > 0) {
    scrollLocks -= 1
  }
  if (scrollLocks === 0) {
    document.body.style.overflow = ''
  }
}