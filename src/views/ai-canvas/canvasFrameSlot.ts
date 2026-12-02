import { shallowRef } from 'vue'

/**
 * 画布 iframe 的「挂载位」引用。
 *
 * 画布子站必须常驻（切页回来还能看到正在跑的视频任务），而 iframe 一旦离开
 * 文档就会被浏览器卸载重建，`<KeepAlive>` 也救不了 —— 它只是把 DOM 挪进隐藏容器。
 * 所以 iframe 由 `CanvasFrameHost`（挂在 App.vue 上，跨路由不销毁）持有，
 * 这里只放一个空占位，由画布路由里的 `TwitCanvaView` 注册它的元素，
 * 常驻宿主按这个元素的 `getBoundingClientRect()` 把 iframe 覆盖上去。
 *
 * 用 `shallowRef` 而不是 `ref`：Vue 不需要也不能去代理一个 DOM 节点。
 */
export const canvasFrameSlot = shallowRef<HTMLElement | null>(null)

export function setCanvasFrameSlot(el: HTMLElement | null) {
  canvasFrameSlot.value = el
}
