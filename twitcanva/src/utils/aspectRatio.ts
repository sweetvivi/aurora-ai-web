/**
 * aspectRatio.ts
 *
 * 把实际像素宽高收敛成一组标准画幅标签。
 *
 * 图片、视频两条生成链路都要用：得到成片后按真实像素反推 `resultAspectRatio` /
 * `aspectRatio`，节点才能按正确比例展开，而不是一律套模型默认值。
 */

const STANDARD_RATIOS: Array<{ label: string; value: number }> = [
  { label: '1:1', value: 1 },
  { label: '16:9', value: 16 / 9 },
  { label: '9:16', value: 9 / 16 },
  { label: '4:3', value: 4 / 3 },
  { label: '3:4', value: 3 / 4 },
  { label: '3:2', value: 3 / 2 },
  { label: '2:3', value: 2 / 3 },
  { label: '5:4', value: 5 / 4 },
  { label: '4:5', value: 4 / 5 },
  { label: '21:9', value: 21 / 9 },
];

export function getClosestAspectRatio(width: number, height: number): string {
  if (!width || !height) return STANDARD_RATIOS[0].label;

  const ratio = width / height;
  let closest = STANDARD_RATIOS[0];
  let minDiff = Math.abs(ratio - closest.value);

  for (const candidate of STANDARD_RATIOS) {
    const diff = Math.abs(ratio - candidate.value);
    if (diff < minDiff) {
      minDiff = diff;
      closest = candidate;
    }
  }

  return closest.label;
}
