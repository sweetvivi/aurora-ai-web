import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useAnimatedNumber } from './useAnimatedNumber'

/**
 * 余额滚动动画的边界
 * ==================
 *
 * 这里测的不是「数字好不好看」，而是三条会直接影响对账观感的规则：
 * 1. 首次有值（`--` → `$93.85`）不许从 0 滚上来 —— 那不是「涨了 93.85」；
 * 2. 切币种（USD↔CNY 是同一笔钱的换算）必须直接吸附，不能演成「多了一笔钱」；
 * 3. 微小抖动不动画：余额是 `quota / 500000` 的除法结果，末位噪声不该让数字乱颤。
 */
let clock = 0
let frames = new Map<number, FrameRequestCallback>()
let nextFrameId = 1

beforeEach(() => {
  clock = 0
  frames.clear()
  nextFrameId = 1
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextFrameId
    nextFrameId += 1
    frames.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
})

/** 按 16ms 一帧推进虚拟时钟，直到把所有排队帧跑完 */
function runFrames(totalMs: number): void {
  for (let elapsed = 0; elapsed < totalMs; elapsed += 16) {
    clock += 16
    const pending = [...frames.values()]
    frames.clear()
    for (const callback of pending) callback(clock)
  }
}

function setup(initial: number | null, resetKey?: () => unknown) {
  const source = ref<number | null>(initial)
  const scope = effectScope()
  const animated = scope.run(() => useAnimatedNumber(() => source.value, { resetKey }))!
  return { source, animated, stop: () => scope.stop() }
}

describe('useAnimatedNumber', () => {
  it('首次有值直接吸附，不从 0 滚上来', async () => {
    const { source, animated } = setup(null)

    source.value = 93.85
    await nextTick()

    expect(animated.value.value).toBe(93.85)
    expect(animated.trend.value).toBe('')
    expect(frames.size).toBe(0)
  })

  it('数值变化时滚动到目标值，并标记方向', async () => {
    const { source, animated } = setup(100)

    source.value = 80
    await nextTick()

    // 动画尚未跑帧：显示值仍是旧值
    expect(animated.value.value).toBe(100)
    expect(animated.trend.value).toBe('down')

    runFrames(320)
    const midway = animated.value.value!
    expect(midway).toBeGreaterThan(80)
    expect(midway).toBeLessThan(100)

    runFrames(640)
    expect(animated.value.value).toBe(80)
  })

  it('退款回涨时方向是 up', async () => {
    const { source, animated } = setup(80)

    source.value = 100
    await nextTick()

    expect(animated.trend.value).toBe('up')
    runFrames(640)
    expect(animated.value.value).toBe(100)
  })

  it('切换币种（resetKey 变化）直接吸附，不标记涨跌', async () => {
    const currency = ref<'USD' | 'CNY'>('USD')
    const { source, animated } = setup(10, () => currency.value)

    currency.value = 'CNY'
    source.value = 73
    await nextTick()

    expect(animated.value.value).toBe(73)
    expect(animated.trend.value).toBe('')
    expect(frames.size).toBe(0)
  })

  it('末位抖动不动画', async () => {
    const { source, animated } = setup(93.85)

    source.value = 93.8500000001
    await nextTick()

    expect(animated.value.value).toBe(93.8500000001)
    expect(animated.trend.value).toBe('')
    expect(frames.size).toBe(0)
  })

  it('余额清空（登出）立即变回 --', async () => {
    const { source, animated } = setup(50)

    source.value = null
    await nextTick()

    expect(animated.value.value).toBeNull()
    expect(frames.size).toBe(0)
  })
})
