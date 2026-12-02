import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_IMAGE_MODELS,
  DEFAULT_VIDEO_MODELS,
  getCanvasModelCatalog,
  type CanvasImageModel,
  type CanvasVideoModel,
} from '../services/modelCatalogService';

export interface CanvasModelState {
  imageModels: CanvasImageModel[];
  videoModels: CanvasVideoModel[];
  isLoading: boolean;
  imageFromApi: boolean;
  videoFromApi: boolean;
}

const INITIAL_STATE: CanvasModelState = {
  imageModels: DEFAULT_IMAGE_MODELS,
  videoModels: DEFAULT_VIDEO_MODELS,
  isLoading: true,
  imageFromApi: false,
  videoFromApi: false,
};

/** 只拿到兜底列表时的重试间隔（服务层还有 30s 冷却，实际约每 30s 打一次接口）。 */
const FALLBACK_RETRY_MS = 15_000;

let cachedModelState: CanvasModelState | null = null;

export function useCanvasModelCatalog(): CanvasModelState {
  const [state, setState] = useState<CanvasModelState>(() => cachedModelState ?? INITIAL_STATE);
  const [reloadKey, setReloadKey] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const reload = useCallback(() => {
    setReloadKey((key) => key + 1);
  }, []);

  useEffect(() => {
    let active = true;

    // 后台可能已修改模型时长边界；再次加载必须绕过成功目录缓存。
    getCanvasModelCatalog(reloadKey > 0)
      .then((catalog) => {
        if (!active) return;
        const nextState: CanvasModelState = {
          imageModels: catalog.imageModels,
          videoModels: catalog.videoModels,
          isLoading: false,
          imageFromApi: catalog.imageFromApi,
          videoFromApi: catalog.videoFromApi,
        };
        /*
         * 只有真正来自接口的目录才写进模块级缓存。
         * 兜底列表里没有 grok 这类后台新增模型，一旦缓存住，画布 iframe 又常驻不重建，
         * 用户就再也选不到它们 —— 必须留一条自动重试的路。
         */
        if (catalog.imageFromApi || catalog.videoFromApi) {
          cachedModelState = nextState;
        }
        setState(nextState);

        if (!catalog.videoFromApi || !catalog.imageFromApi) {
          retryTimer.current = setTimeout(() => {
            if (active) setReloadKey((key) => key + 1);
          }, FALLBACK_RETRY_MS);
        }
      })
      .catch(() => {
        if (!active) return;
        setState((current) => ({ ...current, isLoading: false }));
      });

    return () => {
      active = false;
      if (retryTimer.current) {
        clearTimeout(retryTimer.current);
        retryTimer.current = null;
      }
    };
  }, [reloadKey]);

  // 常驻 iframe 通过 CSS 隐藏时不会触发 visibilitychange，返回画布由宿主通知刷新。
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') reload();
    };
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin || event.source !== window.parent) return;
      if (event.data?.type === 'boundary:refresh-model-catalog') reload();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('message', handleMessage);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('message', handleMessage);
    };
  }, [reload]);

  return state;
}
