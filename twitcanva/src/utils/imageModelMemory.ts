const IMAGE_MODEL_STORAGE_KEY = 'twitcanva:last-image-model';

const normalizeImageModel = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const modelId = value.trim();
  return modelId || undefined;
};

export const getRememberedImageModel = (): string | undefined => {
  if (typeof window === 'undefined') {
    return undefined;
  }

  try {
    return normalizeImageModel(window.localStorage.getItem(IMAGE_MODEL_STORAGE_KEY));
  } catch {
    return undefined;
  }
};

export const rememberImageModel = (value: unknown): string | undefined => {
  const modelId = normalizeImageModel(value);

  if (modelId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(IMAGE_MODEL_STORAGE_KEY, modelId);
    } catch {
      // Storage can be unavailable in private or restricted browser contexts.
    }
  }

  return modelId;
};
