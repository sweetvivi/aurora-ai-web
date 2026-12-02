export const MIN_VIDEO_DURATION = 1
export const MAX_VIDEO_DURATION = 60

/**
 * 时长声明的两种读法。
 *
 * - `range`：`durations` 只有两个值，是闭区间上下限，区间内**每个整数**都合法。
 * - `set`：`durations` 就是全部合法档位，区间中间的值上游会直接拒（例如只做 10 或 15 秒）。
 *
 * 上游这两种都存在，2026-11-09 实测：`seedance 2.0 mini-OvO` 的 6/8/9/11/13 秒都返回 200，
 * 而 `seedance 2.0 fast-GT` 只收 10 或 15。只按区间解释会把 12 秒发给后者并被 400。
 */
export type VideoDurationMode = 'range' | 'set'

export function getVideoDurationMode(mode?: string | null): VideoDurationMode {
  return mode === 'set' ? 'set' : 'range'
}

/** Preserve existing model declarations without requiring a data migration. */
export function getVideoDurationBounds(durations?: readonly number[] | null) {
  const valid = (durations ?? []).filter(
    (value) => Number.isInteger(value) && value >= MIN_VIDEO_DURATION && value <= MAX_VIDEO_DURATION,
  )
  return valid.length
    ? { min: Math.min(...valid), max: Math.max(...valid) }
    : { min: 5, max: 10 }
}

/** 已声明的档位（`set` 模式回填用），去重升序。 */
export function getVideoDurationValues(
  durations?: readonly number[] | null,
  mode?: string | null,
): number[] {
  const valid = (durations ?? []).filter(
    (value) => Number.isInteger(value) && value >= MIN_VIDEO_DURATION && value <= MAX_VIDEO_DURATION,
  )
  const unique = [...new Set(valid)].sort((a, b) => a - b)
  if (getVideoDurationMode(mode) === 'set') return unique
  // 区间模式只存了两个端点，回填到档位编辑器时展开成逐秒，避免看起来像只支持两个值
  if (unique.length !== 2) return unique
  const [min, max] = unique as [number, number]
  return Array.from({ length: max - min + 1 }, (_, index) => min + index)
}

type DurationRangeResult =
  | { ok: true; durations: number[] }
  | { ok: false; error: string }

/** Store inclusive bounds in the existing durations field; equal bounds mean a fixed duration. */
export function buildVideoDurationRange(min: unknown, max: unknown): DurationRangeResult {
  if (typeof min !== 'number' || typeof max !== 'number' || !Number.isInteger(min) || !Number.isInteger(max)) {
    return { ok: false, error: '请填写最短和最长时长，且必须为整数秒' }
  }
  if (min < MIN_VIDEO_DURATION || min > MAX_VIDEO_DURATION || max < MIN_VIDEO_DURATION || max > MAX_VIDEO_DURATION) {
    return { ok: false, error: '生成时长必须在 1–60 秒之间' }
  }
  if (min > max) {
    return { ok: false, error: '最短时长不能大于最长时长' }
  }
  return { ok: true, durations: min === max ? [min] : [min, max] }
}

/** 档位模式：逐个列出合法秒数，去重升序后存进同一个 `durations` 字段。 */
export function buildVideoDurationValues(values: readonly unknown[]): DurationRangeResult {
  const seconds = values
    .map((value) => Number(value))
    .filter((value) => Number.isInteger(value) && value >= MIN_VIDEO_DURATION && value <= MAX_VIDEO_DURATION)
  if (seconds.length !== values.length) {
    return { ok: false, error: '时长必须是 1–60 之间的整数秒' }
  }
  if (!seconds.length) {
    return { ok: false, error: '请至少填写一个可用时长' }
  }
  if (seconds.length !== new Set(seconds).size) {
    return { ok: false, error: '时长档位不能重复' }
  }
  return { ok: true, durations: [...seconds].sort((a, b) => a - b) }
}
