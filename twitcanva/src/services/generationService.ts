/**
 * generationService.ts
 *
 * 画布生成服务，对接Aurora AI 后端 `/api/v1/ai-canvas`：
 * - 图像生成：`POST /images/generations`（multipart，返回 GenerationResponse）
 * - 视频生成：`POST /videos/generations`（JSON，后端未配置供应商时返回 503）
 *   后端若异步返回（`async=true` / `status=running`），则轮询 `GET /tasks/{taskId}` 取回结果。
 *
 * 后端响应里图片地址在 `url`、视频地址在 `videoUrl`（没有 TwitCanva 旧版的 `resultUrl`）。
 */

import { apiForm, apiJson, apiSend, dataUrlToFile, toReadableGenerationError } from './apiClient';

export interface GenerateImageParams {
  prompt: string;
  aspectRatio?: string;
  resolution?: string;
  imageBase64?: string | string[]; // data URL / 裸 base64 / 公网 http(s)
  imageModel?: string;
  nodeId?: string; // 前端本地用途，后端不接收
  klingReferenceMode?: 'subject' | 'face';
  klingFaceIntensity?: number;
  klingSubjectIntensity?: number;
}

export interface GenerateVideoParams {
  prompt: string;
  imageBase64?: string;
  lastFrameBase64?: string;
  /**
   * 参考图模式：按顺序作为参考图 1、2…，与首尾帧互斥。
   * 后端据此推断 `reference2video` 模式，上游按 `reference_images` 数组收取。
   */
  referenceImages?: string[];
  aspectRatio?: string;
  resolution?: string;
  duration?: number;
  videoModel?: string;
  motionReferenceUrl?: string;
  generateAudio?: boolean;
  nodeId?: string;
}

/** 后端统一生成响应。 */
interface GenerationResponse {
  async: boolean;
  taskId?: string;
  status: 'running' | 'succeeded' | 'failed';
  url?: string;
  aspectRatio?: string;
  videoUrl?: string;
}

/** 后端 `GET /tasks/{taskId}` 响应（见 `AiCanvasTask`）。 */
interface TaskResponse {
  taskId: string;
  status: 'running' | 'succeeded' | 'failed';
  progress?: number;
  url?: string;
  videoUrl?: string;
  /** 任务失败时的可读原因；注意与 HTTP 错误体的 `error`（状态短语）不同。 */
  error?: string;
}

const VIDEO_TASK_POLL_INTERVAL_MS = 3000;
const VIDEO_TASK_POLL_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * 标记「任务已经跑完（失败 / 超时）」的错误。
 *
 * 续跑（`useGenerationRecovery`）会重试轮询中的网络抖动，但终态错误重试多少次
 * 都是同一个结果，打个标记让它直接放弃。
 */
function videoTaskTerminalError(message: string): Error & { terminal: true } {
  const error = new Error(message) as Error & { terminal: true };
  error.terminal = true;
  return error;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * 轮询异步视频任务直到其结束。
 *
 * 后端 `POST /videos/generations` 在接入异步供应商后会返回 `async=true` + `taskId`
 * 且此时 `videoUrl` 为空；必须轮询任务接口才能拿到最终地址，否则任务结果会丢失。
 *
 * 这个循环会被「提交」与「续跑」两条路径共用：正常生成时由 `generateVideo` 调用，
 * 切页回来时由 `useGenerationRecovery` 拿着登记表里的 taskId 调用（见
 * `videoTaskRegistry.ts`），所以它必须是独立可调用的，而不是塞在提交函数内部。
 */
export async function waitForVideoTask(taskId: string): Promise<string> {
  const deadline = Date.now() + VIDEO_TASK_POLL_TIMEOUT_MS;
  for (;;) {
    const task = await apiJson<TaskResponse>(`/tasks/${encodeURIComponent(taskId)}`);
    if (task.status === 'succeeded') {
      const url = task.videoUrl || task.url;
      if (!url) {
        throw videoTaskTerminalError('视频任务已完成，但未返回视频地址');
      }
      return url;
    }
    if (task.status === 'failed') {
      // 异步任务在轮询里失败，不经过 apiClient 的错误归一，这里补上审核文案。
      throw videoTaskTerminalError(toReadableGenerationError(task.error || '视频生成任务失败'));
    }
    if (Date.now() >= deadline) {
      throw videoTaskTerminalError('视频生成超时，请稍后在「视频历史」中查看结果');
    }
    await sleep(VIDEO_TASK_POLL_INTERVAL_MS);
  }
}

function toReferenceList(imageBase64?: string | string[]): string[] {
  if (!imageBase64) {
    return [];
  }
  return (Array.isArray(imageBase64) ? imageBase64 : [imageBase64]).filter(Boolean);
}

function isDataUrl(value: string): boolean {
  return value.startsWith('data:');
}

/**
 * 生成结果地址带 `?t=<时间戳>` 缓存戳，那是给浏览器刷新用的。
 *
 * 把它原样回传给后端时，平台的 `/api/v1/files/{id}/content`、
 * `/api/v1/ai-canvas/assets/{key}/content` 会因多余的查询串匹配失败，被当成外部直链
 * 去下载并报 502（`Generated image URL must use http or https, got: null`），
 * 所以回传前先去掉这个缓存戳。
 */
export function toBackendReferenceUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed || isDataUrl(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed, window.location.origin);
    if (!parsed.searchParams.has('t')) {
      return trimmed;
    }
    parsed.searchParams.delete('t');
    // 相对地址保持相对：后端按路径匹配平台地址。
    return trimmed.startsWith('/') ? `${parsed.pathname}${parsed.search}` : parsed.toString();
  } catch {
    return trimmed;
  }
}

/**
 * 生成图片，返回后端给的图片地址（可能是受保护路径或上游直链）。
 */
export const generateImage = async (params: GenerateImageParams): Promise<string> => {
  const form = new FormData();
  form.append('prompt', params.prompt);
  if (params.imageModel) {
    form.append('imageModel', params.imageModel);
  }
  if (params.aspectRatio) {
    form.append('aspectRatio', params.aspectRatio);
  }
  if (params.resolution) {
    form.append('resolution', params.resolution);
  }

  toReferenceList(params.imageBase64).map(toBackendReferenceUrl).forEach((reference, index) => {
    if (isDataUrl(reference)) {
      // data URL：直接作为 multipart 参考图
      form.append('images', dataUrlToFile(reference, `reference-${index}.png`));
    } else if (/^https?:\/\//i.test(reference) || reference.startsWith('/api/')) {
      // 公网直链或平台/画布受保护地址：后端 imageResolver 能按 URL 读回字节
      form.append('referenceUrls', reference);
    } else if (!form.has('imageBase64')) {
      // 裸 base64：后端该字段只接受一个
      form.append('imageBase64', reference);
    } else {
      form.append('images', dataUrlToFile(`data:image/png;base64,${reference}`, `reference-${index}.png`));
    }
  });

  try {
    const data = await apiForm<GenerationResponse>('/images/generations', form);
    if (!data.url) {
      throw new Error('服务端未返回图片地址');
    }
    return data.url;
  } catch (error) {
    console.error('Image Generation Error:', error);
    throw error;
  }
};

/**
 * 参考图模式的提示词强化。
 *
 * 用户用「@参考图2」指认某张参考图，但这个 token 只在我们自己的界面里有意义：
 * 上游拿到的是 prompt 字符串 + reference_images 数组，它并不知道「参考图2」对应数组
 * 里的第几张，很容易把整句当成普通描述读过去，于是图被连上了、却没真正被参考。
 *
 * 所以提交前补一段索引说明，把每个 @ 显式映射成「第 N 张参考图」并写明要参考什么。
 * 正文本身不动：用户写的句子保持原样，读起来才通顺；说明只追加在末尾。
 *
 * 幂等：原文没改，重复提交只会得到同样的一段说明，不会叠加。
 */
export function emphasizeReferenceMentions(prompt: string, referenceCount: number): string {
  if (!prompt || referenceCount <= 0) return prompt;

  const pattern = /@参考图(\d+)(?!\d)/g;
  const mentioned = new Set<number>();
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(prompt)) !== null) {
    const index = Number(match[1]);
    if (Number.isFinite(index) && index > 0) {
      mentioned.add(index);
    }
  }
  // 没写 @ 就不加噪音：模型对无用的索引说明只会更困惑
  if (mentioned.size === 0) return prompt;

  const lines = [...mentioned]
    .sort((a, b) => a - b)
    .map(index => index <= referenceCount
      // 命中实际送出的图：写成硬约束，而不是「可以参考」
      ? `- @参考图${index} = 第 ${index} 张参考图：必须严格参考该图中的人物长相、服装、场景与风格。`
      // 编号越界（图还没出 / 已被上限截断）：让模型忽略，别把姿势猜成别的图
      : `- @参考图${index} = 第 ${index} 张参考图：本次请求未附带这张图，忽略该引用。`);

  return [
    prompt,
    '',
    `[参考图索引] 本次请求按顺序附带 ${referenceCount} 张参考图（第 1 张…第 ${referenceCount} 张）。提示词中的 @ 引用含义如下：`,
    ...lines,
  ].join('\n');
}

/** 提交结果：同步返回时直接给地址，异步返回时给 taskId 交给轮询。 */
export interface SubmittedVideoTask {
  /** 异步任务 id；有值表示还在跑，需要 `waitForVideoTask` */
  taskId?: string;
  /** 同步响应里已经带回来的视频地址 */
  url?: string;
}

/**
 * 只提交视频生成请求，不等待任务结束。
 *
 * 拆出来是为了让调用方能在「拿到 taskId 的第一时间」登记任务
 * （见 `videoTaskRegistry.ts`）：画布 iframe 随时可能被切页销毁，
 * 晚一步登记就可能只剩一个查不回来的 loading 节点。
 */
export const submitVideoGeneration = async (
  params: GenerateVideoParams,
): Promise<SubmittedVideoTask> => {
  // 参考图保持顺序：第 1 张就是「参考图 1」，不要把空值过滤后改变顺序。
  const referenceImages = toReferenceList(params.referenceImages).map(toBackendReferenceUrl);
  const data = await apiSend<GenerationResponse>('/videos/generations', 'POST', {
    // @参考图N 在正文里对上游没有任何含义，提交前补一段索引说明把编号钉死
    prompt: emphasizeReferenceMentions(params.prompt, referenceImages.length),
    videoModel: params.videoModel,
    aspectRatio: params.aspectRatio,
    resolution: params.resolution,
    duration: params.duration,
    imageBase64: params.imageBase64 ? toBackendReferenceUrl(params.imageBase64) : undefined,
    lastFrameBase64: params.lastFrameBase64
      ? toBackendReferenceUrl(params.lastFrameBase64)
      : undefined,
    referenceImages: referenceImages.length > 0 ? referenceImages : undefined,
    motionReferenceUrl: params.motionReferenceUrl
      ? toBackendReferenceUrl(params.motionReferenceUrl)
      : undefined,
  });
  if (data.taskId && (data.async || data.status === 'running')) {
    return { taskId: data.taskId };
  }
  const url = data.videoUrl || data.url;
  if (!url) {
    throw new Error('服务端未返回视频地址');
  }
  return { url };
};

/**
 * 生成视频。后端在未配置供应商适配器时返回 503，这里如实抛出错误信息。
 *
 * 后端若返回异步任务（`async=true` 或 `status=running` + `taskId`），
 * 则轮询 `GET /tasks/{taskId}` 直到任务结束再返回视频地址。
 */
export const generateVideo = async (params: GenerateVideoParams): Promise<string> => {
  try {
    const submitted = await submitVideoGeneration(params);
    if (submitted.url) return submitted.url;
    return await waitForVideoTask(submitted.taskId!);
  } catch (error) {
    console.error('Video Generation Error:', error);
    throw error;
  }
};
