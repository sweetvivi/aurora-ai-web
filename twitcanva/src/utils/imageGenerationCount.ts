export const IMAGE_GENERATION_COUNT_OPTIONS = [1, 2, 3, 4] as const;

export type ImageGenerationCount = (typeof IMAGE_GENERATION_COUNT_OPTIONS)[number];

const IMAGE_GENERATION_COUNT_STORAGE_KEY = 'twitcanva:image-generation-count';

export const normalizeImageGenerationCount = (value: unknown): ImageGenerationCount => {
  const count = typeof value === 'number' ? value : Number(value);
  return IMAGE_GENERATION_COUNT_OPTIONS.includes(count as ImageGenerationCount)
    ? count as ImageGenerationCount
    : 1;
};

export const getRememberedImageGenerationCount = (): ImageGenerationCount => {
  if (typeof window === 'undefined') {
    return 1;
  }

  try {
    return normalizeImageGenerationCount(window.localStorage.getItem(IMAGE_GENERATION_COUNT_STORAGE_KEY));
  } catch {
    return 1;
  }
};

export const rememberImageGenerationCount = (value: unknown): ImageGenerationCount => {
  const count = normalizeImageGenerationCount(value);

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(IMAGE_GENERATION_COUNT_STORAGE_KEY, String(count));
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }
  }

  return count;
};
