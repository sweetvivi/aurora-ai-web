import { onBeforeUnmount, onMounted, ref } from 'vue'

/**
 * 定时推进的下标
 *
 * 「实时出单」滚动文案共用这一个计时器：两处各自起 interval 迟早会不同步，
 * 抽出来只有一个时间源。
 */
export function useTicker(total: number, interval = 3400) {
  const index = ref(0)
  let timer: number | undefined

  const start = () => {
    stop()
    timer = window.setInterval(() => {
      index.value = (index.value + 1) % Math.max(total, 1)
    }, interval)
  }

  const stop = () => {
    if (timer !== undefined) window.clearInterval(timer)
    timer = undefined
  }

  onMounted(start)
  onBeforeUnmount(stop)

  return { index, start, stop }
}
