import { apiJson } from './apiClient';

/**
 * Public model catalog service.
 *
 * The canvas must send real platform model keys to the generation endpoints:
 * - IMAGE -> POST /api/v1/ai-canvas/images/generations (imageModel)
 * - VIDEO -> POST /api/v1/ai-canvas/videos/generations (videoModel)
 */

export interface CanvasImageModel {
  id: string;
  name: string;
  provider: string;
  company?: string;
  iconUrl?: string;
  supportsImageToImage: boolean;
  supportsMultiImage: boolean;
  recommended?: boolean;
  resolutions: string[];
  aspectRatios: string[];
}

export interface CanvasVideoModel {
  id: string;
  name: string;
  provider: string;
  company?: string;
  iconUrl?: string;
  supportsTextToVideo: boolean;
  supportsImageToVideo: boolean;
  supportsMultiImage: boolean;
  /**
   * 参考图模式：多张图一起当参考（不锁首尾），需要后端在能力里声明 `reference2video`。
   * 未声明（undefined）按不支持处理 —— 参考图一旦被上游忽略，成片就跟参考图无关，
   * 这种失败不该靠用户发现。
   */
  supportsReferenceImages?: boolean;
  /**
   * 参考图模式一次能送多少张。来自后端能力声明 `maxReferenceImages`；未声明时不设上限，
   * 由画布按连接了多少张送多少张。
   */
  maxReferenceImages?: number;
  recommended?: boolean;
  durations: number[];
  resolutions: string[];
  aspectRatios: string[];
  durationResolutionMap?: Record<number, string[]>;
}

export interface CanvasModelCatalog {
  imageModels: CanvasImageModel[];
  videoModels: CanvasVideoModel[];
  imageFromApi: boolean;
  videoFromApi: boolean;
}

interface ApiModelSummary {
  modelKey?: string | null;
  modelName?: string | null;
  modelType?: string | null;
  company?: string | null;
  groupKey?: string | null;
  iconUrl?: string | null;
  description?: string | null;
  tags?: string[] | null;
  /** 模型能力声明；null 表示未声明，调用方使用自身默认值 */
  capabilities?: ApiModelCapabilities | null;
}

/** 与后端 `ModelCapabilities` 对齐；未声明的字段为 null */
interface ApiModelCapabilities {
  modes?: string[] | null;
  aspectRatios?: string[] | null;
  resolutions?: string[] | null;
  durations?: number[] | null;
  maxReferenceImages?: number | null;
  audio?: boolean | null;
}

interface ApiModelCatalog {
  models?: ApiModelSummary[] | null;
  totalModels?: number | null;
}

export const SUPPORTED_IMAGE_ASPECT_RATIOS = [
  'Auto',
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
];

export const SUPPORTED_IMAGE_RESOLUTIONS = [
  'Auto',
  '1K',
  '2K',
  '4K',
];

/** 视频模型完全没声明能力时的兜底档位，只用于让界面有东西可点 */
const DEFAULT_VIDEO_DURATIONS = [5, 10];
const DEFAULT_VIDEO_RESOLUTIONS = ['Auto', '720p', '1080p'];
const DEFAULT_VIDEO_ASPECT_RATIOS = ['16:9', '9:16'];

export const DEFAULT_IMAGE_MODELS: CanvasImageModel[] = [
  {
    id: 'gpt-image-2',
    name: 'GPT Image 2',
    provider: 'openai',
    company: 'OpenAI',
    supportsImageToImage: true,
    supportsMultiImage: true,
    recommended: true,
    resolutions: SUPPORTED_IMAGE_RESOLUTIONS,
    aspectRatios: SUPPORTED_IMAGE_ASPECT_RATIOS,
  },
];

export const DEFAULT_VIDEO_MODELS: CanvasVideoModel[] = [
  {
    id: 'veo-3.1',
    name: 'Veo 3.1',
    provider: 'google',
    company: 'Google',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    durations: [4, 6, 8],
    resolutions: ['Auto', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'kling-v2-1',
    name: 'Kling V2.1',
    provider: 'kling',
    company: 'Kling AI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    recommended: true,
    durations: [5, 10],
    resolutions: ['Auto', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'kling-v2-1-master',
    name: 'Kling V2.1 Master',
    provider: 'kling',
    company: 'Kling AI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    durations: [5, 10],
    resolutions: ['Auto', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'kling-v2-5-turbo',
    name: 'Kling V2.5 Turbo',
    provider: 'kling',
    company: 'Kling AI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    durations: [5, 10],
    resolutions: ['Auto', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'kling-v2-6',
    name: 'Kling 2.6 (Motion)',
    provider: 'kling',
    company: 'Kling AI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    durations: [5, 10],
    resolutions: ['Auto', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'hailuo-2.3',
    name: 'Hailuo 2.3',
    provider: 'hailuo',
    company: 'Hailuo AI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    durations: [5],
    resolutions: ['768p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'hailuo-2.3-fast',
    name: 'Hailuo 2.3 Fast',
    provider: 'hailuo',
    company: 'Hailuo AI',
    supportsTextToVideo: false,
    supportsImageToVideo: true,
    supportsMultiImage: false,
    durations: [5],
    resolutions: ['768p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  {
    id: 'hailuo-02',
    name: 'Hailuo 02',
    provider: 'hailuo',
    company: 'Hailuo AI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    durations: [5],
    resolutions: ['768p', '1080p'],
    aspectRatios: ['16:9', '9:16'],
  },
  /*
   * 平台当前实际在用的视频模型，兜底列表必须带上。
   * 否则模型目录接口只要失败一次（后端重启、代理 502），画布就只剩上面那几个
   * 老模型，节点上已选的 grok 也会在下拉里"消失"，用户只能整页刷新才能恢复。
   */
  {
    id: 'grok-imagine-video-1.5',
    name: 'Grok Imagine Video 1.5',
    provider: 'other',
    company: 'xAI',
    supportsTextToVideo: true,
    supportsImageToVideo: true,
    supportsMultiImage: true,
    supportsReferenceImages: true,
    maxReferenceImages: 14,
    recommended: true,
    durations: [5, 6, 8, 10, 15],
    resolutions: ['Auto', '480p', '720p', '1080p'],
    aspectRatios: ['16:9', '9:16', '1:1', '4:3', '3:4'],
  },
];

const MODEL_CATALOG_URL = '/api/v1/models';

function normalizeProvider(model: ApiModelSummary): string {
  const haystack = [
    model.company,
    model.groupKey,
    model.modelKey,
    model.modelName,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  if (haystack.includes('openai') || haystack.includes('gpt-image')) {
    return 'openai';
  }
  if (haystack.includes('google') || haystack.includes('gemini') || haystack.includes('veo')) {
    return 'google';
  }
  if (haystack.includes('kling')) {
    return 'kling';
  }
  if (haystack.includes('hailuo') || haystack.includes('minimax')) {
    return 'hailuo';
  }
  return 'other';
}

function toImageModel(model: ApiModelSummary): CanvasImageModel | null {
  const id = model.modelKey?.trim();
  if (!id) return null;

  return {
    id,
    name: model.modelName?.trim() || id,
    provider: normalizeProvider(model),
    company: model.company?.trim() || undefined,
    iconUrl: model.iconUrl?.trim() || undefined,
    supportsImageToImage: true,
    supportsMultiImage: true,
    recommended: id === 'gpt-image-2',
    resolutions: SUPPORTED_IMAGE_RESOLUTIONS,
    aspectRatios: SUPPORTED_IMAGE_ASPECT_RATIOS,
  };
}

/**
 * 目录里的 VIDEO 模型。
 *
 * 时长 / 分辨率 / 比例必须优先用后端声明的能力：以前这里写死 5/10 秒，界面会摆出一个上游
 * 根本给不了的档位，用户在画布上「选 5 秒」最后拿到别的秒数，而请求里看不出问题。
 * 只有模型完全没声明能力时才退回默认档位。
 */
function toVideoModel(model: ApiModelSummary): CanvasVideoModel | null {
  const id = model.modelKey?.trim();
  if (!id) return null;

  const capabilities = model.capabilities ?? null;
  const modes = (capabilities?.modes ?? []).filter((mode): mode is string => Boolean(mode));
  const durations = (capabilities?.durations ?? []).filter(
    (duration) => Number.isFinite(duration) && duration > 0,
  );
  const resolutions = (capabilities?.resolutions ?? []).filter(Boolean);
  const aspectRatios = (capabilities?.aspectRatios ?? []).filter(Boolean);
  const declaredModes = modes.length > 0;

  return {
    id,
    name: model.modelName?.trim() || id,
    provider: normalizeProvider(model),
    company: model.company?.trim() || undefined,
    iconUrl: model.iconUrl?.trim() || undefined,
    supportsTextToVideo: declaredModes ? modes.includes('text2video') : true,
    supportsImageToVideo: declaredModes ? modes.includes('image2video') : true,
    supportsMultiImage: declaredModes ? modes.includes('first-last-frame') : true,
    supportsReferenceImages: declaredModes && modes.includes('reference2video'),
    maxReferenceImages: Number.isFinite(capabilities?.maxReferenceImages)
      ? Math.max(1, Number(capabilities?.maxReferenceImages))
      : undefined,
    durations: durations.length > 0 ? durations : DEFAULT_VIDEO_DURATIONS,
    resolutions: resolutions.length > 0 ? resolutions : DEFAULT_VIDEO_RESOLUTIONS,
    aspectRatios: aspectRatios.length > 0 ? aspectRatios : DEFAULT_VIDEO_ASPECT_RATIOS,
  };
}

async function fetchModels(type: 'IMAGE' | 'VIDEO'): Promise<ApiModelSummary[] | null> {
  try {
    const response = await apiJson<ApiModelCatalog>(
      `${MODEL_CATALOG_URL}?type=${encodeURIComponent(type)}`,
    );
    return response.models ?? [];
  } catch (error) {
    console.error(`Failed to fetch ${type} model catalog:`, error);
    return null;
  }
}

async function loadCanvasModelCatalog(): Promise<CanvasModelCatalog> {
  const [imageResponse, videoResponse] = await Promise.all([
    fetchModels('IMAGE'),
    fetchModels('VIDEO'),
  ]);

  const imageModels = (imageResponse ?? [])
    .map(toImageModel)
    .filter((model): model is CanvasImageModel => model !== null);
  const videoModels = (videoResponse ?? [])
    .map(toVideoModel)
    .filter((model): model is CanvasVideoModel => model !== null);

  return {
    imageModels: imageModels.length > 0 ? imageModels : DEFAULT_IMAGE_MODELS,
    videoModels: videoModels.length > 0 ? videoModels : DEFAULT_VIDEO_MODELS,
    imageFromApi: imageModels.length > 0,
    videoFromApi: videoModels.length > 0,
  };
}

let catalogPromise: Promise<CanvasModelCatalog> | null = null;
let catalogRequest: Promise<CanvasModelCatalog> | null = null;

/**
 * 上一次只拿到兜底列表的时间点。
 *
 * 兜底列表（DEFAULT_VIDEO_MODELS）是内置常量，和后台真实目录可能不同步：
 * 后台新增或调整过能力/档位的模型，兜底里对不上。所以「接口失败」的结果
 * 不能当成真实目录长期缓存 —— 一次后端重启窗口内的 502 就会让画布整个会话
 * 都用旧常量，而画布 iframe 是常驻的，用户无处刷新。
 * 这里改成失败结果不缓存，只留一个短暂冷却，冷却结束后允许重新拉取。
 */
let catalogFallbackAt = 0;
const FALLBACK_RETRY_MS = 30_000;

function fallbackCatalog(): CanvasModelCatalog {
  return {
    imageModels: DEFAULT_IMAGE_MODELS,
    videoModels: DEFAULT_VIDEO_MODELS,
    imageFromApi: false,
    videoFromApi: false,
  };
}

export function getCanvasModelCatalog(force = false): Promise<CanvasModelCatalog> {
  // 多个节点同时恢复可见时，只共享一次正在进行的刷新。
  if (catalogRequest) return catalogRequest;
  const coolingDown = !force && !catalogPromise && catalogFallbackAt > 0
    && Date.now() - catalogFallbackAt < FALLBACK_RETRY_MS;
  if (coolingDown) {
    return Promise.resolve(fallbackCatalog());
  }
  if (!force && catalogPromise) return catalogPromise;

  const request = loadCanvasModelCatalog().then((catalog) => {
    if (catalogRequest === request) {
      if (!catalog.videoFromApi || !catalog.imageFromApi) {
        // 任一目录失败都允许稍后重试，不能把旧的兜底能力永久缓存。
        catalogPromise = null;
        catalogFallbackAt = Date.now();
      } else {
        catalogFallbackAt = 0;
      }
    }
    return catalog;
  }).finally(() => {
    if (catalogRequest === request) catalogRequest = null;
  });
  catalogRequest = request;
  catalogPromise = request;
  return request;
}

export function clearCanvasModelCatalogCache(): void {
  catalogPromise = null;
  catalogRequest = null;
  catalogFallbackAt = 0;
}

export function providerLabel(provider: string, company?: string): string {
  if (company?.trim()) return company.trim();
  switch (provider) {
    case 'openai':
      return 'OpenAI';
    case 'google':
      return 'Google';
    case 'kling':
      return 'Kling AI';
    case 'hailuo':
      return 'Hailuo AI';
    default:
      return '其他模型';
  }
}

export function groupModelsByProvider<T extends { provider: string }>(
  models: T[],
): Array<[string, T[]]> {
  const groups = new Map<string, T[]>();
  models.forEach((model) => {
    const list = groups.get(model.provider) ?? [];
    list.push(model);
    groups.set(model.provider, list);
  });
  return Array.from(groups.entries());
}
