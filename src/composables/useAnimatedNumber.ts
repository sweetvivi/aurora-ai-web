/**
 * 数字滚动动画
 * ============
 *
 * 余额这类「会被外部动作改掉」的数字，直接换字会突然跳一下：用户不确定是真变了还是看错了，
 * 尤其在扣费 / 退款这种钱刚动过的时刻。这里把旧值到新值之间补一段缓动，配合调用方的
 * 涨跌配色，一眼就能看出「刚才少了一笔」还是「退回来了」。
 *
 * 三条刻意为之的规则：
 * 1. **首次有值不做动画**。从 `--` 到 `$93.85` 不是「涨了 93.85」，从 0 滚上去纯属噪音。
 * 2. **切币种直接吸附**。USD→CNY 是同一笔钱的换算（×7.3），动画会看起来像突然多了一笔钱。
 * 3. **`prefers-reduced-motion` 下只换值**。前庭敏感用户不需要这段位移。
 */
import { onScopeDispose, ref, watch, type Ref } from 'vue'

/** 数字的方向：用于调用方上色 */
export type NumberTrend = 'up' | 'down' | ''

export interface AnimatedNumberOptions {
  /** 动画时长（毫秒），默认 620 */
  duration?: number
  /**
   * 变化量小于该值时不动画。
   *
   * 余额是 `quota / 500000` 这类除法结果，同一个快照重复解析也可能差最后一位；
   * 对没有意义的抖动做滚动只会让数字看起来在乱跳。
   */
  epsilon?: number
  /**
   * 语义切换键（例如币种）。它变了就说明这次不是「金额变动」而是「换了计价方式」，
   * 直接吸附到新值。
   */
  resetKey?: () => unknown
  /** 涨跌高亮的持续时长（毫秒），默认 1400 */
  trendDuration?: number
}

export interface AnimatedNumber {
  /** 当前用于展示的值；`null` 表示暂无数据 */
  value: Ref<number | null>
  /** 最近一次变化的方向，高亮结束后回到 `''` */
  trend: Ref<NumberTrend>
}

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * node 环境（单测）没有 rAF，退回定时器：
 * 行为一致即可，测试里会自己替换掉这两个调度器。
 */
function scheduleFrame(callback: FrameRequestCallback): number {
  if (typeof globalThis.requestAnimationFrame === 'function') {
    return globalThis.requestAnimationFrame(callback)
  }
  return setTimeout(() => callback(performance.now()), 16) as unknown as number
}

function cancelFrame(id: number): void {
  if (typeof globalThis.cancelAnimationFrame === 'function') {
    globalThis.cancelAnimationFrame(id)
    return
  }
  clearTimeout(id as unknown as ReturnType<typeof setTimeout>)
}

/** 缓出：起步快、收尾稳，数字停下来的那一刻不会「弹」 */
function easeOutCubic(progress: number): number {
  return 1 - (1 - progress) ** 3
}

export function useAnimatedNumber(
  source: () => number | null,
  options: AnimatedNumberOptions = {},
): AnimatedNumber {
  const duration = Math.max(0, options.duration ?? 620)
  const epsilon = Math.max(0, options.epsilon ?? 1e-9)
  const trendDuration = Math.max(duration, options.trendDuration ?? 1400)

  const value = ref<number | null>(source())
  const trend = ref<NumberTrend>('')

  let frame = 0
  let trendTimer: ReturnType<typeof setTimeout> | null = null
  let lastKey = options.resetKey?.()

  function stopAnimation() {
    if (frame) cancelFrame(frame)
    frame = 0
  }

  function stopTrend() {
    if (trendTimer !== null) clearTimeout(trendTimer)
    trendTimer = null
    trend.value = ''
  }

  function snap(next: number | null) {
    stopAnimation()
    value.value = next
  }

  function flash(next: NumberTrend) {
    if (!next) return
    trend.value = next
    if (trendTimer !== null) clearTimeout(trendTimer)
    trendTimer = setTimeout(() => {
      trendTimer = null
      trend.value = ''
    }, trendDuration)
  }

  function animate(from: number, to: number) {
    stopAnimation()
    const start = performance.now()
    const delta = to - from

    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration)
      value.value = from + delta * easeOutCubic(progress)
      if (progress < 1) {
        frame = scheduleFrame(step)
        return
      }
      frame = 0
      // 收尾对齐目标值：浮点累加会留下 0.0000001 这类尾巴，格式化后偶发多一位
      value.value = to
    }
    frame = scheduleFrame(step)
  }

  watch(source, (next, previous) => {
    const keyChanged = options.resetKey ? options.resetKey() !== lastKey : false
    lastKey = options.resetKey?.()

    if (next === null) {
      snap(null)
      return
    }
    // 首次有值 / 币种切换：只换值，不计涨跌
    if (previous === null || previous === undefined || keyChanged) {
      snap(next)
      stopTrend()
      return
    }
    const diff = next - previous
    if (Math.abs(diff) <= epsilon) {
      value.value = next
      return
    }
    if (prefersReducedMotion() || duration === 0) {
      snap(next)
      flash(diff > 0 ? 'up' : 'down')
      return
    }
    // 从「当前显示值」起步，连续两次变动不会把数字拽回去重来
    animate(typeof value.value === 'number' ? value.value : previous, next)
    flash(diff > 0 ? 'up' : 'down')
  })

  onScopeDispose(() => {
    stopAnimation()
    stopTrend()
  })

  return { value, trend }
}
