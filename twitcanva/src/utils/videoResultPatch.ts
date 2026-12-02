/**
 * videoResultPatch.ts
 *
 * 视频成片拿到地址之后，节点要补的那几项：缓存戳、实际画幅、尾帧。
 *
 * 抽出来是因为有两条路径会走到这里：
 *   - 正常生成：`useGeneration` 等到任务完成后就地写节点；
 *   - 切页续跑：`useGenerationRecovery` 回到画布后补结果。
 * 两处必须写出完全一样的节点，否则「切页回来的视频」和「一直没走的视频」
 * 在画幅、尾帧（下游动作接续依赖它）上会不一致。
 */

import { resolveMediaUrl } from '../services/apiClient';
import { getClosestAspectRatio } from './aspectRatio';
import { extractVideoLastFrame } from './videoHelpers';

export interface VideoResultPatch {
  /** 带缓存戳的成片地址 */
  resultUrl: string;
  /** 精确像素比，如 `1280/720` */
  resultAspectRatio?: string;
  /** 最接近的标准画幅，如 `16:9` */
  aspectRatio?: string;
  /** 尾帧（base64），动作接续 / 首尾帧生成要用 */
  lastFrame?: string;
}

/**
 * 读取视频元数据拿到画幅；失败就留空，让节点按模型默认比例渲染。
 *
 * 受保护地址要带 Bearer，先 `resolveMediaUrl` 换成 blob，否则 `onloadedmetadata`
 * 只会触发 error，节点会退回默认比例。
 */
async function readVideoAspectRatio(
  resultUrl: string,
): Promise<Pick<VideoResultPatch, 'resultAspectRatio' | 'aspectRatio'>> {
  try {
    const metaSrc = await resolveMediaUrl(resultUrl);
    const video = document.createElement('video');
    const size = await new Promise<{ width: number; height: number } | null>((resolve) => {
      video.onloadedmetadata = () => resolve({ width: video.videoWidth, height: video.videoHeight });
      video.onerror = () => resolve(null);
      video.src = metaSrc;
    });
    if (!size || !size.width || !size.height) return {};
    return {
      resultAspectRatio: `${size.width}/${size.height}`,
      aspectRatio: getClosestAspectRatio(size.width, size.height),
    };
  } catch {
    return {};
  }
}

/**
 * 把后端给的原始地址加工成可直接写进节点的字段。
 *
 * 后端用 nodeId 做文件名，同一个节点重新生成时地址不变，
 * 必须补 `?t=<时间戳>` 浏览器才会换片源（否则还是上一版视频）。
 */
export async function buildVideoResultPatch(rawUrl: string): Promise<VideoResultPatch> {
  const resultUrl = rawUrl.includes('?t=') ? rawUrl : `${rawUrl}?t=${Date.now()}`;

  let lastFrame: string | undefined;
  try {
    lastFrame = await extractVideoLastFrame(resultUrl);
  } catch (error) {
    /* 尾帧抽不出来不影响看成片，后续 `useVideoFrameExtraction` 还会再试一次 */
    console.warn('[Video] 抽取尾帧失败:', error);
  }

  const ratio = await readVideoAspectRatio(resultUrl);
  return { resultUrl, lastFrame, ...ratio };
}
